// Every tag and attribute of BI Components, as data: what a model, a validator or an editor needs to know
// without reading the components. Pure module (no DOM, no network): it runs in the browser and in Node.
//
//   import { MANIFEST, componentsReference } from 'bi-components/manifest';
//
// `npm run build` writes it as dist/bi-components.manifest.json, and as dist/components-reference.md, a short
// text to paste in the system prompt of a model.
//
// tests/manifest.test.mjs keeps it true: a tag defined or an attribute read by a component and missing here
// (or the reverse) fails the tests. So does a tag or an attribute that docs/components.md does not mention.
//
// An attribute:
// - type: measure | measures | dimension | dimensions | table | sql | enum | boolean | integer | css-length |
//         format | text | json | url
// - values: the choices of an `enum`
// - only: 'table' (works with `table="..."`: SQL expressions) or 'semantic' (works without: named measures)
// - aliases: historical spellings the components still read. Never shown in the generated texts.
// - internal: read by the components, not meant to be written in a dashboard. Never shown either.
//
// A tag:
// - kind: chart | value | table | filter | source | explore
// - requires: groups of attributes; one attribute of each group must be present
// - content: what goes between the opening and the closing tag, when it means something
// - deprecated: a historical name, kept for the dashboards that use it; `replacedBy` names the current tag

const GRANULARITIES = ['day', 'week', 'month', 'quarter', 'year'];
const COMPARISONS = ['yoy', 'mom', 'prev_period'];

// The same object is used by every tag that has the attribute: componentsReference() describes once the
// attributes shared by several tags.
const table = { type: 'table', description: 'The table to query. Its presence selects SQL expressions: measure and by are then SQL, computed by the database.' };
const measure = { type: 'measure', aliases: ['value'], description: 'What to compute, one only: the name of a measure, or with table an SQL aggregate such as sum(revenue). "sum(revenue) as Revenue" names it.' };
const by = { type: 'dimension', description: 'The dimension to split by. Clicking one of its values filters the other components.' };
const breakdownBy = { type: 'dimension', aliases: ['breakdown_by'], description: 'A second dimension: one series per value.' };
const sortBy = { type: 'text', aliases: ['sort_by', 'order-by', 'order_by'], description: 'A measure or a dimension, with an optional direction: sort-by="revenue desc".' };
const sortAsc = { type: 'boolean', aliases: ['sort_asc'], internal: true, description: 'Historical: the direction of sort-by.' };
const limit = { type: 'integer', description: 'The number of rows.' };
const format = { type: 'format', description: 'eur, pct, int or dec.' };
// Key figures also take a spreadsheet pattern (SSF); charts and tables only know the four names
const valueFormat = { type: 'format', description: 'eur, pct, int or dec, or a spreadsheet pattern such as #,##0.' };
const title = { type: 'text', description: 'A title above the component.' };
const where = { type: 'sql', only: 'table', description: 'An SQL condition for this component only. Refused in a sandboxed dashboard.' };
const dateColumn = { type: 'sql', only: 'table', aliases: ['date_column'], description: 'The column the period of the page applies to, when it is not the one of the table.' };
const breakdownLimit = { type: 'integer', only: 'table', aliases: ['breakdown_limit'], description: 'With breakdown-by: how many series to keep, the biggest first (6).' };
const normalized = { type: 'boolean', only: 'table', internal: true, description: 'Each value as a share of the total.' };
const granularity = { type: 'enum', values: [...GRANULARITIES, 'auto'], only: 'semantic', description: 'A time series, with no by. Without a value (or "auto"), follows the date_granularity option of the page.' };
const compare = { type: 'enum', values: [...COMPARISONS, 'auto'], only: 'semantic', description: 'A comparison with another period. Without a value (or "auto"), follows the period_comparison_method option of the page.' };
const height = { type: 'css-length', description: 'The height of the chart (400px).' };
const hideAxisNames = { type: 'boolean', description: 'No name on the axes.' };
const stacked = { type: 'enum', values: ['percent'], description: 'With breakdown-by or several measures: the series are added up. Without a value, their values; with "percent", their shares: each bar or point adds up to 100 %.' };
const measures = { type: 'measures', description: 'Instead of measure: several, separated by commas, one series each. Not with breakdown-by, and compare then draws nothing.' };
const formats = { type: 'text', description: 'With measures, a format per measure: formats="revenue:eur, margin_rate:pct". format applies to the others.' };
const rightAxis = { type: 'measures', description: 'The measures, among measures, that get their own value axis, on the right: for a rate next to an amount.' };
const lines = { type: 'measures', description: 'The measures, among measures, drawn as lines over the bars.' };
const referenceLine = { type: 'text', description: 'A dashed line across the chart at this value, such as a target: reference-line="100000". Several: "80000, 100000".' };
const referenceLabel = { type: 'text', description: 'The text on the reference line: reference-label="Target". Several, in the same order: "Minimum, Target".' };
const selectTool = { type: 'text', internal: true, description: 'Set by <bar-chart-grid> on its charts.' };

