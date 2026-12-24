const { InvalidValueError } = require('../errors.js');

const dialects = {
  mysql: require('./mysql.js'),
  postgres: require('./postgres.js')
}

function getDialect(name = 'mysql') {
  if (name && typeof name === 'object') return name; // pre-resolved dialect object
  const dialect = Object.prototype.hasOwnProperty.call(dialects, name) ? dialects[name] : undefined;
  if (!dialect) {
    throw new InvalidValueError('dialect', `unknown dialect "${name}" (available: ${Object.keys(dialects).join(', ')})`);
  }

  return dialect;
}

module.exports = { dialects, getDialect }
