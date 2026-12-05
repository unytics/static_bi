import test from 'node:test';
import assert from 'node:assert/strict';
import { createIframeBridge } from '../src/connectors/iframe-bridge.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A fake iframe window: records what is posted to the Host and lets the test answer.
function setup({ sync = true } = {}) {
  const listeners = {};
  const posted = [];
  const host = { postMessage: (message, target) => posted.push({ ...message, target }) };
  const win = {
    parent: host,
    addEventListener: (type, callback) => (listeners[type] ||= []).push(callback),
    setTimeout(callback, ms) {
      const timer = setTimeout(callback, ms);
      return ms >= 1000 ? timer.unref() : timer;  // do not keep the test process alive for long safety timers
    },
    clearTimeout,
  };
  const dashboard = createIframeBridge(win);
  const receive = (data, source = host) => listeners.message.forEach((callback) => callback({ source, data }));
  const requests = () => posted.filter((message) => message.type === 'QUERY_REQ');
  if (sync) {
    receive({ type: 'STATE_SYNC', payload: { filters: {}, dateRange: ['2026-01-01', '2026-11-30'], options: {}, variables: {}, theme: { mode: 'light' } } });
  }
  return { dashboard, posted, receive, requests, listeners };
}

const card = (metric, extra = {}) => ({
  mode: 'semantic', metrics: [metric], dimensions: null, attributes: null, date_granularity: null,
  date_range: ['2026-01-01', '2026-11-30'], filters: null, period_comparison_method: 'yoy', ...extra,
});

test('announces itself and waits for the first STATE_SYNC before querying', async () => {
  const { dashboard, posted, receive, requests } = setup({ sync: false });
  assert.deepEqual(posted[0], { type: 'BRIDGE_READY', target: '*' });
  const pending = dashboard.query({ mode: 'semantic', metrics: ['revenue'], dimensions: ['region'] });
  await sleep(5);
  assert.equal(requests().length, 0);
  receive({ type: 'STATE_SYNC', payload: { filters: { channel: 'Web' }, dateRange: null, options: {}, variables: { profile: 'idf' }, theme: { mode: 'dark' } } });
  await sleep(5);
  assert.equal(requests().length, 1);
  assert.deepEqual(requests()[0].spec.filters, { channel: 'Web' });  // global state filled in for custom scripts
  assert.equal(dashboard.variables.profile, 'idf');
  assert.equal(dashboard.theme.mode, 'dark');
  receive({ type: 'QUERY_RES', reqId: requests()[0].reqId, rows: [{ region: 'Bretagne', revenue: 1 }], meta: {} });
  assert.deepEqual((await pending).rows, [{ region: 'Bretagne', revenue: 1 }]);
});

test('score cards sharing the same context are batched into one QUERY_REQ', async () => {
  const { dashboard, receive, requests } = setup();
  const results = Promise.all([
    dashboard.query(card('revenue')),
    dashboard.query(card('gross_margin')),
    dashboard.query(card('margin_rate')),
    dashboard.query(card('revenue', { params: { scope: 'like_for_like' } })),  // other context: separate request
    dashboard.query(card('revenue', { dimensions: ['region'] })),           // has dimensions: never batched
  ]);
  await sleep(40);
  const sent = requests();
  assert.equal(sent.length, 3);
  const batch = sent.find((request) => request.batched === 3);
  assert.deepEqual(batch.spec.metrics, ['revenue', 'gross_margin', 'margin_rate']);
  assert.equal(batch.spec.period_comparison_method, 'yoy');
  for (const request of sent) {
    const rows = request.spec.dimensions
      ? [{ region: 'Bretagne', revenue: 5 }]
      : [{ revenue: 100, revenue_prev: 80, gross_margin: 40, gross_margin_prev: 50, margin_rate: 0.4, margin_rate_prev: 0.5 }];
    receive({
      type: 'QUERY_RES', reqId: request.reqId, rows,
      meta: { formats: { revenue: 'eur', gross_margin: 'eur', margin_rate: 'pct' }, comparisons: { revenue: 'revenue_prev', gross_margin: 'gross_margin_prev', margin_rate: 'margin_rate_prev' } },
    });
  }
  const [ca, marge, taux, constant, byRegion] = await results;
  // Each caller only gets its own metric (and its comparison column)
  assert.deepEqual(ca.rows, [{ revenue: 100, revenue_prev: 80 }]);
  assert.deepEqual(ca.meta, { formats: { revenue: 'eur' }, comparisons: { revenue: 'revenue_prev' } });
  assert.deepEqual(marge.rows, [{ gross_margin: 40, gross_margin_prev: 50 }]);
  assert.deepEqual(taux.rows, [{ margin_rate: 0.4, margin_rate_prev: 0.5 }]);
  assert.deepEqual(constant.rows, [{ revenue: 100, revenue_prev: 80 }]);
  assert.deepEqual(byRegion.rows, [{ region: 'Bretagne', revenue: 5 }]);
});

