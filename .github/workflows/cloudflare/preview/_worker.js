// Worker of the preview site on Cloudflare Pages (branch dev), deployed by ../../preview-docs.yml.
// The static site is served under /bi-components, as on unytics.io. What Pages does not have
// is taken from the published site:
// - the Python examples (Cloud Run) are redirected to it;
// - the API of the playground is forwarded to it, for the pages of the site that call it
//   (examples/fastapi-direct): a redirect would be refused by the browser, as another origin.

const SITE = '/bi-components';
const PUBLISHED = 'https://unytics.io';
const APPS = ['playground', 'playground-streamlit', 'streamlit-basic'].map((name) => `${SITE}/examples/${name}`);
const API = `${SITE}/examples/playground/api`;

const under = (path, prefix) => path === prefix || path.startsWith(`${prefix}/`);

// What to do with a path: { redirect: address }, { forward: address } or { asset: true }
export function route(path, search = '') {
  if (path === '/') {
    return { redirect: `${SITE}/` };
  }
  if (under(path, API)) {
    return { forward: PUBLISHED + path + search };
  }
  if (APPS.some((app) => under(path, app))) {
    return { redirect: PUBLISHED + path + search };
  }
  return { asset: true };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { redirect, forward } = route(url.pathname, url.search);
    if (redirect) {
      return Response.redirect(new URL(redirect, url).toString(), 302);
    }
    if (forward) {
      return fetch(new Request(forward, request));
    }
    const asset = await env.ASSETS.fetch(request);
    const response = new Response(asset.body, asset);
    // Sandboxed frames have no origin: they may only load files served with this header, as GitHub Pages does
    response.headers.set('Access-Control-Allow-Origin', '*');
    // A preview is not for search engines
    response.headers.set('X-Robots-Tag', 'noindex');
    return response;
  },
};
