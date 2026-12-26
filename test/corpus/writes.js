// UPDATE / INSERT / UPSERT / DELETE builders.

const DATE = new Date('2024-01-15T10:30:00.000Z');

const cases = [];
const add = (name, fn, params, sql, values = [], extra = {}) =>
  cases.push({ name, fn, table: 't', params, expect: { sql, values }, ...extra });

// ============================================================
// updates — $set
// ============================================================
add('$set one column', 'update', { id: 1, options: { $set: { a: 2 } } },
  'UPDATE `t` SET `a` = ? WHERE `id` = ?', [ 2, 1 ]);
add('$set two columns', 'update', { id: 1, options: { $set: { a: 2, b: 'x' } } },
  'UPDATE `t` SET `a` = ?, `b` = ? WHERE `id` = ?', [ 2, 'x', 1 ]);
add('$set null → NULL literal', 'update', { id: 1, options: { $set: { a: null } } },
  'UPDATE `t` SET `a` = NULL WHERE `id` = ?', [ 1 ]);
add('$set date', 'update', { id: 1, options: { $set: { at: DATE } } },
  'UPDATE `t` SET `at` = ? WHERE `id` = ?', [ DATE, 1 ]);
add('$set bool', 'update', { id: 1, options: { $set: { active: false } } },
  'UPDATE `t` SET `active` = ? WHERE `id` = ?', [ false, 1 ]);
add('$set object → JSON text', 'update', { id: 1, options: { $set: { meta: { a: 1 } } } },
  'UPDATE `t` SET `meta` = ? WHERE `id` = ?', [ '{"a":1}', 1 ]);
add('$set array → JSON text', 'update', { id: 1, options: { $set: { tags: [ 'x' ] } } },
  'UPDATE `t` SET `tags` = ? WHERE `id` = ?', [ '["x"]', 1 ]);
add('$set nested path → JSON_SET', 'update', { id: 1, options: { $set: { 'meta.a': 2 } } },
  "UPDATE `t` SET `meta` = JSON_SET(COALESCE(`meta`, JSON_OBJECT()), '$.a', ?) WHERE `id` = ?", [ 2, 1 ]);
add('$set two nested paths compose', 'update', { id: 1, options: { $set: { 'meta.a': 1, 'meta.b': 2 } } },
  "UPDATE `t` SET `meta` = JSON_SET(JSON_SET(COALESCE(`meta`, JSON_OBJECT()), '$.a', ?), '$.b', ?) WHERE `id` = ?",
  [ 1, 2, 1 ]);
add('$set nested object value → CAST', 'update', { id: 1, options: { $set: { 'meta.dim': { w: 3 } } } },
  "UPDATE `t` SET `meta` = JSON_SET(COALESCE(`meta`, JSON_OBJECT()), '$.dim', CAST(? AS JSON)) WHERE `id` = ?",
  [ '{"w":3}', 1 ]);
add('$set nested null → JSON null', 'update', { id: 1, options: { $set: { 'meta.gone': null } } },
  "UPDATE `t` SET `meta` = JSON_SET(COALESCE(`meta`, JSON_OBJECT()), '$.gone', CAST('null' AS JSON)) WHERE `id` = ?",
  [ 1 ]);
add('$set deep nested path', 'update', { id: 1, options: { $set: { 'meta.a.b.c': 9 } } },
  "UPDATE `t` SET `meta` = JSON_SET(COALESCE(`meta`, JSON_OBJECT()), '$.a.b.c', ?) WHERE `id` = ?", [ 9, 1 ]);

// plain body → implicit $set (PATCH-style body)
add('plain updates doc → $set', 'update', { id: 1, updates: { a: 2, b: 'x' } },
  'UPDATE `t` SET `a` = ?, `b` = ? WHERE `id` = ?', [ 2, 'x', 1 ]);
add('updates in options', 'update', { id: 1, options: { updates: { a: 2 } } },
  'UPDATE `t` SET `a` = ? WHERE `id` = ?', [ 2, 1 ]);
add('updates doc with operators passes through', 'update', { id: 1, updates: { $inc: { n: 1 } } },
  'UPDATE `t` SET `n` = COALESCE(`n`, 0) + ? WHERE `id` = ?', [ 1, 1 ]);

