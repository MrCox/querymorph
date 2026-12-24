const { Parser } = require('node-sql-parser');
const { getDialect } = require('./dialects');
const { UnsupportedSqlError, InvalidValueError } = require('./errors.js');

// SQL string → mongo query description:
//   { method: 'find',       collection, filter, projection?, sort?, limit?, skip? }
//   { method: 'aggregate',  collection, pipeline }
//   { method: 'insertMany', collection, documents }  (+ upsert: true for ON DUPLICATE KEY)
//   { method: 'updateMany', collection, filter, update }
//   { method: 'deleteMany'|'deleteOne', collection, filter }
//
// Plain single-table SELECTs become find; GROUP BY / JOIN / DISTINCT /
// expression columns escalate to an aggregation pipeline.

function toMongo(sql, opts = {}) {
  const dialect = getDialect(opts.dialect);
  const parser = new Parser();
  let ast;
  try {
    ast = parser.astify(sql, { database: dialect.parserName });
  } catch (error) {
    throw new UnsupportedSqlError('parse error', error.message);
  }

  if (Array.isArray(ast)) {
    if (ast.length !== 1) throw new UnsupportedSqlError('multiple statements', 'convert one statement at a time');
    ast = ast[0];
  }

  if (ast.with) throw new UnsupportedSqlError('WITH (common table expressions)');
  if (ast._next || ast.set_op) throw new UnsupportedSqlError('UNION / set operations');

  const state = { values: opts.values, index: 0 };
  switch (ast.type) {
    case 'select': return convertSelect(ast, state);
    case 'insert': return convertInsert(ast, state);
    case 'update': return convertUpdate(ast, state);
    case 'delete': return convertDelete(ast, state);
    default: throw new UnsupportedSqlError(ast.type);
  }
}

// ============================================================
// SELECT
// ============================================================

function convertSelect(ast, state) {
  if (ast.window) throw new UnsupportedSqlError('window functions');
  if (!Array.isArray(ast.from) || ast.from.length === 0 || !ast.from[0].table) {
    throw new UnsupportedSqlError('FROM clause', 'exactly one base table is required');
  }

  const collection = ast.from[0].table;
  const needsPipeline = ast.from.length > 1
    || ast.groupby
    || ast.having
    || ast.distinct
    || ast.columns.some(column => isExpressionColumn(column))
    ;

  if (!needsPipeline) {
    const result = { method: 'find', collection, filter: ast.where ? condition(ast.where, state) : {} };
    const projection = findProjection(ast.columns);
    if (projection) result.projection = projection;
    Object.assign(result, sortAndPaging(ast, state));
    return result;
  }

  return { method: 'aggregate', collection, pipeline: buildPipeline(ast, state) };
}

function isExpressionColumn(column) {
  const expr = column.expr;
  if (expr.type === 'column_ref') return false;
  if (isJsonAccess(expr)) return Boolean(column.as); // bare ->> stays a find projection
  return true;
}

function findProjection(columns) {
  if (columns.length === 1 && columns[0].expr.column === '*') return undefined;
  const projection = {};
  for (const column of columns) projection[columnPath(column.expr)] = 1;
  return projection;
}

function sortAndPaging(ast, state) {
  const result = {};
  if (ast.orderby) {
    result.sort = {};
    for (const entry of ast.orderby) {
      result.sort[columnPath(entry.expr)] = entry.type === 'DESC' ? -1 : 1;
    }
  }

  if (ast.limit) {
    const values = ast.limit.value.map(node => literal(node, state));
    if (ast.limit.seperator === 'offset') {
      result.limit = values[0];
      result.skip = values[1];
    } else if (ast.limit.seperator === ',') {
      result.skip = values[0];
      result.limit = values[1];
    } else {
      result.limit = values[0];
    }
  }

  return result;
}

// ============================================================
// SELECT → aggregation pipeline
// ============================================================

