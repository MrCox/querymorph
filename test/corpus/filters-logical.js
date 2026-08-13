// $and / $or / $nor / $not nesting, with exact expected SQL.
// Formatting contract: every element of a logical list is parenthesized;
// two-plus-element groups get an outer wrap; root conditions join bare.

const W = 'SELECT * FROM `t` WHERE ';

const cases = [];
const add = (name, params, sql, values = []) =>
  cases.push({ name, fn: 'find', table: 't', params, expect: { sql, values } });

// $or
add('$or two eq', { $or: [ { a: 1 }, { b: 2 } ] }, `${W}((\`a\` = ?) OR (\`b\` = ?))`, [ 1, 2 ]);
add('$or three', { $or: [ { a: 1 }, { b: 2 }, { c: 3 } ] },
  `${W}((\`a\` = ?) OR (\`b\` = ?) OR (\`c\` = ?))`, [ 1, 2, 3 ]);
add('$or single element', { $or: [ { a: 1 } ] }, `${W}(\`a\` = ?)`, [ 1 ]);
add('$or same field', { $or: [ { a: 1 }, { a: 2 } ] }, `${W}((\`a\` = ?) OR (\`a\` = ?))`, [ 1, 2 ]);
add('$or with operators', { $or: [ { a: { $gt: 5 } }, { b: { $in: [ 1, 2 ] } } ] },
  `${W}((\`a\` > ?) OR (\`b\` IN (?, ?)))`, [ 5, 1, 2 ]);
add('$or with null branch', { $or: [ { a: null }, { a: { $gt: 0 } } ] },
  `${W}((\`a\` IS NULL) OR (\`a\` > ?))`, [ 0 ]);
add('$or multi-field branches', { $or: [ { a: 1, b: 2 }, { c: 3 } ] },
  `${W}((\`a\` = ? AND \`b\` = ?) OR (\`c\` = ?))`, [ 1, 2, 3 ]);
add('$or empty-object branch matches all', { $or: [ {}, { a: 1 } ] },
  `${W}((1 = 1) OR (\`a\` = ?))`, [ 1 ]);

// $and
add('$and two', { $and: [ { a: 1 }, { b: 2 } ] }, `${W}((\`a\` = ?) AND (\`b\` = ?))`, [ 1, 2 ]);
add('$and same field twice (impossible as object)', { $and: [ { a: 1 }, { a: 2 } ] },
  `${W}((\`a\` = ?) AND (\`a\` = ?))`, [ 1, 2 ]);
add('$and single', { $and: [ { a: { $ne: null } } ] }, `${W}(\`a\` IS NOT NULL)`);
add('$and with ranges on same field', { $and: [ { a: { $gte: 1 } }, { a: { $lte: 9 } } ] },
  `${W}((\`a\` >= ?) AND (\`a\` <= ?))`, [ 1, 9 ]);

// $nor
add('$nor two', { $nor: [ { a: 1 }, { b: 2 } ] }, `${W}NOT ((\`a\` = ?) OR (\`b\` = ?))`, [ 1, 2 ]);
add('$nor single', { $nor: [ { a: { $gt: 5 } } ] }, `${W}NOT ((\`a\` > ?))`, [ 5 ]);
add('$nor three', { $nor: [ { a: 1 }, { b: 2 }, { c: 3 } ] },
  `${W}NOT ((\`a\` = ?) OR (\`b\` = ?) OR (\`c\` = ?))`, [ 1, 2, 3 ]);

// combinations with implicit root AND
add('field + $or', { status: 'open', $or: [ { a: 1 }, { b: 2 } ] },
  `${W}\`status\` = ? AND ((\`a\` = ?) OR (\`b\` = ?))`, [ 'open', 1, 2 ]);
add('$or + field (order preserved)', { $or: [ { a: 1 }, { b: 2 } ], status: 'open' },
  `${W}((\`a\` = ?) OR (\`b\` = ?)) AND \`status\` = ?`, [ 1, 2, 'open' ]);
add('two $-groups', { $and: [ { a: 1 } ], $or: [ { b: 2 }, { c: 3 } ] },
  `${W}(\`a\` = ?) AND ((\`b\` = ?) OR (\`c\` = ?))`, [ 1, 2, 3 ]);

// nesting
add('$or inside $and', { $and: [ { $or: [ { a: 1 }, { b: 2 } ] }, { c: 3 } ] },
  `${W}((((\`a\` = ?) OR (\`b\` = ?))) AND (\`c\` = ?))`, [ 1, 2, 3 ]);
add('$and inside $or', { $or: [ { $and: [ { a: 1 }, { b: 2 } ] }, { c: 3 } ] },
  `${W}((((\`a\` = ?) AND (\`b\` = ?))) OR (\`c\` = ?))`, [ 1, 2, 3 ]);
add('$or inside $or', { $or: [ { $or: [ { a: 1 }, { b: 2 } ] }, { c: 3 } ] },
  `${W}((((\`a\` = ?) OR (\`b\` = ?))) OR (\`c\` = ?))`, [ 1, 2, 3 ]);
add('$nor inside $and', { $and: [ { $nor: [ { a: 1 } ] }, { b: 2 } ] },
  `${W}((NOT ((\`a\` = ?))) AND (\`b\` = ?))`, [ 1, 2 ]);
add('three-deep nesting', { $or: [ { $and: [ { $or: [ { a: 1 }, { b: 2 } ] }, { c: 3 } ] }, { d: 4 } ] },
  `${W}((((((\`a\` = ?) OR (\`b\` = ?))) AND (\`c\` = ?))) OR (\`d\` = ?))`, [ 1, 2, 3, 4 ]);

// $not interacting with logical operators
add('$not inside $or branch', { $or: [ { a: { $not: { $gt: 5 } } }, { b: 1 } ] },
  `${W}(((NOT (\`a\` > ?) OR \`a\` IS NULL)) OR (\`b\` = ?))`, [ 5, 1 ]);
add('field ops + $or branch with two conditions',
  { n: { $gte: 10, $lte: 20 }, $or: [ { x: null }, { y: { $ne: 0 } } ] },
  `${W}\`n\` >= ? AND \`n\` <= ? AND ((\`x\` IS NULL) OR ((\`y\` <> ? OR \`y\` IS NULL)))`, [ 10, 20, 0 ]);

// $expr
add('$expr field comparison', { $expr: { $gt: [ '$a', '$b' ] } }, `${W}((\`a\` > \`b\`))`);
add('$expr with arithmetic', { $expr: { $gte: [ { $add: [ '$a', '$b' ] }, 100 ] } },
  `${W}(((\`a\` + \`b\`) >= ?))`, [ 100 ]);
add('$expr eq', { $expr: { $eq: [ '$a', '$b' ] } }, `${W}((\`a\` = \`b\`))`);
add('$expr + plain field', { status: 'x', $expr: { $lt: [ '$a', '$b' ] } },
  `${W}\`status\` = ? AND ((\`a\` < \`b\`))`, [ 'x' ]);

module.exports = cases;
