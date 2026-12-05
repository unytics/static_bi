// src/manifest.js describes every tag and attribute for models and tools. These tests keep it true: what the
// components define and read is in the manifest, what the manifest says exists is read by a component, and
// what a dashboard may use is in docs/components.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { MANIFEST, componentsReference } from '../src/manifest.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const sources = [
  ...readdirSync(new URL('../src/components/', import.meta.url)).filter((file) => file.endsWith('.js')).map((file) => read(`../src/components/${file}`)),
  read('../src/connectors/http-api.js'),
  read('../src/query_spec.js'),
];
const documentation = read('../docs/components.md');

// Names the extraction below takes for attributes and that are not: options of the page given as the second
// argument of choice() in query_spec.js, with their default
const NOT_ATTRIBUTES = new Set(['date_granularity', 'period_comparison_method', 'month']);

// Every attribute a component reads: getAttribute('x'), hasAttribute('x'), this.attr('x', 'y'), and in
// query_spec.js get('x', 'y'), flag('x'), choice('x', 'y'). (as tests/components_properties.test.mjs)
function attributesRead() {
  const names = new Set();
  for (const source of sources) {
    // (get, flag and choice are the helpers of buildQuerySpec: `map.get('x')` or `customElements.get('x')` reads no attribute)
    for (const [, args] of source.matchAll(/(?:\b(?:getAttribute|hasAttribute|attr)|(?<![.\w])(?:get|flag|choice))\(((?:\s*'[\w-]+'\s*,?)+)\)/g)) {
      for (const [, name] of args.matchAll(/'([\w-]+)'/g)) {
        names.add(name);
      }
    }
    for (const [, list] of source.matchAll(/observedAttributes\(\)\s*\{\s*return \[([^\]]*)\]/g)) {
      for (const [, name] of list.matchAll(/'([\w-]+)'/g)) {
        names.add(name);
      }
    }
  }
  return new Set([...names].filter((name) => !NOT_ATTRIBUTES.has(name)));
}

