const { operators, UNSUPPORTED } = require('./operators.js');
const { UnsupportedOperatorError, InvalidValueError, InvalidPathError } = require('./errors.js');
const { parseFieldPath, jsonPathFrom } = require('./field-path.js');

// Mongo filter object → WHERE fragment (without the WHERE keyword).
// Returns '' for an empty filter. Formatting rules are deterministic so tests
// can assert exact SQL: root conditions join with AND unparenthesized; every
// element of a $and/$or/$nor list is wrapped in parentheses.

// `overrides` optionally supplies { resolve, exists } so callers (the
// aggregation compiler) can resolve paths against stage output aliases
function compileFilter(writer, filter, overrides) {
  const ctx = overrides ? makeContext(writer, overrides) : makeRootContext(writer);
  return ctx.compileFilterObject(filter || {}, { root: true });
}

// null prototype: `key in LOGICAL` must not match a field named `constructor`
const LOGICAL = Object.assign(Object.create(null), { $and: ' AND ', $or: ' OR ', $nor: ' OR ' });

function makeContext(writer, { resolve, exists }) {
  const ctx = {
    writer,
    resolve,
    exists,

    compileFilterObject(filter, { root = false } = {}) {
      if (filter === null || typeof filter !== 'object' || Array.isArray(filter)) {
        throw new InvalidValueError(null, 'filters must be plain objects');
      }

      const parts = [];
      for (const key in filter) {
        const part = ctx.compileEntry(key, filter[key]);
        if (part) parts.push(part);
      }

      if (parts.length === 0) return root ? '' : '1 = 1';
      return parts.join(' AND ');
    },

    compileEntry(key, value) {
      if (key in LOGICAL) {
        if (!Array.isArray(value) || value.length === 0) {
          throw new InvalidValueError(key, `${key} requires a non-empty array`);
        }

        const parts = value.map(sub => `(${ctx.compileFilterObject(sub)})`);
        const joined = parts.join(LOGICAL[key]);
        if (key === '$nor') return `NOT (${joined})`;
        return parts.length === 1 ? parts[0] : `(${joined})`;
      }

      if (key === '$expr') {
        return require('./expression.js').compileBooleanExpression(ctx, value);
      }

      if (key.startsWith('$')) {
        throw new UnsupportedOperatorError(key, null, UNSUPPORTED[key]);
      }

      // field entry
      if (value instanceof RegExp) return ctx.compileFieldCondition(key, { $regex: value });
      if (isOperatorObject(key, value)) return ctx.compileFieldCondition(key, value);
      return operators.$eq(ctx, key, value);
    },

    compileFieldCondition(path, condition) {
      const parts = [];
      for (const key in condition) {
        if (!key.startsWith('$')) {
          throw new InvalidValueError(path, `cannot mix operators and plain fields in ${JSON.stringify(Object.keys(condition))}`);
        }

        const handler = operators[key];
        if (!handler) throw new UnsupportedOperatorError(key, path, UNSUPPORTED[key]);

        const part = handler(ctx, path, condition[key], condition);
        if (part) parts.push(part);
      }

      if (parts.length === 0) return '1 = 1';
      return parts.join(' AND ');
    },

    elemMatchContext(alias) {
      return makeElemMatchContext(writer, alias);
    }
  }

  return ctx;
}

function makeRootContext(writer) {
  return makeContext(writer, {
    resolve(path, options) {
      return writer.field(path, options);
    },

    exists(path, wanted) {
      const { column, jsonPath } = parseFieldPath(path, writer.schema);
      const columnSql = writer.ident(column);
      if (!jsonPath) return `${columnSql} IS ${wanted ? 'NOT ' : ''}NULL`;

      const check = writer.dialect.jsonContainsPath(columnSql, writer.param(jsonPath));
      return wanted ? check : `NOT ${check}`;
    }
  });
}

