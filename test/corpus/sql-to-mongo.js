// SQL string → mongo query description. Cases: { name, fn: 'toMongo', sql,
// values?, expect } — expect deep-equals the toMongo() result.

const cases = [];
const add = (name, sql, expect, values) => cases.push({ name, fn: 'toMongo', sql, values, expect });

// ============================================================
// plain SELECT → find
// ============================================================
add('select star', 'SELECT * FROM users',
  { method: 'find', collection: 'users', filter: {} });
add('select columns → projection', 'SELECT id, name FROM users',
  { method: 'find', collection: 'users', filter: {}, projection: { id: 1, name: 1 } });
add('eq number', "SELECT * FROM users WHERE age = 21",
  { method: 'find', collection: 'users', filter: { age: 21 } });
add('eq string', "SELECT * FROM users WHERE name = 'ann'",
  { method: 'find', collection: 'users', filter: { name: 'ann' } });
add('eq negative', 'SELECT * FROM t WHERE n = -5',
  { method: 'find', collection: 't', filter: { n: -5 } });
add('neq', 'SELECT * FROM t WHERE a <> 1',
  { method: 'find', collection: 't', filter: { a: { $ne: 1 } } });
add('neq !=', 'SELECT * FROM t WHERE a != 1',
  { method: 'find', collection: 't', filter: { a: { $ne: 1 } } });
add('gt', 'SELECT * FROM t WHERE a > 5',
  { method: 'find', collection: 't', filter: { a: { $gt: 5 } } });
add('gte', 'SELECT * FROM t WHERE a >= 5',
  { method: 'find', collection: 't', filter: { a: { $gte: 5 } } });
add('lt', 'SELECT * FROM t WHERE a < 5',
  { method: 'find', collection: 't', filter: { a: { $lt: 5 } } });
add('lte', 'SELECT * FROM t WHERE a <= 5',
  { method: 'find', collection: 't', filter: { a: { $lte: 5 } } });
add('flipped comparison', 'SELECT * FROM t WHERE 5 < a',
  { method: 'find', collection: 't', filter: { a: { $gt: 5 } } });
add('flipped equality', "SELECT * FROM t WHERE 'x' = a",
  { method: 'find', collection: 't', filter: { a: 'x' } });
add('AND merges distinct fields', "SELECT * FROM t WHERE a = 1 AND b = 'x'",
  { method: 'find', collection: 't', filter: { a: 1, b: 'x' } });
add('AND merges range on one field', 'SELECT * FROM t WHERE a >= 1 AND a < 9',
  { method: 'find', collection: 't', filter: { a: { $gte: 1, $lt: 9 } } });
add('AND conflict keeps $and', 'SELECT * FROM t WHERE a = 1 AND a = 2',
  { method: 'find', collection: 't', filter: { $and: [ { a: 1 }, { a: 2 } ] } });
add('OR', 'SELECT * FROM t WHERE a = 1 OR b = 2',
  { method: 'find', collection: 't', filter: { $or: [ { a: 1 }, { b: 2 } ] } });
add('OR flattens', 'SELECT * FROM t WHERE a = 1 OR b = 2 OR c = 3',
  { method: 'find', collection: 't', filter: { $or: [ { a: 1 }, { b: 2 }, { c: 3 } ] } });
add('AND of ORs', 'SELECT * FROM t WHERE (a = 1 OR b = 2) AND c = 3',
  { method: 'find', collection: 't', filter: { $or: [ { a: 1 }, { b: 2 } ], c: 3 } });
add('IN', 'SELECT * FROM t WHERE a IN (1, 2, 3)',
  { method: 'find', collection: 't', filter: { a: { $in: [ 1, 2, 3 ] } } });
add('NOT IN', "SELECT * FROM t WHERE a NOT IN ('x', 'y')",
  { method: 'find', collection: 't', filter: { a: { $nin: [ 'x', 'y' ] } } });
add('BETWEEN', 'SELECT * FROM t WHERE a BETWEEN 1 AND 5',
  { method: 'find', collection: 't', filter: { a: { $gte: 1, $lte: 5 } } });
