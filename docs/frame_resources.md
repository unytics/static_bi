# Libraries and CSS of the frame

A dashboard written by a model or by another user runs in a [sandboxed frame](integrations.md#dashboards-written-by-someone-else-the-sandboxed-frame) that has no network access. Everything it needs has to be given to it by your page, the **Host**:

- BI Components: the components and the libraries they use (ECharts), built into one file, `bi-components.js`;
- whatever you add for every dashboard: a CSS framework, your design system.

One function does it, `buildSrcdoc`. This page is its reference: the two ways of giving a file to the frame, the options, how it works, and what each choice lets out of the frame.

The rule behind every option: **the Host decides, the dashboard never does.** The list of files is written in your code, the tags are written by the library, and the policy of the frame is fixed before the first line of the dashboard is read. A generated dashboard never writes a URL.

## Two ways of giving a file to the frame

| | The file is | The frame may download | Choose it when |
|---|---|---|---|
| **Embedded** (default) | copied into the `srcdoc` by the Host | nothing | you want no third party at all, or an intranet without internet access |
| **Downloaded** | downloaded by the frame from its URL, and kept in the browser cache | that file, and no other | you show many dashboards: the files are large |

The choice is made once, for all the files, with `inline`.

Embedding costs size: `bi-components.js` adds about 1.6 MB to every `srcdoc` (1.2 MB, written in base64), daisyUI as much. A downloaded file is downloaded once: a dashboard displayed again downloads nothing.

The data never takes this road. The frame asks the Host for it through `HostBridge`, which validates the request and applies the viewer's rights.

## `buildSrcdoc(options)`

``` js
import { buildSrcdoc } from 'https://unytics.io/bi-components/dist/host.js';

iframe.srcdoc = await buildSrcdoc({
  body: dashboardHtml,          // the untrusted HTML
  inline: false,                // the frame downloads the files below, instead of carrying them
  resources: [                  // what every dashboard gets besides BI Components
    'https://cdn.jsdelivr.net/npm/daisyui@5.8.3/daisyui.css',
    'https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4.3.5/dist/index.global.js',
  ],
  css: ':root { --color-primary: #4f46e5; }',
  theme: 'dark',
  lang: 'en',
});
```

| Option | | |
|---|---|---|
| `body` | string | The HTML of the dashboard. It is the only part you did not write. |
| `inline` | `true` (default) or `false` | `true`: every file is embedded in the frame, which can download nothing. `false`: the frame downloads them, and its policy names each one. |
| `resources` | list of URLs | Stylesheets and classic scripts every dashboard gets, in this order, before BI Components. The extension tells which is which: `.css` or `.js`. Anything else is refused. |
| `css` | string | Your own rules, placed after the stylesheets: colors, spacing of the page. |
| `theme` | `'light'` or `'dark'` | The theme the frame starts with. Change it later with `bridge.setState`, without reloading the frame. |
| `lang` | string | The language of the document, used to format numbers and dates. |
| `url` | URL | Where `bi-components.js` is. By default, next to the file `buildSrcdoc` was imported from: you only give it when you serve the two files from different places. |
| `contents` | `{ url: text }` | The text of files you already have, so that an embedded file is not downloaded by the page. See [On a server](#on-a-server). |

`buildSrcdoc` is asynchronous: when `inline` is `true` it downloads the files once, then keeps them for the next dashboards. An unknown option is refused, with the list of those that exist.

The frame gets the components of a dashboard: charts, score cards, tables, filters, the date range picker. It does not get `<source-table>` nor DuckDB: in a frame the data stays with the Host.

### Custom charts

`bi-components.js` puts ECharts on `window.echarts`, so a script written in a dashboard draws a chart of its own without importing anything:

``` html
<div id="chart" style="height: 300px"></div>
<script type="module">
  const { rows } = await window.dashboard.query({ metrics: ['revenue'], dimensions: ['country'] });
  echarts.init(document.getElementById('chart'), 'app').setOption({ /* ... */ });
</script>
```

A dashboard cannot import a module by its address: the policy of the frame refuses it. A library you want every dashboard to have goes in `resources`, as a classic script (the build that sets a global variable, often named `.min.js` or `.global.js`).

## Where the files come from

`bi-components.js` and `host.js` are built from the sources by `npm run build`, into `dist/`, and published together:

| | `host.js` (your page imports it) | `bi-components.js` (the frame gets it) |
|---|---|---|
| Latest, with this site | `https://unytics.io/bi-components/dist/host.js` | found next to `host.js` |
| A fixed version, from npm | `https://cdn.jsdelivr.net/npm/bi-components@1.2.0/dist/host.js` | found next to `host.js` |
| Your own application | `npm install bi-components`, then `import { buildSrcdoc } from 'bi-components'` | copy `node_modules/bi-components/dist/bi-components.js` to a folder you serve, and give its address with `url` |

A bundler (Vite, webpack) merges `host.js` into your own code, so the file next to it can no longer be found: that is the case where `url` is needed.

`bi-components.js` holds [Apache ECharts](https://echarts.apache.org/) and [ssf](https://github.com/SheetJS/ssf) (number formats), both under the Apache 2.0 licence. The version of ECharts is the one written in the sources: a version of BI Components was tested with it, on every example.

## How it works

`buildSrcdoc` writes two documents, one inside the other. The outer one only holds a second sandboxed frame and forwards the messages; it is what stops a dashboard from navigating away with data. The inner one is the dashboard:

``` html
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' data: ...">
<script>/* removes what a policy does not cover: WebRTC, nested frames */</script>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/daisyui@5.8.3/daisyui.css" crossorigin="anonymous">
<script src="https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4.3.5/dist/index.global.js" crossorigin="anonymous"></script>
<script src="https://unytics.io/bi-components/dist/bi-components.js" crossorigin="anonymous" defer></script>
<style>/* your css */</style>
<body>... the dashboard ...</body>
```

- **The policy comes first**, before any byte of the dashboard. With `inline: false` it lists the three addresses above, and nothing else: not their domain, not another version, not another file.
- **With `inline: true`** the stylesheet becomes a `<style>` and each script a `data:` address holding its text. The policy then allows no address at all.
- **The components are one classic script**, not modules: it has nothing to import, so nothing has to be resolved, rewritten or mapped in the frame.
- **A downloaded file must be served with `Access-Control-Allow-Origin`**, as jsDelivr and GitHub Pages do: a sandboxed frame has no origin of its own, so every request it makes is a cross-origin one.

## What each choice lets out of the frame

A dashboard can already run any script of its own, so giving it a library gives it no new power. What matters is the network: which requests the frame can make, and who receives them.

- **Embedded.** No request at all. Nobody outside your application knows a dashboard was opened.
- **Downloaded.** The frame can request the files you listed, nothing else: not another file of the same domain, not another version. Two things remain. The server sees the address of the viewer, as for any page that uses a CDN. And a dashboard can add a query string to an allowed address (`.../bi-components.js?anything`): a policy does not compare query strings. Those bytes reach the logs of that server, which the author of the dashboard cannot read. On your own domain, only list files served as they are: an address whose answer depends on its query string must not be given to the frame.

## A CSS framework for generated dashboards

Without a stylesheet, a model has to write CSS, or you have to describe your own classes in the prompt. Giving the frame a framework the model already knows removes both: it writes class names.

The [playground](https://unytics.io/bi-components/examples/playground/) does this with [daisyUI](https://daisyui.com/) (components: cards, tabs, badges) and the [Tailwind browser runtime](https://tailwindcss.com/docs/installation/play-cdn) (layout classes, generated in the frame from the classes a dashboard uses):

``` js
resources: [
  'https://cdn.jsdelivr.net/npm/daisyui@5.8.3/daisyui.css',
  'https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4.3.5/dist/index.global.js',
],
```

- Both are a single file with no dependency, and work in the sandbox as they are.
- BI Components read the daisyUI colors (`--color-base-100`, `--color-primary`...), so the charts follow the theme. Set your own colors on `:root` in the `css` of `buildSrcdoc`.
- The frame switches theme with `data-theme`, which is also how daisyUI does it.
- Tell the model which framework it has and to never write CSS: see [the system prompt](generative_ai.md#the-system-prompt) of the playground. Its recorded dashboards contain classes only.

## On a server

With `inline: true`, the page downloads each file before it can embed it. A server that already has the files can send their text with the page instead, and `buildSrcdoc` downloads nothing:

``` js
iframe.srcdoc = await buildSrcdoc({
  body: dashboardHtml,
  url: 'https://unytics.io/bi-components/dist/bi-components.js',
  contents: { 'https://unytics.io/bi-components/dist/bi-components.js': textOfTheFile },
});
```

The Python examples do this with [`bundler.py`](https://github.com/unytics/bi-components/blob/main/docs/examples/playground/core/bundler.py), a short module with no dependency. `srcdoc_options(inline, resources, url)` returns these options as a dictionary, which is written once in the code of the page and spread into `buildSrcdoc`:

``` python
options = srcdoc_options(
    inline=False,
    resources=[
        "https://cdn.jsdelivr.net/npm/daisyui@5.8.3/daisyui.css",
        "https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4.3.5/dist/index.global.js",
    ],
)
```

The playground embeds nothing: the frame downloads the components and the CSS. The [smaller Streamlit example](https://github.com/unytics/bi-components/tree/main/docs/examples/streamlit-basic) embeds everything.

## In a page of your own

None of this applies to a page you wrote yourself, without a frame: it loads the scripts and the stylesheets it wants. To serve ECharts or DuckDB-WASM from your own domain there, see [Serving the libraries yourself](customization.md#serving-the-libraries-yourself).
