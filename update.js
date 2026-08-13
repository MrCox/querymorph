const { UnsupportedOperatorError, InvalidValueError } = require('./errors.js');
const { parseFieldPath } = require('./field-path.js');

// Mongo update document → SET clause. A document with no $-operators is
// treated as a full $set.
//
// Nested (dotted) paths compose JSON_SET/JSON_REMOVE per column, so
// { $set: { 'meta.a': 1, 'meta.b': 2 } } becomes ONE assignment:
//   `meta` = JSON_SET(COALESCE(`meta`, JSON_OBJECT()), '$.a', ?, '$.b', ?)

const UNSUPPORTED_UPDATE = {
  $rename: 'column renames cannot be expressed in an UPDATE statement',
  $pull: 'removing array members by predicate is not supported yet',
  $pullAll: 'removing array members is not supported yet',
  $addToSet: 'set-semantics appends are not supported yet — use $push',
  $pop: 'array pops are not supported yet',
  $bit: 'bitwise updates are not supported'
}

function compileUpdateSet(writer, update) {
  if (update === null || typeof update !== 'object' || Array.isArray(update)) {
    throw new InvalidValueError('updates', 'update must be a plain object');
  }

  if (!hasOperators(update)) update = { $set: update };

  // column → { direct: sql } | { json: expressionSql }
  const assignments = new Map();

  for (const operator in update) {
    const spec = update[operator];
    if (operator === '$setOnInsert') continue; // only meaningful on upsert paths

    const handler = updateOperators[operator];
    if (!handler) {
      throw new UnsupportedOperatorError(operator, null, UNSUPPORTED_UPDATE[operator] || 'not a recognized update operator');
    }

    if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) {
      throw new InvalidValueError(operator, `${operator} requires an object of field/value pairs`);
    }

    for (const path in spec) handler(writer, assignments, path, spec[path]);
  }

  if (assignments.size === 0) throw new InvalidValueError('updates', 'no update operations provided');

  const parts = [];
  for (const [ column, assignment ] of assignments) {
    parts.push(`${writer.ident(column)} = ${assignment.direct ?? assignment.json}`);
  }

  return parts.join(', ');
}

const updateOperators = {
  $set(writer, assignments, path, value) {
    const { column, jsonPath } = parseFieldPath(path, writer.schema);
    if (!jsonPath) return setDirect(assignments, column, path, value === null ? 'NULL' : writer.param(value));
    jsonAssign(writer, assignments, column, path, base =>
      `JSON_SET(${base}, '${jsonPath}', ${jsonValue(writer, value)})`);
  },

  $unset(writer, assignments, path) {
    const { column, jsonPath } = parseFieldPath(path, writer.schema);
    if (!jsonPath) return setDirect(assignments, column, path, 'NULL');
    jsonAssign(writer, assignments, column, path, base => `JSON_REMOVE(${base}, '${jsonPath}')`);
  },

  $inc: arithmetic('+', '$inc'),
  $mul: arithmetic('*', '$mul'),

  $min(writer, assignments, path, value) {
    const column = plainColumn(path, writer, '$min');
    const subject = writer.ident(column);
    setDirect(assignments, column, path,
      `IF(${subject} IS NULL OR ${subject} > ${writer.param(value)}, ${writer.param(value)}, ${subject})`);
  },

  $max(writer, assignments, path, value) {
    const column = plainColumn(path, writer, '$max');
    const subject = writer.ident(column);
    setDirect(assignments, column, path,
      `IF(${subject} IS NULL OR ${subject} < ${writer.param(value)}, ${writer.param(value)}, ${subject})`);
  },

  $currentDate(writer, assignments, path, value) {
    const valid = value === true || (value && typeof value === 'object' && [ 'date', 'timestamp' ].includes(value.$type));
    if (!valid) throw new InvalidValueError(path, '$currentDate accepts true or { $type: "date" | "timestamp" }');
    const column = plainColumn(path, writer, '$currentDate');
    setDirect(assignments, column, path, writer.dialect.now());
  },

  $push(writer, assignments, path, value) {
    const { column, jsonPath } = parseFieldPath(path, writer.schema);
    let members = [ value ];
    if (value && typeof value === 'object' && !Array.isArray(value) && '$each' in value) {
      const modifiers = Object.keys(value).filter(key => key !== '$each');
      if (modifiers.length > 0) {
        throw new UnsupportedOperatorError('$push', path, `modifiers ${modifiers.join(', ')} are not supported`);
      }

      if (!Array.isArray(value.$each)) throw new InvalidValueError(path, '$push.$each requires an array');
      members = value.$each;
    }

    if (members.length === 0) return;
    const target = jsonPath || '$';
    jsonAssign(writer, assignments, column, path, base => {
      const seeded = jsonPath ? base : `COALESCE(${base}, JSON_ARRAY())`;
      const pairs = members.map(member => `'${target}', ${jsonValue(writer, member)}`).join(', ');
      return `JSON_ARRAY_APPEND(${seeded}, ${pairs})`;
    }, { seedObject: Boolean(jsonPath) });
  }
}

function arithmetic(sqlOperator, name) {
  return function (writer, assignments, path, value) {
    if (typeof value !== 'number') throw new InvalidValueError(path, `${name} requires a number`);
    const column = plainColumn(path, writer, name);
    const identity = sqlOperator === '*' ? 1 : 0;
    setDirect(assignments, column, path,
      `COALESCE(${writer.ident(column)}, ${identity}) ${sqlOperator} ${writer.param(value)}`);
  }
}

function plainColumn(path, writer, operator) {
  const { column, jsonPath } = parseFieldPath(path, writer.schema);
  if (jsonPath) throw new UnsupportedOperatorError(operator, path, 'nested (dotted) paths are not supported for this operator');
  return column;
}

function setDirect(assignments, column, path, sql) {
  if (assignments.has(column)) {
    throw new InvalidValueError(path, `conflicting updates for column "${column}"`);
  }

  assignments.set(column, { direct: sql });
}

// Compose JSON mutations on the same column into one nested expression
function jsonAssign(writer, assignments, column, path, wrap, { seedObject = true } = {}) {
  const existing = assignments.get(column);
  if (existing?.direct) throw new InvalidValueError(path, `conflicting updates for column "${column}"`);

  const base = existing?.json
    || (seedObject ? `COALESCE(${writer.ident(column)}, JSON_OBJECT())` : writer.ident(column))
    ;

  assignments.set(column, { json: wrap(base) });
}

// value → SQL expression valid where JSON functions expect a JSON value
function jsonValue(writer, value) {
  if (value === null) return `CAST('null' AS JSON)`;
  if (typeof value === 'object' && !(value instanceof Date)) {
    return `CAST(${writer.param(JSON.stringify(value))} AS JSON)`;
  }

  return writer.param(value);
}

function hasOperators(update) {
  for (const key in update) {
    if (key.startsWith('$')) return true;
  }

  return false;
}

module.exports = { compileUpdateSet, hasOperators }
