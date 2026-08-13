const { InvalidPathError } = require('./errors.js');

// Mongo dotted paths → { column, jsonPath }. The first segment is the SQL
// column; remaining segments become a MySQL JSON path ('$.a[0].b'). Segments
// are strictly validated because JSON paths are embedded in the SQL text
// (identifiers can't be parameterized).

const IDENT_SEGMENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const INDEX_SEGMENT = /^\d+$/;

/**
 * @param {string} path - mongo field path, e.g. "applicant.address.city" or "items.0.sku"
 * @param {Object} [schema] - optional table schema { meta, columns: { col: { type } } }
 * @returns {{ column: string, jsonPath: string|null, columnType: string|null }}
 */
function parseFieldPath(path, schema) {
  if (typeof path !== 'string' || path === '') {
    throw new InvalidPathError(String(path), 'field paths must be non-empty strings');
  }

  const segments = path.split('.');
  const column = segments[0];
  if (!IDENT_SEGMENT.test(column)) {
    throw new InvalidPathError(path, 'column names may only contain letters, digits, _ and $, and must not start with a digit');
  }

  let columnType = null;
  if (schema?.columns) {
    const columnSchema = schema.columns[column];
    if (!columnSchema) throw new InvalidPathError(path, `unknown column "${column}"`);
    columnType = columnSchema.type || null;
  }

  let jsonPath = null;
  if (segments.length > 1) {
    jsonPath = '$';
    for (let i = 1; i < segments.length; i++) {
      const segment = segments[i];
      if (INDEX_SEGMENT.test(segment)) jsonPath += `[${segment}]`;
      else if (IDENT_SEGMENT.test(segment)) jsonPath += `.${segment}`;
      else throw new InvalidPathError(path, `invalid path segment "${segment}"`);
    }

    if (columnType && !isJsonType(columnType)) {
      throw new InvalidPathError(path, `column "${column}" has type "${columnType}", not json — nested paths require a json column`);
    }
  }

  return { column, jsonPath, columnType };
}

function isJsonType(type) {
  return /json/i.test(type);
}

// Full path → JSON path with NO column consumption ('a.b.0' → '$.a.b[0]').
// Used inside $elemMatch where the subject is already a JSON item.
function jsonPathFrom(path) {
  if (typeof path !== 'string' || path === '') {
    throw new InvalidPathError(String(path), 'field paths must be non-empty strings');
  }

  let jsonPath = '$';
  for (const segment of path.split('.')) {
    if (INDEX_SEGMENT.test(segment)) jsonPath += `[${segment}]`;
    else if (IDENT_SEGMENT.test(segment)) jsonPath += `.${segment}`;
    else throw new InvalidPathError(path, `invalid path segment "${segment}"`);
  }

  return jsonPath;
}

module.exports = { parseFieldPath, isJsonType, jsonPathFrom }
