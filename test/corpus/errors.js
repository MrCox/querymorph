// Unsupported / invalid mongo constructs → typed errors with stable codes.

const cases = [];
const bad = (name, params, error = 'UNSUPPORTED_OPERATOR') =>
  cases.push({ name, fn: 'find', table: 't', params, error });

// unsupported query operators (each names its own error)
bad('$where', { $where: 'this.a > 1' });
bad('$text', { $text: { $search: 'word' } });
bad('$geoWithin', { loc: { $geoWithin: { $centerSphere: [ [ 0, 0 ], 1 ] } } });
bad('$geoIntersects', { loc: { $geoIntersects: { $geometry: {} } } });
bad('$near', { loc: { $near: { $geometry: {} } } });
bad('$nearSphere', { loc: { $nearSphere: { $geometry: {} } } });
bad('$bitsAllSet', { a: { $bitsAllSet: 3 } });
bad('$bitsAnySet', { a: { $bitsAnySet: 3 } });
bad('$bitsAllClear', { a: { $bitsAllClear: 3 } });
bad('$bitsAnyClear', { a: { $bitsAnyClear: 3 } });
bad('$jsonSchema', { $jsonSchema: { required: [ 'a' ] } });
bad('$sampleRate', { $sampleRate: 0.3 });
bad('unknown top-level $op', { $frobnicate: 1 });
bad('unknown field $op', { a: { $frobnicate: 1 } });
bad('$regex x option', { a: { $regex: 'x y', $options: 'x' } });
bad('$type date (no JSON equivalent)', { a: { $type: 'date' } });
bad('$type objectId', { a: { $type: 'objectId' } });
bad('$in with regex member', { a: { $in: [ /x/ ] } });
bad('$$variable in $expr', { $expr: { $gt: [ '$$NOW', '$at' ] } });
bad('unsupported expression op in $expr', { $expr: { $function: { body: '', args: [], lang: 'js' } } });

// invalid values
const invalid = (name, params) => bad(name, params, 'INVALID_VALUE');
invalid('$in non-array', { a: { $in: 5 } });
invalid('$nin non-array', { a: { $nin: 5 } });
invalid('$and non-array', { $and: { a: 1 } });
invalid('$or non-array', { $or: { a: 1 } });
invalid('$nor non-array', { $nor: 5 });
invalid('$and empty array', { $and: [] });
invalid('$or empty array', { $or: [] });
invalid('$mod wrong arity', { a: { $mod: [ 4 ] } });
invalid('$mod non-numbers', { a: { $mod: [ 'a', 'b' ] } });
invalid('$size non-integer', { a: { $size: 1.5 } });
invalid('$size string', { a: { $size: '3' } });
invalid('$all non-array', { a: { $all: 'x' } });
invalid('$elemMatch non-object', { a: { $elemMatch: 5 } });
invalid('$not scalar', { a: { $not: 5 } });
invalid('$regex number', { a: { $regex: 42 } });
invalid('$options without $regex', { a: { $options: 'i' } });
invalid('$gt object value', { a: { $gt: { b: 1 } } });
invalid('$lt array value', { a: { $lt: [ 1 ] } });
invalid('mixed $op and field keys', { a: { $gt: 1, b: 2 } });

// names that exist on Object.prototype are not operators, directions or types
cases.push({ name: 'sort direction "constructor"', fn: 'find', table: 't', params: { sort: { a: 'constructor' } }, error: 'INVALID_VALUE' });
cases.push({ name: 'sort direction object', fn: 'find', table: 't', params: { sort: { a: {} } }, error: 'INVALID_VALUE' });
bad('$type "constructor"', { a: { $type: 'constructor' } });
cases.push({ name: 'dialect "constructor"', fn: 'find', table: 't', params: {}, opts: { dialect: 'constructor' }, error: 'INVALID_VALUE' });
cases.push({ name: 'toSql type "constructor"', fn: 'toSql', request: { type: 'constructor', table: 't' }, error: 'INVALID_VALUE' });
cases.push({ name: 'limit out of range', fn: 'find', table: 't', params: { limit: '9'.repeat(30) }, error: 'INVALID_VALUE' });

// toSql router
cases.push({ name: 'toSql unknown type', fn: 'toSql', request: { type: 'merge', table: 't' }, error: 'INVALID_VALUE' });
cases.push({ name: 'toSql missing table', fn: 'toSql', request: { type: 'find' }, error: 'INVALID_VALUE' });

module.exports = cases;
