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
| **Downloaded** | downloaded by the frame from its URL, and kept in the browser cache | that file, and no other | the file is large (ECharts, a CSS framework) |

The URL is a public one (jsDelivr) or one of your own domain. In both cases the policy of the frame names files, one by one: it never allows a whole domain.

The choice is made once for everything, and can be changed for each file.

Embedding costs size: the BI Components modules add about 85 KB to every `srcdoc`, ECharts about 1.45 MB, daisyUI 1.2 MB. A downloaded file is downloaded once: in Chromium, a dashboard displayed again downloads nothing.

## `bundleModules(options)`

Prepares what the frame needs: the files every dashboard gets, and how they reach the frame.

``` js
import { bundleModules, buildSrcdoc } from 'https://unytics.io/bi-components/src/connectors/host-bridge.js';

const SRC = 'https://unytics.io/bi-components/src';
const bundle = await bundleModules({
  modules: [
    `${SRC}/connectors/iframe-bridge.js`,
    `${SRC}/components/echarts.js`,
    `${SRC}/components/score_cards.js`,
    `${SRC}/components/datatable.js`,
    `${SRC}/components/filters.js`,
  ],
  styles: ['https://cdn.jsdelivr.net/npm/daisyui@5.8.3/daisyui.css'],
  scripts: ['https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4.3.5/dist/index.global.js'],
  inline: false,
});
iframe.srcdoc = buildSrcdoc({ body: dashboardHtml, ...bundle });
```

