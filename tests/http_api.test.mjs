import test from 'node:test';
import assert from 'node:assert/strict';
import { createHttpConnector } from '../src/connectors/http-api.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A fake page and a fake server: records each request and answers with `reply(body)`.
function setup({ reply = answerAll, status = 200, settings = {}, ...options } = {}) {
  const requests = [];
  const win = { setTimeout, clearTimeout, document: { baseURI: 'https://example.com/examples/page/' } };
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    requests.push({ url, ...init, body });
    const payload = status === 200 ? reply(body) : { detail: 'Bad batch' };
    return { ok: status === 200, status, json: async () => payload };
  };
  if (!('url' in settings)) {
    settings.url = '../api/queries';  // the object is kept as given: its getters are read for each request
  }
  const dashboard = createHttpConnector(settings, { win, fetch, ...options });
  return { dashboard, requests, settings };
}

function answerAll({ queries }) {
  return { answers: Object.fromEntries(Object.entries(queries).map(([id, spec]) => [id, { rows: [{ metrics: spec.metrics }], meta: { formats: {} } }])) };
}

const card = (metric) => ({ mode: 'semantic', metrics: [metric] });

test('queries of the same render leave in one POST, each caller gets its own answer', async () => {
  const { dashboard, requests } = setup();
  const [revenue, orders] = await Promise.all([dashboard.query(card('revenue')), dashboard.query(card('orders'))]);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://example.com/examples/api/queries');  // relative to the page
  assert.equal(requests[0].method, 'POST');
  assert.equal(requests[0].credentials, 'same-origin');
  assert.equal(requests[0].headers['content-type'], 'application/json');
  assert.equal(Object.keys(requests[0].body.queries).length, 2);
  assert.deepEqual(revenue.rows, [{ metrics: ['revenue'] }]);
  assert.deepEqual(orders.rows, [{ metrics: ['orders'] }]);
});

test('the global state fills the spec, and the settings add headers and body to every request', async () => {
  const { dashboard, requests, settings } = setup({ settings: { credentials: 'include' } });
  settings.headers = { authorization: 'Bearer abc' };                 // read again for each request
  settings.body = ({ variables }) => ({ profile: variables.profile }); // an object, or a function of the dashboard
  dashboard.sync({ variables: { profile: 'western_europe' } });
  dashboard.filters.set('channel', 'Web');
  dashboard.filters.setDateRange(['2026-01-01', '2026-03-31']);
  await dashboard.query(card('revenue'));
  const [spec] = Object.values(requests[0].body.queries);
  assert.deepEqual(spec.filters, { channel: 'Web' });
  assert.deepEqual(spec.date_range, ['2026-01-01', '2026-03-31']);
  assert.equal(requests[0].body.profile, 'western_europe');
  assert.equal(requests[0].headers.authorization, 'Bearer abc');
  assert.equal(requests[0].credentials, 'include');
});

test('a named query carries the selection of the page', async () => {
  const { dashboard, requests } = setup();
  dashboard.filters.set('country', ['France', 'Spain']);
  await dashboard.query('category_mix');
  assert.deepEqual(Object.values(requests[0].body.queries)[0], { mode: 'named', name: 'category_mix', filters: { country: ['France', 'Spain'] }, date_range: null });
});

test('an error of one query goes to its caller only', async () => {
  const { dashboard } = setup({
    reply: ({ queries }) => {
      const [first, second] = Object.keys(queries);
      return { answers: { [first]: { rows: [{ x: 1 }], meta: {} }, [second]: { error: 'Unknown metrics: margin' } } };
    },
  });
  const [ok, refused] = await Promise.allSettled([dashboard.query(card('revenue')), dashboard.query(card('margin'))]);
  assert.deepEqual(ok.value.rows, [{ x: 1 }]);
  assert.equal(refused.reason.message, 'Unknown metrics: margin');
});

test('a refused request rejects its queries with the reason given by the server', async () => {
  const { dashboard } = setup({ status: 422 });
  await assert.rejects(dashboard.query(card('revenue')), { message: 'Bad batch (HTTP 422)' });
});

test('a newer query of a component replaces the previous one, which never leaves', async () => {
  const { dashboard, requests } = setup();
  const first = dashboard.query(card('revenue'), { key: 1 });
  const second = dashboard.query(card('orders'), { key: 1 });
  await assert.rejects(first, { name: 'AbortError' });
  assert.deepEqual((await second).rows, [{ metrics: ['orders'] }]);
  assert.equal(Object.keys(requests[0].body.queries).length, 1);
});

test('large batches are split into several requests', async () => {
  const { dashboard, requests } = setup({ maxQueriesPerRequest: 2 });
  await Promise.all(['a', 'b', 'c', 'd', 'e'].map((metric) => dashboard.query(card(metric))));
  assert.deepEqual(requests.map((request) => Object.keys(request.body.queries).length), [2, 2, 1]);
});

test('a query with no answer times out', async () => {
  const { dashboard } = setup({ reply: () => new Promise(() => {}) });
  await assert.rejects(dashboard.query(card('revenue'), { timeoutMs: 20 }), { message: 'Query timeout after 20 ms' });
  await sleep(1);
});

test('refresh asks every component again', () => {
  const { dashboard } = setup();
  const changes = [];
  dashboard.subscribe((change) => changes.push(change.type));
  dashboard.refresh();
  assert.deepEqual(changes, ['variables']);
});

test('without an address, the queries fail and say why', async () => {
  const { dashboard, requests } = setup({ settings: { url: null } });
  await assert.rejects(dashboard.query(card('revenue')), /source-api url=/);
  assert.equal(requests.length, 0);
});

test('a body that cannot be read fails the queries of the request with its message', async () => {
  const { dashboard } = setup({ settings: { get body() { throw new Error('The body attribute of <source-api> is not a JSON object'); } } });
  await assert.rejects(dashboard.query(card('revenue')), /not a JSON object/);
});
