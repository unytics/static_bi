// Checks the HTML of a dashboard before anyone sees it: a tag that does not exist, a self-closed tag, an
// attribute that does not exist, a measure the server does not know. A browser shows nothing for the first
// three, without any error; the validator says where, what and how to fix it, in words a model can act on.
//
//   import { validateDashboard } from 'bi-components/validate';
//   const { ok, errors, warnings } = validateDashboard(html, { setup: 'sandbox', dictionary, tables });
//
// Pure module (no DOM, no network): it runs in the browser and in Node. It reads text and runs nothing: the
// code of <script> blocks is not checked. Every rule about a tag or an attribute comes from src/manifest.js.
import { MANIFEST } from './manifest.js';
import { buildQuerySpec, splitList, parseSort } from './query_spec.js';
import { checkTableSpec, validateTableSpec } from './connectors/sql_compiler.js';

export const SETUPS = ['page', 'backend', 'sandbox'];

// Accepted on every tag. The second half is IGNORED_ATTRIBUTES of src/components/base_chart.js, which cannot
// be imported in Node (tests/validate.test.mjs fails when the two differ); `param-*` goes to the server.
const ALWAYS_ACCEPTED = /^(data-|aria-|param-)|^(class|style|id|hidden|slot|role|tabindex)$/;

