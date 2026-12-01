import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../.github/workflows/cloudflare/worker.js';

const ORIGIN = 'https://bi-components-streamlit-123.europe-west1.run.app';

async function call(url, { env = { STREAMLIT_ORIGIN: ORIGIN }, headers = {} } = {}) {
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

test('old paths are redirected permanently, query string included', async () => {
  for (const [from, to] of [
    ['https://unytics.io/static_bi', 'https://unytics.io/bi-components'],
    ['https://unytics.io/static_bi/', 'https://unytics.io/bi-components/'],
    ['https://unytics.io/static_bi/docs/bi_components/?x=1', 'https://unytics.io/bi-components/docs/bi_components/?x=1'],
    ['https://unytics.io/static_bi/src/connectors/duckdb.js', 'https://unytics.io/bi-components/src/connectors/duckdb.js'],
  ]) {
    const { response, forwarded } = await call(from);
    assert.equal(response.status, 301, from);
    assert.equal(response.headers.get('location'), to);
    assert.equal(forwarded.length, 0);
  }
});

test('the Streamlit path is forwarded to Cloud Run, path, headers and WebSocket upgrade kept', async () => {
  const { forwarded } = await call('https://unytics.io/bi-components/docs/examples/streamlit/_stcore/stream?a=1', {
    headers: { Upgrade: 'websocket', Origin: 'https://unytics.io' },
  });
  assert.equal(forwarded.length, 1);
  assert.equal(forwarded[0].url, `${ORIGIN}/bi-components/docs/examples/streamlit/_stcore/stream?a=1`);
  assert.equal(forwarded[0].headers.get('upgrade'), 'websocket');
  assert.equal(forwarded[0].headers.get('origin'), 'https://unytics.io');
  const root = await call('https://unytics.io/bi-components/docs/examples/streamlit');
  assert.equal(root.forwarded[0].url, `${ORIGIN}/bi-components/docs/examples/streamlit`);
});

test('neighbouring paths are left untouched', async () => {
  for (const url of ['https://unytics.io/static_bix/page', 'https://unytics.io/bi-components/docs/examples/streamlit_other']) {
    const { response, forwarded } = await call(url);
    assert.equal(response.status, 200);
    assert.equal(forwarded[0].url, url);
  }
});

test('without the Cloud Run URL the Streamlit path answers 503 instead of guessing', async () => {
  const { response, forwarded } = await call('https://unytics.io/bi-components/docs/examples/streamlit/', { env: {} });
  assert.equal(response.status, 503);
  assert.equal(forwarded.length, 0);
});