add('NOT BETWEEN', 'SELECT * FROM t WHERE a NOT BETWEEN 1 AND 5',
  { method: 'find', collection: 't', filter: { $or: [ { a: { $lt: 1 } }, { a: { $gt: 5 } } ] } });
add('IS NULL', 'SELECT * FROM t WHERE a IS NULL',
  { method: 'find', collection: 't', filter: { a: null } });
add('IS NOT NULL', 'SELECT * FROM t WHERE a IS NOT NULL',
  { method: 'find', collection: 't', filter: { a: { $ne: null } } });
add('LIKE prefix', "SELECT * FROM t WHERE a LIKE 'foo%'",
  { method: 'find', collection: 't', filter: { a: { $regex: '^foo.*$', $options: 'i' } } });
add('LIKE substring', "SELECT * FROM t WHERE a LIKE '%foo%'",
  { method: 'find', collection: 't', filter: { a: { $regex: '^.*foo.*$', $options: 'i' } } });
add('LIKE single-char wildcard', "SELECT * FROM t WHERE a LIKE 'a_c'",
  { method: 'find', collection: 't', filter: { a: { $regex: '^a.c$', $options: 'i' } } });
add('LIKE escaped percent', "SELECT * FROM t WHERE a LIKE '100\\%'",
  { method: 'find', collection: 't', filter: { a: { $regex: '^100%$', $options: 'i' } } });
add('NOT LIKE', "SELECT * FROM t WHERE a NOT LIKE 'x%'",
  { method: 'find', collection: 't', filter: { a: { $not: { $regex: '^x.*$', $options: 'i' } } } });
add('REGEXP', "SELECT * FROM t WHERE a REGEXP '^ab+'",
  { method: 'find', collection: 't', filter: { a: { $regex: '^ab+' } } });
add('REGEXP_LIKE ci', "SELECT * FROM t WHERE REGEXP_LIKE(a, '^ab', 'i')",
  { method: 'find', collection: 't', filter: { a: { $regex: '^ab', $options: 'i' } } });
add('REGEXP_LIKE cs', "SELECT * FROM t WHERE REGEXP_LIKE(a, '^ab', 'c')",
  { method: 'find', collection: 't', filter: { a: { $regex: '^ab' } } });
add('NOT (…) negates eq', 'SELECT * FROM t WHERE NOT (a = 1)',
  { method: 'find', collection: 't', filter: { a: { $ne: 1 } } });
add('NOT (…) negates operator', 'SELECT * FROM t WHERE NOT (a > 5)',
  { method: 'find', collection: 't', filter: { a: { $not: { $gt: 5 } } } });
add('NOT of OR → $nor', 'SELECT * FROM t WHERE NOT (a = 1 OR b = 2)',
  { method: 'find', collection: 't', filter: { $nor: [ { $or: [ { a: 1 }, { b: 2 } ] } ] } });
add('MOD equality', 'SELECT * FROM t WHERE MOD(a, 4) = 1',
  { method: 'find', collection: 't', filter: { a: { $mod: [ 4, 1 ] } } });
add('JSON_LENGTH → $size', 'SELECT * FROM t WHERE JSON_LENGTH(tags) = 3',
  { method: 'find', collection: 't', filter: { tags: { $size: 3 } } });
add('JSON_CONTAINS_PATH → $exists', "SELECT * FROM t WHERE JSON_CONTAINS_PATH(meta, 'one', '$.flag')",
  { method: 'find', collection: 't', filter: { 'meta.flag': { $exists: true } } });
add('column = column → $expr', 'SELECT * FROM t WHERE a = b',
  { method: 'find', collection: 't', filter: { $expr: { $eq: [ '$a', '$b' ] } } });
add('column > column → $expr', 'SELECT * FROM t WHERE a > b',
  { method: 'find', collection: 't', filter: { $expr: { $gt: [ '$a', '$b' ] } } });
add('JSON access in where', "SELECT * FROM t WHERE meta->>'$.region' = 'west'",
  { method: 'find', collection: 't', filter: { 'meta.region': 'west' } });
add('JSON access deep index', "SELECT * FROM t WHERE meta->>'$.items[0].sku' = 'x'",
  { method: 'find', collection: 't', filter: { 'meta.items.0.sku': 'x' } });
