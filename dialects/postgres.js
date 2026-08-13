// EXPERIMENTAL Postgres dialect. Proves the dialect seam; the supported
// subset is exercised by a handful of tests, not the full corpus.

module.exports = {
  name: 'postgres',

  parserName: 'postgresql',

  placeholder(index) {
    return `$${index}`;
  },

  quoteIdent(name) {
    return '"' + String(name).replace(/"/g, '""') + '"';
  },

  // '$.a.b[0]' (validated, never raw user input) → jsonb path text extraction
  jsonExtract(columnSql, jsonPath, { unquote = true } = {}) {
    const segments = jsonPath
      .slice(2)                       // drop '$.'
      .split(/\.|\[|\]\.?/)
      .filter(s => s !== '')
      ;
    const textPath = '{' + segments.join(',') + '}';
    return `${columnSql}${unquote ? '#>>' : '#>'}'${textPath}'`;
  },

  jsonContainsPath(columnSql, jsonPathPlaceholder) {
    return `jsonb_path_exists(${columnSql}, ${jsonPathPlaceholder}::jsonpath)`;
  },

  regexpLike(subjectSql, patternSql, flagsSql) {
    // flags folded into the pattern by the caller when a placeholder isn't usable;
    // postgres has no three-argument regexp predicate
    return `${subjectSql} ~ ${patternSql}${flagsSql ? ` /* flags ${flagsSql} */` : ''}`;
  },

  limitClause(limitSql, offsetSql) {
    return offsetSql ? `LIMIT ${limitSql} OFFSET ${offsetSql}` : `LIMIT ${limitSql}`;
  },

  now() {
    return 'NOW()';
  },

  // INSERT ... ON CONFLICT (pk) DO UPDATE SET ...
  upsertStyle: 'on-conflict',

  escapeString(value) {
    return "'" + String(value).replace(/'/g, "''") + "'";
  }
}
