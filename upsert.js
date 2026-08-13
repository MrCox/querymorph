const SqlWriter = require('./sql-writer.js');
const { getDialect } = require('./dialects');
const { InvalidValueError } = require('./errors.js');
const { extractRecords, collectColumns } = require('./insert.js');

/**
 * Mongo-style upsert request → dialect-appropriate atomic upsert:
 *   mysql:    INSERT … ON DUPLICATE KEY UPDATE col = VALUES(col)
 *   postgres: INSERT … ON CONFLICT (keys) DO UPDATE SET col = EXCLUDED.col
 * (replaces the WIP's non-atomic delete + insert)
 *
 * Identity columns (what "the same record" means) come from params.columns →
 * params.options.columns → opts.schema.meta.primaryColumn. MySQL detects
 * conflicts via the table's own unique keys; identity columns are still
 * excluded from the UPDATE list so keys are never rewritten.
 * @returns {{ sql, values }}
 */
function createUpsertQuery(table, params = {}, opts = {}) {
  const dialect = getDialect(opts.dialect);
  const writer = new SqlWriter(dialect, { schema: opts.schema });
  const records = extractRecords(params);
  const columns = collectColumns(records, writer);

  let identity = params.columns ?? params.options?.columns;
  if (typeof identity === 'string') identity = [ identity ];
  if (!identity) {
    const primary = opts.schema?.meta?.primaryColumn;
    identity = primary ? [ primary ] : [];
  }

  const updatable = columns.filter(column => !identity.includes(column));
  if (updatable.length === 0) {
    throw new InvalidValueError('columns', 'every inserted column is an identity column — nothing to update on conflict');
  }

  const rows = records.map(record => {
    const cells = columns.map(column =>
      record[column] === undefined ? 'DEFAULT'
        : record[column] === null ? 'NULL'
        : writer.param(record[column])
    );
    return `(${cells.join(', ')})`;
  });

  const columnList = columns.map(column => writer.ident(column)).join(', ');
  let sql = `INSERT INTO ${writer.ident(table)} (${columnList}) VALUES ${rows.join(', ')}`;

  if (dialect.upsertStyle === 'on-duplicate-key') {
    // legacy VALUES(col) form: works on every MySQL version (the 8.0.19+
    // `AS alias` replacement is rejected by older servers and by the oracle parser)
    const updates = updatable.map(column => `${writer.ident(column)} = VALUES(${writer.ident(column)})`);
    sql += ` ON DUPLICATE KEY UPDATE ${updates.join(', ')}`;
  } else {
    if (identity.length === 0) {
      throw new InvalidValueError('columns', `${dialect.name} upserts require identity columns (params.columns or schema.meta.primaryColumn)`);
    }

    const conflictList = identity.map(column => writer.ident(column)).join(', ');
    const updates = updatable.map(column => `${writer.ident(column)} = EXCLUDED.${writer.ident(column)}`);
    sql += ` ON CONFLICT (${conflictList}) DO UPDATE SET ${updates.join(', ')}`;
  }

  return writer.result(sql);
}

module.exports = { createUpsertQuery }
