// projection / sort / limit / skip / page / columns handling, and the
// count-query contract. expect.countSql/countValues assert the companion query.

const SCHEMA = {
  meta: { primaryColumn: 'id' },
  columns: { id: { type: 'int' }, name: { type: 'varchar' }, amount: { type: 'decimal' }, meta: { type: 'json' } }
}

const cases = [];
const add = (name, params, sql, values = [], extra = {}) =>
  cases.push({ name, fn: 'find', table: 't', params, expect: { sql, values }, ...extra });

// projection
add('projection inclusion', { options: { projection: { a: 1, b: 1 } } }, 'SELECT `a`, `b` FROM `t`');
add('projection single', { options: { projection: { a: 1 } } }, 'SELECT `a` FROM `t`');
add('projection true flags', { options: { projection: { a: true, b: true } } }, 'SELECT `a`, `b` FROM `t`');
add('projection dotted → aliased extraction', { options: { projection: { 'meta.city': 1 } } },
  "SELECT `meta`->>'$.city' AS `meta.city` FROM `t`");
add('projection mixed plain + dotted', { options: { projection: { id: 1, 'meta.city': 1 } } },
  "SELECT `id`, `meta`->>'$.city' AS `meta.city` FROM `t`");
add('projection exclusion with schema', { options: { projection: { meta: 0 } } },
  'SELECT `id`, `name`, `amount` FROM `t`', [], { opts: { schema: SCHEMA } });
add('projection exclusion two with schema', { options: { projection: { meta: 0, amount: 0 } } },
  'SELECT `id`, `name` FROM `t`', [], { opts: { schema: SCHEMA } });
add('projection empty object → *', { options: { projection: {} } }, 'SELECT * FROM `t`');
add('projection with filter', { status: 'x', options: { projection: { id: 1 } } },
  'SELECT `id` FROM `t` WHERE `status` = ?', [ 'x' ]);
cases.push({
  name: 'projection mixed include/exclude rejected',
  fn: 'find', table: 't', params: { options: { projection: { a: 1, b: 0 } } },
  error: 'INVALID_VALUE'
});
cases.push({
  name: 'projection exclusion without schema rejected',
  fn: 'find', table: 't', params: { options: { projection: { a: 0 } } },
  error: 'INVALID_VALUE'
});

// columns (MYSQL-README compatibility)
add('columns array', { options: { columns: [ 'a', 'b' ] } }, 'SELECT `a`, `b` FROM `t`');
add('columns comma string', { options: { columns: 'a,b' } }, 'SELECT `a`, `b` FROM `t`');
add('columns string with spaces', { options: { columns: 'a, b' } }, 'SELECT `a`, `b` FROM `t`');
add('columns top-level', { columns: [ 'a' ] }, 'SELECT `a` FROM `t`');
add('projection wins over columns', { options: { projection: { x: 1 }, columns: [ 'a' ] } }, 'SELECT `x` FROM `t`');

// sort
add('sort asc', { options: { sort: { a: 1 } } }, 'SELECT * FROM `t` ORDER BY `a` ASC');
add('sort desc', { options: { sort: { a: -1 } } }, 'SELECT * FROM `t` ORDER BY `a` DESC');
add('sort multi', { options: { sort: { a: 1, b: -1 } } }, 'SELECT * FROM `t` ORDER BY `a` ASC, `b` DESC');
add('sort string directions', { options: { sort: { a: 'asc', b: 'desc' } } },
  'SELECT * FROM `t` ORDER BY `a` ASC, `b` DESC');
add('sort string numeric directions', { options: { sort: { a: '1', b: '-1' } } },
  'SELECT * FROM `t` ORDER BY `a` ASC, `b` DESC');
add('sort array-of-pairs', { options: { sort: [ [ 'a', 1 ], [ 'b', -1 ] ] } },
  'SELECT * FROM `t` ORDER BY `a` ASC, `b` DESC');
add('sort dotted path', { options: { sort: { 'meta.rank': -1 } } },
  "SELECT * FROM `t` ORDER BY `meta`->>'$.rank' DESC");
add('sort top-level key', { sort: { a: 1 } }, 'SELECT * FROM `t` ORDER BY `a` ASC');
add('top-level sort wins over options.sort', { sort: { a: 1 }, options: { sort: { b: -1 } } },
  'SELECT * FROM `t` ORDER BY `a` ASC');
cases.push({
  name: 'sort invalid direction rejected',
  fn: 'find', table: 't', params: { options: { sort: { a: 'up' } } },
  error: 'INVALID_VALUE'
});