// ============================================================
// updates — other operators
// ============================================================
add('$unset plain → NULL', 'update', { id: 1, options: { $unset: { a: '' } } },
  'UPDATE `t` SET `a` = NULL WHERE `id` = ?', [ 1 ]);
add('$unset nested → JSON_REMOVE', 'update', { id: 1, options: { $unset: { 'meta.a': '' } } },
  "UPDATE `t` SET `meta` = JSON_REMOVE(COALESCE(`meta`, JSON_OBJECT()), '$.a') WHERE `id` = ?", [ 1 ]);
add('$set + $unset on same JSON column compose', 'update',
  { id: 1, options: { $set: { 'meta.a': 1 }, $unset: { 'meta.b': '' } } },
  "UPDATE `t` SET `meta` = JSON_REMOVE(JSON_SET(COALESCE(`meta`, JSON_OBJECT()), '$.a', ?), '$.b') WHERE `id` = ?",
  [ 1, 1 ]);
add('$inc positive', 'update', { id: 1, options: { $inc: { n: 5 } } },
  'UPDATE `t` SET `n` = COALESCE(`n`, 0) + ? WHERE `id` = ?', [ 5, 1 ]);
add('$inc negative', 'update', { id: 1, options: { $inc: { n: -2 } } },
  'UPDATE `t` SET `n` = COALESCE(`n`, 0) + ? WHERE `id` = ?', [ -2, 1 ]);
add('$inc two columns', 'update', { id: 1, options: { $inc: { n: 1, m: 2 } } },
  'UPDATE `t` SET `n` = COALESCE(`n`, 0) + ?, `m` = COALESCE(`m`, 0) + ? WHERE `id` = ?', [ 1, 2, 1 ]);
add('$mul', 'update', { id: 1, options: { $mul: { n: 3 } } },
  'UPDATE `t` SET `n` = COALESCE(`n`, 1) * ? WHERE `id` = ?', [ 3, 1 ]);
add('$min', 'update', { id: 1, options: { $min: { n: 10 } } },
  'UPDATE `t` SET `n` = IF(`n` IS NULL OR `n` > ?, ?, `n`) WHERE `id` = ?', [ 10, 10, 1 ]);
add('$max', 'update', { id: 1, options: { $max: { n: 10 } } },
  'UPDATE `t` SET `n` = IF(`n` IS NULL OR `n` < ?, ?, `n`) WHERE `id` = ?', [ 10, 10, 1 ]);
add('$currentDate true', 'update', { id: 1, options: { $currentDate: { at: true } } },
  'UPDATE `t` SET `at` = NOW() WHERE `id` = ?', [ 1 ]);
add('$currentDate $type date', 'update', { id: 1, options: { $currentDate: { at: { $type: 'date' } } } },
  'UPDATE `t` SET `at` = NOW() WHERE `id` = ?', [ 1 ]);
add('$push single', 'update', { id: 1, options: { $push: { tags: 'x' } } },
  "UPDATE `t` SET `tags` = JSON_ARRAY_APPEND(COALESCE(`tags`, JSON_ARRAY()), '$', ?) WHERE `id` = ?", [ 'x', 1 ]);
add('$push object member', 'update', { id: 1, options: { $push: { tags: { k: 1 } } } },
  "UPDATE `t` SET `tags` = JSON_ARRAY_APPEND(COALESCE(`tags`, JSON_ARRAY()), '$', CAST(? AS JSON)) WHERE `id` = ?",
  [ '{"k":1}', 1 ]);
add('$push $each', 'update', { id: 1, options: { $push: { tags: { $each: [ 'x', 'y' ] } } } },
  "UPDATE `t` SET `tags` = JSON_ARRAY_APPEND(COALESCE(`tags`, JSON_ARRAY()), '$', ?, '$', ?) WHERE `id` = ?",
  [ 'x', 'y', 1 ]);
add('$setOnInsert ignored on plain update', 'update',
  { id: 1, options: { $set: { a: 1 }, $setOnInsert: { b: 2 } } },
  'UPDATE `t` SET `a` = ? WHERE `id` = ?', [ 1, 1 ]);
