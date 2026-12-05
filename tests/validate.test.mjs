// src/validate.js: the scanner, then one test per code with the smallest HTML that triggers it, then the command.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scanHtml, validateDashboard } from '../src/validate.js';

const DICTIONARY = { metrics: ['revenue', 'orders'], dimensions: ['region', 'channel'], attributes: ['city'] };
const TABLES = { sales: ['date', 'region', 'revenue'] };

const codes = (html, options) => validateDashboard(html, options).errors.map((error) => error.code);
const warningCodes = (html, options) => validateDashboard(html, options).warnings.map((warning) => warning.code);
const only = (html, options) => {
  const { errors } = validateDashboard(html, options);
  assert.equal(errors.length, 1, JSON.stringify(errors));
  return errors[0];
};


// --- The scanner ---

test('scanHtml reads the four ways to write an attribute', () => {
  const [tag] = scanHtml(`<bar-chart measure="revenue" by='region' limit=10 stacked></bar-chart>`);
  assert.deepEqual(tag.attributes.map(({ name, value }) => [name, value]), [['measure', 'revenue'], ['by', 'region'], ['limit', '10'], ['stacked', null]]);
  assert.equal(tag.selfClosed, false);
});

test('scanHtml keeps the offset of tags and attributes, opening and closing', () => {
  assert.deepEqual(scanHtml('<p>\n<bar-chart measure="revenue"></bar-chart>'), [
    { type: 'open', name: 'bar-chart', offset: 4, selfClosed: false, attributes: [{ name: 'measure', value: 'revenue', offset: 15 }] },
    { type: 'close', name: 'bar-chart', offset: 33 },
  ]);
});

test('scanHtml skips comments and the content of <script> and <style>', () => {
  const html = `
    <!-- <bar-chart measure="a"></bar-chart> -->
    <script>const html = '<line-chart measure="b"></line-chart>'; if (1 < 2) {}</script>
    <style>pie-chart > div { color: red }</style>
    <score-card measure="c"></score-card>`;
  assert.deepEqual(scanHtml(html).map((tag) => `${tag.type} ${tag.name}`), ['open script', 'close script', 'open score-card', 'close score-card']);
});

test('scanHtml takes a ">" inside a quoted value as part of the value', () => {
  const [tag, closing] = scanHtml(`<score-card table="sales" measure="sum(case when revenue > 10 then 1 end)" title='a > b'></score-card>`);
  assert.equal(tag.attributes[1].value, 'sum(case when revenue > 10 then 1 end)');
  assert.equal(tag.attributes[2].value, 'a > b');
  assert.equal(closing.type, 'close');
});

test('scanHtml lowers the case of tag and attribute names', () => {
  const [tag, closing] = scanHtml('<BAR-CHART Measure="Revenue"></Bar-Chart>');
  assert.equal(tag.name, 'bar-chart');
  assert.deepEqual(tag.attributes.map(({ name, value }) => [name, value]), [['measure', 'Revenue']]);
  assert.equal(closing.name, 'bar-chart');
});

test('scanHtml sees a self-closed tag, a tag on several lines and resources', () => {
  const tags = scanHtml('<bar-chart\n  measure="revenue"\n/>\n<img src="a.png"><a href="b">x</a> 1 < 2 <link rel="stylesheet" href=c.css>');
  assert.deepEqual(tags.map((tag) => [tag.name, tag.selfClosed]), [['bar-chart', true], ['img', false], ['link', false]]);
  assert.equal(tags[2].attributes[1].value, 'c.css');
});

test('scanHtml skips the content of the tags named in rawText', () => {
  const html = '<source-view name="v">select * from t where a<b-c and d > 1</source-view><simple-value measure="x"></simple-value>';
  assert.deepEqual(scanHtml(html, { rawText: ['source-view'] }).map((tag) => `${tag.type} ${tag.name}`), ['open source-view', 'close source-view', 'open simple-value', 'close simple-value']);
});