add('JSON access in projection', "SELECT meta->>'$.region' FROM t",
  { method: 'find', collection: 't', filter: {}, projection: { 'meta.region': 1 } });

// placeholders
add('placeholder binding', 'SELECT * FROM t WHERE a = ? AND b > ?',
  { method: 'find', collection: 't', filter: { a: 'bound', b: { $gt: 9 } } }, [ 'bound', 9 ]);
add('placeholder in IN list', 'SELECT * FROM t WHERE a IN (?, ?)',
  { method: 'find', collection: 't', filter: { a: { $in: [ 1, 2 ] } } }, [ 1, 2 ]);

// order / paging
add('order by asc', 'SELECT * FROM t ORDER BY a',
  { method: 'find', collection: 't', filter: {}, sort: { a: 1 } });
add('order by desc', 'SELECT * FROM t ORDER BY a DESC',
  { method: 'find', collection: 't', filter: {}, sort: { a: -1 } });
add('order by multi', 'SELECT * FROM t ORDER BY a ASC, b DESC',
  { method: 'find', collection: 't', filter: {}, sort: { a: 1, b: -1 } });
add('limit', 'SELECT * FROM t LIMIT 10',
  { method: 'find', collection: 't', filter: {}, limit: 10 });
add('limit offset', 'SELECT * FROM t LIMIT 10 OFFSET 5',
  { method: 'find', collection: 't', filter: {}, limit: 10, skip: 5 });
add('limit comma form', 'SELECT * FROM t LIMIT 5, 10',
  { method: 'find', collection: 't', filter: {}, limit: 10, skip: 5 });
add('everything together', "SELECT id, name FROM users WHERE age >= 21 AND status = 'active' ORDER BY name DESC LIMIT 10 OFFSET 5",
  { method: 'find', collection: 'users', filter: { age: { $gte: 21 }, status: 'active' },
    projection: { id: 1, name: 1 }, sort: { name: -1 }, limit: 10, skip: 5 });

// ============================================================
// SELECT → aggregate
// ============================================================
add('group by with sum', 'SELECT dealerID, SUM(amount) AS total FROM apps GROUP BY dealerID',
  { method: 'aggregate', collection: 'apps', pipeline: [
    { $group: { _id: '$dealerID', total: { $sum: '$amount' } } },
    { $project: { _id: 0, dealerID: '$_id', total: 1 } }
  ] });
add('group by count star', 'SELECT k, COUNT(*) AS n FROM t GROUP BY k',
  { method: 'aggregate', collection: 't', pipeline: [
    { $group: { _id: '$k', n: { $sum: 1 } } },
    { $project: { _id: 0, k: '$_id', n: 1 } }
  ] });
add('count non-null column', 'SELECT k, COUNT(v) AS n FROM t GROUP BY k',
  { method: 'aggregate', collection: 't', pipeline: [
    { $group: { _id: '$k', n: { $sum: { $cond: [ { $ne: [ '$v', null ] }, 1, 0 ] } } } },
    { $project: { _id: 0, k: '$_id', n: 1 } }
  ] });
add('aggregate without group by', 'SELECT SUM(amount) AS total, AVG(amount) AS mean FROM t',
  { method: 'aggregate', collection: 't', pipeline: [
    { $group: { _id: null, total: { $sum: '$amount' }, mean: { $avg: '$amount' } } },
    { $project: { _id: 0, total: 1, mean: 1 } }
  ] });
add('compound group by', 'SELECT status, dealerID, COUNT(*) AS n FROM apps GROUP BY status, dealerID',
  { method: 'aggregate', collection: 'apps', pipeline: [
    { $group: { _id: { status: '$status', dealerID: '$dealerID' }, n: { $sum: 1 } } },
    { $project: { _id: 0, status: '$_id.status', dealerID: '$_id.dealerID', n: 1 } }
  ] });
