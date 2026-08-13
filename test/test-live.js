// OPTIONAL live verification for querymorph: EXPLAINs every corpus +
// generated statement against a real MySQL server. This is the ground-truth
// check for the constructs node-sql-parser's grammar can't re-parse
// (JSON_TABLE, LIKE BINARY, DEFAULT in VALUES, ON DUPLICATE KEY).
//
//   MYSQL_TEST_URI='mysql://user:pass@localhost:3306/scratch' npm run test:live
//
// Temporary tables are created in the connected schema (TEMPORARY — they
// vanish with the session). Requires mysql2, which is not a dependency of
// this package — `npm i --no-save mysql2` or run from a project that has it.

const path = require('path');
const qc = require('../');
const { generateFilterCases, generateOptionCases, generateUpdateCases } = require('./generators.js');

function log(...args) { process.stderr.write(args.join(' ') + '\n'); }

const URI = process.env.MYSQL_TEST_URI;
if (!URI) {
  log('MYSQL_TEST_URI not set — skipping live verification (this runner is optional).');
  process.exit(0);
}

let mysql;
try {
  mysql = require('mysql2/promise');
} catch {
  try {
    mysql = require(require.resolve('mysql2/promise', { paths: [ process.cwd() ] }));
  } catch {
    log('mysql2 is not installed here. Run from a project that has it or `npm i --no-save mysql2`.');
    process.exit(1);
  }
}

// generous scratch schemas covering every table/column the corpus and
// generators reference; types roughly match how the columns are used
const TABLES = {
  t: `CREATE TEMPORARY TABLE t (
    id INT, a JSON, b JSON, c JSON, d JSON, e VARCHAR(255),
    n DECIMAL(20,6), m DECIMAL(20,6), k VARCHAR(64), v DECIMAL(20,6),
    x INT, y INT, z INT, other INT, flag TINYINT(1),
    status VARCHAR(32), age JSON, amount DECIMAL(20,6),
    meta JSON, tags JSON, items JSON, grid JSON, loc JSON,
    name VARCHAR(255), first VARCHAR(64), last VARCHAR(64),
    at DATETIME, touched DATETIME, deletedAt DATETIME,
    counter INT, active TINYINT(1), dealer INT, dealerID INT, bankID INT,
    customer VARCHAR(64)
  )`,
  users: `CREATE TEMPORARY TABLE users (
    id INT, name VARCHAR(255), age INT, status VARCHAR(32), email VARCHAR(255),
    city VARCHAR(64), state VARCHAR(32), role VARCHAR(32), flag TINYINT(1),
    createdAt DATETIME, touched DATETIME
  )`,
  apps: `CREATE TEMPORARY TABLE apps (
    id INT, dealerID INT, bankID INT, amount DECIMAL(20,6), status VARCHAR(32),
    x INT, meta JSON
  )`,
  banks: 'CREATE TEMPORARY TABLE banks (id INT, name VARCHAR(255), state VARCHAR(32))',
  orders: 'CREATE TEMPORARY TABLE orders (id INT, items JSON, customer VARCHAR(64), amount DECIMAL(20,6))'
}

const CORPUS_FILES = [
  'filters-basic', 'filters-logical', 'filters-json-paths', 'options',
  'writes', 'aggregation'
]

function collectStatements() {
  const statements = [];
  const push = (name, result) => {
    if (result.query) {
      statements.push({ name, ...result.query });
      statements.push({ name: `${name} [count]`, ...result.countQuery });
    } else {
      statements.push({ name, ...result });
    }
  }

  const builders = {
    find: (c) => qc.createFindQuery(c.table, c.params, c.opts),
    delete: (c) => qc.createDeleteQuery(c.table, c.params, c.opts),
    update: (c) => qc.createUpdateQuery(c.table, c.params, c.opts),
    insert: (c) => qc.createInsertQuery(c.table, c.params, c.opts),
    upsert: (c) => qc.createUpsertQuery(c.table, c.params, c.opts),
    aggregate: (c) => qc.createAggregateQuery(c.table, c.pipeline, c.opts)
  }

  for (const file of CORPUS_FILES) {
    const cases = require(path.join(__dirname, 'corpus', `${file}.js`));
    for (const testCase of cases) {
      if (testCase.error || !builders[testCase.fn]) continue;
      if (testCase.opts?.dialect && testCase.opts.dialect !== 'mysql') continue;
      push(`${file}: ${testCase.name}`, builders[testCase.fn](testCase));
    }
  }

  for (const testCase of generateFilterCases()) {
    push(testCase.name, qc.createFindQuery('t', testCase.params));
  }

  for (const testCase of generateOptionCases()) {
    push(testCase.name, qc.createFindQuery('t', testCase.params));
  }

  for (const testCase of generateUpdateCases()) {
    push(testCase.name, qc.createUpdateQuery('t', testCase.params));
  }

  return statements;
}

async function main() {
  const connection = await mysql.createConnection(URI);
  for (const ddl of Object.values(TABLES)) await connection.query(ddl);

  let passed = 0;
  let failed = 0;
  const statements = collectStatements();
  log(`EXPLAINing ${statements.length} statements against ${URI.replace(/\/\/[^@]*@/, '//***@')} ...`);

  for (const statement of statements) {
    try {
      await connection.execute(`EXPLAIN ${statement.sql}`, statement.values);
      passed++;
    } catch (error) {
      failed++;
      log(`  FAIL  ${statement.name}`);
      log(`        ${error.message}`);
      log(`        sql: ${statement.sql}`);
    }
  }

  await connection.end();
  log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch(error => {
  log(`live runner error: ${error.message}`);
  process.exit(1);
});