test('scanHtml decodes the character references of a value, as a browser does', () => {
  const [tag] = scanHtml(`<score-card measure="sum(case when a &gt; 1 &amp;&amp; b &lt; 2 then 1 end)" title="&quot;A&quot; &#39;B&#x27; &unknown; &amp;gt;"></score-card>`);
  assert.equal(tag.attributes[0].value, 'sum(case when a > 1 && b < 2 then 1 end)');
  assert.equal(tag.attributes[1].value, `"A" 'B' &unknown; &gt;`);
  // What the components receive is what is checked: no false error on valid HTML
  assert.deepEqual(codes('<score-card table="sales" measure="sum(case when revenue &gt; 10 then 1 end)"></score-card>', { tables: TABLES }), []);
  assert.deepEqual(codes('<source-api url="/api" body="{&quot;tenant&quot;: 1}"></source-api>'), []);
});

test('scanHtml ends the comments "<!-->" and "<!--->" where a browser does', () => {
  for (const comment of ['<!-->', '<!--->', '<!---->', '<!-- a -->']) {
    assert.deepEqual(scanHtml(`${comment}<x-y></x-y><!-- b -->`).map((tag) => `${tag.type} ${tag.name}`), ['open x-y', 'close x-y'], comment);
  }
  assert.deepEqual(scanHtml('<!-- <x-y></x-y> never closed'), []);
});

test('scanHtml does not take the hyphenated names of SVG and MathML for custom elements', () => {
  assert.deepEqual(codes('<svg><font-face></font-face><missing-glyph></missing-glyph></svg><math><annotation-xml></annotation-xml></math><score-card measure="a"></score-card>'), []);
});

test('scanHtml stays linear on hostile input', () => {
  const size = 1 << 20;
  const hostile = [
    '<'.repeat(size),
    '<a '.repeat(size / 4),
    '<!--'.repeat(size / 4),
    '<script>'.repeat(size / 8),
    `<style>${'</stylex'.repeat(size / 8)}`,
    `<bar-chart ${'a="x '.repeat(size / 8)}`,
    `<bar-chart x="${"<bar-chart y='z ".repeat(size / 16)}`,
    `<a-${'b'.repeat(size)}>`,
    `<bar-chart ${'b'.repeat(size)}></bar-chart>`,
    '<source-view name=a>'.repeat(size / 32),
  ];
  const start = performance.now();
  for (const html of hostile) {
    validateDashboard(html);
  }
  // About 0.5 s in all when linear; a quadratic scan of one of them alone takes minutes
  assert.ok(performance.now() - start < 20000, `${Math.round(performance.now() - start)} ms`);
});

test('the names every object has are not attributes, tags or tables', () => {
  assert.deepEqual(validateDashboard('<bar-chart measure="a" constructor="1" __proto__="2"></bar-chart>').errors.map((error) => [error.code, error.attribute]), [['unknown-attribute', 'constructor'], ['unknown-attribute', '__proto__']]);
  assert.match(only('<bar-chart table="constructor" measure="sum(revenue)"></bar-chart>', { tables: TABLES }).message, /^Unknown table: constructor\. The tables are: sales\.$/);
  assert.deepEqual(scanHtml('<constructor src="a">'), []);
});

test('line numbers: a tag on several lines, Windows line ends, the last line', () => {
  const { errors } = validateDashboard('<p>\r\n</p>\r\n<bar-chart\r\n  measure="a"\r\n  group-by="b"></bar-chart>\n\n<x-y></x-y>');
  assert.deepEqual(errors.map((error) => [error.code, error.line]), [['unknown-attribute', 5], ['unknown-tag', 7]]);
});

test('title, and what the tables of a static page inherit from <data-table>, are attributes of the components that read them', () => {
  assert.deepEqual(codes('<bar-chart-grid table="orders" measure="count(*)" title="Orders"></bar-chart-grid><tables-list-chart title="Tables" max-height="300px"></tables-list-chart><table-description-chart table="orders" title="Columns" max-height="300px" formats="rows:int"></table-description-chart>'), []);
});

