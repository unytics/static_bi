// Cloudflare Worker in front of unytics.io (routes in wrangler.toml):
// - /bi-components/examples/playground...  forwarded to the playground (Streamlit on Cloud Run),
//   WebSockets included. The path is kept as is: the app is served under that path (BASE_URL_PATH).
// - addresses from before the project was renamed and its site reorganized are redirected for good:
//     /static_bi/...                        -> /bi-components/...
//     /bi-components/docs/...               -> /bi-components/...        (pages used to live under /docs)
//     /bi-components/examples/streamlit...  -> /bi-components/examples/playground...
//     examples that were renamed            -> their new name
// Other pages under /bi-components/examples are passed through to the static site untouched.

const SITE = '/bi-components';
const PLAYGROUND = `${SITE}/examples/playground`;
const MOVED = [
  ['/static_bi', SITE],
  [`${SITE}/docs`, SITE],
  [`${SITE}/examples/streamlit`, PLAYGROUND],
  [`${SITE}/examples/01-duckdb-wasm-standalone`, `${SITE}/examples/sales-dashboard`],
  [`${SITE}/examples/02-iframe-semantic-playground`, `${SITE}/examples/sandbox-semantic-layer`],
  [`${SITE}/examples/03-iframe-duckdb-host-worker`, `${SITE}/examples/sandbox-direct-queries`],
  [`${SITE}/examples/gcp_release_notes`, `${SITE}/examples/gcp-release-notes`],
  [`${SITE}/examples/github_stars`, `${SITE}/examples/github-stars`],
  [`${SITE}/examples/conference_hall/forward_data_conference`, `${SITE}/examples/conference-proposals`],
];

const under = (path, prefix) => path === prefix || path.startsWith(`${prefix}/`);

// Where a path lives today (the rules chain: /static_bi/docs/examples/streamlit/ goes straight to the playground)
export function currentPath(path) {
  for (const [from, to] of MOVED) {
    if (under(path, from)) {
      path = to + path.slice(from.length);
    }
  }
  return path;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    const path = currentPath(url.pathname);
    if (path !== url.pathname) {
      url.pathname = path;
      return Response.redirect(url.toString(), 301);
    }

    if (under(url.pathname, PLAYGROUND)) {
      if (!env.STREAMLIT_ORIGIN) {
        return new Response('The playground is not configured', { status: 503 });
      }
      const target = new URL(url.pathname + url.search, env.STREAMLIT_ORIGIN);
      return fetch(new Request(target, request));
    }

    return fetch(request);  // any other page the routes cover: served by the static site, untouched
  },
};
