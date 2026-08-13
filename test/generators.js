// Combinatorial case generation: operators × value types × path shapes ×
// logical wrappers. Each generated case is checked against structural
// invariants by the runner (build success, placeholder/value parity, oracle
// parse, and round-trip equivalence where representable) rather than exact
// expected SQL.

const DATE = new Date('2024-03-04T05:06:07.000Z');

const VALUE_TYPES = [
  { key: 'int', value: 42 },
  { key: 'zero', value: 0 },
  { key: 'negative', value: -273 },
  { key: 'big', value: 9007199254740991 },
  { key: 'float', value: 3.5 },
  { key: 'string', value: 'alpha' },
  { key: 'emptyString', value: '' },
  { key: 'unicode', value: 'héllo — 世界 🚀' },
  { key: 'quotey', value: `it's "quoted" \\ back` },
  { key: 'null', value: null },
  { key: 'bool', value: true },
  { key: 'boolFalse', value: false },
  { key: 'date', value: DATE },
  { key: 'array', value: [ 1, 'two', false ] }
]

const PATHS = [
  { key: 'plain', path: 'age' },
  { key: 'json', path: 'meta.region' },
  { key: 'deepJson', path: 'meta.stats.views.0' }
]

// operator → { build(value), accepts(valueKey), roundTrip }
// roundTrip marks conditions whose mongo→sql→mongo cycle is structurally
// stable (see runner canonicalization for the equivalences applied).
const OPERATORS = [
  { key: 'eqImplicit', accepts: all(), roundTrip: v => v.key !== 'null' && v.key !== 'array',
    build: value => value },
  { key: '$eq', accepts: all(), roundTrip: v => v.key !== 'null' && v.key !== 'array',
    build: value => ({ $eq: value }) },
  { key: '$ne', accepts: all(), roundTrip: () => false,
    build: value => ({ $ne: value }) },
  { key: '$gt', accepts: comparable(), roundTrip: () => true,
    build: value => ({ $gt: value }) },
  { key: '$gte', accepts: comparable(), roundTrip: () => true,
    build: value => ({ $gte: value }) },
  { key: '$lt', accepts: comparable(), roundTrip: () => true,
    build: value => ({ $lt: value }) },
  { key: '$lte', accepts: comparable(), roundTrip: () => true,
    build: value => ({ $lte: value }) },
  { key: '$in', accepts: exclude('null', 'array'), roundTrip: () => true,
    build: value => ({ $in: [ value, value, value ] }) },
  { key: '$inEmpty', accepts: only('int'), roundTrip: () => false,
    build: () => ({ $in: [] }) },
  { key: '$inWithNull', accepts: only('int', 'string'), roundTrip: () => false,
    build: value => ({ $in: [ value, null ] }) },
  { key: '$nin', accepts: exclude('null', 'array'), roundTrip: () => false,
    build: value => ({ $nin: [ value ] }) },
  { key: '$existsTrue', accepts: only('int'), roundTrip: () => false,
    build: () => ({ $exists: true }) },
  { key: '$existsFalse', accepts: only('int'), roundTrip: () => false,
    build: () => ({ $exists: false }) },
  { key: '$regexLiteral', accepts: only('string'), roundTrip: () => false,
    build: () => ({ $regex: '^prefix', $options: 'i' }) },
  { key: '$regexComplex', accepts: only('string'), roundTrip: () => false,
    build: () => ({ $regex: 'ab+c', $options: 'i' }) },
  { key: '$mod', accepts: only('int', 'zero', 'big'), roundTrip: () => true,
    build: value => ({ $mod: [ 7, value % 7 ] }) },
  { key: '$size', accepts: only('int', 'zero'), roundTrip: () => true,
    build: value => ({ $size: value }) },
  { key: '$all', accepts: only('array'), roundTrip: () => false,
    build: value => ({ $all: value }) },
  { key: '$elemMatch', accepts: only('int', 'string'), roundTrip: () => false,
    build: value => ({ $elemMatch: { $gt: value } }) },
  { key: '$not$eq', accepts: exclude('null', 'array'), roundTrip: () => false,
    build: value => ({ $not: { $eq: value } }) },
  { key: 'range', accepts: only('int', 'zero', 'negative', 'big', 'float', 'date'), roundTrip: () => true,
    build: value => ({ $gte: value, $lte: value }) }
]