test('a dictionary or tables of another shape are refused, not ignored', () => {
  const html = '<bar-chart measure="nope"></bar-chart>';
  for (const dictionary of [['revenue'], 'revenue', {}, { measures: ['revenue'] }, { metrics: 'revenue' }]) {
    assert.throws(() => validateDashboard(html, { dictionary }), /dictionary is \{ metrics, dimensions, attributes \}/, JSON.stringify(dictionary));
  }
  for (const tables of [['sales'], 'sales', { sales: 'date' }, { sales: null }]) {
    assert.throws(() => validateDashboard(html, { tables }), /tables is \{ table: \[columns\] \}/, JSON.stringify(tables));
  }
  assert.deepEqual(codes(html, { dictionary: { metrics: ['revenue'] }, tables: {} }), ['unknown-measure']);
  assert.deepEqual(codes(html, { dictionary: null, tables: null }), []);
});

// --- Errors ---

test('a valid dashboard', () => {
  const html = `
    <date-range-filter presets="all,30d" default="30d"></date-range-filter>
    <ui-filter dimension="channel" type="segmented" class="mb-2" data-test="x" aria-label="Channel"></ui-filter>
    <score-card measure="revenue" compare="yoy" param-scope="like_for_like"></score-card>
    <line-chart measure="revenue" granularity compare></line-chart>
    <bar-chart measure="revenue" by="region" breakdown-by="channel" stacked sort-by="revenue desc" limit="10" id="chart" style="height: 10rem"></bar-chart>
    <data-table by="region, channel" attributes="city" measures="revenue, orders" sort-by="orders"></data-table>`;
  assert.deepEqual(validateDashboard(html, { setup: 'sandbox', dictionary: DICTIONARY }), { ok: true, errors: [], warnings: [] });
});

test('the always accepted attributes are those the components ignore', () => {
  const source = readFileSync(new URL('../src/components/base_chart.js', import.meta.url), 'utf8');
  assert.ok(source.includes('const IGNORED_ATTRIBUTES = /^(data-|aria-)|^(class|style|id|hidden|slot|role|tabindex)$/;'), 'IGNORED_ATTRIBUTES changed: align ALWAYS_ACCEPTED in src/validate.js');
  for (const attribute of ['class', 'style', 'id', 'hidden', 'slot', 'role', 'tabindex', 'data-x', 'aria-label', 'param-scope']) {
    assert.deepEqual(codes(`<score-card measure="revenue" ${attribute}="1"></score-card>`), [], attribute);
  }
});

test('unknown-tag: with the closest name, or the list of components', () => {
  const close = only('<p>\n\n<bar-chrat measure="revenue"></bar-chrat>');
  assert.deepEqual({ ...close, message: undefined }, { code: 'unknown-tag', line: 3, tag: 'bar-chrat', message: undefined });
  assert.match(close.message, /Did you mean <bar-chart>\?/);
  const far = only('<scatter-chart measure="revenue"></scatter-chart>');
  assert.equal(far.code, 'unknown-tag');
  assert.match(far.message, /The components are: <bar-chart>, <line-chart>/);
  assert.ok(!far.message.includes('<table-chart>') && !far.message.includes('<generic-chart>'), 'no deprecated or internal tag in the list');
});

test('self-closed-tag', () => {
  const error = only('<bar-chart measure="revenue" />\n<p>after</p>');
  assert.equal(error.code, 'self-closed-tag');
  assert.equal(error.line, 1);
  assert.match(error.message, /Write <bar-chart \.\.\.><\/bar-chart>/);
});

test('unclosed-tag: each opening tag needs its closing tag', () => {
  const error = only('<score-card measure="revenue"></score-card>\n<score-card measure="orders">\n<bar-chart measure="revenue"></bar-chart>');
  assert.deepEqual([error.code, error.line, error.tag], ['unclosed-tag', 2, 'score-card']);
  assert.match(error.message, /Add <\/score-card>/);
  assert.deepEqual(codes('<div><bar-chart measure="revenue"><span>fallback</span></bar-chart></div>'), []);
});

