const SqlWriter = require('./sql-writer.js');
const { getDialect } = require('./dialects');
const { getFilterParameters, getOptions } = require('./params.js');
const { compileFilter, isUnrestricted } = require('./filter.js');
const { InvalidValueError } = require('./errors.js');

/**
 * Mongo-style delete request → DELETE statement.
 * Refuses to build an unfiltered DELETE unless opts.allowAll is set.
 * @returns {{ sql, values }}
 */
function createDeleteQuery(table, params = {}, opts = {}) {
  const dialect = getDialect(opts.dialect);
  const filter = getFilterParameters(params);
  const options = getOptions(params);

  const writer = new SqlWriter(dialect, { schema: opts.schema });
  const where = compileFilter(writer, filter);
  if ((!where || isUnrestricted(filter)) && !opts.allowAll) {
    throw new InvalidValueError('filter', 'refusing to build a DELETE whose filter restricts nothing — pass { allowAll: true } to delete every row');
  }

  let sql = `DELETE FROM ${writer.ident(table)}`;
  if (where) sql += ` WHERE ${where}`;
  if (options.limit !== undefined) {
    if (options.limit < 0 || !Number.isSafeInteger(options.limit)) throw new InvalidValueError('limit', 'limit must be a non-negative integer');
    sql += ` LIMIT ${options.limit}`;
  }

  return writer.result(sql);
}

module.exports = { createDeleteQuery }
