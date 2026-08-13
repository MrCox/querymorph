// Test runner for querymorph.
//
//   npm test                     run everything
//   node test/test.js --verbose  list every passing check too
//
// Three layers of verification:
//   1. corpus files (test/corpus/*.js) — exact expected SQL and bound values
//      for hand-written cases, or expected typed error codes
//   2. structural invariants on every successful mongo→sql emission:
//      placeholder/value parity and a node-sql-parser "oracle" re-parse
//      (cases the parser's grammar can't handle are marked oracleExempt and
//      belong to test/test-live.js instead)
//   3. generated combinatorial cases (test/generators.js) — thousands of
//      operator × value-type × path × wrapper permutations, round-tripped
//      back through toMongo where the mapping is lossless

const path = require('path');
const { isDeepStrictEqual } = require('util');
const { Parser } = require('node-sql-parser');
const qc = require('../');
const { generateFilterCases, generateOptionCases, generateUpdateCases } = require('./generators.js');

const VERBOSE = process.argv.includes('--verbose');
const parser = new Parser();

let passed = 0;
let failed = 0;
const failures = [];

function log(...args) {
  process.stderr.write(args.join(' ') + '\n');
}

function check(name, ok, detail) {
  if (ok) {
    passed++;
    if (VERBOSE) log(`  ok    ${name}`);
  } else {
    failed++;
    failures.push({ name, detail });
    log(`  FAIL  ${name}${detail ? `\n        ${detail}` : ''}`);
  }
}

function checkEqual(name, actual, expected) {
  check(name, isDeepStrictEqual(actual, expected),
    `expected ${stringify(expected)}\n        actual   ${stringify(actual)}`);
}

function stringify(value) {
  return JSON.stringify(value, (key, item) => item instanceof RegExp ? String(item) : item);
}

function clone(value) {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return new Date(value.getTime());
  if (value instanceof RegExp) return value;
  if (Array.isArray(value)) return value.map(clone);
  const copy = {};
  for (const key in value) copy[key] = clone(value[key]);
  return copy;
}

// ============================================================
// invariant helpers
// ============================================================

const ORACLE_BLIND_SPOTS = /LIKE BINARY|JSON_TABLE\(|DEFAULT[,)]/;

function checkOracle(name, sql, dialect = 'mysql', exempt = false) {
  if (exempt || dialect !== 'mysql' || ORACLE_BLIND_SPOTS.test(sql)) return;
  let ok = true;
  let message = '';
  try {
    parser.astify(sql, { database: 'mysql' });
  } catch (error) {
    ok = false;
    message = `${error.message.slice(0, 120)}\n        sql: ${sql}`;
  }

  check(`${name} [oracle]`, ok, message);
}

function checkParity(name, result, dialect = 'mysql') {
  const placeholders = dialect === 'postgres'
    ? new Set(result.sql.match(/\$\d+/g) || []).size
    : (result.sql.match(/\?/g) || []).length
    ;
  check(`${name} [parity]`, placeholders === result.values.length,
    `${placeholders} placeholders vs ${result.values.length} values\n        sql: ${result.sql}`);
}

// ============================================================
// round-trip canonicalization
// ============================================================

