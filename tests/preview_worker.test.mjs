// Routing of the preview site on Cloudflare Pages (.github/workflows/cloudflare/preview/_worker.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import { route } from '../.github/workflows/cloudflare/preview/_worker.js';

test('preview worker: the site is served, the Python examples come from the published site', () => {
  const cases = [
    ['/', { redirect: '/bi-components/' }],
    // the static site, examples included
    ['/bi-components/', { asset: true }],
    ['/bi-components/guides/sandbox/', { asset: true }],
    ['/bi-components/dist/bi-components.js', { asset: true }],
    ['/bi-components/examples/', { asset: true }],
    ['/bi-components/examples/sales-dashboard/', { asset: true }],
    ['/bi-components/examples/playground-notes/', { asset: true }],
    // the applications on Cloud Run
    ['/bi-components/examples/playground/', { redirect: 'https://unytics.io/bi-components/examples/playground/' }],
    ['/bi-components/examples/playground', { redirect: 'https://unytics.io/bi-components/examples/playground' }],
    ['/bi-components/examples/playground-streamlit/', { redirect: 'https://unytics.io/bi-components/examples/playground-streamlit/' }],
    ['/bi-components/examples/streamlit-basic/', { redirect: 'https://unytics.io/bi-components/examples/streamlit-basic/' }],
    // the API called by examples/fastapi-direct
    ['/bi-components/examples/playground/api/queries', { forward: 'https://unytics.io/bi-components/examples/playground/api/queries' }],
  ];
  for (const [path, expected] of cases) {
    assert.deepEqual(route(path), expected, path);
  }
  assert.deepEqual(route('/bi-components/examples/playground/', '?x=1'), { redirect: 'https://unytics.io/bi-components/examples/playground/?x=1' });
});
