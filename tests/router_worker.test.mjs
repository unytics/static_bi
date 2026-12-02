import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { currentPath } from '../.github/workflows/cloudflare/worker.js';

const ORIGIN = 'https://bi-components-playground-123.europe-west1.run.app';
const STREAMLIT = 'https://bi-components-streamlit-123.europe-west1.run.app';
const BASIC = 'https://bi-components-streamlit-example-123.europe-west1.run.app';
const ORIGINS = { PLAYGROUND_ORIGIN: ORIGIN, PLAYGROUND_STREAMLIT_ORIGIN: STREAMLIT, STREAMLIT_BASIC_ORIGIN: BASIC };

async function call(url, { env = ORIGINS, headers = {} } = {}) {
  const forwarded = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (request) => {
    forwarded.push(request);
    return new Response('upstream');
  };
  try {
    const response = await worker.fetch(new Request(url, { headers }), env);
    return { response, forwarded };
  }
  finally {
    globalThis.fetch = original;
  }
}

test('old addresses are redirected permanently, in one hop, query string included', async () => {
  for (const [from, to] of [
    // the project was renamed
    ['https://unytics.io/static_bi', 'https://unytics.io/bi-components'],
    ['https://unytics.io/static_bi/', 'https://unytics.io/bi-components/'],
    ['https://unytics.io/static_bi/src/connectors/duckdb.js', 'https://unytics.io/bi-components/src/connectors/duckdb.js'],
    // pages used to live under /docs
    ['https://unytics.io/static_bi/docs/bi_components/?x=1', 'https://unytics.io/bi-components/bi_components/?x=1'],
    ['https://unytics.io/static_bi/docs/examples/github_stars/', 'https://unytics.io/bi-components/examples/github-stars/'],
    // an example that was removed leads to the list of examples
    ['https://unytics.io/static_bi/docs/examples/gcp_release_notes/', 'https://unytics.io/bi-components/examples/'],
    ['https://unytics.io/bi-components/examples/gcp-release-notes/', 'https://unytics.io/bi-components/examples/'],
    ['https://unytics.io/bi-components/docs/architecture/', 'https://unytics.io/bi-components/architecture/'],
    ['https://unytics.io/bi-components/docs', 'https://unytics.io/bi-components'],
    // the first Streamlit example is now streamlit-basic
    ['https://unytics.io/bi-components/docs/examples/streamlit/', 'https://unytics.io/bi-components/examples/streamlit-basic/'],
    ['https://unytics.io/static_bi/docs/examples/streamlit', 'https://unytics.io/bi-components/examples/streamlit-basic'],
    ['https://unytics.io/bi-components/examples/streamlit/_stcore/health', 'https://unytics.io/bi-components/examples/streamlit-basic/_stcore/health'],
    // examples were renamed
    ['https://unytics.io/bi-components/examples/01-duckdb-wasm-standalone/', 'https://unytics.io/bi-components/examples/sales-dashboard/'],
    ['https://unytics.io/bi-components/docs/examples/02-iframe-semantic-playground/host.html?libraries=jsdelivr', 'https://unytics.io/bi-components/examples/sandbox-semantic-layer/host.html?libraries=jsdelivr'],
    ['https://unytics.io/bi-components/examples/03-iframe-duckdb-host-worker/host.html', 'https://unytics.io/bi-components/examples/sandbox-direct-queries/host.html'],
    ['https://unytics.io/bi-components/examples/github_stars/', 'https://unytics.io/bi-components/examples/github-stars/'],
    ['https://unytics.io/bi-components/examples/conference_hall/forward_data_conference/', 'https://unytics.io/bi-components/examples/conference-proposals/'],
  ]) {
    const { response, forwarded } = await call(from);
    assert.equal(response.status, 301, from);
    assert.equal(response.headers.get('location'), to);
    assert.equal(forwarded.length, 0);
    assert.equal(currentPath(new URL(to).pathname), new URL(to).pathname, 'a redirect target is never redirected again');
  }
});

test('the playground is forwarded to its service, path and headers kept', async () => {
  const { forwarded } = await call('https://unytics.io/bi-components/examples/playground/api/config?a=1', { headers: { Origin: 'https://unytics.io' } });
  assert.equal(forwarded.length, 1);
  assert.equal(forwarded[0].url, `${ORIGIN}/bi-components/examples/playground/api/config?a=1`);
  assert.equal(forwarded[0].headers.get('origin'), 'https://unytics.io');
  const root = await call('https://unytics.io/bi-components/examples/playground');
  assert.equal(root.forwarded[0].url, `${ORIGIN}/bi-components/examples/playground`);
});

test('each Streamlit application is forwarded to its own service, WebSocket upgrade kept', async () => {
  for (const [path, origin] of [['playground-streamlit', STREAMLIT], ['streamlit-basic', BASIC]]) {
    const { forwarded } = await call(`https://unytics.io/bi-components/examples/${path}/_stcore/stream`, { headers: { Upgrade: 'websocket' } });
    assert.equal(forwarded.length, 1, path);
    assert.equal(forwarded[0].url, `${origin}/bi-components/examples/${path}/_stcore/stream`);
    assert.equal(forwarded[0].headers.get('upgrade'), 'websocket');
    const missing = await call(`https://unytics.io/bi-components/examples/${path}/`, { env: { PLAYGROUND_ORIGIN: ORIGIN } });
    assert.equal(missing.response.status, 503);
    assert.equal(missing.forwarded.length, 0);
  }
});

test('neighbouring paths are left untouched', async () => {
  for (const url of [
    'https://unytics.io/static_bix/page',
    'https://unytics.io/bi-components/docsearch/',
    'https://unytics.io/bi-components/examples/playground_other',
    'https://unytics.io/bi-components/examples/streamlit-basics',
    'https://unytics.io/bi-components/examples/playground-streamlits/x',
  ]) {
    const { response, forwarded } = await call(url);
    assert.equal(response.status, 200, url);
    assert.equal(forwarded[0].url, url);
  }
});

test('without the Cloud Run URL the playground answers 503 instead of guessing', async () => {
  const { response, forwarded } = await call('https://unytics.io/bi-components/examples/playground/', { env: {} });
  assert.equal(response.status, 503);
  assert.equal(forwarded.length, 0);
});
