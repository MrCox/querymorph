// Every query operator × representative value types, with exact expected SQL.
// Case shape: { name, fn: 'find', table, params, expect: { sql, values } }
// expect.sql/values refer to the main query; count queries are covered by the
// runner's derived checks and by options.js cases.

const S = 'SELECT * FROM `t`';
const W = `${S} WHERE `;
const DATE = new Date('2024-01-15T10:30:00.000Z');

const cases = [];
const add = (name, params, sql, values = [], oracleExempt = false) =>
  cases.push({ name, fn: 'find', table: 't', params, expect: { sql, values }, oracleExempt });

// ============================================================
// implicit equality
// ============================================================
add('eq implicit int', { a: 42 }, `${W}\`a\` = ?`, [ 42 ]);
add('eq implicit float', { a: 3.14 }, `${W}\`a\` = ?`, [ 3.14 ]);
add('eq implicit string', { a: 'alpha' }, `${W}\`a\` = ?`, [ 'alpha' ]);
add('eq implicit empty string', { a: '' }, `${W}\`a\` = ?`, [ '' ]);
add('eq implicit bool true', { a: true }, `${W}\`a\` = ?`, [ true ]);
add('eq implicit bool false', { a: false }, `${W}\`a\` = ?`, [ false ]);
add('eq implicit date', { a: DATE }, `${W}\`a\` = ?`, [ DATE ]);
add('eq implicit null → IS NULL', { a: null }, `${W}\`a\` IS NULL`);
add('eq implicit array → JSON equality', { a: [ 1, 2, 3 ] }, `${W}\`a\` = CAST(? AS JSON)`, [ '[1,2,3]' ]);
add('eq implicit object → JSON equality', { a: { x: 1 } }, `${W}\`a\` = CAST(? AS JSON)`, [ '{"x":1}' ]);
add('eq two fields implicit AND', { a: 1, b: 'x' }, `${W}\`a\` = ? AND \`b\` = ?`, [ 1, 'x' ]);
add('eq three fields implicit AND', { a: 1, b: 2, c: 3 }, `${W}\`a\` = ? AND \`b\` = ? AND \`c\` = ?`, [ 1, 2, 3 ]);
add('eq string that looks numeric', { a: '42' }, `${W}\`a\` = ?`, [ '42' ]);
add('eq zero', { a: 0 }, `${W}\`a\` = ?`, [ 0 ]);
add('eq negative', { a: -17 }, `${W}\`a\` = ?`, [ -17 ]);

// ============================================================
// $eq
// ============================================================
add('$eq int', { a: { $eq: 42 } }, `${W}\`a\` = ?`, [ 42 ]);
add('$eq string', { a: { $eq: 'alpha' } }, `${W}\`a\` = ?`, [ 'alpha' ]);
add('$eq null', { a: { $eq: null } }, `${W}\`a\` IS NULL`);
add('$eq date', { a: { $eq: DATE } }, `${W}\`a\` = ?`, [ DATE ]);
add('$eq bool', { a: { $eq: false } }, `${W}\`a\` = ?`, [ false ]);
add('$eq array', { a: { $eq: [ 'x' ] } }, `${W}\`a\` = CAST(? AS JSON)`, [ '["x"]' ]);
add('$eq empty string', { a: { $eq: '' } }, `${W}\`a\` = ?`, [ '' ]);

// ============================================================
// $ne (null-faithful: matches SQL NULL like mongo matches missing)
// ============================================================
add('$ne int', { a: { $ne: 42 } }, `${W}(\`a\` <> ? OR \`a\` IS NULL)`, [ 42 ]);
add('$ne string', { a: { $ne: 'x' } }, `${W}(\`a\` <> ? OR \`a\` IS NULL)`, [ 'x' ]);
add('$ne null', { a: { $ne: null } }, `${W}\`a\` IS NOT NULL`);
add('$ne bool', { a: { $ne: true } }, `${W}(\`a\` <> ? OR \`a\` IS NULL)`, [ true ]);
add('$ne date', { a: { $ne: DATE } }, `${W}(\`a\` <> ? OR \`a\` IS NULL)`, [ DATE ]);
add('$ne empty string', { a: { $ne: '' } }, `${W}(\`a\` <> ? OR \`a\` IS NULL)`, [ '' ]);

