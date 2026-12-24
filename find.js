const SqlWriter = require('./sql-writer.js');
const { getDialect } = require('./dialects');
const { getFilterParameters, getOptions } = require('./params.js');
const { compileFilter } = require('./filter.js');
const { parseFieldPath } = require('./field-path.js');
const { InvalidValueError } = require('./errors.js');

const DEFAULT_LIMIT = 100;

/**
 * Mongo-style find request → SELECT plus a companion COUNT(*) query.
 * @param {string} table
 * @param {Object} params - request superset (filter + options)
 * @param {Object} [opts] - { dialect = 'mysql', schema }
 * @returns {{ query: {sql, values}, countQuery: {sql, values}, limit?, page? }}
 */
function createFindQuery(table, params = {}, opts = {}) {
  const dialect = getDialect(opts.dialect);
  const filter = getFilterParameters(params);
  const options = getOptions(params);

  const writer = new SqlWriter(dialect, { schema: opts.schema });
  const select = compileSelectList(writer, options, opts.schema);
  const where = compileFilter(writer, filter);
  const orderBy = compileOrderBy(writer, options, opts.schema);
  const paging = resolvePaging(options);

  let sql = `SELECT ${select} FROM ${writer.ident(table)}`;
  if (where) sql += ` WHERE ${where}`;
  if (orderBy) sql += ` ORDER BY ${orderBy}`;
  if (paging.clause) sql += ` ${paging.clause}`;

  const countWriter = new SqlWriter(dialect, { schema: opts.schema });
  const countWhere = compileFilter(countWriter, filter);
  let countSql = `SELECT COUNT(*) AS ${countWriter.ident('count')} FROM ${countWriter.ident(table)}`;
  if (countWhere) countSql += ` WHERE ${countWhere}`;

  const result = {
    query: writer.result(sql),
    countQuery: countWriter.result(countSql)
  }

  if (paging.limit !== undefined) result.limit = paging.limit;
  if (paging.page !== undefined) result.page = paging.page;
  return result;
}

// projection/columns → SELECT list. Inclusion projections list fields;
// exclusion projections need a schema to enumerate the complement.
function compileSelectList(writer, options, schema) {
  const projection = options.projection;
  if (projection && typeof projection === 'object') {
    const keys = Object.keys(projection);
    if (keys.length > 0) {
      const included = keys.filter(key => truthyFlag(projection[key]));
      const excluded = keys.filter(key => !truthyFlag(projection[key]));
      if (included.length && excluded.length) {
        throw new InvalidValueError('projection', 'cannot mix inclusion and exclusion in one projection');
      }

      if (included.length) return included.map(key => fieldWithAlias(writer, key)).join(', ');

      if (!schema?.columns) {
        throw new InvalidValueError('projection', 'exclusion projections require a table schema');
      }

      const remaining = Object.keys(schema.columns).filter(column => !excluded.includes(column));
      if (remaining.length === 0) throw new InvalidValueError('projection', 'projection excludes every column');
      return remaining.map(column => writer.ident(column)).join(', ');
    }
  }

  let columns = options.columns;
  if (typeof columns === 'string') columns = columns.split(',').map(name => name.trim()).filter(Boolean);
  if (Array.isArray(columns) && columns.length > 0) {
    return columns.map(name => fieldWithAlias(writer, name)).join(', ');
  }

  return '*';
}

// mongo accepts 1/true (and any truthy) as include, 0/false as exclude
function truthyFlag(flag) {
  return Boolean(flag) && flag !== 0;
}

function fieldWithAlias(writer, path) {
  const sql = writer.field(path);
  return path.includes('.') ? `${sql} AS ${writer.ident(path)}` : sql;
}

// null prototype: a direction of "constructor" must not find Object.prototype's
const DIRECTIONS = Object.assign(Object.create(null), {
  1: 'ASC', asc: 'ASC', ascending: 'ASC',
  '-1': 'DESC', desc: 'DESC', descending: 'DESC'
});

/**
 * sort spec → ORDER BY body. When paginating, the primary column (from
 * schema.meta.primaryColumn) is appended for deterministic page boundaries
 * unless it already appears in the user sort.
 */
function compileOrderBy(writer, options, schema) {
  let entries = [];
  const sort = options.sort;
  if (Array.isArray(sort)) entries = sort.map(pair => [ pair[0], pair[1] ]);
  else if (sort && typeof sort === 'object') entries = Object.entries(sort);
  else if (sort !== undefined && sort !== null) {
    throw new InvalidValueError('sort', 'sort must be an object or array of [field, direction] pairs');
  }

  const parts = entries.map(([ path, direction ]) => {
    const rendered = typeof direction === 'string' ? DIRECTIONS[direction.toLowerCase()]
      : typeof direction === 'number' ? DIRECTIONS[direction]
      : undefined
      ;
    if (!rendered) throw new InvalidValueError('sort', `invalid sort direction ${JSON.stringify(direction)} for "${path}"`);
    return `${writer.field(path)} ${rendered}`;
  });

  const paginating = options.page !== undefined || options.limit !== undefined || options.skip !== undefined;
  const primary = schema?.meta?.primaryColumn;
  if (paginating && primary && !entries.some(([ path ]) => path === primary)) {
    parts.push(`${writer.ident(primary)} ASC`);
  }

  return parts.join(', ');
}

// limit/skip/page → LIMIT/OFFSET. Values were integer-validated by getOptions,
// so they inline directly (mysql2's execute() is unreliable with LIMIT ?).
function resolvePaging(options) {
  let { limit, skip, page } = options;
  if (limit !== undefined && limit < 0) throw new InvalidValueError('limit', 'limit must be >= 0');
  if (skip !== undefined && skip < 0) throw new InvalidValueError('skip', 'skip must be >= 0');

  if (page !== undefined) {
    if (limit === undefined) limit = DEFAULT_LIMIT;
    if (skip === undefined) skip = limit * (page - 1);
  }

  if (limit === undefined && skip === undefined) return {};
  // OFFSET without LIMIT isn't valid MySQL — use the documented "huge limit"
  for (const [ name, value ] of [ [ 'limit', limit ], [ 'skip', skip ] ]) {
    // past 2^53 a number prints as 1e+30, which is not a LIMIT
    if (value !== undefined && !Number.isSafeInteger(value)) throw new InvalidValueError(name, `${name} is out of range`);
  }

  const limitSql = limit === undefined ? '18446744073709551615' : String(limit);
  const clause = skip ? `LIMIT ${limitSql} OFFSET ${skip}` : `LIMIT ${limitSql}`;
  return { clause, limit, page, skip };
}

module.exports = { createFindQuery, compileSelectList, compileOrderBy, resolvePaging }