function buildPipeline(ast, state) {
  const pipeline = [];
  const mainAlias = ast.from[0].as;

  // joins first so $match can reference joined fields
  for (let i = 1; i < ast.from.length; i++) {
    const join = ast.from[i];
    if (!join.join || !join.on) throw new UnsupportedSqlError('comma/cross joins', 'only LEFT/INNER equality JOINs are supported');
    if (join.join === 'RIGHT JOIN' || join.join === 'FULL JOIN') throw new UnsupportedSqlError(join.join);
    if (join.on.type !== 'binary_expr' || join.on.operator !== '='
      || join.on.left.type !== 'column_ref' || join.on.right.type !== 'column_ref') {
      throw new UnsupportedSqlError('JOIN condition', 'only single-equality ON clauses are supported');
    }

    const joinName = fieldName(join.as || join.table);
    const sides = [ join.on.left, join.on.right ];
    const foreign = sides.find(side => side.table === joinName);
    const local = sides.find(side => side !== foreign);
    if (!foreign) throw new UnsupportedSqlError('JOIN condition', 'ON clause must reference the joined table');

    pipeline.push({ $lookup: { from: join.table, localField: local.column, foreignField: foreign.column, as: joinName } });
    pipeline.push({ $unwind: { path: `$${joinName}`, preserveNullAndEmptyArrays: join.join === 'LEFT JOIN' } });
  }

  if (ast.where) {
    pipeline.push({ $match: condition(ast.where, state, { mainAlias }) });
  }

  const groupByColumns = ast.groupby?.columns || null;
  const aggregated = ast.columns.filter(column => column.expr.type === 'aggr_func');
  const havingAccumulators = [];

  if (groupByColumns || aggregated.length > 0) {
    pipeline.push(...groupStages(ast, state, { mainAlias, groupByColumns, aggregated, havingAccumulators }));
  } else if (ast.distinct) {
    pipeline.push(...distinctStages(ast, { mainAlias }));
  } else {
    // plain expression select → $project
    const project = {};
    for (const column of ast.columns) {
      const name = fieldName(column.as || columnNameFor(column.expr, mainAlias));
      project[name] = column.expr.type === 'column_ref' && !column.as
        ? 1
        : exprToMongo(column.expr, state, { mainAlias })
        ;
    }

    pipeline.push({ $project: project });
  }

  Object.entries(sortAndPagingStages(ast, state)).forEach(([, stage]) => stage && pipeline.push(stage));
  return pipeline;
}

function groupStages(ast, state, { mainAlias, groupByColumns, aggregated, havingAccumulators }) {
  const stages = [];
  const group = { _id: null };
  const project = { _id: 0 };

  if (groupByColumns) {
    if (groupByColumns.length === 1) {
      const path = columnPath(groupByColumns[0], mainAlias);
      group._id = `$${path}`;
      project[aliasFor(ast.columns, groupByColumns[0], path)] = '$_id';
    } else {
      group._id = {};
      for (const column of groupByColumns) {
        const path = columnPath(column, mainAlias);
        const key = path.replace(/\./g, '_');
        group._id[key] = `$${path}`;
        project[aliasFor(ast.columns, column, path)] = `$_id.${key}`;
      }
    }
  }

  for (const column of ast.columns) {
    if (column.expr.type !== 'aggr_func') {
      if (column.expr.type === 'column_ref' && groupByColumns?.some(g => columnPath(g, mainAlias) === columnPath(column.expr, mainAlias))) {
        continue; // grouped column, already projected from _id
      }

      throw new UnsupportedSqlError('SELECT column', `non-aggregated column "${columnNameFor(column.expr, mainAlias)}" with GROUP BY`);
    }

    const name = fieldName(column.as || columnNameFor(column.expr, mainAlias));
    if (name === '_id') throw new UnsupportedSqlError('alias "_id"', 'the group key owns _id');
    group[name] = accumulatorToMongo(column.expr, state, { mainAlias });
    project[name] = 1;
  }

  if (ast.having) {
    var havingMatch = condition(ast.having, state, {
      mainAlias,
      aggregateAlias(node) {
        // synthesize accumulators for bare aggregates in HAVING (COUNT(*) > 5)
        const existing = Object.keys(group).find(key =>
          key !== '_id' && JSON.stringify(group[key]) === JSON.stringify(accumulatorToMongo(node, state, { mainAlias })));
        if (existing) return existing;
        const name = `_having_${havingAccumulators.length}`;
        havingAccumulators.push(name);
        group[name] = accumulatorToMongo(node, state, { mainAlias });
        return name;
      }
    });
  }

  stages.push({ $group: group });
  if (havingMatch) stages.push({ $match: havingMatch });
  stages.push({ $project: project });
  return stages;
}

