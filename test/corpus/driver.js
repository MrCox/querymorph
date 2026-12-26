// The mongo-driver-shaped API: filter/update/documents as explicit arguments.
// Case fields: filter/options/update/documents/document/pipeline per function.

const SCHEMA = {
  meta: { primaryColumn: 'id' },
  columns: { id: { type: 'int' }, name: { type: 'varchar' }, amount: { type: 'decimal' }, meta: { type: 'json' } }
}

const cases = [];
const add = (name, fn, fields, sql, values = [], extra = {}) =>
  cases.push({ name, fn: `driver.${fn}`, table: 't', ...fields, expect: { sql, values }, ...extra });
const bad = (name, fn, fields, error) =>
  cases.push({ name, fn: `driver.${fn}`, table: 't', ...fields, error });

// ============================================================
// find / findOne / count
// ============================================================
add('find: filter only', 'find', { filter: { one: 1 } },
  'SELECT * FROM `t` WHERE `one` = ?', [ 1 ]);
add('find: no arguments', 'find', {}, 'SELECT * FROM `t`');
add('find: filter + projection', 'find',
  { filter: { one: 1 }, options: { projection: { one: 1, two: 1, three: 1 } } },
  'SELECT `one`, `two`, `three` FROM `t` WHERE `one` = ?', [ 1 ]);
add('find: sort + limit + skip', 'find',
  { filter: {}, options: { sort: { b: -1 }, limit: 10, skip: 20 } },
  'SELECT * FROM `t` ORDER BY `b` DESC LIMIT 10 OFFSET 20');
add('find: page math', 'find', { filter: {}, options: { limit: 25, page: 3 } },
  'SELECT * FROM `t` LIMIT 25 OFFSET 50');
add('find: operators in filter', 'find',
  { filter: { n: { $gte: 1, $lt: 9 }, $or: [ { a: 1 }, { b: 2 } ] } },
  'SELECT * FROM `t` WHERE `n` >= ? AND `n` < ? AND ((`a` = ?) OR (`b` = ?))', [ 1, 9, 1, 2 ]);

// the decoupling payoff: columns with reserved request-layer names are just fields here
add('find: column named limit', 'find', { filter: { limit: 5 } },
  'SELECT * FROM `t` WHERE `limit` = ?', [ 5 ]);
add('find: columns named sort/values/where', 'find',
  { filter: { sort: 'asc', values: 'x', where: 'y' } },
  'SELECT * FROM `t` WHERE `sort` = ? AND `values` = ? AND `where` = ?', [ 'asc', 'x', 'y' ]);

add('find: schema pagination sort', 'find',
  { filter: {}, options: { limit: 10 }, opts: { schema: SCHEMA } },
  'SELECT * FROM `t` ORDER BY `id` ASC LIMIT 10');
add('find: exclusion projection with schema', 'find',
  { filter: {}, options: { projection: { meta: 0 } }, opts: { schema: SCHEMA } },
  'SELECT `id`, `name`, `amount` FROM `t`');
cases.push({
  name: 'find: postgres dialect', fn: 'driver.find', table: 't',
  filter: { a: 1 }, options: { limit: 5 }, opts: { dialect: 'postgres' }, oracleExempt: true,
  expect: { sql: 'SELECT * FROM "t" WHERE "a" = $1 LIMIT 5', values: [ 1 ] }
});

add('findOne: forces LIMIT 1', 'findOne', { filter: { a: 1 } },
  'SELECT * FROM `t` WHERE `a` = ? LIMIT 1', [ 1 ]);
add('findOne: overrides caller limit/skip', 'findOne',
  { filter: { a: 1 }, options: { limit: 50, skip: 10, sort: { b: 1 } } },
  'SELECT * FROM `t` WHERE `a` = ? ORDER BY `b` ASC LIMIT 1', [ 1 ]);

add('count: empty filter', 'count', { filter: {} },
  'SELECT COUNT(*) AS `count` FROM `t`');
add('count: with filter', 'count', { filter: { status: 'open', n: { $gt: 5 } } },
  'SELECT COUNT(*) AS `count` FROM `t` WHERE `status` = ? AND `n` > ?', [ 'open', 5 ]);

bad('find: options.where rejected', 'find', { filter: { a: 1 }, options: { where: { b: 2 } } }, 'INVALID_VALUE');
bad('find: string filter rejected', 'find', { filter: 'a = 1' }, 'INVALID_VALUE');
bad('find: array filter rejected', 'find', { filter: [ { a: 1 } ] }, 'INVALID_VALUE');

// ============================================================
// insertMany / insertOne
// ============================================================
add('insertMany: bulk', 'insertMany', { documents: [ { a: 1 }, { a: 2 } ] },
  'INSERT INTO `t` (`a`) VALUES (?), (?)', [ 1, 2 ]);
add('insertMany: heterogeneous rows', 'insertMany', { documents: [ { a: 1, b: 'x' }, { a: 2, c: true } ] },
  'INSERT INTO `t` (`a`, `b`, `c`) VALUES (?, ?, DEFAULT), (?, DEFAULT, ?)', [ 1, 'x', 2, true ],
  { oracleExempt: true });