// What a sandboxed frame may not load: its Content Security Policy has no network (buildCsp in
// src/connectors/host-bridge.js). `data:` and `blob:` addresses, and anchors, stay inside the frame.
const RESOURCES = { script: 'src', link: 'href', img: 'src', iframe: 'src' };
const LOCAL_ADDRESS = /^(data:|blob:|about:|#|javascript:)/i;

// The content of these tags is not HTML
const RAW_TEXT = ['script', 'style'];

// Names with a hyphen that HTML, SVG and MathML already own: they are not custom elements
const NOT_CUSTOM = ['annotation-xml', 'color-profile', 'font-face', 'font-face-src', 'font-face-uri', 'font-face-format', 'font-face-name', 'missing-glyph'];

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

// The value of an attribute as the browser gives it to the component: "a &gt; 1" -> "a > 1"
function decodeEntities(value) {
  if (!value.includes('&')) {
    return value;
  }
  return value.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (whole, decimal, hexadecimal, named) => {
    if (named) {
      return ENTITIES[named.toLowerCase()] ?? whole;
    }
    const code = decimal ? parseInt(decimal, 10) : parseInt(hexadecimal, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

const TAG = /<(\/?)([A-Za-z][^\s/>]*)/y;
const ATTRIBUTE = /([^\s/>=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*)))?/y;


// A small scanner, not an HTML parser: it finds the tags the validator needs (custom elements, whose name
// has a hyphen, and <script>, <link>, <img>, <iframe>), opening and closing, with their attributes and their
// offset in the text. Comments and the content of <script> and <style> are skipped, and so is the content
// of the tags named in `rawText` (the SQL of a <source-view> may hold a "<").
//
//   scanHtml('<bar-chart measure="revenue" stacked></bar-chart>')
//   -> [{ type: 'open', name: 'bar-chart', offset: 0, selfClosed: false,
//         attributes: [{ name: 'measure', value: 'revenue', offset: 11 }, { name: 'stacked', value: null, offset: 29 }] },
//       { type: 'close', name: 'bar-chart', offset: 37 }]
export function scanHtml(html, { rawText = [] } = {}) {
  const text = String(html ?? '');
  const wanted = (name) => (name.includes('-') && !NOT_CUSTOM.includes(name)) || Object.hasOwn(RESOURCES, name);
  const tags = [];
  let position = 0;
  while (position < text.length) {
    const start = text.indexOf('<', position);
    if (start === -1) {
      break;
    }
    if (text.startsWith('<!--', start)) {
      // From the two hyphens: "<!-->" and "<!--->" are whole comments, as in a browser
      const end = text.indexOf('-->', start + 2);
      position = end === -1 ? text.length : end + 3;
      continue;
    }
    TAG.lastIndex = start;
    const match = TAG.exec(text);
    if (!match) {
      position = start + 1;  // a "<" of the text: "a < b"
      continue;
    }
    const name = match[2].toLowerCase();
    position = TAG.lastIndex;
    if (match[1]) {
      const end = text.indexOf('>', position);
      position = end === -1 ? text.length : end + 1;
      if (wanted(name)) {
        tags.push({ type: 'close', name, offset: start });
      }
      continue;
    }
    const attributes = [];
    let selfClosed = false;
    while (position < text.length) {
      const char = text[position];
      if (char === '>') {
        position += 1;
        break;
      }
      if (char === '/' && text[position + 1] === '>') {
        selfClosed = true;
        position += 2;
        break;
      }
      ATTRIBUTE.lastIndex = position;
      const attribute = /\s|\/|=/.test(char) ? null : ATTRIBUTE.exec(text);
      if (!attribute) {
        position += 1;
        continue;
      }
      // A ">" inside quotes is part of the value: the tag goes on
      const value = attribute[2] ?? attribute[3] ?? attribute[4] ?? null;
      attributes.push({ name: attribute[1].toLowerCase(), value: value === null ? null : decodeEntities(value), offset: position });
      position = ATTRIBUTE.lastIndex;
    }
    if (wanted(name)) {
      tags.push({ type: 'open', name, offset: start, selfClosed, attributes });
    }
    if (!selfClosed && (RAW_TEXT.includes(name) || rawText.includes(name))) {
      const closing = new RegExp(`</${name}(?![\\w-])`, 'ig');
      closing.lastIndex = position;
      const end = closing.exec(text);
      position = end ? end.index : text.length;
    }
  }
  return tags;
}


function editDistance(a, b) {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length];
}

// The closest of `names`, at an edit distance of 2 or less: "mesure" -> "measure"
function closest(name, names) {
  let best = null;
  let bestDistance = 3;
  for (const candidate of names) {
    if (Math.abs(candidate.length - name.length) >= bestDistance) {
      continue;  // too far whatever the letters: no table to fill for a very long name
    }
    const distance = editDistance(name.toLowerCase(), candidate.toLowerCase());
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

const quoted = (names) => names.map((name) => `"${name}"`).join(', ');
const oneOf = (names) => (names.length > 1 ? `${quoted(names.slice(0, -1))} or "${names[names.length - 1]}"` : quoted(names));
const shown = (item) => !item.deprecated && !item.internal;
const names = (list) => (Array.isArray(list) ? list.map((item) => (typeof item === 'string' ? item : item?.name)).filter(Boolean) : null);


// Every spelling a tag reads -> { name: the current spelling, definition }
function spellings(tag) {
  const known = new Map();
  for (const [name, definition] of Object.entries(tag.attributes)) {
    known.set(name, { name, definition });
  }
  for (const [name, definition] of Object.entries(tag.attributes)) {
    for (const alias of definition.aliases || []) {
      if (!known.has(alias)) {  // `value` is an alias of `measure` on a chart, and an attribute of <ui-filter>
        known.set(alias, { name, definition, alias: true });
      }
    }
  }
  return known;
}

// The attribute to write instead of `name`: a name models often write (`mistakes` in the manifest:
// "group-by", "metric"), or the closest spelling
function suggestAttribute(name, tag) {
  const current = Object.entries(tag.attributes).filter(([, definition]) => shown(definition));
  const mistaken = current.find(([, definition]) => definition.mistakes?.includes(name));
  return mistaken ? mistaken[0] : closest(name, current.map(([attribute]) => attribute));
}


// - html: the dashboard, as text
// - setup: 'page' | 'backend' | 'sandbox'. With 'sandbox', what a sandboxed frame refuses is reported.
// - dictionary: { metrics, dimensions, attributes }, each a list of names: the names of the tags without
//   `table` are checked against it
// - tables: { [table]: [columns] }: the expressions of the tags with `table` are checked against it
// - manifest: another manifest than the one of the library (a test, a fork)
// Returns { ok, errors, warnings }: lists of { code, line, tag, attribute, message }, `ok` when no error.
export function validateDashboard(html, { setup, dictionary, tables, manifest = MANIFEST } = {}) {
  if (setup !== undefined && setup !== null && !SETUPS.includes(setup)) {
    throw new Error(`Unknown setup "${setup}": ${oneOf(SETUPS)}`);
  }
  // A dictionary or tables of another shape would skip their checks without a word
  const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
  if (dictionary !== undefined && dictionary !== null) {
    const lists = ['metrics', 'dimensions', 'attributes'].filter((key) => dictionary[key] !== undefined && dictionary[key] !== null);
    if (!isObject(dictionary) || !lists.length || !lists.every((key) => Array.isArray(dictionary[key]))) {
      throw new TypeError('dictionary is { metrics, dimensions, attributes }, each a list of names');
    }
  }
  if (tables !== undefined && tables !== null && !(isObject(tables) && Object.values(tables).every(Array.isArray))) {
    throw new TypeError('tables is { table: [columns] }: an object with the list of columns of each table');
  }
  const text = String(html ?? '');
  const sandbox = setup === 'sandbox';
  const errors = [];
  const warnings = [];

  const lineStarts = [0];
  for (let index = text.indexOf('\n'); index !== -1; index = text.indexOf('\n', index + 1)) {
    lineStarts.push(index + 1);
  }
  const lineOf = (offset) => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (lineStarts[middle] <= offset) {
        low = middle;
      }
      else {
        high = middle - 1;
      }
    }
    return low + 1;
  };
  const report = (list, code, offset, tag, attribute, message) => {
    list.push({ code, line: lineOf(offset), ...(tag ? { tag } : {}), ...(attribute ? { attribute } : {}), message });
  };
  const error = (...args) => report(errors, ...args);
  const warning = (...args) => report(warnings, ...args);

  const tagNames = Object.keys(manifest.tags);
  const currentTags = tagNames.filter((name) => shown(manifest.tags[name]));
  const rawText = tagNames.filter((name) => manifest.tags[name].content === 'sql');
  const dictionaryNames = {
    metrics: names(dictionary?.metrics),
    dimensions: names(dictionary?.dimensions),
    attributes: names(dictionary?.attributes),
  };

  const open = Object.create(null);  // name -> the offsets of its opening tags that wait for their closing tag
  let components = 0;
  let unknownTags = 0;

  for (const element of scanHtml(text, { rawText })) {
    const { name, offset } = element;

    if (Object.hasOwn(RESOURCES, name)) {
      const address = element.attributes?.find((attribute) => attribute.name === RESOURCES[name])?.value?.trim();
      if (sandbox && address && !LOCAL_ADDRESS.test(address)) {
        warning('external-resource', offset, name, RESOURCES[name], `<${name} ${RESOURCES[name]}="${address}">: a sandboxed frame cannot load an address, unless the Host allows this one. Put the code or the styles in the page itself.`);
      }
      continue;
    }

    const tag = Object.hasOwn(manifest.tags, name) ? manifest.tags[name] : undefined;
    if (element.type === 'close') {
      open[name]?.pop();
      continue;
    }
    if (!tag) {
      const suggestion = closest(name, currentTags);
      error('unknown-tag', offset, name, null, `<${name}> is not a component. ${suggestion ? `Did you mean <${suggestion}>?` : `The components are: ${currentTags.map((current) => `<${current}>`).join(', ')}.`}`);
      unknownTags += 1;
      continue;
    }
    components += 1;

    if (element.selfClosed) {
      error('self-closed-tag', offset, name, null, `<${name} ... /> does not close the tag in HTML: what follows ends up inside it and disappears. Write <${name} ...></${name}>.`);
    }
    else {
      (open[name] ||= []).push(offset);
    }
    if (tag.deprecated) {
      warning('deprecated', offset, name, null, tag.replacedBy ? `<${name}> is the historical name of <${tag.replacedBy}>. Write <${tag.replacedBy}>.` : `<${name}> is deprecated.`);
    }
    if (sandbox && tag.kind === 'source') {
      error('not-allowed-in-sandbox', offset, name, null, `<${name}> does not work in a sandboxed dashboard: the frame has no network, its data comes from the Host. Remove it.`);
    }

    // The attributes as the components read them: the first of a name wins, as in a browser
    const known = spellings(tag);
    const attrs = Object.create(null);  // no inherited name: constructor="..." is an attribute like another
    const present = new Set();  // by current spelling
    const offsets = Object.create(null);
    for (const attribute of element.attributes) {
      if (attribute.name in attrs) {
        continue;
      }
      attrs[attribute.name] = attribute.value ?? '';
      offsets[attribute.name] = attribute.offset;
      if (known.has(attribute.name)) {
        present.add(known.get(attribute.name).name);
      }
    }
    const hasTable = Boolean(tag.attributes.table && (attrs.table || '').trim());
    // One measure per component, unless the tag has `measures`
    const oneMeasure = tag.attributes.measure?.type === 'measure' && !tag.attributes.measures;
    const several = `<${name}> shows one measure. Write one <${name}> per measure${manifest.tags['data-table'] && name !== 'data-table' ? ', or a <data-table measures="..."> for several' : ''}.`;

    for (const [attribute, value] of Object.entries(attrs)) {
      const at = offsets[attribute];
      if (ALWAYS_ACCEPTED.test(attribute)) {
        continue;
      }
      if (!known.has(attribute)) {
        if (attribute === 'measures' && oneMeasure) {
          error('several-measures', at, name, attribute, `<${name}> has no "measures" attribute. ${several}`);
          present.add('measure');
          continue;
        }
        const suggestion = suggestAttribute(attribute, tag);
        if (suggestion) {
          present.add(suggestion);  // one error for one mistake: not "missing" on top of "unknown"
        }
        const available = Object.keys(tag.attributes).filter((key) => shown(tag.attributes[key]));
        error('unknown-attribute', at, name, attribute, `<${name}> has no "${attribute}" attribute. ${suggestion ? `Did you mean "${suggestion}"?` : available.length ? `Its attributes are: ${available.join(', ')}.` : 'It has no attribute.'}`);
        continue;
      }
      const { name: current, definition, alias } = known.get(attribute);
      if (alias) {
        warning('deprecated', at, name, attribute, `"${attribute}" is a historical spelling of "${current}" on <${name}>. Write ${current}="...".`);
      }
      else if (definition.deprecated) {
        warning('deprecated', at, name, attribute, `"${attribute}" is deprecated on <${name}>.`);
      }
      if (sandbox && current === 'where') {
        // The Host refuses it (sanitizeSpec in src/connectors/host-bridge.js): free SQL from an untrusted page
        error('not-allowed-in-sandbox', at, name, attribute, `"where" is refused in a sandboxed dashboard: it is free SQL. Use a <ui-filter>, or put the condition in the measure: sum(case when ... then revenue end).`);
      }
      if (definition.only === 'table' && !hasTable) {
        error('wrong-mode', at, name, attribute, `"${attribute}" only works with table="...", where measure and by are SQL expressions. Remove it, or add table.`);
      }
      else if (definition.only === 'semantic' && hasTable) {
        error('wrong-mode', at, name, attribute, `"${attribute}" only works without table, with the measures the server knows. Remove it, or remove table.`);
      }

      const trimmed = value.trim();
      // An enum without a value is the default of the component: <line-chart granularity>
      if (definition.type === 'enum' && trimmed && !definition.values.includes(trimmed)) {
        const suggestion = closest(trimmed, definition.values);
        error('invalid-value', at, name, attribute, `${attribute}="${value}" is not a value of "${attribute}" on <${name}>. ${suggestion ? `Did you mean "${suggestion}"? ` : ''}The values are: ${definition.values.join(', ')}.`);
      }
      else if (definition.type === 'integer' && !/^\d+$/.test(trimmed)) {
        error('invalid-value', at, name, attribute, `${attribute}="${value}" is not a whole number. Write for instance ${attribute}="10".`);
      }
      else if (definition.type === 'json') {
        try {
          JSON.parse(value);
        }
        catch (exception) {
          error('invalid-value', at, name, attribute, `The value of "${attribute}" is not JSON (${exception.message}). Write for instance ${attribute}='{"key": "value"}'.`);
        }
      }
      if (definition.type === 'measure' && oneMeasure && splitList(value).length > 1) {
        error('several-measures', at, name, attribute, `${attribute}="${value}" has ${splitList(value).length} measures. ${several}`);
      }

      if (!hasTable) {
        checkNames(name, attribute, current, definition, value, at, Boolean('granularity' in attrs));
      }
    }

    for (const group of tag.requires || []) {
      // `value` on a chart is an alias of `measure`: one name for the two
      const members = [...new Set(group.map((member) => known.get(member)?.name || member))];
      if (!members.some((member) => present.has(member))) {
        const example = tag.example ? ` As in ${tag.example}` : '';
        error('missing-attribute', offset, name, members[0], `<${name}> needs ${members.length > 1 ? `one of these attributes: ${members.join(', ')}` : `a "${members[0]}" attribute`}.${example}`);
      }
    }

    if (hasTable && (tables || setup !== 'page')) {
      checkTableQuery(name, tag, attrs, offset);
    }
  }

  // A name of the dictionary, for the tags without `table`
  function checkNames(tagName, attribute, current, definition, value, at, timeSeries) {
    const check = (written, allowed, code, what) => {
      if (!allowed || allowed.includes(written)) {
        return;
      }
      const suggestion = closest(written, allowed);
      const list = allowed.length < 30 ? ` The ${what}s are: ${allowed.join(', ')}.` : '';
      error(code, at, tagName, attribute, `"${written}" is not a ${what} the server knows.${suggestion ? ` Did you mean "${suggestion}"?` : ''}${list}`);
    };
    if (current === 'sort-by') {
      const { sort_by: sortBy } = parseSort(value);
      const { metrics, dimensions, attributes } = dictionaryNames;
      // A time series may be sorted by its date, whose name is the server's
      if (sortBy && metrics && dimensions && !timeSeries) {
        check(sortBy, [...metrics, ...dimensions, ...(attributes || [])], 'unknown-measure', 'measure or dimension');
      }
    }
    else if (current === 'time-by') {
      // Without table, its values are granularities, not names
    }
    else if (definition.type === 'measure' || definition.type === 'measures') {
      splitList(value).forEach((written) => check(written, dictionaryNames.metrics, 'unknown-measure', 'measure'));
    }
    else if (definition.type === 'dimension' || definition.type === 'dimensions') {
      const described = current === 'attributes';  // columns that describe a dimension: their own list
      splitList(value).forEach((written) => check(written, described ? dictionaryNames.attributes : dictionaryNames.dimensions, 'unknown-dimension', described ? 'attribute' : 'dimension'));
    }
  }

  // The query of a tag with `table`, checked as a Host checks it, or against `tables` when given
  function checkTableQuery(tagName, tag, attrs, offset) {
    // `where` has its own check: here it would hide the other problems of the query
    const { where: _, ...rest } = attrs;
    // A filter asks for the values of its dimension
    const queryAttrs = tag.kind === 'filter' ? { table: rest.table, by: rest.dimension } : rest;
    try {
      const spec = buildQuerySpec(queryAttrs, {}, { multi: Boolean(tag.attributes.measures) });
      if (tables && !Object.hasOwn(tables, spec.table)) {
        throw new Error(`Unknown table: ${spec.table}`);  // table="constructor" is not a table
      }
      if (tables) {
        validateTableSpec(spec, tables);
      }
      else {
        checkTableSpec(spec);
      }
    }
    catch (exception) {
      const hint = tables && /^Unknown table/.test(exception.message) ? ` The tables are: ${Object.keys(tables).join(', ')}.`
        : tables && Object.hasOwn(tables, queryAttrs.table?.trim()) && /^Unknown column/.test(exception.message) ? ` The columns of ${queryAttrs.table.trim()} are: ${tables[queryAttrs.table.trim()].join(', ')}.`
        : '';
      error('invalid-table-query', offset, tagName, null, `${exception.message}.${hint}`);
    }
  }

  for (const [name, offsets] of Object.entries(open)) {
    for (const offset of offsets) {
      error('unclosed-tag', offset, name, null, `<${name}> is not closed: what follows ends up inside it and disappears. Add </${name}>.`);
    }
  }
  if (!components && !unknownTags) {
    warning('no-component', 0, null, null, `The document has no component. A dashboard is HTML with tags such as ${currentTags.slice(0, 3).map((current) => `<${current}>`).join(', ')}.`);
  }

  const byLine = (a, b) => a.line - b.line;
  errors.sort(byLine);
  warnings.sort(byLine);
  return { ok: errors.length === 0, errors, warnings };
}
