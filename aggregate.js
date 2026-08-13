const SqlWriter = require('./sql-writer.js');
const { getDialect } = require('./dialects');
const { compileFilter } = require('./filter.js');
const { compileExpression } = require('./expression.js');
const { compileAccumulator } = require('./accumulators.js');
const { UnsupportedOperatorError, InvalidValueError } = require('./errors.js');
const { jsonPathFrom } = require('./field-path.js');

// Aggregation pipeline → SQL. Each stage mutates the current SELECT "layer"
// when its clause slot is free, or wraps the layer into a derived table
// (`SELECT … FROM (…) AS tN`) when it isn't — so $match after $group becomes
// a WHERE on the wrapped subquery (HAVING semantics), adjacent
// $match/$sort/$limit collapse into one SELECT, and stage order is preserved.

const UNSUPPORTED_STAGES = {
  $facet: 'multi-pipeline facets are not supported',
  $bucket: 'bucketing is not supported — use $group with a $switch expression',
  $bucketAuto: 'bucketing is not supported',
  $graphLookup: 'recursive lookups are not supported',
  $replaceRoot: 'document reshaping is not supported — use $project',
  $replaceWith: 'document reshaping is not supported — use $project',
  $merge: 'output stages are not supported',
  $out: 'output stages are not supported',
  $sample: 'random sampling is not supported',
  $densify: 'densification is not supported',
  $fill: 'gap filling is not supported',
  $setWindowFields: 'window functions are not supported yet',
  $unionWith: 'UNION stages are not supported yet',
  $redact: 'redaction is not supported',
  $geoNear: 'geo stages are not supported',
  $indexStats: 'index statistics are not supported',
  $collStats: 'collection statistics are not supported'
}

/**
 * @param {string} table
 * @param {Array<Object>} pipeline - mongo aggregation stages
 * @param {Object} [opts] - { dialect, schema, schemas: { foreignTable: schema } }
 * @returns {{ sql, values }}
 */
function createAggregateQuery(table, pipeline, opts = {}) {
  if (!Array.isArray(pipeline)) throw new InvalidValueError('pipeline', 'pipeline must be an array of stages');

  const dialect = getDialect(opts.dialect);
  const writer = new SqlWriter(dialect, { schema: opts.schema });
  let layer = baseLayer(writer, table);

  for (const stage of pipeline) {
    const keys = Object.keys(stage || {});
    if (keys.length !== 1) throw new InvalidValueError('pipeline', 'each stage must have exactly one $stage key');

    const name = keys[0];
    const handler = stages[name];
    if (!handler) throw new UnsupportedOperatorError(name, null, UNSUPPORTED_STAGES[name] || 'unsupported pipeline stage');
    layer = handler(layer, stage[name], opts);
  }

  return writer.result(render(layer));
}

// ============================================================
// layers
// ============================================================

function baseLayer(writer, table) {
  return {
    writer,
    select: null,       // null → '*'
    addFields: [],
    from: writer.ident(table),
    joins: [],
    where: [],
    groupBy: null,
    orderBy: null,
    limit: undefined,
    offset: undefined,
    aliases: null,      // output column names, when a $project/$group defined them
    resolver: null      // null → base-table resolution via writer.field
  }
}

function render(layer) {
  const select = layer.select
    ? layer.select.concat(layer.addFields)
    : [ '*' ].concat(layer.addFields)
    ;

  let sql = `SELECT ${select.join(', ')} FROM ${layer.from}`;
  for (const join of layer.joins) sql += ` ${join}`;
  if (layer.where.length) sql += ` WHERE ${layer.where.join(' AND ')}`;
  if (layer.groupBy?.length) sql += ` GROUP BY ${layer.groupBy.join(', ')}`;
  if (layer.orderBy) sql += ` ORDER BY ${layer.orderBy}`;
  if (layer.limit !== undefined || layer.offset !== undefined) {
    const limitSql = layer.limit === undefined ? '18446744073709551615' : String(layer.limit);
    sql += layer.offset ? ` LIMIT ${limitSql} OFFSET ${layer.offset}` : ` LIMIT ${limitSql}`;
  }

  return sql;
}

function wrap(layer) {
  const writer = layer.writer;
  const alias = writer.nextAlias();
  const next = baseLayer(writer, '');
  next.from = `(${render(layer)}) AS ${alias}`;
  next.aliases = layer.aliases;
  next.resolver = layer.aliases ? aliasResolver(writer, layer.aliases) : layer.resolver;
  return next;
}

// resolution against a known set of produced columns (post-$group/$project)
function aliasResolver(writer, aliases) {
  return {
    resolve(path, { unquote = true } = {}) {
      const dot = path.indexOf('.');
      const head = dot === -1 ? path : path.slice(0, dot);
      if (aliases.includes(path)) return writer.ident(path); // dotted select alias
      if (!aliases.includes(head)) {
        throw new InvalidValueError(path, `field is not produced by the previous stage (available: ${aliases.join(', ')})`);
      }

      if (dot === -1) return writer.ident(head);
      const extracted = `JSON_EXTRACT(${writer.ident(head)}, '${jsonPathFrom(path.slice(dot + 1))}')`;
      return unquote ? `JSON_UNQUOTE(${extracted})` : extracted;
    },

    exists(path, wanted) {
      const subject = this.resolve(path);
      return `${subject} IS ${wanted ? 'NOT ' : ''}NULL`;
    }
  }
}