add('group with where + having + order + limit',
  "SELECT dealerID, SUM(amount) AS total FROM apps WHERE status = 'won' GROUP BY dealerID HAVING SUM(amount) > 100 ORDER BY total DESC LIMIT 3",
  { method: 'aggregate', collection: 'apps', pipeline: [
    { $match: { status: 'won' } },
    { $group: { _id: '$dealerID', total: { $sum: '$amount' } } },
    { $match: { total: { $gt: 100 } } },
    { $project: { _id: 0, dealerID: '$_id', total: 1 } },
    { $sort: { total: -1 } },
    { $limit: 3 }
  ] });
add('having synthesizes hidden accumulator',
  'SELECT k, SUM(v) AS s FROM t GROUP BY k HAVING COUNT(*) > 5',
  { method: 'aggregate', collection: 't', pipeline: [
    { $group: { _id: '$k', s: { $sum: '$v' }, _having_0: { $sum: 1 } } },
    { $match: { _having_0: { $gt: 5 } } },
    { $project: { _id: 0, k: '$_id', s: 1 } }
  ] });
add('min/max/avg functions', 'SELECT k, MIN(v) AS lo, MAX(v) AS hi FROM t GROUP BY k',
  { method: 'aggregate', collection: 't', pipeline: [
    { $group: { _id: '$k', lo: { $min: '$v' }, hi: { $max: '$v' } } },
    { $project: { _id: 0, k: '$_id', lo: 1, hi: 1 } }
  ] });
add('expression select → $project', 'SELECT UPPER(name) AS un, amount * 2 AS dbl FROM t',
  { method: 'aggregate', collection: 't', pipeline: [
    { $project: { un: { $toUpper: '$name' }, dbl: { $multiply: [ '$amount', { $literal: 2 } ] } } }
  ] });
add('IF → $cond', 'SELECT IF(a > 5, 1, 0) AS flag FROM t',
  { method: 'aggregate', collection: 't', pipeline: [
    { $project: { flag: { $cond: {
      if: { $gt: [ '$a', { $literal: 5 } ] },
      then: { $literal: 1 },
      else: { $literal: 0 }
    } } } }
  ] });
add('CASE → $switch', "SELECT CASE WHEN n < 10 THEN 'low' ELSE 'high' END AS band FROM t",
  { method: 'aggregate', collection: 't', pipeline: [
    { $project: { band: { $switch: {
      branches: [ { case: { $lt: [ '$n', { $literal: 10 } ] }, then: 'low' } ],
      default: 'high'
    } } } }
  ] });
add('COALESCE → $ifNull', 'SELECT COALESCE(a, 0) AS v FROM t',
  { method: 'aggregate', collection: 't', pipeline: [
    { $project: { v: { $ifNull: [ '$a', { $literal: 0 } ] } } }
  ] });
add('date functions', 'SELECT YEAR(at) AS y, MONTH(at) AS m FROM t',
  { method: 'aggregate', collection: 't', pipeline: [
    { $project: { y: { $year: '$at' }, m: { $month: '$at' } } }
  ] });
add('DISTINCT single', 'SELECT DISTINCT city FROM users',
  { method: 'aggregate', collection: 'users', pipeline: [
    { $group: { _id: '$city' } },
    { $project: { _id: 0, city: '$_id' } }
  ] });
add('DISTINCT compound', 'SELECT DISTINCT city, state FROM users',
  { method: 'aggregate', collection: 'users', pipeline: [
    { $group: { _id: { city: '$city', state: '$state' } } },
    { $project: { _id: 0, city: '$_id.city', state: '$_id.state' } }
  ] });

// joins
add('LEFT JOIN → $lookup + preserving $unwind',
  'SELECT a.id, b.name FROM apps a LEFT JOIN banks b ON a.bankID = b.id WHERE a.x = 1',
  { method: 'aggregate', collection: 'apps', pipeline: [
    { $lookup: { from: 'banks', localField: 'bankID', foreignField: 'id', as: 'b' } },
    { $unwind: { path: '$b', preserveNullAndEmptyArrays: true } },
    { $match: { x: 1 } },
    { $project: { id: 1, 'b.name': 1 } }
  ] });