add('mixed operators', 'update', { id: 1, options: { $set: { a: 'x' }, $inc: { n: 1 }, $unset: { b: '' } } },
  'UPDATE `t` SET `a` = ?, `n` = COALESCE(`n`, 0) + ?, `b` = NULL WHERE `id` = ?', [ 'x', 1, 1 ]);

// update filters and guards
add('update with operator filter', 'update', { n: { $lt: 5 }, options: { $set: { flag: true } } },
  'UPDATE `t` SET `flag` = ? WHERE `n` < ?', [ true, 5 ]);
add('update with where key', 'update', { where: { id: 3 }, updates: { a: 1 } },
  'UPDATE `t` SET `a` = ? WHERE `id` = ?', [ 1, 3 ]);
add('update with limit', 'update', { id: 1, limit: 1, options: { $set: { a: 2 } } },
  'UPDATE `t` SET `a` = ? WHERE `id` = ? LIMIT 1', [ 2, 1 ]);
add('update allowAll', 'update', { options: { $set: { a: 1 } } },
  'UPDATE `t` SET `a` = ?', [ 1 ], { opts: { allowAll: true } });
cases.push({ name: 'update without filter rejected', fn: 'update',
  table: 't', params: { options: { $set: { a: 1 } } }, error: 'INVALID_VALUE' });
cases.push({ name: 'update without updates rejected', fn: 'update',
  table: 't', params: { id: 1 }, error: 'INVALID_VALUE' });
cases.push({ name: 'conflicting plain updates rejected', fn: 'update',
  table: 't', params: { id: 1, options: { $set: { a: 1 }, $inc: { a: 2 } } }, error: 'INVALID_VALUE' });
cases.push({ name: '$rename unsupported', fn: 'update',
  table: 't', params: { id: 1, updates: { $rename: { a: 'b' } } }, error: 'UNSUPPORTED_OPERATOR' });
cases.push({ name: '$pull unsupported', fn: 'update',
  table: 't', params: { id: 1, updates: { $pull: { tags: 'x' } } }, error: 'UNSUPPORTED_OPERATOR' });
cases.push({ name: '$addToSet unsupported', fn: 'update',
  table: 't', params: { id: 1, updates: { $addToSet: { tags: 'x' } } }, error: 'UNSUPPORTED_OPERATOR' });
cases.push({ name: '$inc non-number rejected', fn: 'update',
  table: 't', params: { id: 1, updates: { $inc: { n: 'x' } } }, error: 'INVALID_VALUE' });
cases.push({ name: 'nested $inc unsupported', fn: 'update',
  table: 't', params: { id: 1, updates: { $inc: { 'meta.n': 1 } } }, error: 'UNSUPPORTED_OPERATOR' });

// ============================================================
// inserts
// ============================================================
add('insert single record', 'insert', { values: { a: 1, b: 'x' } },
  'INSERT INTO `t` (`a`, `b`) VALUES (?, ?)', [ 1, 'x' ]);
add('insert values in options', 'insert', { options: { values: { a: 1 } } },
  'INSERT INTO `t` (`a`) VALUES (?)', [ 1 ]);
add('insert bare record (bare POST body)', 'insert', { a: 1, b: 'x' },
  'INSERT INTO `t` (`a`, `b`) VALUES (?, ?)', [ 1, 'x' ]);
add('insert bulk homogeneous', 'insert', { values: [ { a: 1 }, { a: 2 } ] },
  'INSERT INTO `t` (`a`) VALUES (?), (?)', [ 1, 2 ]);
add('insert bulk heterogeneous → DEFAULT fill', 'insert', { values: [ { a: 1, b: 'x' }, { a: 2, c: true } ] },
  'INSERT INTO `t` (`a`, `b`, `c`) VALUES (?, ?, DEFAULT), (?, DEFAULT, ?)', [ 1, 'x', 2, true ],
  { oracleExempt: true });
add('insert null value', 'insert', { values: { a: null, b: 1 } },
  'INSERT INTO `t` (`a`, `b`) VALUES (NULL, ?)', [ 1 ]);