function tagsDefined() {
  const names = new Set();
  for (const source of sources) {
    for (const [, name] of source.matchAll(/customElements\.define\(\s*["']([\w-]+)["']/g)) {
      names.add(name);
    }
  }
  return names;
}

const tags = Object.entries(MANIFEST.tags);
const shown = (item) => !item.deprecated && !item.internal;
const sorted = (names) => [...names].sort();

test('the manifest has every tag the components define, and no other', () => {
  assert.deepEqual(sorted(Object.keys(MANIFEST.tags)), sorted(tagsDefined()));
});

test('the manifest has every attribute the components read, and no other', () => {
  const declared = new Set();
  for (const [, tag] of tags) {
    for (const [name, attribute] of Object.entries(tag.attributes)) {
      declared.add(name);
      (attribute.aliases || []).forEach((alias) => declared.add(alias));
    }
  }
  const read_ = attributesRead();
  assert.deepEqual(sorted(read_).filter((name) => !declared.has(name)), [], 'read by a component, missing from src/manifest.js');
  assert.deepEqual(sorted(declared).filter((name) => !read_.has(name)), [], 'in src/manifest.js, read by no component');
});

test('every tag and attribute is well formed', () => {
  const types = ['measure', 'measures', 'dimension', 'dimensions', 'table', 'sql', 'enum', 'boolean', 'integer', 'css-length', 'format', 'text', 'json', 'url'];
  const kinds = ['chart', 'value', 'table', 'filter', 'source', 'explore'];
  for (const [name, tag] of tags) {
    assert.ok(kinds.includes(tag.kind), `${name}: kind`);
    assert.ok(tag.summary && tag.example, `${name}: summary and example`);
    if (tag.replacedBy) {
      assert.ok(MANIFEST.tags[tag.replacedBy], `${name}: replacedBy`);
    }
    for (const group of tag.requires || []) {
      for (const attribute of group) {
        const known = Object.entries(tag.attributes).some(([key, definition]) => key === attribute || definition.aliases?.includes(attribute));
        assert.ok(known, `${name}: requires "${attribute}", which it does not have`);
      }
    }
    for (const [attribute, definition] of Object.entries(tag.attributes)) {
      assert.ok(types.includes(definition.type), `${name} ${attribute}: type`);
      assert.ok(definition.description, `${name} ${attribute}: description`);
      assert.equal(definition.type === 'enum', Array.isArray(definition.values), `${name} ${attribute}: values go with enum`);
      assert.ok([undefined, 'table', 'semantic'].includes(definition.only), `${name} ${attribute}: only`);
    }
  }
});

// <tag a="1" b>  ->  ['a', 'b']
function attributesOf(openingTag) {
  const inside = openingTag.replace(/^<[\w-]+/, '').replace(/>$/, '');
  return [...inside.matchAll(/([\w-]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?/g)].map((match) => match[1]);
}

test('each example uses its own tag, closed, and attributes it has', () => {
  for (const [name, tag] of tags) {
    const opening = tag.example.match(/^<([\w-]+)[^>]*>/);
    assert.equal(opening?.[1], name, `${name}: example`);
    assert.ok(tag.example.endsWith(`</${name}>`), `${name}: the example closes its tag`);
    for (const attribute of attributesOf(opening[0])) {
      assert.ok(tag.attributes[attribute], `${name}: the example uses "${attribute}"`);
    }
    for (const group of tag.requires || []) {
      assert.ok(group.some((attribute) => attributesOf(opening[0]).includes(attribute)), `${name}: the example has none of ${group.join(', ')}`);
    }
  }
});

test('docs/components.md mentions every tag and attribute a dashboard may use', () => {
  const missing = [];
  for (const [name, tag] of tags.filter(([, tag]) => shown(tag))) {
    const uses = [...documentation.matchAll(new RegExp(`<${name}(?![\\w-])[^>]*>`, 'g'))].map((match) => match[0]);
    if (!uses.length) {
      missing.push(`<${name}>`);
    }
    const used = new Set(uses.flatMap(attributesOf));
    for (const [attribute, definition] of Object.entries(tag.attributes)) {
      // in an example of the tag, or named in a text or a table: `attribute`, `attribute="..."`
      const named = new RegExp('`' + attribute + '(`|=)').test(documentation);
      if (shown(definition) && !used.has(attribute) && !named) {
        missing.push(`${name} ${attribute}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test('the reference for a model is short and leaves out what is deprecated, internal or an alias', () => {
  const reference = componentsReference(MANIFEST, { version: '0.0.0' });
  assert.ok(reference.split('\n').length <= 150, 'at most 150 lines: it goes in a prompt');
  for (const [name, tag] of tags) {
    assert.equal(reference.includes(`<${name}`), shown(tag), name);
  }
  for (const hidden of ['select_tool', 'style_value', 'breakdown_by', 'order_by', 'sort-asc']) {
    assert.ok(!reference.includes(hidden), hidden);
  }
  assert.match(reference, /^- compare \(yoy \| mom \| prev_period \| auto\)/m);
});

test('the reference is the same from the published JSON manifest', () => {
  const published = JSON.parse(JSON.stringify(MANIFEST));
  assert.equal(componentsReference(published), componentsReference(MANIFEST));
});

test('a tag only lists the attributes it honours', () => {
  const has = (tag, attribute) => attribute in MANIFEST.tags[tag].attributes;
  // a table formats each column (formats) and has no time column; a value alone has no title and no variation
  assert.deepEqual(['format', 'granularity'].filter((name) => has('data-table', name)), []);
  assert.deepEqual(['title', 'compare'].filter((name) => has('simple-value', name)), []);
  // only key figures run spreadsheet patterns
  assert.doesNotMatch(MANIFEST.tags['bar-chart'].attributes.format.description, /pattern/);
  assert.match(MANIFEST.tags['score-card'].attributes.format.description, /pattern/);
  // the grid forwards these names only
  assert.deepEqual(MANIFEST.tags['bar-chart-grid'].requires, [['measure']]);
  assert.equal(MANIFEST.tags['bar-chart-grid'].attributes.measure.aliases, undefined);
});