function distinctStages(ast, { mainAlias }) {
  const paths = ast.columns.map(column => {
    if (column.expr.type !== 'column_ref') throw new UnsupportedSqlError('DISTINCT', 'only plain columns can be DISTINCT');
    return columnPath(column.expr, mainAlias);
  });

  if (paths.length === 1) {
    return [
      { $group: { _id: `$${paths[0]}` } },
      { $project: { _id: 0, [paths[0]]: '$_id' } }
    ]
  }

  const id = {};
  const project = { _id: 0 };
  for (const path of paths) {
    const key = path.replace(/\./g, '_');
    id[key] = `$${path}`;
    project[path] = `$_id.${key}`;
  }

  return [ { $group: { _id: id } }, { $project: project } ];
}

function aliasFor(columns, groupNode, fallback) {
  const match = columns.find(column =>
    column.expr.type === 'column_ref' && column.expr.column === groupNode.column && column.as);
  return fieldName(match?.as || fallback);
}

function sortAndPagingStages(ast, state) {
  const paging = sortAndPaging(ast, state);
  return {
    sort: paging.sort && { $sort: paging.sort },
    skip: paging.skip !== undefined ? { $skip: paging.skip } : null,
    limit: paging.limit !== undefined ? { $limit: paging.limit } : null
  }
}

// ============================================================
// INSERT / UPDATE / DELETE
// ============================================================

function convertInsert(ast, state) {
  const collection = ast.table[0].table;
  if (!Array.isArray(ast.columns)) throw new UnsupportedSqlError('INSERT', 'a column list is required');
  const rows = ast.values?.values || ast.values;
  if (!Array.isArray(rows)) throw new UnsupportedSqlError('INSERT', 'only VALUES inserts are supported (not INSERT ... SELECT)');

  const documents = rows.map(row => {
    const document = {};
    row.value.forEach((node, index) => {
      if (node.type === 'default') return; // DEFAULT → field omitted
      document[fieldName(ast.columns[index])] = literal(node, state);
    });
    return document;
  });

  const result = { method: 'insertMany', collection, documents };
  if (ast.on_duplicate_update) result.upsert = true;
  return result;
}

function convertUpdate(ast, state) {
  const collection = ast.table[0].table;
  const update = {};
  for (const entry of ast.set) {
    fieldName(entry.column);
    const value = entry.value;
    if (value.type === 'binary_expr' && [ '+', '-' ].includes(value.operator)
      && value.left.type === 'column_ref' && value.left.column === entry.column
      && value.right.type === 'number') {
      update.$inc = update.$inc || {};
      update.$inc[entry.column] = value.operator === '+' ? value.right.value : -value.right.value;
      continue;
    }

    if (value.type === 'function' && functionName(value) === 'NOW') {
      update.$currentDate = update.$currentDate || {};
      update.$currentDate[entry.column] = true;
      continue;
    }

    update.$set = update.$set || {};
    update.$set[entry.column] = literal(value, state);
  }

  return {
    method: 'updateMany',
    collection,
    filter: ast.where ? condition(ast.where, state) : {},
    update
  }
}

function convertDelete(ast, state) {
  const collection = ast.from[0].table;
  const result = {
    method: 'deleteMany',
    collection,
    filter: ast.where ? condition(ast.where, state) : {}
  }

  if (ast.limit) {
    const limit = literal(ast.limit.value[0], state);
    if (limit !== 1) throw new UnsupportedSqlError('DELETE ... LIMIT n', 'mongo deletes support only LIMIT 1 (deleteOne)');
    result.method = 'deleteOne';
  }

  return result;
}

// ============================================================
// WHERE-tree → mongo filter
// ============================================================

const COMPARISONS = { '>': '$gt', '>=': '$gte', '<': '$lt', '<=': '$lte' }
const FLIPPED = { '>': '$lt', '>=': '$lte', '<': '$gt', '<=': '$gte' }