add('insert date value', 'insert', { values: { at: DATE } },
  'INSERT INTO `t` (`at`) VALUES (?)', [ DATE ]);
add('insert object → JSON text', 'insert', { values: { meta: { a: 1 } } },
  'INSERT INTO `t` (`meta`) VALUES (?)', [ '{"a":1}' ]);
add('insert array of arrays value', 'insert', { values: { grid: [ [ 1 ], [ 2 ] ] } },
  'INSERT INTO `t` (`grid`) VALUES (?)', [ '[[1],[2]]' ]);
add('insert array params (bulk bare)', 'insert', [ { a: 1 }, { b: 2 } ],
  'INSERT INTO `t` (`a`, `b`) VALUES (?, DEFAULT), (DEFAULT, ?)', [ 1, 2 ], { oracleExempt: true });
cases.push({ name: 'insert empty values rejected', fn: 'insert', table: 't', params: { values: [] }, error: 'INVALID_VALUE' });
cases.push({ name: 'insert empty record rejected', fn: 'insert', table: 't', params: { values: {} }, error: 'INVALID_VALUE' });
cases.push({ name: 'insert dotted key rejected', fn: 'insert', table: 't', params: { values: { 'a.b': 1 } }, error: 'INVALID_VALUE' });

// ============================================================
// upserts
// ============================================================
add('upsert single with identity column', 'upsert', { values: { id: 5, a: 1 }, columns: [ 'id' ] },
  'INSERT INTO `t` (`id`, `a`) VALUES (?, ?) ON DUPLICATE KEY UPDATE `a` = VALUES(`a`)', [ 5, 1 ]);
add('upsert identity as string', 'upsert', { values: { id: 5, a: 1 }, columns: 'id' },
  'INSERT INTO `t` (`id`, `a`) VALUES (?, ?) ON DUPLICATE KEY UPDATE `a` = VALUES(`a`)', [ 5, 1 ]);
add('upsert bulk', 'upsert', { values: [ { id: 1, a: 'x' }, { id: 2, a: 'y' } ], columns: [ 'id' ] },
  'INSERT INTO `t` (`id`, `a`) VALUES (?, ?), (?, ?) ON DUPLICATE KEY UPDATE `a` = VALUES(`a`)', [ 1, 'x', 2, 'y' ]);
add('upsert identity from schema primary', 'upsert', { values: { id: 5, a: 1 } },
  'INSERT INTO `t` (`id`, `a`) VALUES (?, ?) ON DUPLICATE KEY UPDATE `a` = VALUES(`a`)', [ 5, 1 ],
  { opts: { schema: { meta: { primaryColumn: 'id' }, columns: { id: {}, a: {} } } } });
add('upsert no identity → all columns updated', 'upsert', { values: { a: 1, b: 2 } },
  'INSERT INTO `t` (`a`, `b`) VALUES (?, ?) ON DUPLICATE KEY UPDATE `a` = VALUES(`a`), `b` = VALUES(`b`)', [ 1, 2 ]);
add('upsert columns in options', 'upsert', { options: { values: { id: 1, a: 2 }, columns: [ 'id' ] } },
  'INSERT INTO `t` (`id`, `a`) VALUES (?, ?) ON DUPLICATE KEY UPDATE `a` = VALUES(`a`)', [ 1, 2 ]);
cases.push({ name: 'upsert all-identity rejected', fn: 'upsert',
  table: 't', params: { values: { id: 1 }, columns: [ 'id' ] }, error: 'INVALID_VALUE' });
cases.push({
  name: 'upsert postgres → ON CONFLICT', fn: 'upsert',
  table: 't', params: { values: { id: 1, a: 2 }, columns: [ 'id' ] },
  opts: { dialect: 'postgres' }, oracleExempt: true,
  expect: {
    sql: 'INSERT INTO "t" ("id", "a") VALUES ($1, $2) ON CONFLICT ("id") DO UPDATE SET "a" = EXCLUDED."a"',
    values: [ 1, 2 ]
  }
});

