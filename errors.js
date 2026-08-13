// Typed errors thrown by the query converter. Each carries a stable `code`
// so API layers can map them to 4xx responses without string-matching.

class QueryConverterError extends Error {
  constructor(message, details) {
    super(message);
    for (let key in details) this[key] = details[key];
    this.name = this.constructor.name;
    Error.captureStackTrace?.(this, this.constructor);
  }
}

class UnsupportedOperatorError extends QueryConverterError {
  constructor(operator, path, hint) {
    let message = `Unsupported operator ${operator}`;
    if (path) message += ` (at "${path}")`;
    if (hint) message += `: ${hint}`;
    super(message, { code: 'UNSUPPORTED_OPERATOR', operator, path });
  }
}

class UnsupportedSqlError extends QueryConverterError {
  constructor(construct, hint) {
    let message = `Unsupported SQL construct: ${construct}`;
    if (hint) message += `: ${hint}`;
    super(message, { code: 'UNSUPPORTED_SQL', construct });
  }
}

class InvalidPathError extends QueryConverterError {
  constructor(path, reason) {
    super(`Invalid field path "${path}"${reason ? `: ${reason}` : ''}`, {
      code: 'INVALID_PATH',
      path
    });
  }
}

class InvalidValueError extends QueryConverterError {
  constructor(path, reason) {
    super(`Invalid value${path ? ` for "${path}"` : ''}${reason ? `: ${reason}` : ''}`, {
      code: 'INVALID_VALUE',
      path
    });
  }
}

module.exports = {
  QueryConverterError,
  UnsupportedOperatorError,
  UnsupportedSqlError,
  InvalidPathError,
  InvalidValueError
}
