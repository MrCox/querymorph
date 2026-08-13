// Aggregation pipelines → layered SQL. Cases use fn: 'aggregate' with
// { table, pipeline, opts } and exact expected SQL.

const SCHEMA = {
  meta: { primaryColumn: 'id' },
  columns: { id: { type: 'int' }, items: { type: 'json' }, customer: { type: 'varchar' }, amount: { type: 'decimal' } }
}

const cases = [];
const add = (name, pipeline, sql, values = [], extra = {}) =>
  cases.push({ name, fn: 'aggregate', table: 't', pipeline, expect: { sql, values }, ...extra });

// single stages
add('$match alone', [ { $match: { a: 1 } } ], 'SELECT * FROM `t` WHERE `a` = ?', [ 1 ]);
add('$match empty', [ { $match: {} } ], 'SELECT * FROM `t`');
add('$sort alone', [ { $sort: { a: -1 } } ], 'SELECT * FROM `t` ORDER BY `a` DESC');
add('$limit alone', [ { $limit: 5 } ], 'SELECT * FROM `t` LIMIT 5');
add('$skip alone', [ { $skip: 10 } ], 'SELECT * FROM `t` LIMIT 18446744073709551615 OFFSET 10');
add('$count alone', [ { $count: 'total' } ], 'SELECT COUNT(*) AS `total` FROM `t`');
add('empty pipeline', [], 'SELECT * FROM `t`');

// stage fusion (no unnecessary nesting)
add('match+sort+limit fuse', [ { $match: { a: 1 } }, { $sort: { b: 1 } }, { $limit: 10 } ],
  'SELECT * FROM `t` WHERE `a` = ? ORDER BY `b` ASC LIMIT 10', [ 1 ]);
add('match+match fuse (AND)', [ { $match: { a: 1 } }, { $match: { b: 2 } } ],
  'SELECT * FROM `t` WHERE `a` = ? AND `b` = ?', [ 1, 2 ]);
add('skip+limit fuse', [ { $skip: 20 }, { $limit: 10 } ],
  'SELECT * FROM `t` LIMIT 10 OFFSET 20', []);
add('limit then limit → min', [ { $limit: 10 }, { $limit: 3 } ], 'SELECT * FROM `t` LIMIT 3');
add('limit then skip wraps (order matters)', [ { $limit: 10 }, { $skip: 3 } ],
  'SELECT * FROM (SELECT * FROM `t` LIMIT 10) AS jt1 LIMIT 18446744073709551615 OFFSET 3');

// match after sort/limit wraps (applies to the truncated set)
add('match after limit wraps', [ { $limit: 10 }, { $match: { a: 1 } } ],
  'SELECT * FROM (SELECT * FROM `t` LIMIT 10) AS jt1 WHERE `a` = ?', [ 1 ]);

// $project
add('$project passthrough fields', [ { $project: { a: 1, b: 1 } } ],
  'SELECT `a` AS `a`, `b` AS `b` FROM `t`');
add('$project rename', [ { $project: { total: '$amount' } } ],
  'SELECT `amount` AS `total` FROM `t`');
add('$project dotted source', [ { $project: { city: '$meta.city' } } ],
  "SELECT `meta`->>'$.city' AS `city` FROM `t`");
add('$project arithmetic', [ { $project: { doubled: { $multiply: [ '$amount', 2 ] } } } ],
  'SELECT (`amount` * ?) AS `doubled` FROM `t`', [ 2 ]);
add('$project concat', [ { $project: { full: { $concat: [ '$first', ' ', '$last' ] } } } ],
  'SELECT CONCAT(`first`, ?, `last`) AS `full` FROM `t`', [ ' ' ]);
add('$project $cond', [ { $project: { size: { $cond: { if: { $gte: [ '$n', 10 ] }, then: 'big', else: 'small' } } } } ],
  'SELECT IF((`n` >= ?), ?, ?) AS `size` FROM `t`', [ 10, 'big', 'small' ]);