test('unknown-attribute: with a name models write, the closest name, or the list', () => {
  assert.deepEqual(only('<p></p>\n<bar-chart measure="revenue"\n  group-by="region"></bar-chart>'), {
    code: 'unknown-attribute',
    line: 3,
    tag: 'bar-chart',
    attribute: 'group-by',
    message: '<bar-chart> has no "group-by" attribute. Did you mean "by"?',
  });
  // One error for one mistake: `metric` is taken as the measure, which is then not reported as missing
  assert.match(only('<bar-chart metric="revenue" by="region"></bar-chart>').message, /Did you mean "measure"\?/);
  assert.match(only('<bar-chart measure="revenue" breakdown="channel"></bar-chart>').message, /Its attributes are: table, measure, by/);
  assert.match(only('<line-chart measure="revenue" granularty="month"></line-chart>').message, /Did you mean "granularity"\?/);
  // A tag without any attribute: none of the library any more, so one of another manifest
  assert.match(only('<empty-tag foo></empty-tag>', { manifest: { tags: { 'empty-tag': { attributes: {} } } } }).message, /^<empty-tag> has no "foo" attribute\. It has no attribute\.$/);
});

test('invalid-value: enum, integer, json', () => {
  const error = only('<line-chart measure="revenue" granularity="monthly"></line-chart>');
  assert.deepEqual([error.code, error.attribute], ['invalid-value', 'granularity']);
  assert.match(error.message, /The values are: day, week, month, quarter, year, auto\./);
  assert.match(only('<line-chart measure="revenue" granularity="mont"></line-chart>').message, /Did you mean "month"\?/);
  assert.equal(only('<bar-chart measure="revenue" by="region" limit="ten"></bar-chart>').code, 'invalid-value');
  assert.equal(only('<bar-chart measure="revenue" by="region" limit></bar-chart>').code, 'invalid-value');
  assert.equal(only(`<source-api url="/api" body="{profile: 1}"></source-api>`).code, 'invalid-value');
  assert.deepEqual(codes(`<source-api url="/api" body='{"profile": 1}' credentials="include"></source-api>`), []);
});

test('missing-attribute: the groups come from the manifest', () => {
  const error = only('<bar-chart by="region"></bar-chart>');
  assert.deepEqual([error.code, error.attribute], ['missing-attribute', 'measure']);
  assert.match(error.message, /needs a "measure" attribute/);
  assert.match(only('<ui-filter type="select"></ui-filter>').message, /one of these attributes: dimension, option/);
  assert.deepEqual(codes('<ui-filter option="date_granularity"></ui-filter><data-table by="region"></data-table>'), []);
  // Another manifest, another rule: nothing about `measure` is written in the validator
  const manifest = { tags: { 'my-chart': { kind: 'chart', attributes: { metric: { type: 'measure' }, 'metric-option': { type: 'text' } }, requires: [['metric', 'metric-option']] } } };
  assert.deepEqual(codes('<my-chart></my-chart>', { manifest }), ['missing-attribute']);
  assert.deepEqual(codes('<my-chart metric-option="kpi"></my-chart>', { manifest }), []);
});

test('several-measures: one measure per chart', () => {
  const plural = only('<bar-chart measures="revenue, orders" by="region"></bar-chart>');
  assert.deepEqual([plural.code, plural.attribute], ['several-measures', 'measures']);
  assert.match(plural.message, /one <bar-chart> per measure, or a <data-table measures="\.\.\.">/);
  assert.equal(only('<score-card measure="revenue, orders"></score-card>').code, 'several-measures');
  // A comma inside a call does not separate two measures
  assert.deepEqual(codes('<score-card table="sales" measure="round(sum(revenue), 2)"></score-card>'), []);
  assert.deepEqual(codes('<data-table measures="revenue, orders"></data-table>'), []);
});