// ============================================================
// range comparisons
// ============================================================
add('$gt int', { a: { $gt: 10 } }, `${W}\`a\` > ?`, [ 10 ]);
add('$gt float', { a: { $gt: 0.5 } }, `${W}\`a\` > ?`, [ 0.5 ]);
add('$gt string', { a: { $gt: 'm' } }, `${W}\`a\` > ?`, [ 'm' ]);
add('$gt date', { a: { $gt: DATE } }, `${W}\`a\` > ?`, [ DATE ]);
add('$gte int', { a: { $gte: 10 } }, `${W}\`a\` >= ?`, [ 10 ]);
add('$gte date', { a: { $gte: DATE } }, `${W}\`a\` >= ?`, [ DATE ]);
add('$lt int', { a: { $lt: 10 } }, `${W}\`a\` < ?`, [ 10 ]);
add('$lt string', { a: { $lt: 'm' } }, `${W}\`a\` < ?`, [ 'm' ]);
add('$lte int', { a: { $lte: 10 } }, `${W}\`a\` <= ?`, [ 10 ]);
add('$lte date', { a: { $lte: DATE } }, `${W}\`a\` <= ?`, [ DATE ]);
add('range $gte+$lt combined', { a: { $gte: 1, $lt: 9 } }, `${W}\`a\` >= ? AND \`a\` < ?`, [ 1, 9 ]);
add('range $gt+$lte combined', { a: { $gt: 1, $lte: 9 } }, `${W}\`a\` > ? AND \`a\` <= ?`, [ 1, 9 ]);
add('range on two fields', { a: { $gte: 1 }, b: { $lt: 5 } }, `${W}\`a\` >= ? AND \`b\` < ?`, [ 1, 5 ]);

// ============================================================
// $in / $nin
// ============================================================
add('$in ints', { a: { $in: [ 1, 2, 3 ] } }, `${W}\`a\` IN (?, ?, ?)`, [ 1, 2, 3 ]);
add('$in single', { a: { $in: [ 7 ] } }, `${W}\`a\` IN (?)`, [ 7 ]);
add('$in strings', { a: { $in: [ 'x', 'y' ] } }, `${W}\`a\` IN (?, ?)`, [ 'x', 'y' ]);
add('$in mixed types', { a: { $in: [ 1, 'x', true ] } }, `${W}\`a\` IN (?, ?, ?)`, [ 1, 'x', true ]);
add('$in dates', { a: { $in: [ DATE ] } }, `${W}\`a\` IN (?)`, [ DATE ]);
add('$in empty → never matches', { a: { $in: [] } }, `${W}1 = 0`);
add('$in with null', { a: { $in: [ 1, null ] } }, `${W}(\`a\` IN (?) OR \`a\` IS NULL)`, [ 1 ]);
add('$in only null', { a: { $in: [ null ] } }, `${W}\`a\` IS NULL`);
add('$nin ints', { a: { $nin: [ 1, 2 ] } }, `${W}(\`a\` NOT IN (?, ?) OR \`a\` IS NULL)`, [ 1, 2 ]);
add('$nin empty → always matches', { a: { $nin: [] } }, `${W}1 = 1`);
add('$nin with null', { a: { $nin: [ 1, null ] } }, `${W}(\`a\` NOT IN (?) AND \`a\` IS NOT NULL)`, [ 1 ]);
add('$nin only null', { a: { $nin: [ null ] } }, `${W}\`a\` IS NOT NULL`);

// ============================================================
// $exists
// ============================================================
add('$exists true', { a: { $exists: true } }, `${W}\`a\` IS NOT NULL`);
add('$exists false', { a: { $exists: false } }, `${W}\`a\` IS NULL`);
add('$exists 1 (truthy)', { a: { $exists: 1 } }, `${W}\`a\` IS NOT NULL`);
add('$exists 0 (falsy)', { a: { $exists: 0 } }, `${W}\`a\` IS NULL`);