test('batching compares the whole query except its metrics, unknown fields included', async () => {
  const { dashboard, requests } = setup();
  const silent = (promise) => promise.catch(() => {});
  silent(dashboard.query(card('revenue', { params: { scope: 'like_for_like' } })));
  silent(dashboard.query(card('gross_margin', { params: { scope: 'like_for_like' } })));
  silent(dashboard.query(card('margin_rate', { params: { scope: 'all' } })));           // differs on a field the library does not know
  silent(dashboard.query(card('sales_count', { sort_by: 'sales_count', limit: 1, params: { scope: 'all' } })));  // sort / limit do not matter
  await sleep(40);
  const sent = requests().map((request) => [request.spec.metrics, request.spec.params.scope]);
  assert.deepEqual(sent, [[['revenue', 'gross_margin'], 'like_for_like'], [['margin_rate', 'sales_count'], 'all']]);
});

test('queries sent in different ticks are not merged', async () => {
  const { dashboard, requests } = setup();
  dashboard.query(card('revenue')).catch(() => {});
  await sleep(40);
  dashboard.query(card('gross_margin')).catch(() => {});
  await sleep(40);
  assert.deepEqual(requests().map((request) => request.spec.metrics), [['revenue'], ['gross_margin']]);
});

test('a newer query of the same component replaces the previous one', async () => {
  const { dashboard, receive, requests } = setup();
  const spec = { mode: 'semantic', metrics: ['revenue'], dimensions: ['region'] };
  const first = dashboard.query(spec, { key: 'chart-1' });
  await sleep(5);
  const second = dashboard.query({ ...spec, filters: { channel: 'Web' } }, { key: 'chart-1' });
  await assert.rejects(first, { name: 'AbortError' });
  await sleep(5);
  const [stale, fresh] = requests();
  receive({ type: 'QUERY_RES', reqId: stale.reqId, rows: [{ stale: true }], meta: {} });  // ignored
  receive({ type: 'QUERY_RES', reqId: fresh.reqId, rows: [{ fresh: true }], meta: {} });
  assert.deepEqual((await second).rows, [{ fresh: true }]);
});

test('errors and timeouts reject the promise', async () => {
  const { dashboard, receive, requests } = setup();
  const refused = dashboard.query({ mode: 'table', table: 'sales', metrics: ['sum(x)'], dimensions: [] });
  await sleep(5);
  receive({ type: 'QUERY_RES', reqId: requests()[0].reqId, error: 'Table mode is disabled' });
  await assert.rejects(refused, /Table mode is disabled/);
  await assert.rejects(dashboard.query({ mode: 'semantic', metrics: ['revenue'], dimensions: ['region'] }, { timeoutMs: 20 }), /timeout after 20 ms/);
});

