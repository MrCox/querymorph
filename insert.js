const SqlWriter = require('./sql-writer.js');
const { getDialect } = require('./dialects');
const { InvalidValueError } = require('./errors.js');
const { parseFieldPath } = require('./field-path.js');

/**
 * Mongo-style insert request → INSERT statement (single or bulk).
 * Records come from params.values → params.options.values → params itself
 * (object or array of objects). Bulk rows with heterogeneous keys insert
 * DEFAULT for their missing columns.
 * @returns {{ sql, values }}
 */
function createInsertQuery(table, params = {}, opts = {}) {
  const dialect = getDialect(opts.dialect);
  const writer = new SqlWriter(dialect, { schema: opts.schema });
  const records = extractRecords(params);
  const columns = collectColumns(records, writer);

  const rows = records.map(record => {
    const cells = columns.map(column =>
      record[column] === undefined ? 'DEFAULT'
        : record[column] === null ? 'NULL'
        : writer.param(record[column])
    );
    return `(${cells.join(', ')})`;
  });

  const columnList = columns.map(column => writer.ident(column)).join(', ');
  const sql = `INSERT INTO ${writer.ident(table)} (${columnList}) VALUES ${rows.join(', ')}`;
  return writer.result(sql);
}

function extractRecords(params) {
  let values;
  if (Array.isArray(params)) {
    values = params;
  } else {
    values = params.values ?? params.options?.values;
    if (values === undefined) {
      const { options, ...record } = params;
      values = record;
    }
  }

  const records = Array.isArray(values) ? values : [ values ];
  if (records.length === 0) throw new InvalidValueError('values', 'no records to insert');
  for (const record of records) {
    if (record === null || typeof record !== 'object' || Array.isArray(record)) {
      throw new InvalidValueError('values', 'each record must be a plain object');
    }

    if (Object.keys(record).length === 0) throw new InvalidValueError('values', 'records cannot be empty objects');
  }

  return records;
}

// union of keys across records, validated as plain column identifiers
function collectColumns(records, writer) {
  const columns = [];
  for (const record of records) {
    for (const key in record) {
      if (!columns.includes(key)) {
        const { jsonPath } = parseFieldPath(key, writer.schema);
        if (jsonPath) throw new InvalidValueError('values', `record keys must be plain column names, got "${key}"`);
        columns.push(key);
      }
    }
  }

  return columns;
}

module.exports = { createInsertQuery, extractRecords, collectColumns }