// ============================================================
// $regex — literal patterns optimize to LIKE; real regex → REGEXP_LIKE
// ============================================================
add('$regex substring ci', { a: { $regex: 'foo', $options: 'i' } }, `${W}\`a\` LIKE ?`, [ '%foo%' ]);
add('$regex prefix ci', { a: { $regex: '^foo', $options: 'i' } }, `${W}\`a\` LIKE ?`, [ 'foo%' ]);
add('$regex suffix ci', { a: { $regex: 'foo$', $options: 'i' } }, `${W}\`a\` LIKE ?`, [ '%foo' ]);
add('$regex exact ci', { a: { $regex: '^foo$', $options: 'i' } }, `${W}\`a\` LIKE ?`, [ 'foo' ]);
add('$regex substring cs → LIKE BINARY', { a: { $regex: 'foo' } }, `${W}\`a\` LIKE BINARY ?`, [ '%foo%' ], true);
add('$regex prefix cs → LIKE BINARY', { a: { $regex: '^foo' } }, `${W}\`a\` LIKE BINARY ?`, [ 'foo%' ], true);
add('$regex escapes % in literal', { a: { $regex: '^100%', $options: 'i' } }, `${W}\`a\` LIKE ?`, [ '100\\%%' ]);
add('$regex escapes _ in literal', { a: { $regex: '^a_b$', $options: 'i' } }, `${W}\`a\` LIKE ?`, [ 'a\\_b' ]);
add('$regex real pattern cs', { a: { $regex: 'fo+o' } }, `${W}REGEXP_LIKE(\`a\`, ?, ?)`, [ 'fo+o', 'c' ]);
add('$regex real pattern ci', { a: { $regex: 'fo+o', $options: 'i' } }, `${W}REGEXP_LIKE(\`a\`, ?, ?)`, [ 'fo+o', 'i' ]);
add('$regex multiline', { a: { $regex: '^x.*', $options: 'm' } }, `${W}REGEXP_LIKE(\`a\`, ?, ?)`, [ '^x.*', 'cm' ]);
add('$regex dotall', { a: { $regex: 'a.b', $options: 's' } }, `${W}REGEXP_LIKE(\`a\`, ?, ?)`, [ 'a.b', 'cn' ]);
add('$regex all options', { a: { $regex: 'a|b', $options: 'ims' } }, `${W}REGEXP_LIKE(\`a\`, ?, ?)`, [ 'a|b', 'imn' ]);
add('$regex alternation', { a: { $regex: '^(x|y)$' } }, `${W}REGEXP_LIKE(\`a\`, ?, ?)`, [ '^(x|y)$', 'c' ]);
add('$regex char class', { a: { $regex: '[0-9]{3}' } }, `${W}REGEXP_LIKE(\`a\`, ?, ?)`, [ '[0-9]{3}', 'c' ]);
add('RegExp literal value', { a: /^ab/i }, `${W}\`a\` LIKE ?`, [ 'ab%' ]);
add('RegExp literal complex', { a: /a+b/ }, `${W}REGEXP_LIKE(\`a\`, ?, ?)`, [ 'a+b', 'c' ], false);

// ============================================================
// $mod / $size / $all / $type
// ============================================================
add('$mod', { a: { $mod: [ 4, 1 ] } }, `${W}MOD(\`a\`, ?) = ?`, [ 4, 1 ]);
add('$mod zero remainder', { a: { $mod: [ 2, 0 ] } }, `${W}MOD(\`a\`, ?) = ?`, [ 2, 0 ]);
add('$size 0', { a: { $size: 0 } }, `${W}JSON_LENGTH(\`a\`) = ?`, [ 0 ]);
add('$size 3', { a: { $size: 3 } }, `${W}JSON_LENGTH(\`a\`) = ?`, [ 3 ]);
add('$all single', { a: { $all: [ 'x' ] } }, `${W}JSON_CONTAINS(\`a\`, ?, '$')`, [ '"x"' ]);
add('$all two members', { a: { $all: [ 'x', 'y' ] } },
  `${W}(JSON_CONTAINS(\`a\`, ?, '$') AND JSON_CONTAINS(\`a\`, ?, '$'))`, [ '"x"', '"y"' ]);
add('$all numbers', { a: { $all: [ 1, 2 ] } },
  `${W}(JSON_CONTAINS(\`a\`, ?, '$') AND JSON_CONTAINS(\`a\`, ?, '$'))`, [ '1', '2' ]);