add('insertOne: single document', 'insertOne', { document: { a: 1, b: 'x' } },
  'INSERT INTO `t` (`a`, `b`) VALUES (?, ?)', [ 1, 'x' ]);
add('insertOne: document with reserved-name keys', 'insertOne', { document: { limit: 1, options: 'x' } },
  'INSERT INTO `t` (`limit`, `options`) VALUES (?, ?)', [ 1, 'x' ]);
bad('insertMany: non-array rejected', 'insertMany', { documents: { a: 1 } }, 'INVALID_VALUE');
bad('insertOne: array rejected', 'insertOne', { document: [ { a: 1 } ] }, 'INVALID_VALUE');

// ============================================================
// updateMany / updateOne
// ============================================================
add('updateMany: $set', 'updateMany', { filter: { id: 1 }, update: { $set: { a: 2 } } },
  'UPDATE `t` SET `a` = ? WHERE `id` = ?', [ 2, 1 ]);
add('updateMany: plain doc → implicit $set', 'updateMany', { filter: { id: 1 }, update: { a: 2, b: 'x' } },
  'UPDATE `t` SET `a` = ?, `b` = ? WHERE `id` = ?', [ 2, 'x', 1 ]);
add('updateMany: mixed operators', 'updateMany',
  { filter: { n: { $lt: 5 } }, update: { $set: { flag: true }, $inc: { n: 1 } } },
  'UPDATE `t` SET `flag` = ?, `n` = COALESCE(`n`, 0) + ? WHERE `n` < ?', [ true, 1, 5 ]);
add('updateMany: allowAll', 'updateMany', { filter: {}, update: { $set: { a: 1 } }, opts: { allowAll: true } },
  'UPDATE `t` SET `a` = ?', [ 1 ]);
add('updateOne: LIMIT 1', 'updateOne', { filter: { id: 1 }, update: { $set: { a: 2 } } },
  'UPDATE `t` SET `a` = ? WHERE `id` = ? LIMIT 1', [ 2, 1 ]);
bad('updateMany: empty filter refused', 'updateMany', { filter: {}, update: { $set: { a: 1 } } }, 'INVALID_VALUE');
bad('updateMany: missing filter refused', 'updateMany', { update: { $set: { a: 1 } } }, 'INVALID_VALUE');
bad('updateMany: no update refused', 'updateMany', { filter: { id: 1 }, update: {} }, 'INVALID_VALUE');

// ============================================================
// deleteMany / deleteOne
// ============================================================
add('deleteMany', 'deleteMany', { filter: { id: 7 } },
  'DELETE FROM `t` WHERE `id` = ?', [ 7 ]);
add('deleteMany: allowAll', 'deleteMany', { filter: {}, opts: { allowAll: true } },
  'DELETE FROM `t`');
add('deleteOne: LIMIT 1', 'deleteOne', { filter: { id: 7 } },
  'DELETE FROM `t` WHERE `id` = ? LIMIT 1', [ 7 ]);
bad('deleteMany: empty filter refused', 'deleteMany', { filter: {} }, 'INVALID_VALUE');
bad('deleteMany: missing filter refused', 'deleteMany', {}, 'INVALID_VALUE');
bad('deleteMany: vacuous filter refused', 'deleteMany', { filter: { a: { $nin: [] } } }, 'INVALID_VALUE');
bad('updateMany: vacuous filter refused', 'updateMany', { filter: { $or: [ {} ] }, update: { $set: { a: 1 } } }, 'INVALID_VALUE');

// ============================================================
// upsert / aggregate
// ============================================================
add('upsert: identity option', 'upsert', { documents: { id: 5, a: 1 }, opts: { identity: [ 'id' ] } },
  'INSERT INTO `t` (`id`, `a`) VALUES (?, ?) ON DUPLICATE KEY UPDATE `a` = VALUES(`a`)', [ 5, 1 ]);
add('upsert: bulk with identity string', 'upsert',
  { documents: [ { id: 1, a: 'x' }, { id: 2, a: 'y' } ], opts: { identity: 'id' } },
  'INSERT INTO `t` (`id`, `a`) VALUES (?, ?), (?, ?) ON DUPLICATE KEY UPDATE `a` = VALUES(`a`)', [ 1, 'x', 2, 'y' ]);
add('upsert: identity from schema', 'upsert', { documents: { id: 5, name: 'x' }, opts: { schema: SCHEMA } },
  'INSERT INTO `t` (`id`, `name`) VALUES (?, ?) ON DUPLICATE KEY UPDATE `name` = VALUES(`name`)', [ 5, 'x' ]);
add('aggregate: passthrough', 'aggregate',
  { pipeline: [ { $group: { _id: '$k', n: { $sum: 1 } } }, { $sort: { n: -1 } } ] },
  'SELECT `k` AS `_id`, COUNT(*) AS `n` FROM `t` GROUP BY `k` ORDER BY `n` DESC');

module.exports = cases;