// {a: {$eq: v}} ≡ {a: v}; $and of disjoint keys ≡ merged object
function canonicalFilter(filter) {
  if (filter === null || typeof filter !== 'object' || Array.isArray(filter) || filter instanceof Date) return filter;

  let result = {};
  for (const key in filter) {
    if (key === '$and') {
      const parts = filter.$and.map(canonicalFilter);
      let merged = {};
      for (const part of parts) {
        if (merged && typeof part === 'object' && !Object.keys(part).some(k => k in merged)) {
          Object.assign(merged, part);
        } else {
          merged = null;
          break;
        }
      }

      if (merged) Object.assign(result, merged);
      else result.$and = parts;
    } else if (key === '$or' || key === '$nor') {
      result[key] = filter[key].map(canonicalFilter);
    } else {
      const value = filter[key];
      if (value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
        const opKeys = Object.keys(value);
        if (opKeys.length === 1 && opKeys[0] === '$eq') {
          result[key] = value.$eq;
          continue;
        }
      }

      result[key] = value;
    }
  }

  return result;
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (value instanceof Date) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

function checkRoundTrip(name, originalParams) {
  const params = clone(originalParams);
  const built = qc.createFindQuery('t', params);
  let back;
  try {
    back = qc.toMongo(built.query.sql, { values: built.query.values });
  } catch (error) {
    check(`${name} [round-trip]`, false, `toMongo threw: ${error.message}\n        sql: ${built.query.sql}`);
    return;
  }

  const expectedFilter = canonicalFilter(qc.getFilterParameters(clone(originalParams)));
  const actualFilter = canonicalFilter(back.filter);
  check(`${name} [round-trip]`, stableStringify(actualFilter) === stableStringify(expectedFilter),
    `expected ${stableStringify(expectedFilter)}\n        actual   ${stableStringify(actualFilter)}\n        sql: ${built.query.sql}`);

  const options = qc.getOptions(clone(originalParams));
  if (options.sort) {
    checkEqual(`${name} [round-trip sort]`, back.sort, options.sort);
  }

  if (options.limit !== undefined || options.page !== undefined) {
    const expectedLimit = options.limit ?? 100;
    const expectedSkip = options.skip ?? (options.page ? expectedLimit * (options.page - 1) : undefined);
    checkEqual(`${name} [round-trip limit]`, back.limit, expectedLimit);
    if (expectedSkip) checkEqual(`${name} [round-trip skip]`, back.skip, expectedSkip);
  }
}

// ============================================================
// corpus execution
// ============================================================

const BUILDERS = {
  'driver.find': (testCase) => qc.find(testCase.table, clone(testCase.filter), clone(testCase.options), testCase.opts),
  'driver.findOne': (testCase) => qc.findOne(testCase.table, clone(testCase.filter), clone(testCase.options), testCase.opts),
  'driver.count': (testCase) => qc.count(testCase.table, clone(testCase.filter), testCase.opts),
  'driver.insertMany': (testCase) => qc.insertMany(testCase.table, clone(testCase.documents), testCase.opts),
  'driver.insertOne': (testCase) => qc.insertOne(testCase.table, clone(testCase.document), testCase.opts),
  'driver.updateMany': (testCase) => qc.updateMany(testCase.table, clone(testCase.filter), clone(testCase.update), testCase.opts),
  'driver.updateOne': (testCase) => qc.updateOne(testCase.table, clone(testCase.filter), clone(testCase.update), testCase.opts),
  'driver.deleteMany': (testCase) => qc.deleteMany(testCase.table, clone(testCase.filter), testCase.opts),
  'driver.deleteOne': (testCase) => qc.deleteOne(testCase.table, clone(testCase.filter), testCase.opts),
  'driver.upsert': (testCase) => qc.upsert(testCase.table, clone(testCase.documents), testCase.opts),
  'driver.aggregate': (testCase) => qc.aggregate(testCase.table, clone(testCase.pipeline), testCase.opts),
  find: (testCase, params) => qc.createFindQuery(testCase.table, params, testCase.opts),
  delete: (testCase, params) => qc.createDeleteQuery(testCase.table, params, testCase.opts),
  update: (testCase, params) => qc.createUpdateQuery(testCase.table, params, testCase.opts),
  insert: (testCase, params) => qc.createInsertQuery(testCase.table, params, testCase.opts),
  upsert: (testCase, params) => qc.createUpsertQuery(testCase.table, params, testCase.opts),
  aggregate: (testCase) => qc.createAggregateQuery(testCase.table, clone(testCase.pipeline), testCase.opts),
  toSql: (testCase) => qc.toSql(clone(testCase.request), testCase.opts),
  toMongo: (testCase) => qc.toMongo(testCase.sql, { values: testCase.values })
}

function runCorpusCase(testCase) {
  const dialect = testCase.opts?.dialect || 'mysql';

  if (testCase.fn === 'non-mutation') return runNonMutation(testCase);

  const builder = BUILDERS[testCase.fn];
  if (!builder) return check(testCase.name, false, `unknown corpus fn "${testCase.fn}"`);

  if (testCase.error) {
    try {
      builder(testCase, clone(testCase.params));
      check(testCase.name, false, `expected error ${testCase.error}, but call succeeded`);
    } catch (error) {
      check(testCase.name, error.code === testCase.error,
        `expected code ${testCase.error}, got ${error.code || error.message}`);
    }

    return;
  }

  let result;
  try {
    result = builder(testCase, clone(testCase.params));
  } catch (error) {
    check(testCase.name, false, `threw ${error.message}`);
    return;
  }

  if (testCase.fn === 'toMongo') {
    checkEqual(testCase.name, result, testCase.expect);
    return;
  }

  const main = testCase.fn === 'find' ? result.query : result;
  checkEqual(`${testCase.name} [sql]`, main.sql, testCase.expect.sql);
  checkEqual(`${testCase.name} [values]`, main.values, testCase.expect.values || []);
  checkParity(testCase.name, main, dialect);
  checkOracle(testCase.name, main.sql, dialect, testCase.oracleExempt);

  if (testCase.fn === 'find') {
    checkParity(`${testCase.name} [count]`, result.countQuery, dialect);
    checkOracle(`${testCase.name} [count]`, result.countQuery.sql, dialect, testCase.oracleExempt);
    if (testCase.expect.countSql) checkEqual(`${testCase.name} [count sql]`, result.countQuery.sql, testCase.expect.countSql);
    if (testCase.expect.countValues) checkEqual(`${testCase.name} [count values]`, result.countQuery.values, testCase.expect.countValues);
    if (testCase.expect.limit !== undefined) checkEqual(`${testCase.name} [limit]`, result.limit, testCase.expect.limit);
    if (testCase.expect.page !== undefined) checkEqual(`${testCase.name} [page]`, result.page, testCase.expect.page);
  }
}

function runNonMutation(testCase) {
  const params = {
    status: 'open',
    n: { $gte: 1 },
    where: { a: 1 },
    limit: '10',
    page: 2,
    options: { projection: { id: 1 }, sort: { n: -1 }, where: { b: 2 }, $set: { c: 3 } }
  }
  const snapshot = stringify(params);
  qc.createFindQuery('t', params);
  qc.getFilterParameters(params);
  qc.getOptions(params);
  try { qc.createUpdateQuery('t', params); } catch { /* filter/updates guards may fire; mutation is what matters */ }
  check(testCase.name, stringify(params) === snapshot,
    `params were mutated:\n        before ${snapshot}\n        after  ${stringify(params)}`);
}

// ============================================================
// run: corpus
// ============================================================

const CORPUS_FILES = [
  'filters-basic', 'filters-logical', 'filters-json-paths', 'options',
  'writes', 'aggregation', 'sql-to-mongo', 'errors', 'driver'
]

for (const file of CORPUS_FILES) {
  const cases = require(path.join(__dirname, 'corpus', `${file}.js`));
  const before = passed + failed;
  log(`\n== corpus: ${file} (${cases.length} cases) ==`);
  for (const testCase of cases) runCorpusCase(testCase);
  log(`   ${passed + failed - before} checks`);
}

// ============================================================
// run: generated
// ============================================================

log('\n== generated: filters ==');
{
  const cases = generateFilterCases();
  const before = passed + failed;
  for (const testCase of cases) {
    let result;
    try {
      result = qc.createFindQuery('t', clone(testCase.params));
    } catch (error) {
      check(`${testCase.name} [build]`, false, `${error.message}\n        params: ${stringify(testCase.params)}`);
      continue;
    }

    checkParity(testCase.name, result.query);
    checkOracle(testCase.name, result.query.sql);
    if (testCase.roundTrip) checkRoundTrip(testCase.name, testCase.params);
  }

  log(`   ${cases.length} cases, ${passed + failed - before} checks`);
}

log('\n== generated: options ==');
{
  const cases = generateOptionCases();
  const before = passed + failed;
  for (const testCase of cases) {
    let result;
    try {
      result = qc.createFindQuery('t', clone(testCase.params));
    } catch (error) {
      check(`${testCase.name} [build]`, false, error.message);
      continue;
    }

    checkParity(testCase.name, result.query);
    checkOracle(testCase.name, result.query.sql);
    checkParity(`${testCase.name} [count]`, result.countQuery);
    if (testCase.roundTrip) checkRoundTrip(testCase.name, testCase.params);
  }

  log(`   ${cases.length} cases, ${passed + failed - before} checks`);
}

log('\n== generated: updates ==');
{
  const cases = generateUpdateCases();
  const before = passed + failed;
  for (const testCase of cases) {
    let result;
    try {
      result = qc.createUpdateQuery('t', clone(testCase.params));
    } catch (error) {
      check(`${testCase.name} [build]`, false, error.message);
      continue;
    }

    checkParity(testCase.name, result);
    checkOracle(testCase.name, result.sql);
  }

  log(`   ${cases.length} cases, ${passed + failed - before} checks`);
}

// ============================================================
// ESM entry parity (index.mjs must mirror the CJS surface)
// ============================================================

const { pathToFileURL } = require('url');

import(pathToFileURL(path.join(__dirname, '..', 'index.mjs')).href)
  .then(esm => {
    log('\n== ESM entry ==');
    const missing = Object.keys(qc).filter(key => esm[key] === undefined);
    check('ESM entry exposes every CJS export', missing.length === 0, `missing: ${missing.join(', ')}`);
    check('ESM default export is the CJS module', esm.default === qc);
    check('ESM named export is the same function', esm.createFindQuery === qc.createFindQuery);
  })
  .catch(error => check('ESM entry loads', false, error.message))
  .finally(summarize);

// ============================================================
// summary
// ============================================================

function summarize() {
  log(`\n${passed} passed, ${failed} failed`);
  if (failed) {
    log(`\nfirst failures:`);
    for (const failure of failures.slice(0, 10)) log(`  - ${failure.name}`);
  }

  process.exit(failed ? 1 : 0);
}
