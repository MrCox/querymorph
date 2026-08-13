// Dotted mongo paths → MySQL JSON access, plus schema-aware behavior.

const W = 'SELECT * FROM `t` WHERE ';

const SCHEMA = {
  meta: { primaryColumn: 'id' },
  columns: {
    id: { type: 'int' },
    name: { type: 'varchar' },
    meta: { type: 'json' },
    tags: { type: 'json' }
  }
}

const cases = [];
const add = (name, params, sql, values = [], extra = {}) =>
  cases.push({ name, fn: 'find', table: 't', params, expect: { sql, values }, ...extra });

// basic JSON access
add('one level', { 'meta.region': 'west' }, `${W}\`meta\`->>'$.region' = ?`, [ 'west' ]);
add('two levels', { 'meta.address.city': 'SLC' }, `${W}\`meta\`->>'$.address.city' = ?`, [ 'SLC' ]);
add('three levels', { 'meta.a.b.c': 1 }, `${W}\`meta\`->>'$.a.b.c' = ?`, [ 1 ]);
add('numeric segment → array index', { 'meta.items.0': 'first' }, `${W}\`meta\`->>'$.items[0]' = ?`, [ 'first' ]);
add('index then key', { 'meta.items.0.sku': 'x' }, `${W}\`meta\`->>'$.items[0].sku' = ?`, [ 'x' ]);
add('index at end deep', { 'meta.grid.2.4': 9 }, `${W}\`meta\`->>'$.grid[2][4]' = ?`, [ 9 ]);
add('$ in segment name', { 'meta.$price': 5 }, `${W}\`meta\`->>'$.$price' = ?`, [ 5 ]);
add('underscore segments', { 'meta.a_b.c_d': 1 }, `${W}\`meta\`->>'$.a_b.c_d' = ?`, [ 1 ]);

// operators against JSON paths
add('$gt', { 'meta.count': { $gt: 5 } }, `${W}\`meta\`->>'$.count' > ?`, [ 5 ]);
add('$gte + $lt', { 'meta.count': { $gte: 1, $lt: 10 } },
  `${W}\`meta\`->>'$.count' >= ? AND \`meta\`->>'$.count' < ?`, [ 1, 10 ]);
add('$ne', { 'meta.region': { $ne: 'east' } },
  `${W}(\`meta\`->>'$.region' <> ? OR \`meta\`->>'$.region' IS NULL)`, [ 'east' ]);
add('$in', { 'meta.region': { $in: [ 'west', 'east' ] } }, `${W}\`meta\`->>'$.region' IN (?, ?)`, [ 'west', 'east' ]);
add('null eq → IS NULL', { 'meta.deletedAt': null }, `${W}\`meta\`->>'$.deletedAt' IS NULL`);
add('$exists true → JSON_CONTAINS_PATH', { 'meta.flag': { $exists: true } },
  `${W}JSON_CONTAINS_PATH(\`meta\`, 'one', ?)`, [ '$.flag' ]);
add('$exists false → NOT JSON_CONTAINS_PATH', { 'meta.flag': { $exists: false } },
  `${W}NOT JSON_CONTAINS_PATH(\`meta\`, 'one', ?)`, [ '$.flag' ]);
add('$exists deep path', { 'meta.a.b': { $exists: true } },
  `${W}JSON_CONTAINS_PATH(\`meta\`, 'one', ?)`, [ '$.a.b' ]);
add('$size on nested array', { 'meta.tags': { $size: 2 } }, `${W}JSON_LENGTH(\`meta\`->'$.tags') = ?`, [ 2 ]);
add('$all on nested array', { 'meta.tags': { $all: [ 'a' ] } },
  `${W}JSON_CONTAINS(\`meta\`->'$.tags', ?, '$')`, [ '"a"' ]);
add('$regex on JSON path', { 'meta.name': { $regex: '^jo', $options: 'i' } },
  `${W}\`meta\`->>'$.name' LIKE ?`, [ 'jo%' ]);
add('object equality at path', { 'meta.dim': { w: 1, h: 2 } },
  `${W}\`meta\`->'$.dim' = CAST(? AS JSON)`, [ '{"w":1,"h":2}' ]);
add('array equality at path', { 'meta.tags': [ 'a', 'b' ] },
  `${W}\`meta\`->'$.tags' = CAST(? AS JSON)`, [ '["a","b"]' ]);
add('$not on JSON path', { 'meta.n': { $not: { $gte: 5 } } },
  `${W}(NOT (\`meta\`->>'$.n' >= ?) OR \`meta\`->>'$.n' IS NULL)`, [ 5 ]);
add('mixed plain + JSON fields', { id: 1, 'meta.region': 'west' },
  `${W}\`id\` = ? AND \`meta\`->>'$.region' = ?`, [ 1, 'west' ]);
add('JSON path in $or', { $or: [ { 'meta.a': 1 }, { 'meta.b': 2 } ] },
  `${W}((\`meta\`->>'$.a' = ?) OR (\`meta\`->>'$.b' = ?))`, [ 1, 2 ]);

// $elemMatch on a JSON-path array
cases.push({
  name: '$elemMatch on nested array',
  fn: 'find', table: 't',
  params: { 'meta.items': { $elemMatch: { qty: { $gt: 1 } } } },
  oracleExempt: true,
  expect: {
    sql: `${W}EXISTS (SELECT 1 FROM JSON_TABLE(\`meta\`->'$.items', '$[*]' COLUMNS (item JSON PATH '$')) AS jt1 WHERE JSON_UNQUOTE(JSON_EXTRACT(jt1.item, '$.qty')) > ?)`,
    values: [ 1 ]
  }
});

// schema-aware behavior
add('schema: json column accepted', { 'meta.x': 1 }, `${W}\`meta\`->>'$.x' = ?`, [ 1 ], { opts: { schema: SCHEMA } });
add('schema: plain column accepted', { name: 'z' }, `${W}\`name\` = ?`, [ 'z' ], { opts: { schema: SCHEMA } });
cases.push({
  name: 'schema: unknown column rejected',
  fn: 'find', table: 't', params: { nope: 1 }, opts: { schema: SCHEMA },
  error: 'INVALID_PATH'
});
cases.push({
  name: 'schema: dotted path on non-json column rejected',
  fn: 'find', table: 't', params: { 'name.first': 'x' }, opts: { schema: SCHEMA },
  error: 'INVALID_PATH'
});

// path validation (injection surface)
for (const [ label, path ] of [
  [ 'quote in segment', "meta.a'b" ],
  [ 'backtick in column', 'me`ta.a' ],
  [ 'space in segment', 'meta.a b' ],
  [ 'dash in segment', 'meta.a-b' ],
  [ 'empty segment', 'meta..a' ],
  [ 'trailing dot', 'meta.a.' ],
  [ 'leading digit column', '1meta.a' ],
  [ 'parenthesis in segment', 'meta.a(1)' ],
  [ 'star segment', 'meta.*' ],
  [ 'bracket segment', 'meta.a[0]' ]
]) {
  cases.push({
    name: `invalid path: ${label}`,
    fn: 'find', table: 't', params: { [path]: 1 },
    error: 'INVALID_PATH'
  });
}

module.exports = cases;