test('wrong-mode: attributes for SQL expressions, attributes for named measures', () => {
  const error = only('<bar-chart measure="revenue" by="region" breakdown-by="channel" breakdown-limit="3"></bar-chart>');
  assert.deepEqual([error.code, error.attribute], ['wrong-mode', 'breakdown-limit']);
  assert.match(error.message, /only works with table/);
  const semantic = only('<line-chart table="sales" measure="sum(revenue)" by="date" compare="yoy"></line-chart>');
  assert.deepEqual([semantic.code, semantic.attribute], ['wrong-mode', 'compare']);
  assert.deepEqual(codes('<bar-chart table="sales" measure="sum(revenue)" by="region" where="revenue > 0" date-column="date"></bar-chart>'), []);
});

test('unknown-measure and unknown-dimension: with a dictionary, without table', () => {
  const measure = only('<bar-chart measure="profit" by="region"></bar-chart>', { dictionary: DICTIONARY });
  assert.deepEqual([measure.code, measure.attribute], ['unknown-measure', 'measure']);
  assert.equal(measure.message, '"profit" is not a measure the server knows. The measures are: revenue, orders.');
  const dimension = only('<bar-chart measure="revenue" by="regions"></bar-chart>', { dictionary: DICTIONARY });
  assert.equal(dimension.code, 'unknown-dimension');
  assert.match(dimension.message, /Did you mean "region"\?/);
  assert.deepEqual(codes('<data-table by="region, country" attributes="city, manager" measures="revenue, margin" sort-by="margin desc"></data-table>', { dictionary: DICTIONARY }), ['unknown-dimension', 'unknown-dimension', 'unknown-measure', 'unknown-measure']);
  assert.deepEqual(codes('<bar-chart measure="revenue" by="region" breakdown-by="store"></bar-chart><ui-filter dimension="brand"></ui-filter>', { dictionary: DICTIONARY }), ['unknown-dimension', 'unknown-dimension']);
  // Skipped without a dictionary, with table, and for the lists the dictionary does not give
  assert.deepEqual(codes('<bar-chart measure="profit" by="store"></bar-chart>'), []);
  assert.deepEqual(codes('<bar-chart table="sales" measure="sum(profit)" by="store"></bar-chart>', { dictionary: DICTIONARY }), []);
  assert.deepEqual(codes('<bar-chart measure="profit" by="store"></bar-chart>', { dictionary: { metrics: ['profit'] } }), []);
  // 30 names or more are not listed
  const many = { metrics: Array.from({ length: 30 }, (_, index) => `measure_${index}`) };
  assert.equal(only('<score-card measure="profit"></score-card>', { dictionary: many }).message, '"profit" is not a measure the server knows.');
});

test('invalid-table-query: the checks of a Host, or the tables given', () => {
  const error = only('<p></p>\n<score-card table="sales" measure="(select count(*) from secrets)"></score-card>');
  assert.deepEqual([error.code, error.line, error.tag], ['invalid-table-query', 2, 'score-card']);
  assert.match(error.message, /Forbidden keyword "select"/);
  // A static page runs the SQL of its author as it is: nothing to refuse without `tables`
  assert.deepEqual(codes('<score-card table="sales" measure="(select count(*) from other)"></score-card>', { setup: 'page' }), []);
  assert.deepEqual(codes('<bar-chart table="sales" measure="sum(revenue)" by="region" sort-by="sum(revenue) desc"></bar-chart>', { tables: TABLES }), []);
  assert.match(only('<bar-chart table="sales" measure="sum(profit)" by="region"></bar-chart>', { tables: TABLES }).message, /Unknown column or forbidden keyword "profit".*The columns of sales are: date, region, revenue\./);
  assert.match(only('<bar-chart table="orders" measure="count(*)" by="region"></bar-chart>', { tables: TABLES, setup: 'page' }).message, /Unknown table: orders\. The tables are: sales\./);
  assert.equal(only('<ui-filter table="sales" dimension="store"></ui-filter>', { tables: TABLES }).code, 'invalid-table-query');
  assert.equal(only('<data-table table="sales" by="region" measures="sum(revenue), sum(cost)"></data-table>', { tables: TABLES }).code, 'invalid-table-query');
});