const WRAPPERS = [
  { key: 'bare', roundTrip: true, wrap: condition => condition },
  { key: '$and', roundTrip: false, wrap: condition => ({ $and: [ condition, { other: 1 } ] }) },
  { key: '$or', roundTrip: true, wrap: condition => ({ $or: [ condition, { other: 1 } ] }) },
  { key: '$norWrap', roundTrip: false, wrap: condition => ({ $nor: [ condition ] }) },
  { key: 'orInAnd', roundTrip: false,
    wrap: condition => ({ $and: [ { $or: [ condition, { other: 2 } ] }, { flag: true } ] }) },
  { key: 'norOfAnd', roundTrip: false,
    wrap: condition => ({ $nor: [ { $and: [ condition, { z: 9 } ] } ] }) }
]

function all() { return () => true }
function only(...keys) { return valueType => keys.includes(valueType.key) }
function exclude(...keys) { return valueType => !keys.includes(valueType.key) }
function comparable() { return exclude('null', 'bool', 'boolFalse', 'array', 'emptyString') }

function generateFilterCases() {
  const cases = [];
  for (const operator of OPERATORS) {
    for (const valueType of VALUE_TYPES) {
      if (!operator.accepts(valueType)) continue;
      for (const pathSpec of PATHS) {
        // JSON-container ops need JSON columns either way; skip only the
        // combos the compiler legitimately rejects (none currently)
        for (const wrapper of WRAPPERS) {
          const condition = { [pathSpec.path]: operator.build(valueType.value) };
          cases.push({
            name: `gen ${operator.key} × ${valueType.key} × ${pathSpec.key} × ${wrapper.key}`,
            params: wrapper.wrap(condition),
            roundTrip: wrapper.roundTrip
              && operator.roundTrip(valueType)
              && valueType.key !== 'date' // Dates come back as driver values, compared separately
          });
        }
      }
    }
  }

  return cases;
}

// option permutations layered onto a fixed filter
function generateOptionCases() {
  const cases = [];
  const projections = [ undefined, { id: 1 }, { id: 1, name: 1 }, { 'meta.city': 1 } ];
  const sorts = [ undefined, { id: 1 }, { name: -1, id: 1 }, { 'meta.rank': -1 } ];
  const pagings = [ {}, { limit: 10 }, { limit: 10, skip: 5 }, { limit: 25, page: 3 }, { skip: 15 } ];

  let index = 0;
  for (const projection of projections) {
    for (const sort of sorts) {
      for (const paging of pagings) {
        const options = { ...paging };
        if (projection) options.projection = projection;
        if (sort) options.sort = sort;
        cases.push({
          name: `gen options #${index++} ${JSON.stringify(options).slice(0, 60)}`,
          params: { status: 'open', ...(Object.keys(options).length ? { options } : {}) },
          roundTrip: !projection || !Object.keys(projection).some(key => key.includes('.'))
        });
      }
    }
  }

  return cases;
}

// update-operator permutations
function generateUpdateCases() {
  const cases = [];
  const specs = [
    { $set: { a: 1 } },
    { $set: { a: 'x', b: true } },
    { $set: { 'meta.k': 'v' } },
    { $set: { a: null } },
    { $unset: { a: '' } },
    { $unset: { 'meta.k': '' } },
    { $inc: { n: 1 } },
    { $inc: { n: -3.5 } },
    { $mul: { n: 2 } },
    { $min: { n: 0 } },
    { $max: { n: 100 } },
    { $currentDate: { at: true } },
    { $push: { tags: 'x' } },
    { $push: { tags: { $each: [ 1, 2 ] } } },
    { $set: { a: 1 }, $inc: { n: 1 } },
    { $set: { 'meta.a': 1, 'meta.b': 2 }, $unset: { 'meta.c': '' } }
  ]

  const filters = [ { id: 1 }, { id: { $in: [ 1, 2 ] } }, { 'meta.owner': 'x' } ];
  let index = 0;
  for (const spec of specs) {
    for (const filter of filters) {
      cases.push({
        name: `gen update #${index++} ${Object.keys(spec).join('+')}`,
        params: { ...filter, options: spec }
      });
    }
  }

  return cases;
}

module.exports = { generateFilterCases, generateOptionCases, generateUpdateCases, VALUE_TYPES, PATHS, OPERATORS, WRAPPERS }
