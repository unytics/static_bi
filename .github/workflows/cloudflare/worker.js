// Cloudflare Worker in front of unytics.io (routes in wrangler.toml):
// - the Python examples are forwarded to their Cloud Run service (see APPS), WebSockets included.
//   The path is kept as is: each application is served under its path (BASE_URL_PATH).
// - addresses from before the project was renamed and its site reorganized are redirected for good:
//     /static_bi/...                        -> /bi-components/...
//     /bi-components/docs/...               -> /bi-components/...        (pages used to live under /docs)
//     examples that were renamed            -> their new name
// Other pages under /bi-components/examples are passed through to the static site untouched.

const SITE = '/bi-components';
// Path of each application -> name of the variable holding the URL of its Cloud Run service
const APPS = [
  [`${SITE}/examples/playground`, 'PLAYGROUND_ORIGIN'],                      // served by FastAPI
  [`${SITE}/examples/playground-streamlit`, 'PLAYGROUND_STREAMLIT_ORIGIN'],  // the same, served by Streamlit
  [`${SITE}/examples/streamlit-basic`, 'STREAMLIT_BASIC_ORIGIN'],
];
const MOVED = [
  ['/static_bi', SITE],
  [`${SITE}/docs`, SITE],
  [`${SITE}/examples/streamlit`, `${SITE}/examples/streamlit-basic`],
  [`${SITE}/examples/01-duckdb-wasm-standalone`, `${SITE}/examples/sales-dashboard`],
  [`${SITE}/examples/02-iframe-semantic-playground`, `${SITE}/examples/sandbox-semantic-layer`],
  [`${SITE}/examples/03-iframe-duckdb-host-worker`, `${SITE}/examples/sandbox-direct-queries`],
  // examples that were removed lead to the list of examples
  [`${SITE}/examples/gcp_release_notes`, `${SITE}/examples`],
  [`${SITE}/examples/gcp-release-notes`, `${SITE}/examples`],
  [`${SITE}/examples/github_stars`, `${SITE}/examples/github-stars`],
  [`${SITE}/examples/conference_hall/forward_data_conference`, `${SITE}/examples/conference-proposals`],
];

const under = (path, prefix) => path === prefix || path.startsWith(`${prefix}/`);

// Where a path lives today (the rules chain: /static_bi/docs/examples/streamlit/ goes straight to /bi-components/examples/streamlit/)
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

    for (const [prefix, variable] of APPS) {
      if (under(url.pathname, prefix)) {
        if (!env[variable]) {
          return new Response('This application is not configured', { status: 503 });
        }
        const target = new URL(url.pathname + url.search, env[variable]);
        return fetch(new Request(target, request));
      }
    }

    return fetch(request);  // any other page the routes cover: served by the static site, untouched
  },
};