add('INNER JOIN → strict $unwind',
  'SELECT a.id FROM apps a INNER JOIN banks b ON a.bankID = b.id',
  { method: 'aggregate', collection: 'apps', pipeline: [
    { $lookup: { from: 'banks', localField: 'bankID', foreignField: 'id', as: 'b' } },
    { $unwind: { path: '$b', preserveNullAndEmptyArrays: false } },
    { $project: { id: 1 } }
  ] });
add('JOIN with reversed ON sides',
  'SELECT a.id FROM apps a INNER JOIN banks b ON b.id = a.bankID',
  { method: 'aggregate', collection: 'apps', pipeline: [
    { $lookup: { from: 'banks', localField: 'bankID', foreignField: 'id', as: 'b' } },
    { $unwind: { path: '$b', preserveNullAndEmptyArrays: false } },
    { $project: { id: 1 } }
  ] });
add('JOIN filter on joined field',
  "SELECT a.id FROM apps a INNER JOIN banks b ON a.bankID = b.id WHERE b.state = 'UT'",
  { method: 'aggregate', collection: 'apps', pipeline: [
    { $lookup: { from: 'banks', localField: 'bankID', foreignField: 'id', as: 'b' } },
    { $unwind: { path: '$b', preserveNullAndEmptyArrays: false } },
    { $match: { 'b.state': 'UT' } },
    { $project: { id: 1 } }
  ] });

// ============================================================
// DML
// ============================================================
add('insert single', "INSERT INTO users (name, age) VALUES ('ann', 30)",
  { method: 'insertMany', collection: 'users', documents: [ { name: 'ann', age: 30 } ] });
add('insert bulk', "INSERT INTO users (name, age) VALUES ('ann', 30), ('bo', 41)",
  { method: 'insertMany', collection: 'users', documents: [ { name: 'ann', age: 30 }, { name: 'bo', age: 41 } ] });
add('insert with placeholders', 'INSERT INTO users (name, age) VALUES (?, ?)',
  { method: 'insertMany', collection: 'users', documents: [ { name: 'cy', age: 22 } ] }, [ 'cy', 22 ]);
add('insert null', 'INSERT INTO users (name, age) VALUES (NULL, 30)',
  { method: 'insertMany', collection: 'users', documents: [ { name: null, age: 30 } ] });
add('insert on duplicate → upsert flag', "INSERT INTO users (id, name) VALUES (1, 'a') ON DUPLICATE KEY UPDATE name = VALUES(name)",
  { method: 'insertMany', collection: 'users', documents: [ { id: 1, name: 'a' } ], upsert: true });
add('update $set', "UPDATE users SET name = 'x', age = 30 WHERE id = 5",
  { method: 'updateMany', collection: 'users', filter: { id: 5 }, update: { $set: { name: 'x', age: 30 } } });
add('update increment → $inc', 'UPDATE users SET age = age + 1 WHERE id = 5',
  { method: 'updateMany', collection: 'users', filter: { id: 5 }, update: { $inc: { age: 1 } } });
add('update decrement → negative $inc', 'UPDATE users SET age = age - 2 WHERE id = 5',
  { method: 'updateMany', collection: 'users', filter: { id: 5 }, update: { $inc: { age: -2 } } });
add('update NOW() → $currentDate', 'UPDATE users SET touched = NOW() WHERE id = 5',
  { method: 'updateMany', collection: 'users', filter: { id: 5 }, update: { $currentDate: { touched: true } } });
add('update set null', 'UPDATE users SET name = NULL WHERE id = 5',
  { method: 'updateMany', collection: 'users', filter: { id: 5 }, update: { $set: { name: null } } });
add('update mixed set + inc', "UPDATE users SET age = age + 1, name = 'x' WHERE id = 5",
  { method: 'updateMany', collection: 'users', filter: { id: 5 }, update: { $inc: { age: 1 }, $set: { name: 'x' } } });
add('update no where → empty filter', 'UPDATE users SET flag = true',
  { method: 'updateMany', collection: 'users', filter: {}, update: { $set: { flag: true } } });
add('delete', 'DELETE FROM users WHERE id = 5',
  { method: 'deleteMany', collection: 'users', filter: { id: 5 } });
add('delete with OR', "DELETE FROM users WHERE id = 5 OR name = 'z'",
  { method: 'deleteMany', collection: 'users', filter: { $or: [ { id: 5 }, { name: 'z' } ] } });
