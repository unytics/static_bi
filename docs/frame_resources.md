# Libraries and CSS of the frame

A dashboard written by a model or by another user runs in a [sandboxed frame](integrations.md#dashboards-written-by-someone-else-the-sandboxed-frame) that has no network access. Everything it needs has to be given to it by your page, the **Host**:

- the BI Components modules;
- the libraries they use (ECharts);
- whatever you add for every dashboard: a CSS framework, your design system, a library for custom charts.

This page is the reference for that: the ways of giving a file to the frame, the options of `bundleModules` and `buildSrcdoc`, how it works, and what each choice lets out of the frame.

The rule behind every option: **the Host decides, the dashboard never does.** The list of files is written in your code, the tags are written by the library, and the policy of the frame is fixed before the first line of the dashboard is read. A generated dashboard never writes a URL.

## Two ways of giving a file to the frame

| | The file is | The frame may download | Choose it when |
|---|---|---|---|
| **Embedded** (default) | copied into the `srcdoc` by the Host | nothing | you want no third party at all, or an intranet without internet access |
| **Loaded from a URL** | downloaded by the frame, and kept in the browser cache | that file, and no other | the file is large (ECharts, a CSS framework) |

The URL is the public one (jsDelivr) or one of your own domain. In both cases the policy of the frame names files, one by one: it never allows a whole domain.

The choice is made once for the BI Components modules, once for their libraries, and can be changed for each file you add.

Embedding costs size: the BI Components modules add about 85 KB to every `srcdoc`, ECharts about 1.45 MB, daisyUI 1.2 MB. A file loaded from its URL is downloaded once: in Chromium, a dashboard displayed again downloads nothing.

## `bundleModules(urls, options)`

Prepares what the frame needs. `urls` are the BI Components modules to load in every dashboard.

``` js
import { bundleModules, buildSrcdoc } from 'https://unytics.io/bi-components/src/connectors/host-bridge.js';

const SRC = 'https://unytics.io/bi-components/src';
const bundle = await bundleModules([
  `${SRC}/connectors/iframe-bridge.js`,
  `${SRC}/components/echarts.js`,
  `${SRC}/components/score_cards.js`,
  `${SRC}/components/datatable.js`,
  `${SRC}/components/filters.js`,
], {
  libraries: 'url',
  resources: [
    { style: 'https://cdn.jsdelivr.net/npm/daisyui@5.8.3/daisyui.css' },
    { script: 'https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4.3.5/dist/index.global.js' },
  ],
});
iframe.srcdoc = buildSrcdoc({ body: dashboardHtml, ...bundle });
```

| Option | Value | Meaning |
|---|---|---|
| `components` | `'inline'` (default) | The BI Components modules (`urls`, and the modules they import) are embedded. |
| | `'url'` | The frame loads them from these addresses. Its policy names each file. They must be public and send CORS headers: `unytics.io/bi-components/src/` and jsDelivr do. |
| `libraries` | `'inline'` (default) | The libraries of the components are embedded. The frame has no network access. |
| | `'url'` | The frame loads them from the URLs written in the components (jsDelivr, exact versions). Its policy allows these files, and the files they import themselves. |
| | `(libraryUrl) => yourUrl` | The frame loads them from the addresses you return: your own CDN. See [below](#libraries-from-your-own-domain). |
| `resources` | a list, see below | Files of your choice, added to every dashboard. |
| `source` | `(url) => url` | Where the Host itself fetches what it embeds or inspects: copies on your own domain instead of the original address. |
| `base` | a URL | What relative `urls` are resolved against. The address of the page by default. |

`components` and `libraries` are independent. With both on `'url'`, the `srcdoc` holds no code besides the dashboard: a few tags and the policy.

``` js
const SRC = 'https://cdn.jsdelivr.net/gh/unytics/bi-components@v1.1.0/src';   // a version that never changes
const bundle = await bundleModules([`${SRC}/connectors/iframe-bridge.js`, `${SRC}/components/echarts.js`], {
  components: 'url',
  libraries: 'url',
});
```

Two things to know before loading the components from their addresses:

- **The version.** `https://unytics.io/bi-components/src/` serves the latest version: the frame gets a new one without you changing anything. Pin a version with jsDelivr, as above, when the frame must run the code you tested.
- **Your own domain.** If you serve the modules yourself, the policy names the files and never the domain, so the frame still cannot reach the rest of your application. The files must be readable without a cookie, and sent with `Access-Control-Allow-Origin: *`: the frame has an origin of its own.

Embedded, the nine modules of a typical dashboard weigh about 85 KB.

### Libraries from your own domain

Give `libraries` a function. It receives the URL written in the components, and returns where the frame finds that file:

``` js
const bundle = await bundleModules(urls, {
  // https://cdn.jsdelivr.net/npm/echarts@6.1.0/dist/echarts.esm.min.js
  //   -> https://cdn.acme.com/npm/echarts@6.1.0/dist/echarts.esm.min.js
  libraries: (url) => url.replace('https://cdn.jsdelivr.net', 'https://cdn.acme.com'),
});
```

- The import map of the frame redirects each library to your address. Return the URL unchanged to leave one library where it is.
- The Host reads your copies once, to find the files they import themselves: the policy names every one of them, and nothing else on your domain. A library that imports another file is followed from where your copy is: with the jsDelivr layout kept as above, `ssf@0.11.2/+esm` finds `/npm/frac@1.1.2/+esm` on your domain.
- The files must be readable without a cookie and sent with `Access-Control-Allow-Origin: *`, for the Host and for the frame.

Because the policy names files, the domain can be the one of your application: the frame reaches these files only.

!!! note "`libraries: { origin }` no longer exists"
    It allowed everything a domain serves, so the domain had to be one that only publishes static public files. Give the function instead: same files, and nothing else allowed.

It returns `{ modules, importMap, head, csp }`, to spread into `buildSrcdoc`. The result is plain JSON, and only depends on the options: compute it once per page, or once on your server.

!!! note "`libraries: 'jsdelivr'` no longer exists"
    It allowed the whole of `cdn.jsdelivr.net`. Anyone can publish a file there, so a hostile dashboard could use requests to its own files to send data out. Use `'url'`: same files, loaded from the same place, and nothing else allowed.

### Resources

Each resource is one file, of one of three kinds:

| Resource | What the frame gets | Loaded |
|---|---|---|
| `{ style: url }` | A stylesheet: a CSS framework, your design system. It comes before the `css` given to `buildSrcdoc`, which can override it. | always |
| `{ script: url }` | A classic script, run before the components. | always |
| `{ module: url, as: 'd3' }` | An ES module that a custom script imports by that name: `import * as d3 from 'd3'`. | only when a dashboard imports it |

Two more keys, on any of them:

- **`inline: true` or `false`** embeds this file, or makes the frame load it, whatever `libraries` says. Without it, a resource does what the libraries do: embedded with `'inline'`, loaded with `'url'` or a function.
- **`integrity: 'sha384-...'`** on a file the frame loads: the browser refuses it if its content is not the one you hashed. This protects against a CDN that would serve something else.

A loaded resource is taken from the URL you wrote, on jsDelivr or on your own domain, and the policy names that one file.

``` js
resources: [
  { style: 'https://cdn.jsdelivr.net/npm/daisyui@5.8.3/daisyui.css', integrity: 'sha384-...' },   // loaded, checked
  { script: 'https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4.3.5/dist/index.global.js', inline: true },   // embedded
  { module: 'https://cdn.jsdelivr.net/npm/d3@7.9.0/+esm', as: 'd3' },   // importable by name
]
```

Write exact versions (`daisyui@5.8.3`, never `daisyui@5`): the file behind the address must never change, and an address that redirects is not reliably held by the policy.

## `buildSrcdoc(options)`

Writes the document of the frame.

| Option | Meaning |
|---|---|
| `body` | The HTML of the dashboard: the untrusted part. |
| `modules`, `importMap`, `head`, `csp` | What `bundleModules` returned. |
| `css` | CSS of the Host, placed after the stylesheets of the resources: your colors, the padding of the page. |
| `theme` | `'light'` (default) or `'dark'`: the `data-theme` of the document. |
| `lang` | The `lang` of the document. |
| `allow` | `{ scripts: [...], styles: [...] }`, instead of `csp`: what the frame may download. For a bundle prepared outside of `bundleModules`, see [on a server](#preparing-the-bundle-on-a-server). |

## How it works

### In the components: one URL, written once

A component that needs a library imports it by its jsDelivr URL, with an exact version:

``` js
import * as echarts from 'https://cdn.jsdelivr.net/npm/echarts@6.1.0/dist/echarts.esm.min.js';
```

That URL never changes. In a page of your own, the browser simply loads it. In a frame, an [import map](https://developer.mozilla.org/en-US/docs/Web/HTML/Element/script/type/importmap) written by the Host tells the browser what to load instead:

| Choice | Entry of the import map for that URL | What the browser does at the import |
|---|---|---|
| Embedded | a copy, as a `data:` URL | reads the copy; no request |
| Loaded from its public URL | none | loads the URL as written |
| Loaded from your own domain | the address you returned | loads it from there |

The substitution is done by the browser. An import map matches a whole address, or everything under a prefix ending with `/`; it has no wildcard.

The policy of the frame is the safety net: if an entry were missing, the browser would try the original address and be refused, instead of reaching the network unnoticed.

### In the frame: a document written by the Host

`buildSrcdoc` writes the `<head>` in this order, then the dashboard in `<body>`:

1. the Content Security Policy, first, so that it applies to everything after it;
2. the stylesheets of the resources, then your `css`;
3. a script that removes what a dashboard has no use for (WebRTC, nested frames);
4. the scripts of the resources;
5. the import map;
6. one `import` per BI Components module.

The dashboard arrives after all of this. It cannot change the policy or the import map, and it has nothing to import: the components are already loaded, and a CSS framework needs no code. The one exception is a module resource, which a custom script imports by its name.

So ECharts is loaded with every dashboard, even one that only holds a table. Stylesheets and classic scripts too. Only module resources wait to be imported.

### Who does what

With a server (the [Python examples](integrations.md#streamlit)), the work is split in three:

| | Server | Host page | Frame |
|---|---|---|---|
| **Embedded** | downloads the file once, keeps it, sends it with the code of the page | copies it into the `srcdoc`; the policy allows no download | downloads nothing |
| **Loaded from a URL** | sends the URL, and the list of files the libraries import | writes the tag and a policy naming these files | downloads the file, once |

Without a server, the Host page does the first column too: `bundleModules` fetches what it embeds. To name the files a library imports, it also has to read the libraries the frame will load (ECharts is a single file, but a jsDelivr `+esm` address imports others).

The data never takes this road. The frame asks the Host for it through `HostBridge`, which validates the request and applies the viewer's rights.

## What each choice lets out of the frame

A dashboard can already run any script of its own, so giving it a library gives it no new power. What matters is the network: which requests the frame can make, and who receives them.

- **Embedded.** No request at all. Nobody outside your application knows a dashboard was opened.
- **Loaded from a URL.** The frame can request the files you listed, nothing else: not another file of the same domain, not another version. Two things remain. The server sees the address of the viewer, as for any page that uses a CDN. And a dashboard can add a query string to an allowed address (`...echarts.esm.min.js?anything`): a policy does not compare query strings. Those bytes reach the logs of that server, which the author of the dashboard cannot read. On your own domain, only list files served as they are: an address whose answer depends on its query string must not be given to the frame.

`integrity` is worth adding to what the frame loads from a public CDN: the browser then checks the content, not only the address.

## A CSS framework for generated dashboards

Without a stylesheet, a model has to write CSS, or you have to describe your own classes in the prompt. Giving the frame a framework the model already knows removes both: it writes class names.

The [playground](https://unytics.io/bi-components/examples/playground/) does this with [daisyUI](https://daisyui.com/) (components: cards, tabs, badges) and the [Tailwind browser runtime](https://tailwindcss.com/docs/installation/play-cdn) (layout classes, generated in the frame from the classes a dashboard uses):

``` js
resources: [
  { style: 'https://cdn.jsdelivr.net/npm/daisyui@5.8.3/daisyui.css' },
  { script: 'https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4.3.5/dist/index.global.js' },
]
```

- Both are a single file with no dependency, and work in the sandbox as they are.
- BI Components read the daisyUI colors (`--color-base-100`, `--color-primary`...), so the charts follow the theme. Set your own colors on `:root` in the `css` of `buildSrcdoc`.
- The frame switches theme with `data-theme`, which is also how daisyUI does it.
- Tell the model which framework it has and to never write CSS: see [the system prompt](generative_ai.md#the-system-prompt) of the playground. Its recorded dashboards contain classes only.

## Preparing the bundle on a server

`bundleModules` runs in the page. A server can do the same work once, at startup or at build time, and send the result with the page: nothing is fetched or assembled in the browser.

The Python examples do this with [`bundler.py`](https://github.com/unytics/bi-components/blob/main/docs/examples/playground/core/bundler.py), a short module with no dependency:

``` python
bundle = bundle_dashboard(
    components="https://unytics.io/bi-components/src/",
    libraries="url",
    resources=[
        {"style": "https://cdn.jsdelivr.net/npm/daisyui@5.8.3/daisyui.css"},
        {"script": "https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4.3.5/dist/index.global.js"},
    ],
)
```

It takes the same `libraries` (`"inline"` or `"url"`) and `resources`. `components` is `"inline"` or the address `src/` is published at, such as `"https://unytics.io/bi-components/src/"`: the modules are then read on disk only to list the files the frame will load. It returns `{ modules, importMap, head, allow }`. The page spreads it into `buildSrcdoc` as it would the result of `bundleModules`. `allow` lists what the frame may download; `buildSrcdoc` writes the policy from it, so the policy itself is written in one place.

The playground embeds nothing: the frame loads the components, their libraries and the CSS from their URLs. The [smaller Streamlit example](https://github.com/unytics/bi-components/tree/main/docs/examples/streamlit-basic) embeds everything.

## In a page of your own

None of this applies to a page you wrote yourself, without a frame: it loads the scripts and the stylesheets it wants. To serve ECharts or DuckDB-WASM from your own domain there, see [Serving the libraries yourself](customization.md#serving-the-libraries-yourself).
