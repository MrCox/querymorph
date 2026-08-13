const { createFindQuery } = require('./find.js');
const { createDeleteQuery } = require('./delete-query.js');
const { createUpdateQuery } = require('./update-query.js');
const { createInsertQuery } = require('./insert.js');
const { createUpsertQuery } = require('./upsert.js');
const { createAggregateQuery } = require('./aggregate.js');
const { InvalidValueError } = require('./errors.js');

// Mongo-driver-shaped API: signatures mirror the official driver
// (collection.find(filter, options), updateMany(filter, update), …), so the
// filter is always an explicit argument — no reserved-key rules to learn.
// Every function returns a single { sql, values } except find(), which also
// has no companion count statement (use count() for that).
//
// These are thin wrappers over the request-shaped builders; the request layer
// (createFindQuery et al.) remains the right tool when you're forwarding an
// HTTP query string.

/**
 * collection.find(filter, options) → SELECT.
 * @param {Object} [options] - { projection, sort, limit, skip, page }
 * @returns {{ sql, values }}
 */
function find(table, filter = {}, options = {}, opts = {}) {
  return createFindQuery(table, requestFor(filter, options), opts).query;
}

/** find + LIMIT 1 → { sql, values } */
function findOne(table, filter = {}, options = {}, opts = {}) {
  return find(table, filter, { ...options, limit: 1, skip: undefined, page: undefined }, opts);
}

/** countDocuments(filter) → SELECT COUNT(*) AS `count` */
function count(table, filter = {}, opts = {}) {
  return createFindQuery(table, requestFor(filter, {}), opts).countQuery;
}

/** insertMany(documents) → INSERT (bulk) */
function insertMany(table, documents, opts = {}) {
  if (!Array.isArray(documents)) throw new InvalidValueError('documents', 'insertMany requires an array of documents');
  return createInsertQuery(table, { values: documents }, opts);
}

/** insertOne(document) → INSERT */
function insertOne(table, document, opts = {}) {
  if (Array.isArray(document)) throw new InvalidValueError('document', 'insertOne takes a single document — use insertMany for arrays');
  return createInsertQuery(table, { values: document }, opts);
}

/**
 * updateMany(filter, update) → UPDATE. `update` is a mongo update document
 * ($set/$inc/…); a plain object is treated as a full $set. An empty filter is
 * refused unless opts.allowAll — pass it to deliberately update every row.
 */
function updateMany(table, filter, update, opts = {}) {
  return createUpdateQuery(table, { where: assertFilter(filter), updates: update }, opts);
}

/** updateMany + LIMIT 1 (first matched row, like the driver's updateOne) */
function updateOne(table, filter, update, opts = {}) {
  return createUpdateQuery(table, { where: assertFilter(filter), updates: update, options: { limit: 1 } }, opts);
}

/** deleteMany(filter) → DELETE. Empty filter refused unless opts.allowAll. */
function deleteMany(table, filter, opts = {}) {
  return createDeleteQuery(table, { where: assertFilter(filter) }, opts);
}

/** deleteMany + LIMIT 1 */
function deleteOne(table, filter, opts = {}) {
  return createDeleteQuery(table, { where: assertFilter(filter), options: { limit: 1 } }, opts);
}

/**
 * upsert(documents, { identity }) → INSERT … ON DUPLICATE KEY UPDATE.
 * `opts.identity` names the column(s) that define "the same record"; they are
 * excluded from the on-conflict update list. Falls back to
 * opts.schema.meta.primaryColumn.
 */
function upsert(table, documents, opts = {}) {
  const { identity, ...rest } = opts;
  return createUpsertQuery(table, { values: documents, columns: identity }, rest);
}

/** aggregate(pipeline) → SELECT (same as createAggregateQuery) */
function aggregate(table, pipeline, opts = {}) {
  return createAggregateQuery(table, pipeline, opts);
}

function requestFor(filter, options) {
  assertFilter(filter);
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new InvalidValueError('options', 'options must be a plain object');
  }

  if ('where' in options) {
    throw new InvalidValueError('options', 'the filter is the second argument here — options.where belongs to the request-shaped API (createFindQuery)');
  }

  return { where: filter, options };
}

function assertFilter(filter) {
  if (filter === null || typeof filter !== 'object' || Array.isArray(filter)) {
    throw new InvalidValueError('filter', 'filter must be a plain object');
  }

  return filter;
}

module.exports = {
  find,
  findOne,
  count,
  insertMany,
  insertOne,
  updateMany,
  updateOne,
  deleteMany,
  deleteOne,
  upsert,
  aggregate
}