const QUERY = { table, measure, by, 'sort-by': sortBy, 'sort-asc': sortAsc, limit, format, title, where, 'date-column': dateColumn, granularity, compare };
const CHART = { ...QUERY, height, 'hide-axis-names': hideAxisNames, select_tool: selectTool, normalized };
const SERIES_CHART = {
  ...CHART, measures, 'breakdown-by': breakdownBy, 'breakdown-limit': breakdownLimit, stacked, formats, 'right-axis': rightAxis,
  'reference-line': referenceLine, 'reference-label': referenceLabel,
};
const horizontal = { type: 'boolean', description: 'Horizontal bars: a ranking, the biggest values first.' };
const MEASURE_REQUIRED = [['measure', 'value']];
// Bars, lines and areas take one measure or several
const MEASURES_REQUIRED = [['measure', 'measures', 'value']];

// A table has one format per column (`formats`), and draws the columns it declares: a time series has none
const { format: _format, granularity: _granularity, ...TABLE_QUERY } = QUERY;
// A value alone has no title and no variation
const { title: _title, compare: _compare, ...VALUE_QUERY } = QUERY;

const DATA_TABLE = {
  ...TABLE_QUERY,
  by: { type: 'dimensions', description: 'One or several dimensions: by="country, channel". A click on a row filters on the first.' },
  measures: { type: 'measures', description: 'Several measures, separated by commas.' },
  attributes: { type: 'dimensions', description: 'Columns that describe a dimension: attributes="city, manager".' },
  formats: { type: 'text', description: 'A format per column: formats="revenue:eur, orders:int".' },
  'max-height': { type: 'css-length', description: 'The height from which the table scrolls, under a fixed header.' },
};

const DATE_RANGE_FILTER = {
  presets: { type: 'text', description: 'Among all, 7d, 30d, 90d, 365d (any number of days), mtd and ytd.' },
  max: { type: 'text', description: 'The last day of the presets, when it is not today: YYYY-MM-DD.' },
  default: { type: 'text', description: 'The period at start: a preset, or two dates separated by a comma.' },
};


