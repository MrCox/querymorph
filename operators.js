const { UnsupportedOperatorError, InvalidValueError } = require('./errors.js');

// Query-operator table: $op → handler(ctx, path, value, condition).
// `ctx` is built by filter.js and provides:
//   ctx.writer                      — the SqlWriter (param binding)
//   ctx.resolve(path, { unquote }) — subject SQL for a field path
//   ctx.exists(path, wanted)       — context-specific $exists SQL
//   ctx.compileFieldCondition(path, condObj) — recursion for $not/$elemMatch
//   ctx.elemMatchContext(alias)    — child ctx whose paths resolve inside a JSON item
//
// Null-semantics note: mongo's $ne/$nin/$not match documents where the field
// is null OR missing; plain SQL comparisons silently drop NULL rows. Handlers
// here add `OR ... IS NULL` to stay faithful to mongo semantics.

const UNSUPPORTED = {
  $where: 'server-side JavaScript has no SQL equivalent',
  $text: 'use $regex, or a dedicated FULLTEXT query',
  $geoWithin: 'geo operators are not supported',
  $geoIntersects: 'geo operators are not supported',
  $near: 'geo operators are not supported',
  $nearSphere: 'geo operators are not supported',
  $bitsAllClear: 'bitwise query operators are not supported',
  $bitsAllSet: 'bitwise query operators are not supported',
  $bitsAnyClear: 'bitwise query operators are not supported',
  $bitsAnySet: 'bitwise query operators are not supported',
  $jsonSchema: 'schema validation is not supported',
  $sampleRate: 'random sampling is not supported',
  $natural: 'natural order hints are not supported'
}

const operators = {
  $eq(ctx, path, value) {
    return compileEquality(ctx, path, value);
  },

  $ne(ctx, path, value) {
    const subject = ctx.resolve(path);
    if (value === null) return `${subject} IS NOT NULL`;
    if (typeof value === 'object' && !(value instanceof Date)) {
      // whole-array / whole-object inequality compares as JSON (mirrors $eq)
      const container = ctx.resolve(path, { unquote: false });
      return `(${container} <> CAST(${ctx.writer.param(JSON.stringify(value))} AS JSON) OR ${container} IS NULL)`;
    }

    return `(${subject} <> ${ctx.writer.param(value)} OR ${subject} IS NULL)`;
  },

  $gt: comparison('>'),
  $gte: comparison('>='),
  $lt: comparison('<'),
  $lte: comparison('<='),

  $in(ctx, path, value) {
    if (!Array.isArray(value)) throw new InvalidValueError(path, '$in requires an array');
    if (value.some(member => member instanceof RegExp)) {
      throw new UnsupportedOperatorError('$in', path, 'regular-expression members are not supported; use $or with $regex');
    }

    const subject = ctx.resolve(path);
    if (value.length === 0) return '1 = 0';

    const hasNull = value.includes(null);
    const members = value.filter(member => member !== null);
    if (members.length === 0) return `${subject} IS NULL`;

    const list = `${subject} IN (${ctx.writer.params(members)})`;
    return hasNull ? `(${list} OR ${subject} IS NULL)` : list;
  },

  $nin(ctx, path, value) {
    if (!Array.isArray(value)) throw new InvalidValueError(path, '$nin requires an array');
    const subject = ctx.resolve(path);
    if (value.length === 0) return '1 = 1';

    const hasNull = value.includes(null);
    const members = value.filter(member => member !== null);
    if (members.length === 0) return `${subject} IS NOT NULL`;

    const list = `${subject} NOT IN (${ctx.writer.params(members)})`;
    return hasNull
      ? `(${list} AND ${subject} IS NOT NULL)`
      : `(${list} OR ${subject} IS NULL)`
      ;
  },

  $exists(ctx, path, value) {
    return ctx.exists(path, Boolean(value));
  },

  $regex(ctx, path, value, condition) {
    let pattern = value;
    let options = condition?.$options || '';
    if (value instanceof RegExp) {
      pattern = value.source;
      options = condition?.$options || value.flags;
    }

    if (typeof pattern !== 'string') throw new InvalidValueError(path, '$regex requires a string or RegExp');
    if (/x/.test(options)) throw new UnsupportedOperatorError('$regex', path, 'the "x" (extended) option is not supported');

    const subject = ctx.resolve(path);
    const like = analyzeLiteralPattern(pattern);
    if (like) {
      // literal patterns compile to LIKE; mongo regex is case-sensitive by
      // default, which LIKE (under *_ci collations) is not — hence BINARY
      const operator = /i/.test(options) ? 'LIKE' : 'LIKE BINARY';
      return `${subject} ${operator} ${ctx.writer.param(like)}`;
    }

    const flags = (/i/.test(options) ? 'i' : 'c')
      + (/m/.test(options) ? 'm' : '')
      + (/s/.test(options) ? 'n' : '')
      ;

    return ctx.writer.dialect.regexpLike(subject, ctx.writer.param(pattern), ctx.writer.param(flags));
  },

  // handled alongside $regex; standalone $options is meaningless
  $options(ctx, path, value, condition) {
    if (condition?.$regex === undefined) {
      throw new InvalidValueError(path, '$options requires an accompanying $regex');
    }

    return null;
  },

  $mod(ctx, path, value) {
    if (!Array.isArray(value) || value.length !== 2 || value.some(n => typeof n !== 'number')) {
      throw new InvalidValueError(path, '$mod requires [ divisor, remainder ] numbers');
    }

    const subject = ctx.resolve(path);
    return `MOD(${subject}, ${ctx.writer.param(value[0])}) = ${ctx.writer.param(value[1])}`;
  },

  $size(ctx, path, value) {
    if (!Number.isInteger(value)) throw new InvalidValueError(path, '$size requires an integer');
    const subject = ctx.resolve(path, { unquote: false });
    return `JSON_LENGTH(${subject}) = ${ctx.writer.param(value)}`;
  },

  $all(ctx, path, value) {
    if (!Array.isArray(value)) throw new InvalidValueError(path, '$all requires an array');
    if (value.length === 0) return '1 = 0'; // mongo: empty $all matches nothing

    const subject = ctx.resolve(path, { unquote: false });
    const parts = value.map(member =>
      `JSON_CONTAINS(${subject}, ${ctx.writer.param(JSON.stringify(member))}, '$')`
    );

    return parts.length === 1 ? parts[0] : `(${parts.join(' AND ')})`;
  },

  $elemMatch(ctx, path, value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new InvalidValueError(path, '$elemMatch requires an object');
    }

    const source = ctx.resolve(path, { unquote: false });
    const alias = ctx.writer.nextAlias();
    const child = ctx.elemMatchContext(alias);

    const keys = Object.keys(value);
    const allOperators = keys.length > 0 && keys.every(key => key.startsWith('$'));
    const inner = allOperators
      ? child.compileFieldCondition(null, value)          // conditions on the item itself
      : child.compileFilterObject(value)                  // conditions on the item's fields
      ;

    return `EXISTS (SELECT 1 FROM JSON_TABLE(${source}, '$[*]' COLUMNS (item JSON PATH '$')) AS ${alias} WHERE ${inner})`;
  },

  $type(ctx, path, value) {
    const wanted = jsonTypesFor(path, value);
    const subject = ctx.resolve(path, { unquote: false });
    return wanted.length === 1
      ? `JSON_TYPE(${subject}) = ${ctx.writer.param(wanted[0])}`
      : `JSON_TYPE(${subject}) IN (${ctx.writer.params(wanted)})`
      ;
  },

  $not(ctx, path, value) {
    let condition = value;
    if (value instanceof RegExp) condition = { $regex: value };
    if (condition === null || typeof condition !== 'object' || Array.isArray(condition)) {
      throw new InvalidValueError(path, '$not requires an operator object or regular expression');
    }

    const inner = ctx.compileFieldCondition(path, condition);
    const subject = ctx.resolve(path);
    return `(NOT (${inner}) OR ${subject} IS NULL)`;
  },

  // metadata only — contributes no condition
  $comment() {
    return null;
  }
}