test('messages from another window are ignored', async () => {
  const { dashboard, receive, requests } = setup();
  const pending = dashboard.query({ mode: 'semantic', metrics: ['revenue'], dimensions: ['region'] }, { timeoutMs: 60 });
  await sleep(5);
  receive({ type: 'QUERY_RES', reqId: requests()[0].reqId, rows: [{ forged: true }], meta: {} }, { postMessage() {} });
  receive({ type: 'STATE_SYNC', payload: { variables: { admin: true } } }, { postMessage() {} });
  assert.equal(dashboard.variables.admin, undefined);
  await assert.rejects(pending, /timeout/);
});

test('user interactions are sent to the Host as FILTER_SET, Host pushes are not echoed', () => {
  const { dashboard, posted, receive } = setup();
  let notifications = 0;
  dashboard.subscribe(() => notifications++);
  dashboard.filters.toggle('region', 'Bretagne');
  dashboard.filters.toggle('region', 'Occitanie', { multi: true });
  const sets = posted.filter((message) => message.type === 'FILTER_SET');
  assert.equal(sets.length, 2);
  assert.deepEqual(sets[1], { type: 'FILTER_SET', filters: { region: ['Bretagne', 'Occitanie'] }, dateRange: ['2026-01-01', '2026-11-30'], options: {}, target: '*' });
  receive({ type: 'STATE_SYNC', payload: { filters: {}, theme: { mode: 'dark' } } });
  assert.equal(posted.filter((message) => message.type === 'FILTER_SET').length, 2);
  assert.equal(notifications, 4);
  dashboard.ready();
  assert.equal(posted.at(-1).type, 'DASHBOARD_READY');
});

test('runtime errors are reported to the Host', () => {
  const { posted, listeners } = setup();
  listeners.error[0]({ message: 'boom', lineno: 12, error: new Error('boom') });
  listeners.unhandledrejection[0]({ reason: new Error('async boom') });
  const errors = posted.filter((message) => message.type === 'RUNTIME_ERROR');
  assert.equal(errors[0].message, 'boom');
  assert.equal(errors[0].line, 12);
  assert.match(errors[0].stack, /boom/);
  assert.equal(errors[1].message, 'async boom');
});

test('download: offered only when the Host says it takes them, and sent as DOWNLOAD_REQ', async () => {
  const { dashboard, posted, receive } = setup();
  // The Host of setup() says nothing about downloads: no method, so no button in the components
  assert.equal(dashboard.download, undefined);
  for (const capabilities of [undefined, null, {}, { downloads: false }, { downloads: 'true' }, { downloads: 1 }]) {
    receive({ type: 'STATE_SYNC', payload: { filters: {}, capabilities } });
    assert.equal(dashboard.download, undefined, JSON.stringify(capabilities));
  }
  // Only the Host can say so
  receive({ type: 'STATE_SYNC', payload: { capabilities: { downloads: true } } }, { postMessage() {} });
  assert.equal(dashboard.download, undefined);

  const changes = [];
  dashboard.subscribe((change) => changes.push(change.type));
  receive({ type: 'STATE_SYNC', payload: { filters: {}, capabilities: { downloads: true } } });
  receive({ type: 'STATE_SYNC', payload: { filters: {}, capabilities: { downloads: true } } });
  assert.deepEqual(changes, ['capabilities']);  // once: the components show their button
  await dashboard.download({ name: 'revenue.csv', type: 'text/csv', content: 'a,b\r\n', other: 'not sent' });
  assert.deepEqual(posted.at(-1), { type: 'DOWNLOAD_REQ', file: { name: 'revenue.csv', type: 'text/csv', content: 'a,b\r\n' }, target: '*' });
  // `capabilities` is not a part of the state of the dashboard
  assert.equal(dashboard.variables.capabilities, undefined);

  // A Host that stops taking them
  receive({ type: 'STATE_SYNC', payload: { filters: {} } });
  assert.equal(dashboard.download, undefined);
  assert.deepEqual(changes, ['capabilities', 'capabilities']);
});
