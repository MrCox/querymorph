// ESM entry point. The implementation is CommonJS (index.js); this wrapper
// re-exports it with static named exports so both import styles work:
//   import querymorph from 'querymorph'
//   import { createFindQuery, toMongo } from 'querymorph'

import querymorph from './index.js';

export const {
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
  aggregate,
  toSql,
  toMongo,
  createAggregateQuery,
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
} = querymorph;

export default querymorph;