export const MANIFEST = {
  // Attributes every tag accepts, whatever its list says
  patterns: {
    'param-*': 'Anything else the server understands: param-scope="like_for_like" travels as params.scope in the query.',
  },
  tags: {
    'bar-chart': {
      kind: 'chart',
      summary: 'Compares a measure across the values of a dimension.',
      example: '<bar-chart measure="revenue" by="region" breakdown-by="channel" stacked sort-by="revenue desc" limit="10"></bar-chart>',
      requires: MEASURES_REQUIRED,
      attributes: { ...SERIES_CHART, horizontal, lines },
    },
    'line-chart': {
      kind: 'chart',
      summary: 'A trend over time.',
      example: '<line-chart measure="revenue" granularity="month" compare="yoy"></line-chart>',
      requires: MEASURES_REQUIRED,
      attributes: { ...SERIES_CHART },
    },
    'area-chart': {
      kind: 'chart',
      summary: 'A line chart whose series are filled: volumes over time, and with stacked their sum or their shares.',
      example: '<area-chart measure="revenue" granularity="month" breakdown-by="channel" stacked="percent"></area-chart>',
      requires: MEASURES_REQUIRED,
      attributes: { ...SERIES_CHART },
    },
    'pie-chart': {
      kind: 'chart',
      summary: 'The share of each value of a dimension.',
      example: '<pie-chart measure="revenue" by="channel"></pie-chart>',
      requires: MEASURE_REQUIRED,
      attributes: { ...CHART },
    },
    'doughnut-chart': {
      kind: 'chart',
      summary: 'A pie chart with a hole.',
      example: '<doughnut-chart measure="revenue" by="channel"></doughnut-chart>',
      requires: MEASURE_REQUIRED,
      attributes: { ...CHART },
    },
    'generic-chart': {
      kind: 'chart',
      internal: true,
      summary: 'The chart the others are made from: type="bar", "line", "pie" or "doughnut".',
      example: '<generic-chart type="bar" measure="revenue" by="region"></generic-chart>',
      requires: MEASURES_REQUIRED,
      attributes: { ...SERIES_CHART, horizontal, lines, type: { type: 'enum', values: ['bar', 'line', 'pie', 'doughnut'], description: 'The kind of chart (bar).' } },
    },
    'score-card': {
      kind: 'value',
      summary: 'A key figure with its title and, with compare, its variation.',
      example: '<score-card measure="revenue" compare="yoy"></score-card>',
      requires: MEASURE_REQUIRED,
      attributes: { ...QUERY, format: valueFormat, style_value: { type: 'text', internal: true, description: 'Historical: CSS of the value.' } },
    },
    'simple-value': {
      kind: 'value',
      summary: 'A value alone, to put in a sentence.',
      example: '<simple-value measure="revenue" format="eur"></simple-value>',
      requires: MEASURE_REQUIRED,
      attributes: { ...VALUE_QUERY, format: valueFormat },
    },
    'data-table': {
      kind: 'table',
      summary: 'A table: dimensions, attributes, then measures. A click on a header sorts, a click on a row filters.',
      example: '<data-table by="store" measures="revenue, orders" sort-by="revenue desc" limit="20"></data-table>',
      requires: [['measures', 'measure', 'value', 'by', 'attributes']],
      attributes: { ...DATA_TABLE },
    },
    'table-chart': {
      kind: 'table',
      deprecated: true,
      replacedBy: 'data-table',
      summary: 'The historical name of <data-table>.',
      example: '<table-chart by="store" measures="revenue, orders"></table-chart>',
      requires: [['measures', 'measure', 'value', 'by', 'attributes']],
      attributes: { ...DATA_TABLE },
    },
    'date-range-filter': {
      kind: 'filter',
      summary: 'The period of the page: presets and two dates.',
      example: '<date-range-filter presets="all,30d,90d,365d,ytd" default="90d"></date-range-filter>',
      attributes: { ...DATE_RANGE_FILTER },
    },
    'date-range-picker': {
      kind: 'filter',
      deprecated: true,
      replacedBy: 'date-range-filter',
      summary: 'The historical name of <date-range-filter>.',
      example: '<date-range-picker></date-range-picker>',
      attributes: { ...DATE_RANGE_FILTER },
    },
    'ui-filter': {
      kind: 'filter',
      summary: 'A filter on a dimension, or a switch for an option of the page.',
      example: '<ui-filter dimension="region" type="select" label="Region"></ui-filter>',
      requires: [['dimension', 'option']],
      attributes: {
        dimension: { type: 'dimension', description: 'The dimension to filter on.' },
        option: { type: 'text', description: 'Instead of dimension: the option of the page this control drives, such as date_granularity or a business switch the server reads.' },
        type: { type: 'enum', values: ['select', 'segmented', 'toggle'], description: 'A list (default), buttons or a checkbox.' },
        options: { type: 'text', description: 'The choices: options="Web, Store", or with labels options="web:Online, store:In store". Without it, the values are read from the data.' },
        table: { type: 'table', description: 'Where to read the values, with SQL expressions.' },
        measure: { type: 'measure', internal: true, description: 'A measure for servers that cannot list the values of a dimension without one.' },
        label: { type: 'text', description: 'The text before the control. label="" for none.' },
        multiple: { type: 'boolean', description: 'A list that takes several values.' },
        value: { type: 'text', description: 'For a toggle on a dimension: the value it filters on.' },
        default: { type: 'text', description: 'The selection at start: default="Web", default="Web, Store".' },
      },
    },
    'source-table': {
      kind: 'source',
      summary: 'Static page: a file queried in the browser, used as table="name".',
      example: '<source-table name="orders" url="orders.parquet" date-column="date"></source-table>',
      requires: [['name']],
      attributes: {
        name: { type: 'text', description: 'The name components use in table="...".' },
        url: { type: 'url', description: 'A Parquet, CSV or JSON file, or an API that returns JSON.' },
        columns: { type: 'sql', description: 'The columns to keep or compute, as in an SQL select. * by default.' },
        'date-column': { type: 'sql', aliases: ['date_column'], description: 'The column the period of the page applies to.' },
        format: { type: 'enum', values: ['parquet', 'csv', 'tsv', 'json'], description: 'When the address does not end with it.' },
      },
    },
    'source-view': {
      kind: 'source',
      summary: 'Static page: an SQL query on the source tables, used as table="name".',
      example: '<source-view name="top_stores">select store, sum(revenue) as revenue from orders group by 1</source-view>',
      content: 'sql',
      requires: [['name']],
      attributes: {
        name: { type: 'text', description: 'The name components use in table="...".' },
        'date-column': { type: 'sql', aliases: ['date_column'], description: 'The column the period of the page applies to.' },
      },
    },
    'source-api': {
      kind: 'source',
      summary: 'Your backend: the queries of the page go to this address, one POST per batch.',
      example: '<source-api url="/api/queries"></source-api>',
      requires: [['url']],
      attributes: {
        url: { type: 'url', description: 'Where the queries go, relative to the page.' },
        body: { type: 'json', description: 'A JSON object added to every request.' },
        credentials: { type: 'enum', values: ['same-origin', 'include', 'omit'], description: 'same-origin (default), or include for an API on another site.' },
      },
    },
    'bar-chart-grid': {
      kind: 'explore',
      summary: 'One bar chart per dimension, to explore a table.',
      example: '<bar-chart-grid table="orders" measure="count(*)" by="channel, country" horizontal limit="8"></bar-chart-grid>',
      // The grid gives its charts these attributes under these names only: no historical spelling
      requires: [['measure']],
      attributes: {
        table,
        measure: { ...measure, aliases: undefined },
        by: { type: 'dimensions', description: 'The dimensions, one chart each. With table and without by: every text column.' },
        'time-by': { type: 'dimensions', aliases: ['time_by'], description: 'One line chart per value: a time column with table, a granularity without.' },
        'sort-by': { ...sortBy, aliases: ['order_by'] },
        limit,
        horizontal,
        format,
        title,
        where,
        'date-column': { ...dateColumn, aliases: undefined },
        compare,
      },
    },
    'tables-list-chart': {
      kind: 'explore',
      summary: 'Static page: the tables of the page.',
      example: '<tables-list-chart></tables-list-chart>',
      attributes: {},
    },
    'table-description-chart': {
      kind: 'explore',
      summary: 'Static page: the columns of a table and their types.',
      example: '<table-description-chart table="orders"></table-description-chart>',
      requires: [['table']],
      attributes: { table },
    },
    'unytics-app': {
      kind: 'source',
      deprecated: true,
      summary: 'Historical: the page of a Unytics application.',
      example: '<unytics-app dataset="sales"></unytics-app>',
      attributes: {
        dataset: { type: 'text', description: 'Historical.' },
        tables: { type: 'text', description: 'Historical.' },
      },
    },
  },
};