function comparison(sqlOperator) {
  const name = { '>': '$gt', '>=': '$gte', '<': '$lt', '<=': '$lte' }[sqlOperator];
  return function (ctx, path, value) {
    assertScalar(path, name, value);
    return `${ctx.resolve(path)} ${sqlOperator} ${ctx.writer.param(value)}`;
  }
}

function compileEquality(ctx, path, value) {
  const subject = ctx.resolve(path);
  if (value === null) return `${subject} IS NULL`;
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    // whole-array / whole-object equality compares as JSON
    const container = ctx.resolve(path, { unquote: false });
    return `${container} = CAST(${ctx.writer.param(JSON.stringify(value))} AS JSON)`;
  }

  return `${subject} = ${ctx.writer.param(value)}`;
}

function assertScalar(path, operator, value) {
  const isScalar = value === null
    || typeof value === 'string'
    || typeof value === 'number'
    || typeof value === 'boolean'
    || value instanceof Date
    ;
  if (!isScalar) throw new InvalidValueError(path, `${operator} requires a scalar value`);
}

// $regex patterns that are really literal prefix/suffix/substring matches
// compile to LIKE. Returns the LIKE pattern, or null when true regex is needed.
function analyzeLiteralPattern(pattern) {
  const anchoredStart = pattern.startsWith('^');
  const anchoredEnd = pattern.endsWith('$') && !pattern.endsWith('\\$');
  let body = pattern.slice(anchoredStart ? 1 : 0, anchoredEnd ? -1 : undefined);

  // any remaining regex metacharacter disqualifies the shortcut
  if (/[.*+?()[\]{}|\\^$]/.test(body)) return null;

  body = body.replace(/([%_])/g, '\\$1');
  if (!anchoredStart) body = '%' + body;
  if (!anchoredEnd) body = body + '%';
  return body;
}

const JSON_TYPE_MAP = {
  __proto__: null,
  string: [ 'STRING' ],
  double: [ 'DOUBLE' ],
  int: [ 'INTEGER' ],
  long: [ 'INTEGER', 'UNSIGNED INTEGER' ],
  decimal: [ 'DECIMAL', 'DOUBLE' ],
  number: [ 'INTEGER', 'UNSIGNED INTEGER', 'DOUBLE', 'DECIMAL' ],
  bool: [ 'BOOLEAN' ],
  array: [ 'ARRAY' ],
  object: [ 'OBJECT' ],
  null: [ 'NULL' ]
}

function jsonTypesFor(path, value) {
  const names = Array.isArray(value) ? value : [ value ];
  const resolved = [];
  for (const name of names) {
    const mapped = JSON_TYPE_MAP[name];
    if (!mapped) {
      throw new UnsupportedOperatorError('$type', path, `type "${name}" has no JSON_TYPE equivalent (supported: ${Object.keys(JSON_TYPE_MAP).join(', ')})`);
    }

    for (const jsonType of mapped) {
      if (!resolved.includes(jsonType)) resolved.push(jsonType);
    }
  }

  return resolved;
}

module.exports = { operators, UNSUPPORTED, analyzeLiteralPattern }