test('not-allowed-in-sandbox: where and the sources', () => {
  const html = '<bar-chart table="sales" measure="sum(revenue)" by="region" where="revenue > 0"></bar-chart>';
  const error = only(html, { setup: 'sandbox' });
  assert.deepEqual([error.code, error.attribute], ['not-allowed-in-sandbox', 'where']);
  assert.deepEqual(codes(html, { setup: 'page' }), []);
  assert.deepEqual(codes(html), []);
  const sources = '<source-table name="sales" url="sales.csv"></source-table>\n<source-view name="top">select 1 where 1 < 2</source-view>\n<source-api url="/api"></source-api>';
  assert.deepEqual(codes(sources, { setup: 'sandbox' }), ['not-allowed-in-sandbox', 'not-allowed-in-sandbox', 'not-allowed-in-sandbox']);
  assert.deepEqual(codes(sources, { setup: 'backend' }), []);
});


// --- Warnings ---

test('external-resource: what a sandboxed frame cannot load', () => {
  const html = `
    <script src="https://cdn.example/chart.js"></script>
    <link rel="stylesheet" href="https://cdn.example/style.css">
    <img src="logo.png">
    <iframe src="https://example.com"></iframe>
    <img src="data:image/png;base64,AAAA"><script>inline()</script><iframe></iframe>
    <score-card measure="revenue"></score-card>`;
  const result = validateDashboard(html, { setup: 'sandbox' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.warnings.map((warning) => [warning.code, warning.line, warning.tag]), [
    ['external-resource', 2, 'script'], ['external-resource', 3, 'link'], ['external-resource', 4, 'img'], ['external-resource', 5, 'iframe'],
  ]);
  assert.deepEqual(warningCodes(html, { setup: 'page' }), []);
});

test('deprecated: a historical tag, a historical spelling', () => {
  const result = validateDashboard('<table-chart by="region" measures="revenue" order_by="revenue"></table-chart>\n<score-card value="revenue"></score-card>');
  assert.equal(result.ok, true);
  assert.deepEqual(result.warnings.map((warning) => [warning.code, warning.line, warning.attribute]), [['deprecated', 1, undefined], ['deprecated', 1, 'order_by'], ['deprecated', 2, 'value']]);
  assert.match(result.warnings[0].message, /Write <data-table>/);
  assert.match(result.warnings[1].message, /Write sort-by="\.\.\."/);
  // `value` is an attribute of its own on <ui-filter>
  assert.deepEqual(warningCodes('<ui-filter dimension="channel" type="toggle" value="Web"></ui-filter>'), []);
});

test('no-component', () => {
  const result = validateDashboard('<h1>Sales</h1><p>Nothing here</p>');
  assert.equal(result.ok, true);
  assert.deepEqual(result.warnings.map(({ code, line }) => [code, line]), [['no-component', 1]]);
  // An unknown tag is already an error: no second message about it
  assert.deepEqual(warningCodes('<scatter-chart></scatter-chart>'), []);
});

test('the four silent mistakes each give one error, with its line and how to fix it', () => {
  const cases = [
    ['<scatter-chart measure="revenue"></scatter-chart>', 'unknown-tag', /The components are/],
    ['<bar-chart measure="revenue" />', 'self-closed-tag', /Write <bar-chart \.\.\.><\/bar-chart>/],
    ['<bar-chart measure="revenue" group-by="region"></bar-chart>', 'unknown-attribute', /Did you mean "by"\?/],
    ['<bar-chart metric="revenue"></bar-chart>', 'unknown-attribute', /Did you mean "measure"\?/],
    ['<bar-chart measure="profit"></bar-chart>', 'unknown-measure', /The measures are: revenue, orders\./],
  ];
  for (const [html, code, fix] of cases) {
    const error = only(`<h1>Sales</h1>\n${html}`, { dictionary: DICTIONARY });
    assert.deepEqual([error.code, error.line], [code, 2], html);
    assert.match(error.message, fix);
  }
});

test('an unknown setup is refused', () => {
  assert.throws(() => validateDashboard('<p></p>', { setup: 'iframe' }), /Unknown setup "iframe"/);
});


// --- The command ---

const BIN = fileURLToPath(new URL('../bin/bi-components.mjs', import.meta.url));
const FIXTURE = fileURLToPath(new URL('../docs/examples/sales-dashboard/index.html', import.meta.url));
const run = (args, input = '') => spawnSync(process.execPath, [BIN, ...args], { input, encoding: 'utf8' });

test('bi-components validate - --json: two errors, exit code 1', () => {
  const { status, stdout } = run(['validate', '-', '--json'], '<bar-chart measure="revenue" group-by="region"/>\n');
  const result = JSON.parse(stdout);
  assert.equal(status, 1);
  assert.equal(result.ok, false);
  assert.deepEqual(result.errors.map((error) => error.code), ['self-closed-tag', 'unknown-attribute']);
});

test('bi-components validate: one line per problem, exit code 0 without error', () => {
  const wrong = run(['validate', '-'], '<p></p>\n<bar-chart measure="revenue" group-by="region"></bar-chart>');
  assert.equal(wrong.status, 1);
  assert.equal(wrong.stdout.split('\n')[0], '<stdin>:2  error  unknown-attribute  <bar-chart> has no "group-by" attribute. Did you mean "by"?');
  const right = run(['validate', FIXTURE, '--setup', 'page']);
  assert.equal(right.status, 0, right.stdout);
  assert.match(right.stdout, /index\.html:\d+  warning  deprecated  /);
  assert.equal(run(['validate', FIXTURE, '--setup=sandbox']).status, 1, '<source-table> in a sandbox');
});

test('bi-components: exit code 2 for a wrong usage', () => {
  for (const args of [[], ['check'], ['validate'], ['validate', 'missing.html'], ['validate', '-', '--setup', 'iframe'], ['validate', '-', '--unknown'], ['validate', '-', '--dictionary'], ['validate', '-', '--tables', 'missing.json']]) {
    const { status, stderr } = run(args, '<p></p>');
    assert.equal(status, 2, args.join(' '));
    assert.match(stderr, /Usage: bi-components validate/);
  }
  assert.equal(run(['--help']).status, 0);
});

test('bi-components validate: a JSON file of another shape is a wrong usage, not a silent skip', () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'bi-components-'));
  try {
    const file = (name, content) => {
      writeFileSync(path.join(folder, name), content);
      return path.join(folder, name);
    };
    const html = '<bar-chart measure="nope"></bar-chart>';
    for (const args of [['--dictionary', file('broken.json', '{"metrics": [')], ['--dictionary', file('list.json', '["revenue"]')], ['--dictionary', file('keys.json', '{"measures": ["revenue"]}')], ['--tables', file('tables.json', '{"sales": "date"}')]]) {
      const { status, stderr } = run(['validate', '-', ...args], html);
      assert.equal(status, 2, args.join(' '));
      assert.match(stderr, new RegExp(`^${args[0]}`), stderr);
    }
    const right = run(['validate', '-', '--dictionary', file('right.json', '{"metrics": ["revenue"], "dimensions": []}')], html);
    assert.equal(right.status, 1);
    assert.match(right.stdout, /^<stdin>:1  error  unknown-measure  "nope" is not a measure the server knows\. The measures are: revenue\.\n1 error, 0 warnings\n$/);
  }
  finally {
    rmSync(folder, { recursive: true });
  }
});

test('bi-components validate -: an empty standard input is a document without component', () => {
  const { status, stdout } = run(['validate', '-', '--json'], '');
  assert.equal(status, 0);
  assert.deepEqual(JSON.parse(stdout).warnings.map((warning) => warning.code), ['no-component']);
});
