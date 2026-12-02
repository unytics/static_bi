import test from 'node:test';
import assert from 'node:assert/strict';
import { createDashboard } from '../src/dashboard.js';
import { formatValue, formatDelta, parseFormats, readDelta } from '../src/format.js';

function setup() {
  const sent = [];
  const queries = [];
  const { dashboard, sync } = createDashboard({
    query: async (spec, options) => {
      queries.push({ spec, options });
      return { rows: [], meta: {} };
    },
    onLocalChange: (state) => sent.push(state),
  });
  const changes = [];
  dashboard.subscribe((change) => changes.push(change.type));
  return { dashboard, sync, sent, queries, changes };
}

test('toggle: simple click selects, clicks again to unselect', () => {
  const { dashboard, changes } = setup();
  dashboard.filters.toggle('region', 'Bretagne');
  assert.equal(dashboard.filters.get('region'), 'Bretagne');
  dashboard.filters.toggle('region', 'Occitanie');
  assert.equal(dashboard.filters.get('region'), 'Occitanie');
  dashboard.filters.toggle('region', 'Occitanie');
  assert.equal(dashboard.filters.get('region'), undefined);
  assert.deepEqual(changes, ['filters', 'filters', 'filters']);
});

test('toggle with multi (Ctrl / Cmd + click) builds a list', () => {
  const { dashboard } = setup();
  dashboard.filters.toggle('region', 'Bretagne', { multi: true });
  assert.equal(dashboard.filters.get('region'), 'Bretagne');
  dashboard.filters.toggle('region', 'Occitanie', { multi: true });
  assert.deepEqual(dashboard.filters.get('region'), ['Bretagne', 'Occitanie']);
  dashboard.filters.toggle('region', 'Bretagne', { multi: true });
  assert.equal(dashboard.filters.get('region'), 'Occitanie');
  dashboard.filters.toggle('region', 'Occitanie', { multi: true });
  assert.deepEqual(dashboard.filters.getAll(), {});
  // A simple click on one value of a multi-selection keeps only that value
  dashboard.filters.set('region', ['Bretagne', 'Occitanie']);
  dashboard.filters.toggle('region', 'Bretagne');
  assert.equal(dashboard.filters.get('region'), 'Bretagne');
});

test('set / clear / date range / options notify subscribers and the connector', () => {
  const { dashboard, sent, changes } = setup();
  dashboard.filters.set('channel', 'Web');
  dashboard.filters.setDateRange(['2026-01-01', '2026-11-30']);
  dashboard.filters.setOption('show_forecast', true);
  assert.deepEqual(sent.at(-1), { filters: { channel: 'Web' }, dateRange: ['2026-01-01', '2026-11-30'], options: { show_forecast: true } });
  dashboard.filters.set('channel', null);
  dashboard.filters.clear();
  dashboard.filters.setDateRange(null);
  assert.deepEqual(dashboard.filters.getAll(), {});
  assert.equal(dashboard.filters.getDateRange(), null);
  assert.deepEqual(dashboard.filters.getOptions(), { show_forecast: true });
  assert.deepEqual(changes, ['filters', 'dateRange', 'options', 'filters', 'filters', 'dateRange']);
});

test('getters return copies', () => {
  const { dashboard } = setup();
  dashboard.filters.set('region', ['a', 'b']);
  dashboard.filters.getAll().region.push('c');
  dashboard.filters.get('region').push('c');
  assert.deepEqual(dashboard.filters.get('region'), ['a', 'b']);
  assert.throws(() => {
    'use strict';
    dashboard.variables.x = 1;
  });
});

test('sync (state pushed by the Host) notifies only what changed and is not echoed back', () => {
  const { dashboard, sync, sent, changes } = setup();
  sync({ filters: { region: 'Bretagne' }, dateRange: null, options: {}, variables: { profile: 'idf' }, theme: { mode: 'dark' } });
  assert.deepEqual(changes, ['filters', 'variables', 'theme']);
  assert.equal(dashboard.theme.mode, 'dark');
  assert.ok(dashboard.theme.palette.length > 0);
  assert.equal(dashboard.variables.profile, 'idf');
  sync({ filters: { region: 'Bretagne' }, theme: { mode: 'dark' } });
  assert.equal(changes.length, 3);
  assert.equal(sent.length, 0);
});

test('query fills the global filters and date range for custom scripts', async () => {
  const { dashboard, queries } = setup();
  dashboard.filters.set('region', 'Bretagne');
  dashboard.filters.setDateRange(['2026-01-01', '2026-01-31']);
  await dashboard.query({ metrics: ['revenue'] });
  await dashboard.query({ table: 't', metrics: ['count(*)'], filters: {}, date_range: null });
  await dashboard.query('top_days');
  assert.deepEqual(queries[0].spec, { metrics: ['revenue'], mode: 'semantic', filters: { region: 'Bretagne' }, date_range: ['2026-01-01', '2026-01-31'] });
  assert.equal(queries[0].options.timeoutMs, 30000);
  assert.deepEqual(queries[1].spec, { table: 't', metrics: ['count(*)'], mode: 'table', filters: {}, date_range: null });
  assert.equal(queries[2].spec, 'top_days');
});

test('formats', () => {
  const nbsp = (text) => text.replace(/[\u00a0\u202f]/g, ' ');
  // English by default
  assert.equal(formatValue(1234567.8, 'eur'), '€1,234,568');
  assert.equal(formatValue(245.5, 'eur'), '€245.50');
  assert.equal(formatValue(0.5812, 'pct'), '58.1%');
  assert.equal(formatValue(1234.4, 'int'), '1,234');
  assert.equal(formatValue(12.3, 'dec'), '12.30');
  assert.equal(formatValue(1234567), '1,234,567');
  assert.equal(formatValue(null, 'eur'), '—');
  assert.equal(formatDelta(0.042), '+4.2%');
  // Another locale: `variables.locale`
  globalThis.dashboard = { variables: { locale: 'fr-FR' } };
  try {
    assert.equal(nbsp(formatValue(1234567.8, 'eur')), '1 234 568 €');
    assert.equal(nbsp(formatValue(0.5812, 'pct')), '58,1 %');
    assert.equal(nbsp(formatDelta(-0.018)), '-1,8 %');
  }
  finally {
    delete globalThis.dashboard;
  }
  assert.deepEqual(parseFormats('revenue:eur, margin_rate:pct'), { revenue: 'eur', margin_rate: 'pct' });
  assert.equal(readDelta({ ca: 110, ca_prev: 100 }, { comparisons: { ca: 'ca_prev' } }, 'ca'), 0.1);
  assert.equal(readDelta({ ca: 110, ca_variation: -0.2 }, {}, 'ca'), -0.2);
  assert.equal(readDelta({ ca: 110 }, {}, 'ca'), null);
});
