<div align="center">
 <h2 align="center">querymorph</h2>
</div>


<details>
 <summary><b>Table of Contents</b></summary>
 <ol>
    <li><a href="#querymorph">querymorph</a></li>
    <ul>
      <li><a href="#quick-start">Quick start</a></li>
      <li><a href="#api">API</a></li>
      <ul>
        <li><a href="#driver-shaped-start-here">Driver-shaped (start here)</a></li>
        <li><a href="#the-request-format">The request format</a></li>
        <li><a href="#request-shaped-the-http-adapter">Request-shaped (the HTTP adapter)</a></li>
        <li><a href="#sql-mongo">SQL → mongo</a></li>
        <li><a href="#utilities">Utilities</a></li>
      </ul>
      <li><a href="#operator-coverage">Operator coverage</a></li>
      <li><a href="#semantics-worth-knowing">Semantics worth knowing</a></li>
      <li><a href="#security">Security</a></li>
      <li><a href="#dialects">Dialects</a></li>
      <li><a href="#tests">Tests</a></li>
      <li><a href="#license">License</a></li>
    </ul>
 </ol>
 <div align="right">(<a href="#top">top</a>)</div>
 <h2></h2>
</details>


Bidirectional **MongoDB-query ↔ SQL** converter for Node.js. Published under the `@myfy` scope ([MyFy USA](https://myfyusa.com)); MIT licensed and free for anyone to use.

- **mongo → SQL**: compile mongo-style JSON queries — filters, update documents, and aggregation pipelines — into **parameterized** MySQL (`{ sql, values }` with `?` placeholders, ready for [mysql2](https://www.npmjs.com/package/mysql2)'s `execute()`). Client-supplied values never enter the SQL text.
- **SQL → mongo**: parse a SQL string (via [node-sql-parser](https://www.npmjs.com/package/node-sql-parser)) and get back a mongo query description — a plain `find` spec, or an aggregation pipeline when the SQL demands one (GROUP BY, JOIN, DISTINCT, expression selects).

Built so a service can accept the *same* mongo-style request format against both MongoDB and MySQL backends and share all of its endpoint logic. Dotted field paths map to MySQL JSON access (`'meta.address.city'` → `` `meta`->>'$.address.city' ``), so document-shaped data in JSON columns stays queryable.

```
npm install @myfy/querymorph
```

Ships both module formats — CommonJS and ESM:

```javascript
const qm = require('@myfy/querymorph');                          // CommonJS
import qm from '@myfy/querymorph';                               // ESM default
import { createFindQuery, toMongo } from '@myfy/querymorph';     // ESM named
```


## Quick start

```javascript
const qm = require('@myfy/querymorph');

// ---- mongo → SQL ----------------------------------------------------------
const { sql, values } = qm.find('applications',
  {
    status: 'active',
    amount: { $gte: 1000, $lt: 5000 },
    $or: [ { dealerID: { $in: [ 1, 2, 3 ] } }, { 'meta.region': 'west' } ]
  },
  { projection: { id: 1, amount: 1 }, sort: { createdAt: -1 }, limit: 25, skip: 25 }
);

// sql:
//   SELECT `id`, `amount` FROM `applications`
//   WHERE `status` = ? AND `amount` >= ? AND `amount` < ?
//     AND ((`dealerID` IN (?, ?, ?)) OR (`meta`->>'$.region' = ?))
//   ORDER BY `createdAt` DESC LIMIT 25 OFFSET 25
// values:  [ 'active', 1000, 5000, 1, 2, 3, 'west' ]

const [ rows ] = await pool.execute(sql, values);

// ---- SQL → mongo ----------------------------------------------------------
qm.toMongo("SELECT dealerID, SUM(amount) AS total FROM apps GROUP BY dealerID HAVING COUNT(*) > 5");
// {
//   method: 'aggregate',
//   collection: 'apps',
//   pipeline: [
//     { $group: { _id: '$dealerID', total: { $sum: '$amount' }, _having_0: { $sum: 1 } } },
//     { $match: { _having_0: { $gt: 5 } } },
//     { $project: { _id: 0, dealerID: '$_id', total: 1 } }
//   ]
// }

qm.toMongo('SELECT id, name FROM users WHERE age >= 21 ORDER BY name DESC LIMIT 10 OFFSET 5');
// { method: 'find', collection: 'users', filter: { age: { $gte: 21 } },
//   projection: { id: 1, name: 1 }, sort: { name: -1 }, limit: 10, skip: 5 }
```

<div align="right">(<a href="#querymorph">top</a>)</div>
<h2></h2>

## API

<details>
 <summary><b>Contents</b></summary>
 <ol>
    <li><a href="#driver-shaped-start-here">Driver-shaped (start here)</a></li>
    <li><a href="#the-request-format">The request format</a></li>
    <li><a href="#request-shaped-the-http-adapter">Request-shaped (the HTTP adapter)</a></li>
    <li><a href="#sql-mongo">SQL → mongo</a></li>
    <li><a href="#utilities">Utilities</a></li>
 </ol>
 <div align="right">(<a href="#top">top</a>)</div>
 <h2></h2>
</details>


There are two mongo→SQL surfaces over the same compiler. The **driver-shaped API** mirrors the official MongoDB driver — filter, update document, and documents are explicit arguments, so a mongo user needs no new conventions. The **request-shaped API** takes a single params object in which everything-but-reserved-keys is the filter — built for forwarding HTTP query strings straight to the database (see [The request format](#the-request-format)).

<div align="right">(<a href="#querymorph">top</a>)</div>
<h2></h2>

### Driver-shaped (start here)

| Function | SQL | Notes |
| --- | --- | --- |
| `find(table, filter, options, opts)` | `SELECT` | `options`: `{ projection, sort, limit, skip, page }` |
| `findOne(table, filter, options, opts)` | `SELECT … LIMIT 1` | overrides any caller limit/skip |
| `count(table, filter, opts)` | `SELECT COUNT(*) AS count` | — |
| `insertMany(table, documents, opts)` | `INSERT` (bulk) | heterogeneous rows insert `DEFAULT` for missing columns |
| `insertOne(table, document, opts)` | `INSERT` | — |
| `updateMany(table, filter, update, opts)` | `UPDATE` | `update` is a mongo update doc (`$set`/`$inc`/…); a plain object means full `$set`; empty filter refused unless `opts.allowAll` |
| `updateOne(table, filter, update, opts)` | `UPDATE … LIMIT 1` | first matched row, like the driver |
| `deleteMany(table, filter, opts)` | `DELETE` | empty filter refused unless `opts.allowAll` |
| `deleteOne(table, filter, opts)` | `DELETE … LIMIT 1` | — |
| `upsert(table, documents, opts)` | `INSERT … ON DUPLICATE KEY UPDATE` | `opts.identity` names the column(s) meaning "same record" (falls back to `opts.schema.meta.primaryColumn`) |
| `aggregate(table, pipeline, opts)` | `SELECT` | full pipeline compiler — see [Operator coverage](#operator-coverage) |

All return a single `{ sql, values }`. Because the filter is its own argument, columns named `limit`, `sort`, `values`, etc. are just fields: `find('t', { limit: 5 })` → ``WHERE `limit` = ?``.

<div align="right">(<a href="#querymorph">top</a> | <a href="#api">api</a>)</div>
<h2></h2>

### The request format

Every request-shaped builder (`create*Query`, below) takes `(table, params, opts)`. `params` is a superset of a mongo filter:

- the **filter** lives at the top level, under `where`, and under `options.where` — whichever are present are **ANDed together**. None replaces another, so a constraint the server adds at the top level (`{ ...request, tenant_id }`) still holds when the caller sends `where`. (Through 1.1.0 `options.where` replaced `where`, which replaced the top-level keys.)
- `limit`, `page`, `skip` may sit at the top level or inside `options` (top level wins); `page` is 1-based and computes `skip = limit × (page − 1)`
- `options` also carries `projection`, `sort`, `columns`, update operators (`$set`, `$inc`, …), and `values` (for inserts)

`opts` is `{ dialect = 'mysql', schema, schemas, allowAll }`. The optional `schema` — `{ meta: { primaryColumn }, columns: { <col>: { type } } }` — enables unknown-column rejection, dotted-path-on-non-JSON-column rejection, exclusion projections, deterministic pagination sort (primary key appended after the user sort), `$unwind`, and upsert identity inference. Everything works without it.

<div align="right">(<a href="#querymorph">top</a> | <a href="#api">api</a>)</div>
<h2></h2>

### Request-shaped (the HTTP adapter)

| Function | Returns | Notes |
| --- | --- | --- |
| `createFindQuery(table, params, opts)` | `{ query, countQuery, limit?, page? }` | SELECT plus a companion COUNT(*) with the same filter |
| `createInsertQuery(table, params, opts)` | `{ sql, values }` | single or bulk; heterogeneous bulk rows insert `DEFAULT` for missing columns |
| `createUpdateQuery(table, params, opts)` | `{ sql, values }` | update doc from `params.updates` / `options.updates` / `$`-keys on `options`; a plain body is treated as a full `$set`; refuses an UPDATE whose filter restricts nothing unless `opts.allowAll` |
| `createDeleteQuery(table, params, opts)` | `{ sql, values }` | refuses a DELETE whose filter restricts nothing unless `opts.allowAll`; supports `LIMIT` |
| `createUpsertQuery(table, params, opts)` | `{ sql, values }` | `INSERT … ON DUPLICATE KEY UPDATE col = VALUES(col)` (Postgres: `ON CONFLICT … DO UPDATE`); identity columns from `params.columns` / `options.columns` / `schema.meta.primaryColumn` are never rewritten |
| `createAggregateQuery(table, pipeline, opts)` | `{ sql, values }` | pipeline stages compile into a single SELECT where possible, wrapping into derived tables only when stage order demands it |
| `toSql(request, opts)` | per type | router: `{ type: 'find'\|'insert'\|'update'\|'delete'\|'upsert'\|'aggregate', table, …params }` |

<div align="right">(<a href="#querymorph">top</a> | <a href="#api">api</a>)</div>
<h2></h2>

### SQL → mongo

`toMongo(sql, { dialect = 'mysql', values } = {})` returns:

- `{ method: 'find', collection, filter, projection?, sort?, limit?, skip? }` for plain single-table SELECTs
- `{ method: 'aggregate', collection, pipeline }` for GROUP BY / HAVING / JOIN / DISTINCT / expression selects
- `{ method: 'insertMany', collection, documents, upsert? }`, `{ method: 'updateMany', collection, filter, update }` (`col = col + 1` → `$inc`, `NOW()` → `$currentDate`), `{ method: 'deleteMany' | 'deleteOne', collection, filter }` for DML

`?` placeholders in the input SQL bind positionally from `values`. Equality JOINs become `$lookup` + `$unwind` (LEFT JOIN preserves empty matches). Unsupported constructs (UNION, CTEs, window functions, correlated subqueries) throw `UnsupportedSqlError` naming the construct.

<div align="right">(<a href="#querymorph">top</a> | <a href="#api">api</a>)</div>
<h2></h2>

### Utilities

- `getFilterParameters(params)` / `getOptions(params)` — the request-contract extraction, non-mutating
- `compileFilter(writer, filter)` / `compileUpdateSet(writer, update)` — the low-level compilers
- `dialects` / `getDialect(name)` — dialect registry
- `errors` — typed error classes, each with a stable `code`:

| Class | code |
| --- | --- |
| `UnsupportedOperatorError` | `UNSUPPORTED_OPERATOR` |
| `UnsupportedSqlError` | `UNSUPPORTED_SQL` |
| `InvalidPathError` | `INVALID_PATH` |
| `InvalidValueError` | `INVALID_VALUE` |

<div align="right">(<a href="#querymorph">top</a> | <a href="#api">api</a>)</div>
<h2></h2>

## Operator coverage

**Query operators** (filter → WHERE): implicit equality and implicit AND, `$eq`, `$ne`, `$gt`, `$gte`, `$lt`, `$lte`, `$in`, `$nin`, `$and`, `$or`, `$nor`, `$not`, `$exists`, `$regex` + `$options` (literal patterns optimize to `LIKE` / `LIKE BINARY`; real patterns use `REGEXP_LIKE`), `$mod`, `$size`, `$all`, `$elemMatch` (via `JSON_TABLE`, MySQL 8+), `$type` (JSON types), `$expr` (full expression compiler), `$comment` (ignored).

**Update operators** (→ SET): `$set`, `$unset`, `$inc`, `$mul`, `$min`, `$max`, `$currentDate`, `$push` (incl. `$each`). Dotted paths compose `JSON_SET` / `JSON_REMOVE` per column, so `{ $set: { 'meta.a': 1, 'meta.b': 2 } }` becomes one assignment.

**Pipeline stages**: `$match`, `$project`, `$addFields` / `$set`, `$group` (accumulators: `$sum`, `$avg`, `$min`, `$max`, `$count`, `$push`, `$first` / `$last` via `ANY_VALUE`, `$stdDevPop`, `$stdDevSamp`), `$sort`, `$limit`, `$skip`, `$count`, `$unwind` (requires `opts.schema`), `$lookup` (equality form; requires `opts.schemas[from]`).

**Expression operators** (`$expr`, `$project`, `$group` bodies): arithmetic (`$add`, `$subtract`, `$multiply`, `$divide`, `$mod`, `$abs`, `$ceil`, `$floor`, `$round`, `$trunc`, `$pow`, `$sqrt`, `$exp`, `$ln`, `$log10`), strings (`$concat`, `$toUpper`, `$toLower`, `$strLenCP`, `$substrCP`, `$trim` / `$ltrim` / `$rtrim`), comparison (`$eq` … `$cmp`), boolean (`$and`, `$or`, `$not`), conditional (`$cond`, `$ifNull`, `$switch`), dates (`$year` … `$week`, `$dateToString`), casts (`$toString`, `$toInt`, `$toLong`, `$toDouble`, `$toDecimal`, `$toDate`), arrays (`$size`, `$arrayElemAt`), `$literal`, `$min` / `$max` (LEAST/GREATEST).

Everything outside the tables above throws a typed error **naming the operator or construct** — nothing is silently dropped: `$where`, `$text`, geo operators, bitwise operators, `$jsonSchema`, `$facet`, `$bucket`, `$graphLookup`, `$replaceRoot`, `$merge` / `$out`, `$sample`, `$setWindowFields`, `$rename`, `$pull`, `$addToSet` (MySQL's `JSON_ARRAYAGG` has no `DISTINCT`), and more.

<div align="right">(<a href="#querymorph">top</a>)</div>
<h2></h2>

## Semantics worth knowing

- **Null-faithful negations.** In mongo, `$ne` / `$nin` / `$not` match documents where the field is null *or missing*; plain SQL comparisons silently drop NULL rows. querymorph compiles `{ a: { $ne: 1 } }` to `` (`a` <> ? OR `a` IS NULL) `` to preserve mongo behavior.
- **Empty edge cases** match mongo: `$in: []` → `1 = 0` (matches nothing), `$nin: []` → `1 = 1`, `$all: []` → `1 = 0`.
- **Case sensitivity.** Mongo regex is case-sensitive by default, but MySQL `LIKE` under `*_ci` collations is not — so literal case-sensitive patterns compile to `LIKE BINARY`, and `REGEXP_LIKE` always gets an explicit `c` or `i` flag.
- **Whole-array / whole-object equality** compares as JSON: `{ tags: ['a','b'] }` → `` `tags` = CAST(? AS JSON) ``.
- **`$first` / `$last`** map to `ANY_VALUE()` — MySQL GROUP BY has no ordered "first per group" without window functions. Documented caveat, not a silent lie: the value is *some* row's value.
- **Compound `$group` `_id`** outputs columns named by the `_id` object's keys (SQL result sets are flat); the SQL→mongo direction reverses this faithfully.
- **Upserts** use the legacy `VALUES(col)` form, which works on every MySQL version (the `AS alias` replacement requires 8.0.19+).
- **Identifiers are validated, values are parameterized.** Field paths must match `[A-Za-z_$][A-Za-z0-9_$]*` per segment (digits allowed as array indexes); everything else is rejected with `InvalidPathError`. There is no string-escaping code path for values at all.

<div align="right">(<a href="#querymorph">top</a>)</div>
<h2></h2>

## Security

What the library guarantees, and what stays with the caller.

- **Values never enter SQL text.** Every value is a placeholder; identifiers are validated or quoted. Output is always `{ sql, values }` for the driver's own parameter binding.
- **UPDATE and DELETE refuse a filter that restricts nothing** unless `opts.allowAll`. That covers the empty filter and the structurally vacuous ones — `{ a: { $nin: [] } }`, `{ $and: [ {} ] }`, `{ a: { $comment: 'x' } }`, a `$expr` that reads no column. It is a structural check, not a proof: `{ a: { $regex: '' } }` or `{ $or: [ { a: null }, { a: { $ne: null } } ] }` still pass.
- **Filter sources are ANDed** (see the request format), so a server-side constraint cannot be displaced by a caller's `where`.
- **SQL → mongo refuses operator-shaped names.** A quoted identifier that starts with `$` (`` `$where` ``, `` `$expr` ``) is rejected, and so is a bound `?` value containing a `$`-key, so neither can turn into a mongo operator.

Left to the caller:

- **A filter is a program.** If a request body becomes a filter as-is, the caller can send operators where you expected a value — `{ password: { $ne: null } }` — exactly as with MongoDB. Check the shape of anything that should be a scalar.
- **`toSql` trusts `type` and `table`.** Take them from your route, not from the request body, or anyone can choose `delete` on any table.
- **Pass `opts.schema`** to restrict which columns can be filtered, projected and sorted. Without it any column name that is a valid identifier is accepted.
- **`$regex` and deep filters are forwarded as written.** Bound their size and cost before they reach the database.

<div align="right">(<a href="#querymorph">top</a>)</div>
<h2></h2>

## Dialects

`mysql` (default) is complete. `postgres` is an experimental stub proving the seam — `$n` placeholders, `"quoted"` identifiers, `#>>` JSON access, `ON CONFLICT` upserts — exercised by a handful of tests, not the full corpus. The dialect interface is the small object in `dialects/mysql.js` (identifier quoting, placeholder style, JSON access, regex predicate, LIMIT clause, upsert style); PRs for more dialects welcome.

<div align="right">(<a href="#querymorph">top</a>)</div>
<h2></h2>

## Tests

```
npm test
```

~7,600 checks across three layers:

1. **Corpus** (`test/corpus/*.js`) — hundreds of hand-written cases with exact expected SQL and bound values, plus expected error codes for everything unsupported.
2. **Invariants** — every emission is re-parsed with node-sql-parser as a validity oracle and checked for placeholder/value parity.
3. **Generated** (`test/generators.js`) — thousands of operator × value-type × path-depth × logical-wrapper permutations, round-tripped `mongo → sql → mongo` wherever the mapping is lossless.

A few emitted constructs are outside the oracle parser's grammar (`JSON_TABLE`, `LIKE BINARY`, `DEFAULT` in VALUES, `ON DUPLICATE KEY`). Those are covered by the optional live runner, which `EXPLAIN`s every statement against a real MySQL server:

```
MYSQL_TEST_URI='mysql://user:pass@localhost:3306/scratch' npm run test:live
```

<div align="right">(<a href="#querymorph">top</a>)</div>
<h2></h2>

## License

[MIT](LICENSE)
<div align="right">(<a href="#querymorph">top</a>)</div>
<h2></h2>
