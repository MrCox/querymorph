const { InvalidValueError } = require('../errors.js');

const dialects = {
  mysql: require('./mysql.js'),
  postgres: require('./postgres.js')
}

function getDialect(name = 'mysql') {
  if (typeof name === 'object') return name; // pre-resolved dialect object
  const dialect = dialects[name];
  if (!dialect) {
    throw new InvalidValueError('dialect', `unknown dialect "${name}" (available: ${Object.keys(dialects).join(', ')})`);
  }

  return dialect;
}

module.exports = { dialects, getDialect }
