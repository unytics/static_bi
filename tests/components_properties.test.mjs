// React 19 (and other frameworks) give a prop to a custom element as a property when the element has one
// of that name, and as an attribute otherwise. A component property named like one of its attributes must
// therefore accept a value: a getter alone makes `<bar-chart by="country">` throw in React 19
// ("Cannot set property by ... which has only a getter").
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const components = readdirSync(new URL('../src/components/', import.meta.url)).filter((file) => file.endsWith('.js'));

// Every attribute a component reads: getAttribute('x'), hasAttribute('x'), this.attr('x', 'y'), and in
// query_spec.js get('x', 'y'), flag('x'), choice('x', 'y')
function attributeNames() {
  const names = new Set();
  const sources = [...components.map((file) => read(`../src/components/${file}`)), read('../src/query_spec.js')];
  for (const source of sources) {
    for (const [, args] of source.matchAll(/\b(?:getAttribute|hasAttribute|attr|get|flag|choice)\(((?:\s*'[\w-]+'\s*,?)+)\)/g)) {
      for (const [, name] of args.matchAll(/'([\w-]+)'/g)) {
        names.add(name);
      }
    }
  }
  return names;
}

test('attributes are read from the components', () => {
  const names = attributeNames();
  for (const name of ['by', 'measure', 'table', 'dimension', 'option', 'breakdown-by', 'name', 'url']) {
    assert.ok(names.has(name), name);
  }
});

test('a component property named like an attribute can be set (React 19)', () => {
  const names = attributeNames();
  const readOnly = [];
  for (const file of components) {
    const source = read(`../src/components/${file}`);
    const setters = new Set([...source.matchAll(/^\s+set\s+(\w+)\s*\(/gm)].map((match) => match[1]));
    for (const [, getter] of source.matchAll(/^\s+get\s+(\w+)\s*\(/gm)) {
      if (names.has(getter) && !setters.has(getter)) {
        readOnly.push(`${file}: ${getter}`);
      }
    }
  }
  assert.deepEqual(readOnly, []);
});
