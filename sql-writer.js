const { parseFieldPath } = require('./field-path.js');
const { InvalidValueError } = require('./errors.js');

// The single place where values and identifiers enter SQL text. Values only
// ever become placeholders; identifiers and JSON paths pass strict validation
// in field-path.js / the dialect's quoteIdent.

module.exports = class SqlWriter {
  constructor(dialect, { schema } = {}) {
    this.dialect = dialect;
    this.schema = schema;
    this.values = [];
    this.aliasSeq = 0;
  }

  // unique table alias for derived tables (JSON_TABLE etc.)
  nextAlias() {
    return `jt${++this.aliasSeq}`;
  }

  // Bind a value, returning its placeholder text
  param(value) {
    if (value === undefined) throw new InvalidValueError(null, 'undefined cannot be bound as a SQL parameter');
    if (value instanceof RegExp) throw new InvalidValueError(null, 'RegExp values must go through $regex handling');
    if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
      // objects/arrays bind as JSON text (mysql2 would otherwise mangle them)
      value = JSON.stringify(value);
    }

    this.values.push(value);
    return this.dialect.placeholder(this.values.length);
  }

  params(values) {
    return values.map(value => this.param(value)).join(', ');
  }

  ident(name) {
    return this.dialect.quoteIdent(name);
  }

  // Mongo field path → SQL reference. unquote=false keeps JSON type (for
  // JSON_LENGTH/JSON_CONTAINS); unquote=true extracts text for comparisons.
  field(path, { unquote = true } = {}) {
    const { column, jsonPath } = parseFieldPath(path, this.schema);
    const columnSql = this.ident(column);
    if (!jsonPath) return columnSql;
    return this.dialect.jsonExtract(columnSql, jsonPath, { unquote });
  }

  // Parsed-path variant when the caller already has { column, jsonPath }
  fieldFromParts(column, jsonPath, { unquote = true } = {}) {
    const columnSql = this.ident(column);
    if (!jsonPath) return columnSql;
    return this.dialect.jsonExtract(columnSql, jsonPath, { unquote });
  }

  result(sql) {
    return { sql, values: this.values };
  }
}