// ============================================================
// deletes
// ============================================================
add('delete by id', 'delete', { id: 7 }, 'DELETE FROM `t` WHERE `id` = ?', [ 7 ]);
add('delete with operators', 'delete', { n: { $lt: 0 } }, 'DELETE FROM `t` WHERE `n` < ?', [ 0 ]);
add('delete with $or', 'delete', { $or: [ { a: 1 }, { b: 2 } ] },
  'DELETE FROM `t` WHERE ((`a` = ?) OR (`b` = ?))', [ 1, 2 ]);
add('delete with where key', 'delete', { where: { id: 7 } }, 'DELETE FROM `t` WHERE `id` = ?', [ 7 ]);
add('delete with limit', 'delete', { id: 7, limit: 1 }, 'DELETE FROM `t` WHERE `id` = ? LIMIT 1', [ 7 ]);
add('delete allowAll', 'delete', {}, 'DELETE FROM `t`', [], { opts: { allowAll: true } });
add('delete JSON path filter', 'delete', { 'meta.flag': true },
  "DELETE FROM `t` WHERE `meta`->>'$.flag' = ?", [ true ]);
cases.push({ name: 'unfiltered delete rejected', fn: 'delete', table: 't', params: {}, error: 'INVALID_VALUE' });

// the guard is about what the filter restricts, not whether WHERE is empty:
// each of these compiles to a WHERE that is present and matches every row
const UNRESTRICTED = {
  'empty $nin': { a: { $nin: [] } },
  '$and of empty filter': { $and: [ {} ] },
  '$or with an empty branch': { $or: [ { a: 1 }, {} ] },
  '$comment only': { a: { $comment: 'x' } },
  '$nor of empty $in': { $nor: [ { a: { $in: [] } } ] },
  '$not of empty $in': { a: { $not: { $in: [] } } },
  'row-independent $expr': { $expr: { $eq: [ 1, 1 ] } },
  '$expr over literals only': { $expr: { $eq: [ { $literal: '$a' }, { $literal: '$a' } ] } },
  'nested': { $and: [ { $or: [ { a: { $nin: [] } }, { b: 2 } ] }, { c: { $comment: 'x' } } ] },
  'empty where key': { where: {} }
}
for (const label in UNRESTRICTED) {
  cases.push({ name: `delete refused: ${label}`, fn: 'delete', table: 't', params: UNRESTRICTED[label], error: 'INVALID_VALUE' });
  cases.push({
    name: `update refused: ${label}`, fn: 'update', table: 't',
    params: { ...UNRESTRICTED[label], updates: { a: 1 } }, error: 'INVALID_VALUE'
  });
}

add('delete: 1 = 1 allowed with allowAll', 'delete', { a: { $nin: [] } },
  'DELETE FROM `t` WHERE 1 = 1', [], { opts: { allowAll: true } });
add('delete: restricting filter beside a vacuous one', 'delete', { a: { $nin: [] }, id: 7 },
  'DELETE FROM `t` WHERE 1 = 1 AND `id` = ?', [ 7 ]);
add('delete: $expr on a column still allowed', 'delete', { $expr: { $gt: [ '$a', '$b' ] } },
  'DELETE FROM `t` WHERE ((`a` > `b`))');
add('delete: where beside top-level keys', 'delete', { tenant_id: 42, where: { id: 7 } },
  'DELETE FROM `t` WHERE ((`tenant_id` = ?) AND (`id` = ?))', [ 42, 7 ]);
cases.push({ name: 'delete limit out of range rejected', fn: 'delete', table: 't', params: { id: 1, limit: '9'.repeat(30) }, error: 'INVALID_VALUE' });

// dialect seam
cases.push({
  name: 'find postgres dialect', fn: 'find',
  table: 't', params: { a: 1, 'meta.x': 'y', limit: 5 },
  opts: { dialect: 'postgres' }, oracleExempt: true,
  expect: {
    sql: `SELECT * FROM "t" WHERE "a" = $1 AND "meta"#>>'{x}' = $2 LIMIT 5`,
    values: [ 1, 'y' ]
  }
});
cases.push({
  name: 'unknown dialect rejected', fn: 'find',
  table: 't', params: {}, opts: { dialect: 'oracle' }, error: 'INVALID_VALUE'
});

module.exports = cases;