// Inside $elemMatch: paths resolve against the current JSON array item
function makeElemMatchContext(writer, alias) {
  const item = `${alias}.item`;

  return makeContext(writer, {
    resolve(path, { unquote = true } = {}) {
      if (path === null) return unquote ? `JSON_UNQUOTE(${item})` : item;
      const jsonPath = jsonPathFrom(path);
      const extracted = `JSON_EXTRACT(${item}, '${jsonPath}')`;
      return unquote ? `JSON_UNQUOTE(${extracted})` : extracted;
    },

    exists(path, wanted) {
      if (path === null) throw new InvalidPathError('$exists', 'cannot be applied to the array item itself');
      const check = `JSON_CONTAINS_PATH(${item}, 'one', ${writer.param(jsonPathFrom(path))})`;
      return wanted ? check : `NOT ${check}`;
    }
  });
}

// mongo rule: an object value whose first key starts with $ is an operator
// object; mixing $-keys and plain keys is an error surfaced downstream
function isOperatorObject(path, value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || value instanceof Date) return false;
  const keys = Object.keys(value);
  return keys.length > 0 && keys.some(key => key.startsWith('$'));
}

// ============================================================
// reach: does a (valid) filter restrict anything?
// ============================================================
// The UPDATE/DELETE guards refuse a statement that would touch every row.
// An empty WHERE is the obvious case, but `{ a: { $nin: [] } }`,
// `{ $and: [ {} ] }` and `{ a: { $comment: 'x' } }` compile to `1 = 1` — a
// WHERE clause that is present and restricts nothing. This classifies a
// filter by structure alone:
//   'all'   — provably matches every row
//   'none'  — provably matches no row
//   'const' — a row-independent $expr (true or false for every row at once)
//   'some'  — depends on the row
// It is not a theorem prover: `{ a: { $regex: '' } }` or
// `{ $or: [ { a: null }, { a: { $ne: null } } ] }` still read as 'some'.
function filterReach(filter) {
  if (filter === null || typeof filter !== 'object' || Array.isArray(filter)) return 'all';
  return allOf(Object.keys(filter).map(key => entryReach(key, filter[key])));
}

function entryReach(key, value) {
  if (key === '$and') return allOf(value.map(filterReach));
  if (key === '$or') return anyOf(value.map(filterReach));
  if (key === '$nor') return invert(anyOf(value.map(filterReach)));
  if (key === '$expr') return referencesField(value) ? 'some' : 'const';
  if (value instanceof RegExp || !isOperatorObject(key, value)) return 'some';
  return conditionReach(value);
}

function conditionReach(condition) {
  return allOf(Object.keys(condition).map(operator => {
    const value = condition[operator];
    if (operator === '$comment' || operator === '$options') return 'all';
    if (operator === '$nin') return value.length === 0 ? 'all' : 'some';
    if (operator === '$in' || operator === '$all') return value.length === 0 ? 'none' : 'some';
    if (operator === '$not' && value && typeof value === 'object' && !(value instanceof RegExp)) {
      // (NOT (inner) OR field IS NULL): everything when inner matches nothing
      return conditionReach(value) === 'none' ? 'all' : 'some';
    }

    return 'some';
  }));
}

function allOf(reaches) {
  if (reaches.includes('none')) return 'none';
  if (reaches.includes('some')) return 'some';
  return reaches.includes('const') ? 'const' : 'all';
}

function anyOf(reaches) {
  if (reaches.includes('all')) return 'all';
  if (reaches.includes('const')) return 'const';
  return reaches.includes('some') ? 'some' : 'none';
}

function invert(reach) {
  return reach === 'all' ? 'none' : reach === 'none' ? 'all' : reach;
}

// any "$field" string outside a $literal
function referencesField(expr) {
  if (typeof expr === 'string') return expr.startsWith('$');
  if (expr === null || typeof expr !== 'object' || expr instanceof Date) return false;
  if (Array.isArray(expr)) return expr.some(referencesField);
  return Object.keys(expr).some(key => key !== '$literal' && referencesField(expr[key]));
}

// true when the filter would let an UPDATE/DELETE touch every row
function isUnrestricted(filter) {
  const reach = filterReach(filter || {});
  return reach === 'all' || reach === 'const';
}

module.exports = { compileFilter, filterReach, isUnrestricted }