add('$project $switch', [ { $project: { band: { $switch: { branches: [
    { case: { $lt: [ '$n', 10 ] }, then: 'low' },
    { case: { $lt: [ '$n', 100 ] }, then: 'mid' }
  ], default: 'high' } } } } ],
  'SELECT (CASE WHEN (`n` < ?) THEN ? WHEN (`n` < ?) THEN ? ELSE ? END) AS `band` FROM `t`',
  [ 10, 'low', 100, 'mid', 'high' ]);
add('$project $ifNull', [ { $project: { v: { $ifNull: [ '$a', 0 ] } } } ],
  'SELECT COALESCE(`a`, ?) AS `v` FROM `t`', [ 0 ]);
add('$project $toUpper of concat', [ { $project: { u: { $toUpper: { $concat: [ '$a', '$b' ] } } } } ],
  'SELECT UPPER(CONCAT(`a`, `b`)) AS `u` FROM `t`');
add('$project date parts', [ { $project: { y: { $year: '$at' }, m: { $month: '$at' } } } ],
  'SELECT YEAR(`at`) AS `y`, MONTH(`at`) AS `m` FROM `t`');
add('$project $dateToString', [ { $project: { d: { $dateToString: { format: '%Y-%m-%d', date: '$at' } } } } ],
  'SELECT DATE_FORMAT(`at`, ?) AS `d` FROM `t`', [ '%Y-%m-%d' ]);
add('$project then $match wraps', [ { $project: { big: '$amount' } }, { $match: { big: { $gt: 5 } } } ],
  'SELECT * FROM (SELECT `amount` AS `big` FROM `t`) AS jt1 WHERE `big` > ?', [ 5 ]);
add('match before project fuses', [ { $match: { a: 1 } }, { $project: { b: 1 } } ],
  'SELECT `b` AS `b` FROM `t` WHERE `a` = ?', [ 1 ]);

// $addFields
add('$addFields keeps *', [ { $addFields: { doubled: { $multiply: [ '$n', 2 ] } } } ],
  'SELECT *, (`n` * ?) AS `doubled` FROM `t`', [ 2 ]);
add('$set alias of $addFields', [ { $set: { flag: { $gt: [ '$n', 0 ] } } } ],
  'SELECT *, (`n` > ?) AS `flag` FROM `t`', [ 0 ]);

// $group
add('$group by field with accumulators',
  [ { $group: { _id: '$dealer', total: { $sum: '$amount' }, n: { $sum: 1 }, avg: { $avg: '$amount' } } } ],
  'SELECT `dealer` AS `_id`, SUM(`amount`) AS `total`, COUNT(*) AS `n`, AVG(`amount`) AS `avg` FROM `t` GROUP BY `dealer`');
add('$group _id null (whole table)',
  [ { $group: { _id: null, total: { $sum: '$amount' } } } ],
  'SELECT NULL AS `_id`, SUM(`amount`) AS `total` FROM `t`');
add('$group compound key',
  [ { $group: { _id: { d: '$dealer', s: '$status' }, n: { $sum: 1 } } } ],
  'SELECT `dealer` AS `d`, `status` AS `s`, COUNT(*) AS `n` FROM `t` GROUP BY `dealer`, `status`');
add('$group min/max/stddev',
  [ { $group: { _id: '$k', lo: { $min: '$v' }, hi: { $max: '$v' }, sd: { $stdDevPop: '$v' } } } ],
  'SELECT `k` AS `_id`, MIN(`v`) AS `lo`, MAX(`v`) AS `hi`, STDDEV_POP(`v`) AS `sd` FROM `t` GROUP BY `k`');
add('$group $push', [ { $group: { _id: '$k', all: { $push: '$v' } } } ],
  'SELECT `k` AS `_id`, JSON_ARRAYAGG(`v`) AS `all` FROM `t` GROUP BY `k`');
add('$group $first → ANY_VALUE', [ { $group: { _id: '$k', one: { $first: '$v' } } } ],
  'SELECT `k` AS `_id`, ANY_VALUE(`v`) AS `one` FROM `t` GROUP BY `k`');