function resolverFor(layer) {
  if (layer.resolver) return layer.resolver;
  const writer = layer.writer;
  return {
    resolve: (path, options) => writer.field(path, options),
    exists: null // compileFilter's root context supplies base-table $exists
  }
}

function expressionContext(layer) {
  return { writer: layer.writer, resolve: resolverFor(layer).resolve }
}

// ============================================================
// stages
// ============================================================

const stages = {
  $match(layer, spec) {
    // aliases in the current SELECT aren't visible to WHERE; and a match
    // after sort/limit must apply to the truncated set
    if (layer.select || layer.groupBy || layer.orderBy || layer.limit !== undefined || layer.offset !== undefined) {
      layer = wrap(layer);
    }

    const resolver = layer.resolver;
    const condition = resolver
      ? compileFilter(layer.writer, spec, { resolve: resolver.resolve.bind(resolver), exists: resolver.exists.bind(resolver) })
      : compileFilter(layer.writer, spec)
      ;

    if (condition) layer.where.push(condition);
    return layer;
  },

  $project(layer, spec) {
    if (layer.select || layer.groupBy) layer = wrap(layer);
    const writer = layer.writer;
    const ctx = expressionContext(layer);
    const resolver = resolverFor(layer);

    const select = [];
    const aliases = [];
    for (const key in spec) {
      const value = spec[key];
      if (value === 0 || value === false) {
        throw new UnsupportedOperatorError('$project', key, 'exclusion projections are not supported in pipelines — list the fields to keep');
      }

      const rendered = value === 1 || value === true
        ? resolver.resolve(key)
        : compileExpression(ctx, value)
        ;

      select.push(`${rendered} AS ${writer.ident(key)}`);
      aliases.push(key);
    }

    if (select.length === 0) throw new InvalidValueError('$project', 'projection cannot be empty');

    layer.select = select;
    layer.aliases = aliases;
    layer.resolver = aliasResolver(writer, aliases);
    return layer;
  },

  $addFields(layer, spec) {
    if (layer.groupBy || layer.select) layer = wrap(layer);
    const writer = layer.writer;
    const ctx = expressionContext(layer);

    for (const key in spec) {
      layer.addFields.push(`${compileExpression(ctx, spec[key])} AS ${writer.ident(key)}`);
      if (layer.aliases && !layer.aliases.includes(key)) layer.aliases.push(key);
    }

    return layer;
  },

  $set(layer, spec) {
    return stages.$addFields(layer, spec);
  },

  $group(layer, spec) {
    if (layer.select || layer.addFields.length || layer.groupBy || layer.orderBy
      || layer.limit !== undefined || layer.offset !== undefined) {
      layer = wrap(layer);
    }

    if (!spec || typeof spec !== 'object' || !('_id' in spec)) {
      throw new InvalidValueError('$group', 'requires an _id (use null for a single group)');
    }

    const writer = layer.writer;
    const ctx = expressionContext(layer);
    const select = [];
    const aliases = [];
    const groupBy = [];

    const id = spec._id;
    if (id === null) {
      select.push(`NULL AS ${writer.ident('_id')}`);
      aliases.push('_id');
    } else if (typeof id === 'string' || (typeof id === 'object' && Object.keys(id)[0]?.startsWith('$'))) {
      const expr = compileExpression(ctx, id);
      select.push(`${expr} AS ${writer.ident('_id')}`);
      aliases.push('_id');
      groupBy.push(expr);
    } else if (typeof id === 'object') {
      // compound key: output columns take the key names (diverges from
      // mongo's nested _id.{key} shape — documented)
      for (const key in id) {
        const expr = compileExpression(ctx, id[key]);
        select.push(`${expr} AS ${writer.ident(key)}`);
        aliases.push(key);
        groupBy.push(expr);
      }
    } else {
      throw new InvalidValueError('$group', '_id must be null, a field reference, or an object of expressions');
    }

    for (const key in spec) {
      if (key === '_id') continue;
      select.push(`${compileAccumulator(ctx, key, spec[key])} AS ${writer.ident(key)}`);
      aliases.push(key);
    }

    layer.select = select;
    layer.aliases = aliases;
    layer.groupBy = groupBy.length ? groupBy : null;
    layer.resolver = aliasResolver(writer, aliases);
    return layer;
  },

  $sort(layer, spec) {
    if (layer.orderBy || layer.limit !== undefined || layer.offset !== undefined) layer = wrap(layer);
    if (!spec || typeof spec !== 'object' || Object.keys(spec).length === 0) {
      throw new InvalidValueError('$sort', 'requires a non-empty object');
    }

    const resolver = resolverFor(layer);
    const parts = Object.entries(spec).map(([ path, direction ]) => {
      if (direction !== 1 && direction !== -1) {
        throw new InvalidValueError('$sort', `direction for "${path}" must be 1 or -1`);
      }

      return `${resolver.resolve(path)} ${direction === 1 ? 'ASC' : 'DESC'}`;
    });

    layer.orderBy = parts.join(', ');
    return layer;
  },

  $limit(layer, value) {
    if (!Number.isInteger(value) || value < 0) throw new InvalidValueError('$limit', 'requires a non-negative integer');
    layer.limit = layer.limit === undefined ? value : Math.min(layer.limit, value);
    return layer;
  },

  $skip(layer, value) {
    if (!Number.isInteger(value) || value < 0) throw new InvalidValueError('$skip', 'requires a non-negative integer');
    if (layer.limit !== undefined) {
      layer = wrap(layer); // skip AFTER limit applies to the truncated set
      layer.offset = value;
    } else {
      layer.offset = (layer.offset || 0) + value;
    }

    return layer;
  },

  $count(layer, name) {
    if (typeof name !== 'string' || name === '') throw new InvalidValueError('$count', 'requires an output field name');
    if (layer.select || layer.groupBy || layer.orderBy || layer.limit !== undefined || layer.offset !== undefined) {
      layer = wrap(layer);
    }

    const writer = layer.writer;
    layer.select = [ `COUNT(*) AS ${writer.ident(name)}` ];
    layer.orderBy = null;
    layer.aliases = [ name ];
    layer.resolver = aliasResolver(writer, [ name ]);
    return layer;
  },

  $unwind(layer, spec, opts) {
    const path = typeof spec === 'string' ? spec : spec?.path;
    if (typeof path !== 'string' || !path.startsWith('$')) {
      throw new InvalidValueError('$unwind', 'requires a "$field" path');
    }

    if (typeof spec === 'object' && (spec.preserveNullAndEmptyArrays || spec.includeArrayIndex)) {
      throw new UnsupportedOperatorError('$unwind', path, 'preserveNullAndEmptyArrays / includeArrayIndex are not supported');
    }

    const field = path.slice(1);
    if (field.includes('.')) {
      throw new UnsupportedOperatorError('$unwind', path, 'only top-level array fields can be unwound');
    }

    if (layer.select || layer.groupBy) layer = wrap(layer);

    // replacing the array column with its items requires the full column list
    const columns = layer.aliases || (opts.schema?.columns && Object.keys(opts.schema.columns));
    if (!columns) {
      throw new UnsupportedOperatorError('$unwind', path, 'requires a table schema (opts.schema) to enumerate columns');
    }

    if (!columns.includes(field)) {
      throw new InvalidValueError(path, `field is not a known column (available: ${columns.join(', ')})`);
    }

    const writer = layer.writer;
    const resolver = resolverFor(layer);
    const alias = writer.nextAlias();
    const source = resolver.resolve(field, { unquote: false });

    layer.joins.push(`CROSS JOIN JSON_TABLE(${source}, '$[*]' COLUMNS (item JSON PATH '$')) AS ${alias}`);
    layer.select = columns.map(column => column === field
      ? `JSON_UNQUOTE(${alias}.item) AS ${writer.ident(field)}`
      : writer.ident(column)
    );
    layer.aliases = columns.slice();
    layer.resolver = aliasResolver(writer, layer.aliases);
    return layer;
  },

  $lookup(layer, spec, opts) {
    const { from, localField, foreignField, as, ...extra } = spec || {};
    if (!from || !localField || !foreignField || !as) {
      throw new UnsupportedOperatorError('$lookup', null, 'only the { from, localField, foreignField, as } equality form is supported');
    }

    if (Object.keys(extra).length > 0) {
      throw new UnsupportedOperatorError('$lookup', null, `options ${Object.keys(extra).join(', ')} are not supported`);
    }

    const foreignSchema = opts.schemas?.[from];
    if (!foreignSchema?.columns) {
      throw new UnsupportedOperatorError('$lookup', null, `requires opts.schemas["${from}"] to enumerate the foreign table's columns`);
    }

    if (layer.select || layer.groupBy) layer = wrap(layer);

    const writer = layer.writer;
    const resolver = resolverFor(layer);
    const alias = writer.nextAlias();
    const pairs = Object.keys(foreignSchema.columns)
      .map(column => `'${column.replace(/'/g, "''")}', ${alias}.${writer.ident(column)}`)
      .join(', ')
      ;

    const subquery = `(SELECT JSON_ARRAYAGG(JSON_OBJECT(${pairs})) FROM ${writer.ident(from)} AS ${alias}`
      + ` WHERE ${alias}.${writer.ident(foreignField)} = ${resolver.resolve(localField)})`
      ;

    layer.addFields.push(`COALESCE(${subquery}, JSON_ARRAY()) AS ${writer.ident(as)}`);
    if (layer.aliases && !layer.aliases.includes(as)) layer.aliases.push(as);
    return layer;
  }
}

module.exports = { createAggregateQuery }