add('delete limit 1 → deleteOne', 'DELETE FROM users WHERE id = 5 LIMIT 1',
  { method: 'deleteOne', collection: 'users', filter: { id: 5 } });
add('delete all', 'DELETE FROM users',
  { method: 'deleteMany', collection: 'users', filter: {} });

// ============================================================
// unsupported SQL → clear errors
// ============================================================
const bad = (name, sql) => cases.push({ name, fn: 'toMongo', sql, error: 'UNSUPPORTED_SQL' });
bad('UNION rejected', 'SELECT a FROM t UNION SELECT a FROM u');
bad('CTE rejected', 'WITH x AS (SELECT 1) SELECT * FROM x');
bad('window function rejected', 'SELECT ROW_NUMBER() OVER (ORDER BY a) AS rn FROM t');
bad('subquery in where rejected', 'SELECT * FROM t WHERE a IN (SELECT a FROM u)');
bad('RIGHT JOIN rejected', 'SELECT * FROM a RIGHT JOIN b ON a.x = b.y');
bad('multiple statements rejected', 'SELECT 1 FROM t; SELECT 2 FROM t');
bad('unknown function in where rejected', 'SELECT * FROM t WHERE SOUNDEX(a) = SOUNDEX(b)');
bad('DELETE LIMIT 3 rejected', 'DELETE FROM t WHERE a = 1 LIMIT 3');
bad('garbage rejected', 'THIS IS NOT SQL');

// a quoted identifier must never become a mongo operator key
bad('$where column rejected', "SELECT * FROM users WHERE `$where` = 'sleep(100000)'");
bad('$where column rejected inside AND', "SELECT * FROM users WHERE tenant = 1 AND `$where` = 'this.a'");
bad('$-column in projection rejected', 'SELECT `$x` FROM t');
bad('$-column in ORDER BY rejected', 'SELECT * FROM t ORDER BY `$natural`');
bad('$-segment in JSON path rejected', "SELECT * FROM t WHERE meta->>'$.$where' = 1");
bad('$-alias rejected', 'SELECT a + 1 AS `$out` FROM t');
bad('$-alias on aggregate rejected', 'SELECT SUM(a) AS `$sum` FROM t GROUP BY b');
bad('_id alias on aggregate rejected', 'SELECT SUM(a) AS _id FROM t GROUP BY b');
bad('$-column in INSERT rejected', 'INSERT INTO t (`$set`) VALUES (1)');
bad('$-column in UPDATE SET rejected', 'UPDATE users SET `$rename` = 1 WHERE id = 1');
bad('$-join alias rejected', 'SELECT u.id FROM users u JOIN s `$x` ON `$x`.uid = u.id');
bad('__proto__ column rejected', 'SELECT `__proto__` FROM users');
cases.push({
  name: '$expr column with bound object rejected', fn: 'toMongo',
  sql: 'SELECT * FROM users WHERE `$expr` = ?', values: [ { $function: { body: 'function(){return true}', args: [], lang: 'js' } } ],
  error: 'UNSUPPORTED_SQL'
});
// a bound value must never become an operator object
cases.push({ name: 'bound operator object rejected', fn: 'toMongo', sql: 'SELECT * FROM users WHERE password = ?', values: [ { $ne: null } ], error: 'INVALID_VALUE' });
cases.push({ name: 'bound nested operator object rejected', fn: 'toMongo', sql: 'SELECT * FROM users WHERE a IN (?, ?)', values: [ 1, [ { b: { $gt: 0 } } ] ], error: 'INVALID_VALUE' });
add('bound plain object still allowed', 'SELECT * FROM t WHERE a = ?',
  { method: 'find', collection: 't', filter: { a: { b: 1 } } }, [ { b: 1 } ]);
add('$ inside a name is still a field', 'SELECT * FROM t WHERE `a$b` = 1',
  { method: 'find', collection: 't', filter: { a$b: 1 } });
bad('COUNT DISTINCT rejected', 'SELECT COUNT(DISTINCT a) AS n FROM t GROUP BY b');

module.exports = cases;
