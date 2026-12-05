// The validator on what the repository shows: every dashboard of docs/examples/ and every HTML block of
// docs/components.md validates without error. A false error is a bug of the validator or of the manifest:
// fix it there, never by loosening the example.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateDashboard } from '../src/validate.js';
import { MANIFEST } from '../src/manifest.js';

const ROOT = new URL('../', import.meta.url);
const read = (file) => readFileSync(new URL(file, ROOT), 'utf8');

// Files of docs/examples/ whose components are not all meant to be right
const NOT_DASHBOARDS = {
  // A server: it names <source-api> in a comment
  'docs/examples/playground/servers/fastapi/main.py': true,
  // A text about the components, where tags are named without their attributes. Its HTML blocks are checked.
  'docs/examples/playground/core/system_prompt.md': 'blocks',
  'docs/examples/README.md': 'blocks',
  'docs/examples/playground/README.md': 'blocks',
  'docs/examples/streamlit-basic/README.md': 'blocks',
  'docs/examples/playground/servers/fastapi/README.md': 'blocks',
  'docs/examples/playground/servers/streamlit/README.md': 'blocks',
};

// Components written to be refused, to show the refusal: the only errors the examples may give
const REFUSED_ON_PURPOSE = [
  /^docs\/examples\/sandbox-direct-queries\/host\.html:\d+  invalid-table-query  Forbidden keyword "select" in expression: \(select count\(\*\) from read_csv/,
];

const COMPONENT = new RegExp(`<(${Object.keys(MANIFEST.tags).join('|')})[\\s>]`);

function files(folder) {
  return readdirSync(new URL(folder, ROOT), { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.(html|md|js|py)$/.test(entry.name))
    .map((entry) => path.relative(fileURLToPath(ROOT), path.join(entry.parentPath || entry.path, entry.name)).split(path.sep).join('/'))
    .filter((file) => !file.includes('node_modules'))
    .sort();
}

// The ``` html blocks of a Markdown text, with the line of each
function htmlBlocks(markdown) {
  return [...markdown.matchAll(/^([ \t]*)```\s*html[^\n]*\n([\s\S]*?)^\1```/gm)].map((match) => ({
    line: markdown.slice(0, match.index).split('\n').length + 1,
    html: match[2],
  }));
}

const problems = (file, html, options, firstLine = 1) => validateDashboard(html, options).errors.map((error) => `${file}:${error.line + firstLine - 1}  ${error.code}  ${error.message}`);

test('every dashboard of docs/examples/ validates without error', () => {
  const checked = [];
  const found = [];
  for (const file of files('docs/examples/')) {
    const text = read(file);
    if (!COMPONENT.test(text) || NOT_DASHBOARDS[file] === true) {
      continue;
    }
    checked.push(file);
    if (NOT_DASHBOARDS[file] === 'blocks') {
      for (const block of htmlBlocks(text)) {
        found.push(...problems(file, block.html, {}, block.line));
      }
      continue;
    }
    // A page of the site is Markdown around its dashboard: `<bar-chart>` in a sentence is not a component
    const html = file.endsWith('.md') ? text.replace(/`[^`\n]+`/g, (code) => ' '.repeat(code.length)) : text;
    found.push(...problems(file, html, {}));
  }
  assert.deepEqual(found.filter((problem) => !REFUSED_ON_PURPOSE.some((refused) => refused.test(problem))), []);
  assert.equal(found.length, REFUSED_ON_PURPOSE.length, 'what is refused on purpose is reported');
  // The examples are found: a change of folder must not empty this test
  for (const expected of ['docs/examples/sales-dashboard/index.html', 'docs/examples/sandbox-semantic-layer/presets.js', 'docs/examples/streamlit-basic/app.py', 'docs/examples/github-stars.md']) {
    assert.ok(checked.includes(expected), expected);
  }
});

test('every HTML block of docs/components.md validates without error', () => {
  const blocks = htmlBlocks(read('docs/components.md'));
  assert.ok(blocks.length >= 10, `${blocks.length} blocks found`);
  for (const block of blocks) {
    assert.deepEqual(problems('docs/components.md', block.html, {}, block.line), []);
  }
});

test('every example of the manifest validates without error', () => {
  for (const [name, tag] of Object.entries(MANIFEST.tags)) {
    assert.deepEqual(problems(name, tag.example, {}), []);
  }
});