const KINDS = [
  ['chart', 'Charts'],
  ['value', 'Key figures'],
  ['table', 'Tables'],
  ['filter', 'Filters'],
  ['source', 'Data sources'],
  ['explore', 'Explore a table'],
];

const shown = (item) => !item.deprecated && !item.internal;

function describe(name, attribute) {
  const values = attribute.type === 'enum' ? ` (${attribute.values.join(' | ')})` : '';
  const only = attribute.only === 'table' ? ' Only with table.' : attribute.only === 'semantic' ? ' Only without table.' : '';
  return `- ${name}${values}: ${attribute.description}${only}`;
}

// The manifest as a short text for the system prompt of a model: the attributes shared by several tags
// once, then one example per tag with the attributes of its own.
export function componentsReference(manifest = MANIFEST, { version } = {}) {
  const tags = Object.entries(manifest.tags).filter(([, tag]) => shown(tag));
  // An attribute is "shared" when the same definition is used by three tags or more. Compared by content,
  // not by object: the manifest read from dist/bi-components.manifest.json gives the same text.
  const keyOf = (name, attribute) => JSON.stringify([name, attribute]);
  const uses = new Map();
  for (const [, tag] of tags) {
    for (const [name, attribute] of Object.entries(tag.attributes)) {
      if (shown(attribute)) {
        const key = keyOf(name, attribute);
        uses.set(key, { name, attribute, count: (uses.get(key)?.count || 0) + 1 });
      }
    }
  }
  const shared = [...uses.values()].filter(({ count }) => count >= 3).map(({ name, attribute }) => [attribute, { name }]);
  const sharedKeys = new Set(shared.map(([attribute, { name }]) => keyOf(name, attribute)));

  const lines = [
    `# BI Components${version ? ` ${version}` : ''}: tags and attributes`,
    '',
    'A dashboard is HTML with these tags. Close every tag: <bar-chart ...></bar-chart>, never <bar-chart ... />.',
    'Without table, measure and by are names the server knows. With table="...", they are SQL expressions.',
    'Clicking a bar, a point, a slice or a table row filters the other components: nothing to code.',
    '',
    '## Shared attributes',
    '',
    ...shared.map(([attribute, { name }]) => describe(name, attribute)),
    ...Object.entries(manifest.patterns || {}).map(([name, description]) => `- ${name}: ${description}`),
  ];
  for (const [kind, heading] of KINDS) {
    const group = tags.filter(([, tag]) => tag.kind === kind);
    if (!group.length) {
      continue;
    }
    lines.push('', `## ${heading}`);
    for (const [name, tag] of group) {
      const isShared = ([attribute, definition]) => sharedKeys.has(keyOf(attribute, definition));
      const own = Object.entries(tag.attributes).filter((entry) => shown(entry[1]) && !isShared(entry));
      const common = Object.entries(tag.attributes).filter((entry) => shown(entry[1]) && isShared(entry)).map(([attribute]) => attribute);
      lines.push('', tag.example, `<${name}>: ${tag.summary}`);
      if (common.length) {
        lines.push(`Shared attributes: ${common.join(', ')}.`);
      }
      lines.push(...own.map(([attribute, definition]) => describe(attribute, definition)));
    }
  }
  return `${lines.join('\n')}\n`;
}
