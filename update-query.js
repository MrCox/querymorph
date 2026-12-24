const SqlWriter = require('./sql-writer.js');
const { getDialect } = require('./dialects');
const { getFilterParameters, getOptions } = require('./params.js');
const { compileFilter, isUnrestricted } = require('./filter.js');
const { compileUpdateSet } = require('./update.js');
const { InvalidValueError } = require('./errors.js');

/**
 * Mongo-style update request → UPDATE statement.
 * The update document comes from params.updates → options.updates → any
 * $-operators found directly on options ($set, $inc, …) — the shapes HTTP
 * PUT/PATCH handlers typically produce. Refuses an unfiltered UPDATE unless
 * opts.allowAll is set.
 * @returns {{ sql, values }}
 */
function createUpdateQuery(table, params = {}, opts = {}) {
  const dialect = getDialect(opts.dialect);
  const options = getOptions(params);
  const update = options.updates || collectOperators(params.options);
  if (!update) throw new InvalidValueError('updates', 'no update operations provided');

  const filter = getFilterParameters(params);
  const writer = new SqlWriter(dialect, { schema: opts.schema });

  // SET binds before WHERE so placeholder order matches SQL reading order
  const set = compileUpdateSet(writer, update);
  const where = compileFilter(writer, filter);
  if ((!where || isUnrestricted(filter)) && !opts.allowAll) {
    throw new InvalidValueError('filter', 'refusing to build an UPDATE whose filter restricts nothing — pass { allowAll: true } to update every row');
  }

  let sql = `UPDATE ${writer.ident(table)} SET ${set}`;
  if (where) sql += ` WHERE ${where}`;
  if (options.limit !== undefined) {
    if (options.limit < 0 || !Number.isSafeInteger(options.limit)) throw new InvalidValueError('limit', 'limit must be a non-negative integer');
    sql += ` LIMIT ${options.limit}`;
  }

  return writer.result(sql);
}

function collectOperators(options) {
  if (!options) return undefined;
  const update = {};
  let found = false;
  for (const key in options) {
    if (key.startsWith('$')) {
      update[key] = options[key];
      found = true;
    }
  }

  return found ? update : undefined;
}

module.exports = { createUpdateQuery }
