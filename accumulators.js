const { compileExpression } = require('./expression.js');
const { UnsupportedOperatorError, InvalidValueError } = require('./errors.js');

// $group accumulator table: { $acc: <expr> } → aggregate-function SQL.
//
// Caveats vs mongo semantics, documented here once:
// - $first/$last become ANY_VALUE(): without window functions MySQL GROUP BY
//   has no ordered "first per group". Callers needing exact semantics should
//   sort + window in hand-written SQL.
// - $addToSet is unsupported: MySQL's JSON_ARRAYAGG accepts no DISTINCT.

const accumulators = {
  $sum(ctx, expr) {
    if (expr === 1) return 'COUNT(*)';
    return `SUM(${compileExpression(ctx, expr)})`;
  },

  $avg: wrap('AVG'),
  $min: wrap('MIN'),
  $max: wrap('MAX'),
  $stdDevPop: wrap('STDDEV_POP'),
  $stdDevSamp: wrap('STDDEV_SAMP'),
  $first: wrap('ANY_VALUE'),
  $last: wrap('ANY_VALUE'),
  $push: wrap('JSON_ARRAYAGG'),

  $count(ctx, expr) {
    if (expr && typeof expr === 'object' && Object.keys(expr).length > 0) {
      throw new InvalidValueError(null, '$count takes an empty object');
    }

    return 'COUNT(*)';
  },

  $addToSet() {
    throw new UnsupportedOperatorError('$addToSet', null, 'MySQL JSON_ARRAYAGG does not support DISTINCT — use $push and dedupe in application code');
  },

  $mergeObjects() {
    throw new UnsupportedOperatorError('$mergeObjects', null, 'object merging per group is not supported');
  }
}

function wrap(fnName) {
  return (ctx, expr) => `${fnName}(${compileExpression(ctx, expr)})`;
}

function compileAccumulator(ctx, alias, spec) {
  if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) {
    throw new InvalidValueError(alias, 'accumulator fields require { $accumulator: expression }');
  }

  const keys = Object.keys(spec);
  if (keys.length !== 1) throw new InvalidValueError(alias, 'accumulator fields require exactly one operator');

  const handler = accumulators[keys[0]];
  if (!handler) throw new UnsupportedOperatorError(keys[0], alias, 'unsupported accumulator');
  return handler(ctx, spec[keys[0]]);
}

module.exports = { compileAccumulator, accumulators }