| Option | Value | Meaning |
|---|---|---|
| `modules` | a list of URLs | ES modules imported in every dashboard. This is where the BI Components modules go: importing one is what makes `<bar-chart>` exist. |
| `styles` | a list of URLs | Stylesheets: a CSS framework, your design system. They come before the `css` given to `buildSrcdoc`, which can override them. |
| `scripts` | a list of URLs | Classic scripts, run before the modules. |
| `importMap` | `{ key: url }` | What the frame gets when code imports a key: a name for custom scripts, or your own copy of a library. See [below](#the-import-map). |
| `inline` | `true` (default) | Everything is embedded. The frame has no network access. |
| | `false` | The frame downloads everything. Its policy names each file, and the files they import themselves. |
| `source` | `(url) => url` | Where the Host itself fetches what it embeds or inspects, instead of the address. |
| `base` | a URL | What relative addresses are resolved against. The address of the page by default. |

It returns `{ modules, importMap, head, csp }`, to spread into `buildSrcdoc`. The result is plain JSON, and only depends on what you gave: compute it once per page, or once on your server.

`bundleModules([url, ...])` is the short form of `bundleModules({ modules: [url, ...] })`.

### One file that differs from the rest

Anywhere a URL is expected, `{ url, inline, integrity }` can be written instead:

- **`inline: true` or `false`** embeds this file, or makes the frame download it, whatever the option says.
- **`integrity: 'sha384-...'`** on a file the frame downloads: the browser refuses it if its content is not the one you hashed. This protects against a CDN that would serve something else.

``` js
modules: [{ url: `${SRC}/components/echarts.js`, inline: true }],                                    // embedded
styles: [{ url: 'https://cdn.jsdelivr.net/npm/daisyui@5.8.3/daisyui.css', integrity: 'sha384-...' }],   // downloaded, checked
inline: false,
```

Write exact versions (`daisyui@5.8.3`, never `daisyui@5`): the file behind the address must never change, and an address that redirects is not reliably held by the policy.

### What the modules import

You only list the modules you want. `bundleModules` reads them and finds the rest:

- **The modules they import with a relative address** (`./base_chart.js`) follow the file that imports them: embedded with it, or downloaded like it.
- **The libraries they import by a full URL** (ECharts and ssf, on jsDelivr with an exact version) follow the `inline` option. With `inline: false`, these jsDelivr files are added to the policy without you naming them.

So `inline: false` with `inline: true` on the BI Components modules embeds the 85 KB of components, and lets the frame download ECharts.

A module reached both ways is embedded once, and the downloaded modules use that copy: a dashboard never gets two instances of the same module.

Two things to know before letting the frame download the BI Components modules:

- **The version.** `https://unytics.io/bi-components/src/` serves the latest version: the frame gets a new one without you changing anything. Pin a version with `https://cdn.jsdelivr.net/gh/unytics/bi-components@v1.1.0/src/` when the frame must run the code you tested.
- **Your own domain.** If you serve the modules yourself, the policy names the files and never the domain, so the frame still cannot reach the rest of your application. The files must be readable without a cookie, and sent with `Access-Control-Allow-Origin: *`: the frame has an origin of its own.

### The import map

`importMap` says: when code in the frame imports this key, give it that file. It follows the rules of a browser [import map](https://developer.mozilla.org/en-US/docs/Web/HTML/Element/script/type/importmap), and takes two kinds of keys.

``` js
importMap: {
  // A name: a module for the scripts of a dashboard
  d3: 'https://cdn.jsdelivr.net/npm/d3@7.9.0/+esm',

  // An address: your own copy of a library the components import
  'https://cdn.jsdelivr.net/npm/echarts@6.1.0/dist/echarts.esm.min.js': 'https://cdn.acme.com/libs/echarts.js',

  // A prefix ending with "/": a mirror with the same paths, in one line
  'https://cdn.jsdelivr.net/': 'https://cdn.acme.com/',
}
```

**A name** is something you offer to dashboards. A custom script writes `import * as d3 from 'd3'`, and that line is what loads the module: a dashboard that does not import it does not download it. The Host cannot know which dashboard will, so the file is always made available: embedded, or allowed by the policy. Like any file, it can be written `{ url, inline, integrity }`.

**An address or a prefix** is a correction to what the modules import. It adds nothing: it changes where a file that is already needed comes from.

| | A name | An address or a prefix |
|---|---|---|
| Who imports the key | scripts of a dashboard, which the Host does not see in advance | the modules you listed, which `bundleModules` reads |
| The file is made available | always | only if a module really imports that address |
| If nothing imports it | normal: it is never loaded | an exact address is refused: it is a former version, most of the time. A prefix is a general rule, and may match nothing |
| The original address | there is none | no longer allowed: the frame only reaches your copy |

More on addresses:

- The Host reads your copies instead of the originals: to embed them, or to list the files they import.
- The most specific rule wins, so an exact address can make an exception to a prefix. What has no rule stays where it is.
- A prefix offers nothing by itself: `'https://cdn.jsdelivr.net/': 'https://cdn.acme.com/'` does not let a dashboard import any file of your CDN.
- Your files must be readable without a cookie and sent with `Access-Control-Allow-Origin: *`, for the Host and for the frame.

It is the same idea as [serving the libraries yourself](customization.md#serving-the-libraries-yourself) in a page without a frame, where you write the whole import map yourself. Here `bundleModules` completes yours: the import map it returns also holds the embedded modules.

!!! note "Coming from an earlier version"
    `bundleModules([urls])` works as before. Its `libraries` option no longer exists: `libraries: { origin }` is an address or a prefix in `importMap`, with `inline: false`. `libraries: 'jsdelivr'`, which allowed the whole of `cdn.jsdelivr.net`, has no equivalent: anyone can publish a file there, so a hostile dashboard could use requests to its own files to send data out. Use `inline: false`, and `{ url, inline: true }` on the BI Components modules to keep them embedded.

## `buildSrcdoc(options)`

Writes the document of the frame.

| Option | Meaning |
|---|---|
| `body` | The HTML of the dashboard: the untrusted part. |
| `modules`, `importMap`, `head`, `csp` | What `bundleModules` returned. |
| `css` | CSS of the Host, placed after `styles`: your colors, the padding of the page. |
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
| Downloaded | none | loads the URL as written |
| Downloaded, with your address in `importMap` | your address | loads it from there |

The substitution is done by the browser. An import map matches a whole address, or everything under a prefix ending with `/`; it has no wildcard. `bundleModules` writes one entry per file.

The BI Components modules go through the same import map. The frame imports each one by its address; when it is embedded, an entry gives the copy instead.

The policy of the frame is the safety net: if an entry were missing, the browser would try the original address and be refused, instead of reaching the network unnoticed.

### In the frame: a document written by the Host

`buildSrcdoc` writes the `<head>` in this order, then the dashboard in `<body>`:

1. the Content Security Policy, first, so that it applies to everything after it;
2. the stylesheets (`styles`), then your `css`;
3. a script that removes what a dashboard has no use for (WebRTC, nested frames);
4. the classic scripts (`scripts`);
5. the import map;
6. one `import` per module of `modules`.

The dashboard arrives after all of this. It cannot change the policy or the import map, and it has nothing to import: the components are already loaded, and a CSS framework needs no code. The one exception is a name of the import map, which a custom script imports.

So ECharts is loaded with every dashboard, even one that only holds a table. Stylesheets and classic scripts too. Only the names of the import map wait to be imported.

### Who does what

With a server (the [Python examples](integrations.md#streamlit)), the work is split in three:

| | Server | Host page | Frame |
|---|---|---|---|
| **Embedded** | downloads the file once, keeps it, sends it with the code of the page | copies it into the `srcdoc`; the policy allows no download | downloads nothing |
| **Downloaded** | sends the URL, and the list of files the modules import | writes the tag and a policy naming these files | downloads the file, once |

Without a server, the Host page does the first column too: `bundleModules` fetches what it embeds. To name the files a library imports, it also has to read the modules the frame will download (ECharts is a single file, but a jsDelivr `+esm` address imports others).

The data never takes this road. The frame asks the Host for it through `HostBridge`, which validates the request and applies the viewer's rights.

## What each choice lets out of the frame

A dashboard can already run any script of its own, so giving it a library gives it no new power. What matters is the network: which requests the frame can make, and who receives them.

- **Embedded.** No request at all. Nobody outside your application knows a dashboard was opened.
- **Downloaded.** The frame can request the files you listed, nothing else: not another file of the same domain, not another version. Two things remain. The server sees the address of the viewer, as for any page that uses a CDN. And a dashboard can add a query string to an allowed address (`...echarts.esm.min.js?anything`): a policy does not compare query strings. Those bytes reach the logs of that server, which the author of the dashboard cannot read. On your own domain, only list files served as they are: an address whose answer depends on its query string must not be given to the frame.

`integrity` is worth adding to what the frame loads from a public CDN: the browser then checks the content, not only the address.

## A CSS framework for generated dashboards

Without a stylesheet, a model has to write CSS, or you have to describe your own classes in the prompt. Giving the frame a framework the model already knows removes both: it writes class names.

The [playground](https://unytics.io/bi-components/examples/playground/) does this with [daisyUI](https://daisyui.com/) (components: cards, tabs, badges) and the [Tailwind browser runtime](https://tailwindcss.com/docs/installation/play-cdn) (layout classes, generated in the frame from the classes a dashboard uses):

``` js
styles: ['https://cdn.jsdelivr.net/npm/daisyui@5.8.3/daisyui.css'],
scripts: ['https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4.3.5/dist/index.global.js'],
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
    modules=["connectors/iframe-bridge.js", "components/echarts.js"],
    styles=["https://cdn.jsdelivr.net/npm/daisyui@5.8.3/daisyui.css"],
    scripts=["https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4.3.5/dist/index.global.js"],
    inline=False,
)
```

It takes the same `modules`, `styles`, `scripts`, `import_map` and `inline`, and returns `{ modules, importMap, head, allow }`. The page spreads it into `buildSrcdoc` as it would the result of `bundleModules`. `allow` lists what the frame may download; `buildSrcdoc` writes the policy from it, so the policy itself is written in one place.

One difference: a BI Components module is written as a path of `src/`. It is read on disk, and given to the frame under the address `src/` is published at (`src_url`, `https://unytics.io/bi-components/src/` by default). With `inline=False` the frame downloads it from there, so the local `src/` must be the published one.

The playground embeds nothing: the frame downloads the components, their libraries and the CSS. The [smaller Streamlit example](https://github.com/unytics/bi-components/tree/main/docs/examples/streamlit-basic) embeds everything.

## In a page of your own

None of this applies to a page you wrote yourself, without a frame: it loads the scripts and the stylesheets it wants. To serve ECharts or DuckDB-WASM from your own domain there, see [Serving the libraries yourself](customization.md#serving-the-libraries-yourself).