add('$group $count accumulator', [ { $group: { _id: '$k', n: { $count: {} } } } ],
  'SELECT `k` AS `_id`, COUNT(*) AS `n` FROM `t` GROUP BY `k`');
add('$group by expression', [ { $group: { _id: { $year: '$at' }, n: { $sum: 1 } } } ],
  'SELECT YEAR(`at`) AS `_id`, COUNT(*) AS `n` FROM `t` GROUP BY YEAR(`at`)');
add('$group by dotted path', [ { $group: { _id: '$meta.region', n: { $sum: 1 } } } ],
  "SELECT `meta`->>'$.region' AS `_id`, COUNT(*) AS `n` FROM `t` GROUP BY `meta`->>'$.region'");
add('$group sum of expression', [ { $group: { _id: '$k', rev: { $sum: { $multiply: [ '$price', '$qty' ] } } } } ],
  'SELECT `k` AS `_id`, SUM((`price` * `qty`)) AS `rev` FROM `t` GROUP BY `k`');

// group + downstream stages
add('group then match (HAVING semantics)',
  [ { $group: { _id: '$k', n: { $sum: 1 } } }, { $match: { n: { $gte: 5 } } } ],
  'SELECT * FROM (SELECT `k` AS `_id`, COUNT(*) AS `n` FROM `t` GROUP BY `k`) AS jt1 WHERE `n` >= ?', [ 5 ]);