add('$all empty → never matches', { a: { $all: [] } }, `${W}1 = 0`);
add('$type string', { a: { $type: 'string' } }, `${W}JSON_TYPE(\`a\`) = ?`, [ 'STRING' ]);
add('$type bool', { a: { $type: 'bool' } }, `${W}JSON_TYPE(\`a\`) = ?`, [ 'BOOLEAN' ]);
add('$type array', { a: { $type: 'array' } }, `${W}JSON_TYPE(\`a\`) = ?`, [ 'ARRAY' ]);
add('$type number → IN list', { a: { $type: 'number' } },
  `${W}JSON_TYPE(\`a\`) IN (?, ?, ?, ?)`, [ 'INTEGER', 'UNSIGNED INTEGER', 'DOUBLE', 'DECIMAL' ]);
add('$type multiple', { a: { $type: [ 'string', 'null' ] } },
  `${W}JSON_TYPE(\`a\`) IN (?, ?)`, [ 'STRING', 'NULL' ]);

// ============================================================
// $not
// ============================================================
add('$not $eq', { a: { $not: { $eq: 5 } } }, `${W}(NOT (\`a\` = ?) OR \`a\` IS NULL)`, [ 5 ]);
add('$not $gt', { a: { $not: { $gt: 5 } } }, `${W}(NOT (\`a\` > ?) OR \`a\` IS NULL)`, [ 5 ]);
add('$not $in', { a: { $not: { $in: [ 1, 2 ] } } }, `${W}(NOT (\`a\` IN (?, ?)) OR \`a\` IS NULL)`, [ 1, 2 ]);
add('$not range', { a: { $not: { $gte: 1, $lt: 9 } } },
  `${W}(NOT (\`a\` >= ? AND \`a\` < ?) OR \`a\` IS NULL)`, [ 1, 9 ]);
add('$not regex', { a: { $not: /^x/i } }, `${W}(NOT (\`a\` LIKE ?) OR \`a\` IS NULL)`, [ 'x%' ]);

// ============================================================
// $elemMatch (JSON_TABLE — oracle can't parse it, live-verified instead)
// ============================================================
cases.push({
  name: '$elemMatch scalar conditions',
  fn: 'find', table: 't',
  params: { tags: { $elemMatch: { $gt: 5, $lt: 9 } } },
  oracleExempt: true,
  expect: {
    sql: `${W}EXISTS (SELECT 1 FROM JSON_TABLE(\`tags\`, '$[*]' COLUMNS (item JSON PATH '$')) AS jt1 WHERE JSON_UNQUOTE(jt1.item) > ? AND JSON_UNQUOTE(jt1.item) < ?)`,
    values: [ 5, 9 ]
  }
});
cases.push({
  name: '$elemMatch object fields',
  fn: 'find', table: 't',
  params: { items: { $elemMatch: { sku: 'x', qty: { $gte: 2 } } } },
  oracleExempt: true,
  expect: {
    sql: `${W}EXISTS (SELECT 1 FROM JSON_TABLE(\`items\`, '$[*]' COLUMNS (item JSON PATH '$')) AS jt1 WHERE JSON_UNQUOTE(JSON_EXTRACT(jt1.item, '$.sku')) = ? AND JSON_UNQUOTE(JSON_EXTRACT(jt1.item, '$.qty')) >= ?)`,
    values: [ 'x', 2 ]
  }
});
cases.push({
  name: '$elemMatch nested path inside item',
  fn: 'find', table: 't',
  params: { items: { $elemMatch: { 'dim.w': { $lt: 10 } } } },
  oracleExempt: true,
  expect: {
    sql: `${W}EXISTS (SELECT 1 FROM JSON_TABLE(\`items\`, '$[*]' COLUMNS (item JSON PATH '$')) AS jt1 WHERE JSON_UNQUOTE(JSON_EXTRACT(jt1.item, '$.dim.w')) < ?)`,
    values: [ 10 ]
  }
});

// ============================================================
// $comment is ignored
// ============================================================
add('$comment ignored', { a: 1, b: { $gt: 2, $comment: 'why' } }, `${W}\`a\` = ? AND \`b\` > ?`, [ 1, 2 ]);

// empty filter → no WHERE at all
add('empty filter', {}, S);

// a column may be named like an Object.prototype member
cases.push({
  name: 'field named constructor', fn: 'find', table: 't', params: { constructor: 1, toString: 'x' },
  expect: { sql: 'SELECT * FROM `t` WHERE `constructor` = ? AND `toString` = ?', values: [ 1, 'x' ] }
});

module.exports = cases;
