const { InvalidValueError } = require('./errors.js');

// Extraction of the request contract. The whole request object
// is the mongo filter EXCEPT these reserved keys, which are hoisted into
// options. The filter is the top-level keys AND `where` AND `options.where`:
// every source that is present constrains the query. (Through 1.1.0 a `where`
// key silently replaced the top-level keys, so a constraint the server merged
// into a request — a tenant id, say — vanished when the caller sent `where`.)
// Everything here is NON-MUTATING — callers' request objects are never touched.

const RESERVED_KEYS = [ 'options', 'where', 'limit', 'page', 'skip', 'sort', 'columns', 'values', 'updates' ];

function getFilterParameters(params = {}) {
  const rest = {};
  for (let key in params) {
    if (!RESERVED_KEYS.includes(key)) rest[key] = params[key];
  }

  const parts = [ rest, filterSource('where', params.where), filterSource('options.where', params.options?.where) ]
    .filter(part => part && Object.keys(part).length > 0);

  if (parts.length === 0) return {};
  if (parts.length === 1) return { ...parts[0] };
  return { $and: parts.map(part => ({ ...part })) };
}

function filterSource(name, value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value) || value instanceof Date || value instanceof RegExp) {
    throw new InvalidValueError(name, `${name} must be a plain filter object`);
  }

  return value;
}

/**
 * Normalized query options. Top-level limit/page/skip/sort/columns win over
 * the same keys inside options.
 */
function getOptions(params = {}) {
  const options = params.options || {};
  const normalized = {
    projection: options.projection,
    sort: firstDefined(params.sort, options.sort),
    columns: firstDefined(params.columns, options.columns),
    limit: toInteger('limit', firstDefined(params.limit, options.limit)),
    skip: toInteger('skip', firstDefined(params.skip, options.skip)),
    page: toInteger('page', firstDefined(params.page, options.page)),
    hint: options.hint,
    values: firstDefined(params.values, options.values),
    updates: firstDefined(params.updates, options.updates)
  }

  if (normalized.page !== undefined && normalized.page < 1) {
    throw new InvalidValueError('page', 'page must be >= 1');
  }

  return normalized;
}

function firstDefined(...candidates) {
  for (const candidate of candidates) {
    if (candidate !== undefined) return candidate;
  }
}

function toInteger(name, value) {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = parseInt(value, 10);
  if (Number.isNaN(parsed)) throw new InvalidValueError(name, `expected an integer, got ${JSON.stringify(value)}`);
  return parsed;
}

module.exports = { getFilterParameters, getOptions, RESERVED_KEYS }