add('group then sort+limit (fuse into outer)',
  [ { $group: { _id: '$k', n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 3 } ],
  'SELECT `k` AS `_id`, COUNT(*) AS `n` FROM `t` GROUP BY `k` ORDER BY `n` DESC LIMIT 3');
add('match group match sort limit',
  [ { $match: { active: true } },
    { $group: { _id: '$k', n: { $sum: 1 } } },
    { $match: { n: { $gt: 2 } } },
    { $sort: { n: -1 } },
    { $limit: 10 } ],
  'SELECT * FROM (SELECT `k` AS `_id`, COUNT(*) AS `n` FROM `t` WHERE `active` = ? GROUP BY `k`) AS jt1 WHERE `n` > ? ORDER BY `n` DESC LIMIT 10',
  [ true, 2 ]);
add('group then project renames',
  [ { $group: { _id: '$k', n: { $sum: 1 } } }, { $project: { kind: '$_id', count: '$n' } } ],
  'SELECT `_id` AS `kind`, `n` AS `count` FROM (SELECT `k` AS `_id`, COUNT(*) AS `n` FROM `t` GROUP BY `k`) AS jt1');
add('group then count',
  [ { $group: { _id: '$k' } }, { $count: 'groups' } ],
  'SELECT COUNT(*) AS `groups` FROM (SELECT `k` AS `_id` FROM `t` GROUP BY `k`) AS jt1');
add('sort ignored before group (wrapped)',
  [ { $sort: { a: 1 } }, { $group: { _id: '$k', n: { $sum: 1 } } } ],
  'SELECT `k` AS `_id`, COUNT(*) AS `n` FROM (SELECT * FROM `t` ORDER BY `a` ASC) AS jt1 GROUP BY `k`');

// $unwind (JSON_TABLE — oracle exempt)
add('$unwind with schema', [ { $unwind: '$items' } ],
  "SELECT `id`, JSON_UNQUOTE(jt1.item) AS `items`, `customer`, `amount` FROM `t` CROSS JOIN JSON_TABLE(`items`, '$[*]' COLUMNS (item JSON PATH '$')) AS jt1",
  [], { opts: { schema: SCHEMA }, oracleExempt: true });
add('$unwind object form', [ { $unwind: { path: '$items' } } ],
  "SELECT `id`, JSON_UNQUOTE(jt1.item) AS `items`, `customer`, `amount` FROM `t` CROSS JOIN JSON_TABLE(`items`, '$[*]' COLUMNS (item JSON PATH '$')) AS jt1",
  [], { opts: { schema: SCHEMA }, oracleExempt: true });
add('$unwind then group',
  [ { $unwind: '$items' }, { $group: { _id: '$items', n: { $sum: 1 } } } ],
  "SELECT `items` AS `_id`, COUNT(*) AS `n` FROM (SELECT `id`, JSON_UNQUOTE(jt1.item) AS `items`, `customer`, `amount` FROM `t` CROSS JOIN JSON_TABLE(`items`, '$[*]' COLUMNS (item JSON PATH '$')) AS jt1) AS jt2 GROUP BY `items`",
  [], { opts: { schema: SCHEMA }, oracleExempt: true });

// $lookup
add('$lookup basic',
  [ { $lookup: { from: 'banks', localField: 'bankID', foreignField: 'id', as: 'bank' } } ],
  "SELECT *, COALESCE((SELECT JSON_ARRAYAGG(JSON_OBJECT('id', jt1.`id`, 'name', jt1.`name`)) FROM `banks` AS jt1 WHERE jt1.`id` = `bankID`), JSON_ARRAY()) AS `bank` FROM `t`",
  [], { opts: { schemas: { banks: { columns: { id: { type: 'int' }, name: { type: 'varchar' } } } } } });
add('$lookup then match on base field',
  [ { $lookup: { from: 'banks', localField: 'bankID', foreignField: 'id', as: 'bank' } },
    { $match: { dealer: 3 } } ],
  "SELECT *, COALESCE((SELECT JSON_ARRAYAGG(JSON_OBJECT('id', jt1.`id`)) FROM `banks` AS jt1 WHERE jt1.`id` = `bankID`), JSON_ARRAY()) AS `bank` FROM `t` WHERE `dealer` = ?",
  [ 3 ], { opts: { schemas: { banks: { columns: { id: { type: 'int' } } } } } });

// $expr inside $match
add('$match with $expr', [ { $match: { $expr: { $gt: [ '$a', '$b' ] } } } ],
  'SELECT * FROM `t` WHERE ((`a` > `b`))');

// unsupported stages / validation
cases.push({ name: '$facet unsupported', fn: 'aggregate', table: 't',
  pipeline: [ { $facet: { a: [] } } ], error: 'UNSUPPORTED_OPERATOR' });
cases.push({ name: '$out unsupported', fn: 'aggregate', table: 't',
  pipeline: [ { $out: 'other' } ], error: 'UNSUPPORTED_OPERATOR' });
cases.push({ name: '$sample unsupported', fn: 'aggregate', table: 't',
  pipeline: [ { $sample: { size: 3 } } ], error: 'UNSUPPORTED_OPERATOR' });
cases.push({ name: '$unwind without schema rejected', fn: 'aggregate', table: 't',
  pipeline: [ { $unwind: '$items' } ], error: 'UNSUPPORTED_OPERATOR' });
cases.push({ name: '$lookup without foreign schema rejected', fn: 'aggregate', table: 't',
  pipeline: [ { $lookup: { from: 'x', localField: 'a', foreignField: 'b', as: 'c' } } ], error: 'UNSUPPORTED_OPERATOR' });
cases.push({ name: '$group without _id rejected', fn: 'aggregate', table: 't',
  pipeline: [ { $group: { n: { $sum: 1 } } } ], error: 'INVALID_VALUE' });
cases.push({ name: '$addToSet unsupported', fn: 'aggregate', table: 't',
  pipeline: [ { $group: { _id: '$k', s: { $addToSet: '$v' } } } ], error: 'UNSUPPORTED_OPERATOR' });
cases.push({ name: 'two-key stage rejected', fn: 'aggregate', table: 't',
  pipeline: [ { $match: { a: 1 }, $sort: { a: 1 } } ], error: 'INVALID_VALUE' });
cases.push({ name: '$match on unproduced field rejected', fn: 'aggregate', table: 't',
  pipeline: [ { $project: { a: 1 } }, { $match: { b: 1 } } ], error: 'INVALID_VALUE' });
cases.push({ name: '$project exclusion rejected', fn: 'aggregate', table: 't',
  pipeline: [ { $project: { a: 0 } } ], error: 'UNSUPPORTED_OPERATOR' });

module.exports = cases;