function condition(node, state, ctx = {}) {
  if (node.type === 'binary_expr') return binaryCondition(node, state, ctx);

  if (node.type === 'function') {
    const name = functionName(node);
    const fnArgs = node.args?.value || [];
    if (name === 'NOT') return negate(condition(fnArgs[0], state, ctx));
    if (name === 'REGEXP_LIKE') {
      const path = columnPath(fnArgs[0], ctx.mainAlias);
      const flags = fnArgs[2] ? literal(fnArgs[2], state) : '';
      const options = (/i/.test(flags) ? 'i' : '') + (/m/.test(flags) ? 'm' : '') + (/n/.test(flags) ? 's' : '');
      const filter = { $regex: literal(fnArgs[1], state) };
      if (options) filter.$options = options;
      return { [path]: filter };
    }

    if (name === 'JSON_CONTAINS_PATH') {
      const base = columnPath(fnArgs[0], ctx.mainAlias);
      const jsonPath = literal(fnArgs[2], state);
      return { [joinJsonPath(base, jsonPath)]: { $exists: true } };
    }

    throw new UnsupportedSqlError(`function ${name} in WHERE`);
  }

  throw new UnsupportedSqlError(`${node.type} in WHERE`);
}

function binaryCondition(node, state, ctx) {
  const { operator, left, right } = node;

  if (operator === 'AND') return mergeAnd(condition(left, state, ctx), condition(right, state, ctx));
  if (operator === 'OR') {
    const parts = [];
    for (const side of [ condition(left, state, ctx), condition(right, state, ctx) ]) {
      if (side.$or && Object.keys(side).length === 1) parts.push(...side.$or);
      else parts.push(side);
    }

    return { $or: parts };
  }

  if (operator === 'IS') return { [columnPath(left, ctx.mainAlias)]: null };
  if (operator === 'IS NOT') return { [columnPath(left, ctx.mainAlias)]: { $ne: null } };

  if (operator === 'IN' || operator === 'NOT IN') {
    const members = right.value.map(member => literal(member, state));
    return { [columnPath(left, ctx.mainAlias)]: { [operator === 'IN' ? '$in' : '$nin']: members } };
  }

  if (operator === 'BETWEEN' || operator === 'NOT BETWEEN') {
    const [ low, high ] = right.value.map(member => literal(member, state));
    const path = columnPath(left, ctx.mainAlias);
    if (operator === 'BETWEEN') return { [path]: { $gte: low, $lte: high } };
    return { $or: [ { [path]: { $lt: low } }, { [path]: { $gt: high } } ] };
  }

  if (/^(NOT )?LIKE( BINARY)?$/.test(operator)) {
    const path = columnPath(left, ctx.mainAlias);
    const caseInsensitive = !/BINARY/.test(operator);
    const filter = { $regex: likeToRegex(literal(right, state)) };
    if (caseInsensitive) filter.$options = 'i';
    return { [path]: /^NOT/.test(operator) ? { $not: filter } : filter };
  }

  if (operator === 'REGEXP' || operator === 'RLIKE') {
    return { [columnPath(left, ctx.mainAlias)]: { $regex: literal(right, state) } };
  }

  if (operator === '=' || operator === '<>' || operator === '!=' || operator in COMPARISONS) {
    return comparisonCondition(node, state, ctx);
  }

  throw new UnsupportedSqlError(`operator ${operator}`);
}

