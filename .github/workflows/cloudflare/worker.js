// Cloudflare Worker in front of unytics.io (routes in wrangler.toml):
// - /static_bi/...  permanent redirect to /bi-components/... (the project was renamed)
// - /bi-components/docs/examples/streamlit...  forwarded to the Streamlit app on Cloud Run,
//   WebSockets included. The path is kept as is: the app is served under that path (BASE_URL_PATH).
// Everything else under unytics.io is not routed to this Worker.

const OLD_PREFIX = '/static_bi';
const NEW_PREFIX = '/bi-components';
const STREAMLIT_PATH = '/bi-components/docs/examples/streamlit';

const under = (path, prefix) => path === prefix || path.startsWith(`${prefix}/`);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (under(url.pathname, OLD_PREFIX)) {
      url.pathname = NEW_PREFIX + url.pathname.slice(OLD_PREFIX.length);
      return Response.redirect(url.toString(), 301);
    }

    if (under(url.pathname, STREAMLIT_PATH)) {
      if (!env.STREAMLIT_ORIGIN) {
        return new Response('The Streamlit example is not configured', { status: 503 });
      }
      const target = new URL(url.pathname + url.search, env.STREAMLIT_ORIGIN);
      return fetch(new Request(target, request));
    }

    return fetch(request);  // a route matched a neighbouring path (e.g. /static_bix): leave it untouched
  },
};
