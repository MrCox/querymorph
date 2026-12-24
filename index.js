const driver = require('./driver.js');
const { createFindQuery } = require('./find.js');
const { createDeleteQuery } = require('./delete-query.js');
const { createUpdateQuery } = require('./update-query.js');
const { createInsertQuery } = require('./insert.js');
const { createUpsertQuery } = require('./upsert.js');
const { getFilterParameters, getOptions } = require('./params.js');
const { compileFilter } = require('./filter.js');
const { compileUpdateSet } = require('./update.js');
const { dialects, getDialect } = require('./dialects');
const errors = require('./errors.js');
const SqlWriter = require('./sql-writer.js');

// Bidirectional mongo-query ↔ SQL converter. Accepts a mongo-style
// request superset (mongo filter + options) and emits parameterized SQL
// ({ sql, values }, `?` placeholders, MySQL dialect by default).

// convenience router over the per-type builders
function toSql(request, opts = {}) {
  const { type = 'find', table, ...params } = request;
  const builders = {
    find: createFindQuery,
    insert: createInsertQuery,
    update: createUpdateQuery,
    delete: createDeleteQuery,
    upsert: createUpsertQuery,
    aggregate: (t, p, o) => require('./aggregate.js').createAggregateQuery(t, p.pipeline || p, o)
  }

  const builder = Object.prototype.hasOwnProperty.call(builders, type) ? builders[type] : undefined;
  if (!builder) throw new errors.InvalidValueError('type', `unknown request type "${type}"`);
  if (!table) throw new errors.InvalidValueError('table', 'request.table is required');
  return builder(table, params, opts);
}

module.exports = {
  // mongo-driver-shaped API (filter/update as explicit arguments)
  ...driver,
  // request-shaped API (single params object, HTTP query-string friendly)
  toSql,
  toMongo: (...args) => require('./sql-to-mongo.js').toMongo(...args),
  createAggregateQuery: (...args) => require('./aggregate.js').createAggregateQuery(...args),
  createFindQuery,
  createDeleteQuery,
  createUpdateQuery,
  createInsertQuery,
  createUpsertQuery,
  getFilterParameters,
  getOptions,
  compileFilter,
  compileUpdateSet,
  dialects,
  getDialect,
  errors,
  SqlWriter
}