// limit / skip / page
add('limit only', { limit: 10 }, 'SELECT * FROM `t` LIMIT 10');
add('limit in options', { options: { limit: 10 } }, 'SELECT * FROM `t` LIMIT 10');
add('limit string coerced', { limit: '10' }, 'SELECT * FROM `t` LIMIT 10');
add('limit zero', { limit: 0 }, 'SELECT * FROM `t` LIMIT 0');
add('skip only → huge limit', { skip: 40 }, 'SELECT * FROM `t` LIMIT 18446744073709551615 OFFSET 40');
add('limit + skip', { limit: 10, skip: 40 }, 'SELECT * FROM `t` LIMIT 10 OFFSET 40');
add('page 1 → offset 0', { limit: 25, page: 1 }, 'SELECT * FROM `t` LIMIT 25');
add('page 3', { limit: 25, page: 3 }, 'SELECT * FROM `t` LIMIT 25 OFFSET 50');
add('page without limit → default 100', { page: 2 }, 'SELECT * FROM `t` LIMIT 100 OFFSET 100');
add('page strings coerced', { limit: '25', page: '2' }, 'SELECT * FROM `t` LIMIT 25 OFFSET 25');
add('explicit skip wins over page math', { limit: 10, page: 5, skip: 3 }, 'SELECT * FROM `t` LIMIT 10 OFFSET 3');
cases.push({ name: 'page 0 rejected', fn: 'find', table: 't', params: { page: 0 }, error: 'INVALID_VALUE' });
cases.push({ name: 'limit NaN rejected', fn: 'find', table: 't', params: { limit: 'ten' }, error: 'INVALID_VALUE' });
cases.push({ name: 'negative limit rejected', fn: 'find', table: 't', params: { limit: -1 }, error: 'INVALID_VALUE' });

// deterministic pagination sort (schema-driven)
add('paginating appends primary sort', { limit: 10, options: { sort: { name: 1 } } },
  'SELECT * FROM `t` ORDER BY `name` ASC, `id` ASC LIMIT 10', [], { opts: { schema: SCHEMA } });
add('paginating no user sort → primary only', { limit: 10 },
  'SELECT * FROM `t` ORDER BY `id` ASC LIMIT 10', [], { opts: { schema: SCHEMA } });
add('primary already in sort → not duplicated', { limit: 10, options: { sort: { id: -1 } } },
  'SELECT * FROM `t` ORDER BY `id` DESC LIMIT 10', [], { opts: { schema: SCHEMA } });
add('no pagination → no forced sort', { name: 'x' },
  'SELECT * FROM `t` WHERE `name` = ?', [ 'x' ], { opts: { schema: SCHEMA } });

// filter extraction (the request contract): top-level keys, `where` and
// `options.where` are ANDed — no source ever replaces another
add('filter from options.where', { options: { where: { a: 1 } } }, 'SELECT * FROM `t` WHERE `a` = ?', [ 1 ]);
add('filter from where', { where: { a: 1 } }, 'SELECT * FROM `t` WHERE `a` = ?', [ 1 ]);
add('where AND options.where', { where: { a: 1 }, options: { where: { b: 2 } } },
  'SELECT * FROM `t` WHERE ((`a` = ?) AND (`b` = ?))', [ 1, 2 ]);
add('top-level keys survive a where key', { tenant_id: 42, where: { id: { $gt: 0 } } },
  'SELECT * FROM `t` WHERE ((`tenant_id` = ?) AND (`id` > ?))', [ 42, 0 ]);
add('top-level keys survive options.where', { tenant_id: 42, options: { where: { x: 1 } } },
  'SELECT * FROM `t` WHERE ((`tenant_id` = ?) AND (`x` = ?))', [ 42, 1 ]);
add('all three filter sources', { tenant_id: 42, where: { a: 1 }, options: { where: { b: 2 } } },
  'SELECT * FROM `t` WHERE ((`tenant_id` = ?) AND (`a` = ?) AND (`b` = ?))', [ 42, 1, 2 ]);
add('empty where does not erase top-level keys', { tenant_id: 42, where: {} },
  'SELECT * FROM `t` WHERE `tenant_id` = ?', [ 42 ]);
cases.push({ name: 'scalar where rejected', fn: 'find', table: 't', params: { tenant_id: 42, where: 0 }, error: 'INVALID_VALUE' });
cases.push({ name: 'array options.where rejected', fn: 'find', table: 't', params: { options: { where: [ { a: 1 } ] } }, error: 'INVALID_VALUE' });
add('top-level keys as filter', { a: 1, limit: 5 }, 'SELECT * FROM `t` WHERE `a` = ? LIMIT 5', [ 1 ]);
add('reserved keys not treated as filter', { limit: 5, page: 2, sort: { a: 1 } },
  'SELECT * FROM `t` ORDER BY `a` ASC LIMIT 5 OFFSET 5');
add('where + query options together', { where: { a: 1 }, limit: 3, options: { projection: { b: 1 } } },
  'SELECT `b` FROM `t` WHERE `a` = ? LIMIT 3', [ 1 ]);

// count query contract
cases.push({
  name: 'count query mirrors filter without paging/sort',
  fn: 'find', table: 't',
  params: { status: 'open', limit: 10, page: 2, options: { sort: { a: 1 }, projection: { id: 1 } } },
  expect: {
    sql: 'SELECT `id` FROM `t` WHERE `status` = ? ORDER BY `a` ASC LIMIT 10 OFFSET 10',
    values: [ 'open' ],
    countSql: 'SELECT COUNT(*) AS `count` FROM `t` WHERE `status` = ?',
    countValues: [ 'open' ],
    limit: 10,
    page: 2
  }
});
cases.push({
  name: 'count query with empty filter',
  fn: 'find', table: 't', params: { limit: 5 },
  expect: {
    sql: 'SELECT * FROM `t` LIMIT 5',
    values: [],
    countSql: 'SELECT COUNT(*) AS `count` FROM `t`',
    countValues: [],
    limit: 5
  }
});

// non-mutation of caller params
cases.push({ name: 'params object not mutated', fn: 'non-mutation' });

module.exports = cases;
