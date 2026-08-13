// MySQL dialect (the default). Targets MySQL 8 / mysql2 driver conventions:
// `?` positional placeholders, backtick identifiers, JSON access via ->/->>.

module.exports = {
  name: 'mysql',

  // grammar name passed to node-sql-parser
  parserName: 'mysql',

  placeholder() {
    return '?';
  },

  quoteIdent(name) {
    return '`' + String(name).replace(/`/g, '``') + '`';
  },

  // jsonPath is a validated '$.a.b[0]' string built by field-path.js —
  // never raw user input
  jsonExtract(columnSql, jsonPath, { unquote = true } = {}) {
    return `${columnSql}${unquote ? '->>' : '->'}'${jsonPath}'`;
  },

  jsonContainsPath(columnSql, jsonPathPlaceholder) {
    return `JSON_CONTAINS_PATH(${columnSql}, 'one', ${jsonPathPlaceholder})`;
  },

  regexpLike(subjectSql, patternSql, flagsSql) {
    return `REGEXP_LIKE(${subjectSql}, ${patternSql}, ${flagsSql})`;
  },

  limitClause(limitSql, offsetSql) {
    return offsetSql ? `LIMIT ${limitSql} OFFSET ${offsetSql}` : `LIMIT ${limitSql}`;
  },

  now() {
    return 'NOW()';
  },

  // INSERT ... ON DUPLICATE KEY UPDATE
  upsertStyle: 'on-duplicate-key',

  // used only by the optional inline/debug renderer, never on the execute path
  escapeString(value) {
    return "'" + String(value).replace(/\\/g, '\\\\').replace(/'/g, "''") + "'";
  }
}