function comparisonCondition(node, state, ctx) {
  let { operator, left, right } = node;

  // HAVING aggregates: COUNT(*) > 5
  if (ctx.aggregateAlias && left.type === 'aggr_func') {
    const alias = ctx.aggregateAlias(left);
    left = { type: 'column_ref', table: null, column: alias };
  }

  // MOD(col, d) = r  and  JSON_LENGTH(col) = n
  if (left.type === 'function' && operator === '=') {
    const name = functionName(left);
    const fnArgs = left.args?.value || [];
    if (name === 'MOD' && fnArgs.length === 2) {
      return { [columnPath(fnArgs[0], ctx.mainAlias)]: { $mod: [ literal(fnArgs[1], state), literal(right, state) ] } };
    }

    if (name === 'JSON_LENGTH' && fnArgs.length === 1) {
      return { [columnPath(fnArgs[0], ctx.mainAlias)]: { $size: literal(right, state) } };
    }
  }

  let flipped = false;
  if (!isColumnish(left) && isColumnish(right)) {
    [ left, right ] = [ right, left ];
    flipped = true;
  }

  if (!isColumnish(left)) {
    // constant comparison (e.g. the 1 = 0 our empty-$in emits)
    return { $expr: { [operator === '=' ? '$eq' : '$ne']: [ literal(left, state), literal(right, state) ] } };
  }

  if (isColumnish(right)) {
    // column-to-column → $expr
    const mongoOp = operator === '=' ? '$eq' : (operator === '<>' || operator === '!=') ? '$ne' : COMPARISONS[operator];
    return { $expr: { [mongoOp]: [ `$${columnPath(left, ctx.mainAlias)}`, `$${columnPath(right, ctx.mainAlias)}` ] } };
  }

  const path = columnPath(left, ctx.mainAlias);
  const value = literal(right, state);
  if (operator === '=') return { [path]: value };
  if (operator === '<>' || operator === '!=') return { [path]: { $ne: value } };
  return { [path]: { [flipped ? FLIPPED[operator] : COMPARISONS[operator]]: value } };
}

function mergeAnd(left, right) {
  const merged = {};
  for (const part of [ left, right ]) {
    const parts = part.$and && Object.keys(part).length === 1 ? part.$and : [ part ];
    for (const sub of parts) {
      for (const key in sub) {
        if (!(key in merged)) {
          merged[key] = sub[key];
        } else if (isOperatorObject(merged[key]) && isOperatorObject(sub[key])
          && !Object.keys(sub[key]).some(op => op in merged[key])) {
          Object.assign(merged[key], sub[key]);
        } else {
          return { $and: [ left, right ] }; // conflicting keys — keep explicit
        }
      }
    }
  }

  return merged;
}

function negate(filter) {
  const keys = Object.keys(filter);
  if (keys.length === 1 && !keys[0].startsWith('$')) {
    const key = keys[0];
    const value = filter[key];
    if (isOperatorObject(value)) return { [key]: { $not: value } };
    return { [key]: { $ne: value } };
  }

  return { $nor: [ filter ] };
}

function isOperatorObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && !(value instanceof Date) && Object.keys(value).every(key => key.startsWith('$'));
}

// ============================================================
// leaves
// ============================================================

function isColumnish(node) {
  return node.type === 'column_ref' || isJsonAccess(node);
}

function isJsonAccess(node) {
  return node.type === 'binary_expr' && (node.operator === '->>' || node.operator === '->')
    && node.left?.type === 'column_ref'
    ;
}

// A name from the SQL text is about to become a key in a mongo query. Quoted
// identifiers can spell anything, and mongo reads a key that starts with `$`
// as an operator — a column called `$where` would turn the WHERE clause into
// server-side JavaScript, `$expr` into an arbitrary expression. Such names are
// refused rather than translated; so is `__proto__`, which is not a key at all
// when assigned to a plain object.
function fieldName(name) {
  if (typeof name !== 'string' || name === '') {
    throw new UnsupportedSqlError('identifier', 'expected a plain column name');
  }

  for (const segment of name.split('.')) {
    if (segment.startsWith('$')) {
      throw new UnsupportedSqlError(`identifier "${name}"`, 'names starting with $ are mongo operators, not fields');
    }

    if (segment === '__proto__') throw new UnsupportedSqlError(`identifier "${name}"`, 'not usable as a field name');
  }

  return name;
}

function columnPath(node, mainAlias) {
  if (node.type === 'column_ref') {
    if (node.table && node.table !== mainAlias) return fieldName(`${node.table}.${node.column}`);
    return fieldName(node.column);
  }

  if (isJsonAccess(node)) {
    const base = columnPath(node.left, mainAlias);
    return fieldName(joinJsonPath(base, node.right.value));
  }

  throw new UnsupportedSqlError(`${node.type} where a column was expected`);
}

// 'meta' + '$.a.b[0]' → 'meta.a.b.0'
function joinJsonPath(base, jsonPath) {
  if (typeof jsonPath !== 'string' || !jsonPath.startsWith('$')) {
    throw new UnsupportedSqlError('JSON path', `expected a '$.…' literal, got ${JSON.stringify(jsonPath)}`);
  }

  const rest = jsonPath
    .slice(1)
    .replace(/\[(\d+)\]/g, '.$1')
    .replace(/^\./, '')
    ;
  return rest ? `${base}.${rest}` : base;
}

