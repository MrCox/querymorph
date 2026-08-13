const { UnsupportedOperatorError, InvalidValueError } = require('./errors.js');

// Mongo aggregation-expression language → SQL value expressions.
// Used by $expr filters, $project/$addFields, and $group accumulator bodies.
// ctx provides { writer, resolve(path, opts) } — resolution differs between
// a base-table context and a post-$group/$project stage context.

function compileExpression(ctx, expr) {
  if (typeof expr === 'string' && expr.startsWith('$')) {
    if (expr.startsWith('$$')) {
      throw new UnsupportedOperatorError(expr, null, 'aggregation variables are not supported');
    }

    return ctx.resolve(expr.slice(1));
  }

  if (expr === null || typeof expr !== 'object' || expr instanceof Date) {
    return expr === null ? 'NULL' : ctx.writer.param(expr);
  }

  if (Array.isArray(expr)) {
    throw new InvalidValueError(null, 'bare arrays are not valid aggregation expressions here');
  }

  const keys = Object.keys(expr);
  if (keys.length !== 1 || !keys[0].startsWith('$')) {
    throw new UnsupportedOperatorError(JSON.stringify(keys), null, 'expression objects must have exactly one $-operator key');
  }

  const operator = keys[0];
  const handler = expressionOperators[operator];
  if (!handler) throw new UnsupportedOperatorError(operator, null, 'unsupported aggregation expression operator');
  return handler(ctx, expr[operator]);
}

// $expr and $cond predicates: any expression works as a MySQL boolean
function compileBooleanExpression(ctx, expr) {
  return `(${compileExpression(ctx, expr)})`;
}

function args(ctx, expr, count) {
  const list = Array.isArray(expr) ? expr : [ expr ];
  if (count !== undefined && list.length !== count) {
    throw new InvalidValueError(null, `expected ${count} arguments, got ${list.length}`);
  }

  return list.map(item => compileExpression(ctx, item));
}

function variadic(joiner) {
  return (ctx, expr) => `(${args(ctx, expr).join(joiner)})`;
}

function binary(template) {
  return (ctx, expr) => {
    const [ a, b ] = args(ctx, expr, 2);
    return template(a, b);
  }
}

function fn(name, argCount) {
  return (ctx, expr) => `${name}(${args(ctx, expr, argCount).join(', ')})`;
}

function cast(sqlType) {
  return (ctx, expr) => `CAST(${compileExpression(ctx, Array.isArray(expr) ? expr[0] : expr)} AS ${sqlType})`;
}

// mongo strftime tokens → MySQL DATE_FORMAT tokens (differing ones only)
const DATE_TOKEN_MAP = { '%M': '%i', '%S': '%s', '%L': '%f', '%j': '%j', '%w': '%w', '%U': '%u', '%G': '%x', '%V': '%v' }

