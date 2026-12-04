# Libraries and CSS of the frame

A dashboard written by a model or by another user runs in a [sandboxed frame](integrations.md#dashboards-written-by-someone-else-the-sandboxed-frame) that has no network access. Everything it needs has to be given to it by your page, the **Host**:

- BI Components: the components and the libraries they use (ECharts). They are in the file your page already imports, `bi-components.js`, and are copied into every frame;
- whatever you add for every dashboard: a CSS framework, your design system. The frame downloads these.

`embedDashboard` does it. This page covers what it gives the frame: its options for that, how it works, and what the frame can reach. Its other options, about queries, are in [Architecture](architecture.md#connector-2-iframe-bridgejs-host-bridgejs).

The rule behind every option: **the Host decides, the dashboard never does.** The list of files is written in your code, the tags are written by the library, and the policy of the frame is fixed before the first line of the dashboard is read. A generated dashboard never writes a URL.

## One file

``` js
import { embedDashboard } from 'https://unytics.io/bi-components/dist/bi-components.js';
```

`bi-components.js` holds the two things a Host needs: the code that runs in your page (`embedDashboard`, `restrictFilters`), and, as text, the code that runs in the frame (the components, with ECharts). The same file also puts the components in a page of your own, with `defineComponents()` ([Get started](get_started.md)). `embedDashboard` writes that text into the frame: nothing is downloaded when a dashboard is displayed, by your page or by the frame.

| | Address |
|---|---|
| Latest, with this site | `https://unytics.io/bi-components/dist/bi-components.js` |
| A fixed version, from npm | `https://cdn.jsdelivr.net/npm/bi-components@1.2.1/dist/bi-components.js` |
| Your own application | `npm install bi-components`, then `import { embedDashboard } from 'bi-components'` |

The file weighs 1.2 MB, about 330 KB once compressed by the server, and is downloaded once by the browser. Each frame then carries its own copy, built in the browser: this costs memory, not network. What you store or share is the HTML of a dashboard, a few kilobytes; the `srcdoc` is written again each time it is displayed.

It is built from `src/` by `npm run build`, and holds [Apache ECharts](https://echarts.apache.org/) and [ssf](https://github.com/SheetJS/ssf) (number formats), both under the Apache 2.0 licence. The version of ECharts is the one written in the sources: a version of BI Components was tested with it, on every example.

## The options of the frame

``` js
embedDashboard(container, {
  html: dashboardHtml,          // the untrusted HTML
  resources: [                  // what every dashboard gets besides BI Components
    'https://cdn.jsdelivr.net/npm/daisyui@5.8.3/daisyui.css',
    'https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4.3.5/dist/index.global.js',
  ],
  css: ':root { --color-primary: #4f46e5; }',
  theme: 'dark',
  lang: 'en',
  resolveQuery,                 // and the rules of the queries
});
```

| Option | | |
|---|---|---|
| `html` | string | The HTML of the dashboard. It is the only part you did not write. `load(html)` shows another one. |
| `resources` | list of URLs | Stylesheets and classic scripts every dashboard gets, in this order, before BI Components. The frame downloads them, and its policy names each one. The extension tells which is which: `.css` or `.js`. Anything else is refused. |
| `css` | string | Your own rules, placed after the stylesheets: colors, spacing of the page. |
| `theme` | `'light'` or `'dark'` | The theme the frame starts with. Change it later with `dashboard.setState({ theme: { mode } })`, without reloading the frame. |
| `lang` | string | The language of the document, used to format numbers and dates. |
| `title` | string | The title of the iframe, read by screen readers. `"Dashboard"` by default. |

An unknown option is refused, with the list of those that exist.

The frame gets the components of a dashboard: charts, score cards, tables, filters, the date range picker. It does not get `<source-table>` nor DuckDB: in a frame the data stays with the Host, which answers every query after validating it and applying the viewer's rights.

### Custom charts

ECharts is on `window.echarts` in the frame, so a script written in a dashboard draws a chart of its own without importing anything:

``` html
<div id="chart" style="height: 300px"></div>
<script type="module">
  const { rows } = await window.dashboard.query({ metrics: ['revenue'], dimensions: ['country'] });
  echarts.init(document.getElementById('chart'), 'app').setOption({ /* ... */ });
</script>
```

A dashboard cannot import a module by its address: the policy of the frame refuses it. A library you want every dashboard to have goes in `resources`, as a classic script (the build that sets a global variable, often named `.min.js` or `.global.js`).

## How it works

`embedDashboard` writes two documents in the iframe it creates, one inside the other. The outer one only holds a second sandboxed frame and forwards the messages; it is what stops a dashboard from navigating away with data. The inner one is the dashboard:

``` html
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' data: ...">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/daisyui@5.8.3/daisyui.css" crossorigin="anonymous">
<style>/* your css */</style>
<script>/* removes what a policy does not cover: WebRTC, nested frames */</script>
<script src="https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4.3.5/dist/index.global.js" crossorigin="anonymous"></script>
<script src="data:text/javascript;base64,..." defer></script>   <!-- BI Components -->
<body>... the dashboard ...</body>
```

- **The policy comes first**, before any byte of the dashboard. Without `resources` it allows no address at all. With `resources` it lists their addresses, and nothing else: not their domain, not another version, not another file.
- **The components are one classic script**, carried as a `data:` address. It has nothing to import, so nothing has to be resolved in the frame.
- **A resource must be served with `Access-Control-Allow-Origin`**, as jsDelivr and GitHub Pages do: a sandboxed frame has no origin of its own, so every request it makes is a cross-origin one.

## What the frame can reach

A dashboard can already run any script of its own, so giving it a library gives it no new power. What matters is the network: which requests the frame can make, and who receives them.

- **Without `resources`.** No request at all. Nobody outside your application knows a dashboard was opened.
- **With `resources`.** The frame can request the files you listed, nothing else. Two things remain. The server sees the address of the viewer, as for any page that uses a CDN. And a dashboard can add a query string to an allowed address (`.../daisyui.css?anything`): a policy does not compare query strings. Those bytes reach the logs of that server, which the author of the dashboard cannot read. Serve the files from your own domain to keep third parties out, and only list files served as they are: an address whose answer depends on its query string must not be given to the frame.

To give every dashboard a small stylesheet without any request, put its text in `css`.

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
- BI Components read the daisyUI colors (`--color-base-100`, `--color-primary`...), so the charts follow the theme. Set your own colors on `:root` in `css`.
- The frame switches theme with `data-theme`, which is also how daisyUI does it.
- Tell the model which framework it has and to never write CSS: see [the system prompt](generative_ai.md#the-system-prompt) of the playground. Its recorded dashboards contain classes only.

## In a page of your own

None of this applies to a page you wrote yourself, without a frame: it loads the scripts and the stylesheets it wants. To serve ECharts or DuckDB-WASM from your own domain there, see [Serving the libraries yourself](customization.md#serving-the-libraries-yourself).