function literal(node, state) {
  switch (node.type) {
    case 'number': return node.value;
    case 'bigint': return Number(node.value);
    case 'single_quote_string':
    case 'double_quote_string':
    case 'string': return node.value;
    case 'bool': return node.value;
    case 'null': return null;
    case 'origin':
      if (node.value !== '?') throw new UnsupportedSqlError(`origin value ${node.value}`);
      if (!state.values) throw new InvalidValueError('values', 'SQL contains ? placeholders — pass opts.values to bind them');
      if (state.index >= state.values.length) throw new InvalidValueError('values', 'not enough values for the ? placeholders');
      return boundValue(state.values[state.index++]);
    case 'unary_expr':
      if (node.operator === '-') return -literal(node.expr, state);
      throw new UnsupportedSqlError(`unary ${node.operator}`);
    case 'cast':
      return literal(node.expr, state); // CAST(? AS JSON) → the bound value
    case 'expr_list':
      return node.value.map(member => literal(member, state));
    default:
      throw new UnsupportedSqlError(`${node.type} literal`);
  }
}

// A bound value lands where a mongo query expects a value. An object carrying
// a $-key there is not a value but an operator ({ $ne: null } where a password
// was expected), so values taken from a caller are refused if they hold one.
function boundValue(value) {
  if (hasOperatorKey(value)) {
    throw new InvalidValueError('values', 'bound values cannot contain $-prefixed keys');
  }

  return value;
}

function hasOperatorKey(value) {
  if (value === null || typeof value !== 'object' || value instanceof Date) return false;
  if (Array.isArray(value)) return value.some(hasOperatorKey);
  return Object.keys(value).some(key => key.startsWith('$') || hasOperatorKey(value[key]));
}

function functionName(node) {
  return node.name?.name?.[0]?.value?.toUpperCase() || '';
}

// output-field name for an unaliased SELECT column
function columnNameFor(expr, mainAlias) {
  if (expr.type === 'column_ref' || isJsonAccess(expr)) return columnPath(expr, mainAlias);
  if (expr.type === 'aggr_func') {
    const arg = expr.args?.expr;
    const argName = !arg || arg.type === 'star' ? 'all'
      : arg.type === 'column_ref' ? arg.column
      : 'expr'
      ;
    return `${expr.name.toLowerCase()}_${argName}`;
  }

  throw new UnsupportedSqlError('SELECT column', 'expression columns require an AS alias');
}

// LIKE pattern → anchored regex source ('foo%' → '^foo.*$')
function likeToRegex(pattern) {
  let source = '^';
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === '\\' && i + 1 < pattern.length) {
      source += escapeRegexChar(pattern[++i]);
    } else if (char === '%') {
      source += '.*';
    } else if (char === '_') {
      source += '.';
    } else {
      source += escapeRegexChar(char);
    }
  }

  return source + '$';
}

function escapeRegexChar(char) {
  return /[.*+?()[\]{}|\\^$]/.test(char) ? `\\${char}` : char;
}

// ============================================================
// expression reverse-compilation (SELECT expr AS x → $project)
// ============================================================

const FUNCTION_MAP = {
  UPPER: '$toUpper', LOWER: '$toLower', CONCAT: '$concat', CHAR_LENGTH: '$strLenCP',
  ABS: '$abs', CEIL: '$ceil', CEILING: '$ceil', FLOOR: '$floor', ROUND: '$round',
  SQRT: '$sqrt', POW: '$pow', POWER: '$pow', EXP: '$exp', LN: '$ln', LOG10: '$log10',
  MOD: '$mod', COALESCE: '$ifNull', IFNULL: '$ifNull',
  YEAR: '$year', MONTH: '$month', DAY: '$dayOfMonth', DAYOFMONTH: '$dayOfMonth',
  HOUR: '$hour', MINUTE: '$minute', SECOND: '$second',
  DAYOFWEEK: '$dayOfWeek', DAYOFYEAR: '$dayOfYear', WEEK: '$week',
  JSON_LENGTH: '$size'
}