const expressionOperators = {
  $literal: (ctx, value) => value === null ? 'NULL' : ctx.writer.param(
    typeof value === 'object' && !(value instanceof Date) ? JSON.stringify(value) : value
  ),

  // arithmetic
  $add: variadic(' + '),
  $subtract: binary((a, b) => `(${a} - ${b})`),
  $multiply: variadic(' * '),
  $divide: binary((a, b) => `(${a} / ${b})`),
  $mod: binary((a, b) => `MOD(${a}, ${b})`),
  $abs: fn('ABS', 1),
  $ceil: fn('CEIL', 1),
  $floor: fn('FLOOR', 1),
  $round: (ctx, expr) => `ROUND(${args(ctx, expr).join(', ')})`,
  $trunc: (ctx, expr) => `TRUNCATE(${Array.isArray(expr) && expr.length === 2 ? args(ctx, expr, 2).join(', ') : `${args(ctx, expr)[0]}, 0`})`,
  $pow: fn('POW', 2),
  $sqrt: fn('SQRT', 1),
  $exp: fn('EXP', 1),
  $ln: fn('LN', 1),
  $log10: fn('LOG10', 1),

  // strings
  $concat: (ctx, expr) => `CONCAT(${args(ctx, expr).join(', ')})`,
  $toUpper: fn('UPPER', 1),
  $toLower: fn('LOWER', 1),
  $strLenCP: fn('CHAR_LENGTH', 1),
  $substrCP: (ctx, expr) => {
    const [ subject, start, length ] = args(ctx, expr, 3);
    return `SUBSTRING(${subject}, ${start} + 1, ${length})`; // mongo is 0-indexed
  },
  $trim: trimmer('TRIM'),
  $ltrim: trimmer('LEADING'),
  $rtrim: trimmer('TRAILING'),

  // comparison (value-yielding booleans)
  $eq: binary((a, b) => `(${a} = ${b})`),
  $ne: binary((a, b) => `(${a} <> ${b})`),
  $gt: binary((a, b) => `(${a} > ${b})`),
  $gte: binary((a, b) => `(${a} >= ${b})`),
  $lt: binary((a, b) => `(${a} < ${b})`),
  $lte: binary((a, b) => `(${a} <= ${b})`),
  $cmp: binary((a, b) => `((${a} > ${b}) - (${a} < ${b}))`),

  // boolean
  $and: variadic(' AND '),
  $or: variadic(' OR '),
  $not: (ctx, expr) => `(NOT ${compileExpression(ctx, Array.isArray(expr) ? expr[0] : expr)})`,

  // conditional
  $cond(ctx, expr) {
    const parts = Array.isArray(expr)
      ? { if: expr[0], then: expr[1], else: expr[2] }
      : expr
      ;
    return `IF(${compileExpression(ctx, parts.if)}, ${compileExpression(ctx, parts.then)}, ${compileExpression(ctx, parts.else)})`;
  },
  $ifNull: (ctx, expr) => `COALESCE(${args(ctx, expr).join(', ')})`,
  $switch(ctx, expr) {
    if (!expr || !Array.isArray(expr.branches) || expr.branches.length === 0) {
      throw new InvalidValueError(null, '$switch requires a branches array');
    }

    const branches = expr.branches.map(branch =>
      `WHEN ${compileExpression(ctx, branch.case)} THEN ${compileExpression(ctx, branch.then)}`
    );
    const fallback = expr.default !== undefined ? ` ELSE ${compileExpression(ctx, expr.default)}` : '';
    return `(CASE ${branches.join(' ')}${fallback} END)`;
  },

  // dates
  $year: fn('YEAR', 1),
  $month: fn('MONTH', 1),
  $dayOfMonth: fn('DAY', 1),
  $hour: fn('HOUR', 1),
  $minute: fn('MINUTE', 1),
  $second: fn('SECOND', 1),
  $dayOfWeek: fn('DAYOFWEEK', 1),
  $dayOfYear: fn('DAYOFYEAR', 1),
  $week: fn('WEEK', 1),
  $dateToString(ctx, expr) {
    if (!expr || typeof expr !== 'object' || !expr.date) {
      throw new InvalidValueError(null, '$dateToString requires { date, format? }');
    }

    let format = expr.format || '%Y-%m-%dT%H:%i:%s';
    format = format.replace(/%[A-Za-z]/g, token => DATE_TOKEN_MAP[token] || token);
    return `DATE_FORMAT(${compileExpression(ctx, expr.date)}, ${ctx.writer.param(format)})`;
  },

  // type conversion
  $toString: cast('CHAR'),
  $toInt: cast('SIGNED'),
  $toLong: cast('SIGNED'),
  $toDouble: cast('DOUBLE'),
  $toDecimal: cast('DECIMAL(65, 10)'),
  $toDate: cast('DATETIME'),

  // arrays / json
  $size(ctx, expr) {
    const target = Array.isArray(expr) ? expr[0] : expr;
    const subject = typeof target === 'string' && target.startsWith('$')
      ? ctx.resolve(target.slice(1), { unquote: false }) // keep JSON type for JSON_LENGTH
      : compileExpression(ctx, target)
      ;
    return `JSON_LENGTH(${subject})`;
  },
  $arrayElemAt(ctx, expr) {
    if (!Array.isArray(expr) || expr.length !== 2 || !Number.isInteger(expr[1])) {
      throw new UnsupportedOperatorError('$arrayElemAt', null, 'only [ arrayExpr, integerLiteral ] is supported');
    }

    return `JSON_UNQUOTE(JSON_EXTRACT(${compileExpression(ctx, expr[0])}, '$[${expr[1]}]'))`;
  },

  // n-ary min/max over expressions (NOT the accumulators — those live in accumulators.js)
  $min: (ctx, expr) => `LEAST(${args(ctx, expr).join(', ')})`,
  $max: (ctx, expr) => `GREATEST(${args(ctx, expr).join(', ')})`
}

function trimmer(mode) {
  return (ctx, expr) => {
    const input = expr && typeof expr === 'object' && !Array.isArray(expr) ? expr.input : expr;
    const chars = expr && typeof expr === 'object' && !Array.isArray(expr) ? expr.chars : undefined;
    const subject = compileExpression(ctx, input);
    if (chars === undefined) {
      return mode === 'TRIM' ? `TRIM(${subject})` : `TRIM(${mode} FROM ${subject})`;
    }

    const charsSql = compileExpression(ctx, chars);
    return mode === 'TRIM'
      ? `TRIM(BOTH ${charsSql} FROM ${subject})`
      : `TRIM(${mode} ${charsSql} FROM ${subject})`
      ;
  }
}

module.exports = { compileExpression, compileBooleanExpression }