const BINARY_MAP = { '+': '$add', '-': '$subtract', '*': '$multiply', '/': '$divide' }

function exprToMongo(node, state, ctx) {
  if (isColumnish(node)) return `$${columnPath(node, ctx.mainAlias)}`;

  if (node.type === 'binary_expr' && node.operator in BINARY_MAP) {
    return { [BINARY_MAP[node.operator]]: [ exprToMongo(node.left, state, ctx), exprToMongo(node.right, state, ctx) ] };
  }

  if (node.type === 'binary_expr' && [ '=', '<>', '!=', '>', '>=', '<', '<=', 'AND', 'OR' ].includes(node.operator)) {
    return conditionAsExpr(node, state, ctx);
  }

  if (node.type === 'function') {
    const name = functionName(node);
    const fnArgs = (node.args?.value || []).map(arg => exprToMongo(arg, state, ctx));
    if (name === 'IF' && fnArgs.length === 3) return { $cond: { if: fnArgs[0], then: fnArgs[1], else: fnArgs[2] } };
    if (name === 'NOW') return '$$NOW';
    const mongoOp = FUNCTION_MAP[name];
    if (!mongoOp) throw new UnsupportedSqlError(`function ${name} in SELECT`);
    return { [mongoOp]: fnArgs.length === 1 ? fnArgs[0] : fnArgs };
  }

  if (node.type === 'case') {
    return caseToMongo(node, state, ctx);
  }

  try {
    const value = literal(node, state);
    return typeof value === 'number' || typeof value === 'boolean' ? { $literal: value } : value;
  } catch {
    throw new UnsupportedSqlError(`${node.type} in SELECT expression`);
  }
}

function caseToMongo(node, state, ctx) {
  const branches = [];
  let fallback;
  for (const arm of node.args) {
    if (arm.type === 'when') {
      branches.push({ case: conditionAsExpr(arm.cond, state, ctx), then: exprToMongo(arm.result, state, ctx) });
    } else if (arm.type === 'else') {
      fallback = exprToMongo(arm.result, state, ctx);
    }
  }

  const result = { $switch: { branches } };
  if (fallback !== undefined) result.$switch.default = fallback;
  return result;
}

// boolean SQL expr → aggregation-expression form (for CASE WHEN)
function conditionAsExpr(node, state, ctx) {
  if (node.type === 'binary_expr') {
    const mongoOp = { '=': '$eq', '<>': '$ne', '!=': '$ne', '>': '$gt', '>=': '$gte', '<': '$lt', '<=': '$lte', AND: '$and', OR: '$or' }[node.operator];
    if (mongoOp === '$and' || mongoOp === '$or') {
      return { [mongoOp]: [ conditionAsExpr(node.left, state, ctx), conditionAsExpr(node.right, state, ctx) ] };
    }

    if (mongoOp) return { [mongoOp]: [ exprToMongo(node.left, state, ctx), exprToMongo(node.right, state, ctx) ] };
  }

  throw new UnsupportedSqlError(`${node.operator || node.type} in CASE condition`);
}

function accumulatorToMongo(node, state, ctx) {
  const name = node.name.toUpperCase();
  const arg = node.args?.expr;

  if (name === 'COUNT') {
    if (!arg || arg.type === 'star') return { $sum: 1 };
    if (node.args.distinct) throw new UnsupportedSqlError('COUNT(DISTINCT …)');
    // COUNT(col) counts non-null values
    return { $sum: { $cond: [ { $ne: [ `$${columnPath(arg, ctx.mainAlias)}`, null ] }, 1, 0 ] } };
  }

  const map = { SUM: '$sum', AVG: '$avg', MIN: '$min', MAX: '$max', STDDEV_POP: '$stdDevPop', STDDEV_SAMP: '$stdDevSamp', ANY_VALUE: '$first', JSON_ARRAYAGG: '$push' }
  const mongoOp = map[name];
  if (!mongoOp) throw new UnsupportedSqlError(`aggregate function ${name}`);
  if (node.args?.distinct) throw new UnsupportedSqlError(`${name}(DISTINCT …)`);
  return { [mongoOp]: exprToMongo(arg, state, ctx) };
}

module.exports = { toMongo }
