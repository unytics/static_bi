"""Packs BI Components for Streamlit, straight from `src/` at the root of the repository.

No npm, no build step, no copy of `src/`: the ES modules are read from disk and turned into
`data:` URLs, the same way `bundleModules` of `src/connectors/host-bridge.js` does in a browser.

- `bundle_dashboard()`: what the sandboxed iframe needs (modules + import map, libraries inlined);
- `build_host_component_js()`: the JavaScript of the Streamlit component, which runs in the page.

ECharts and ssf are downloaded once from jsDelivr into `.vendor_cache/` (git-ignored).
"""

from __future__ import annotations

import base64
import json
import re
import urllib.request
from pathlib import Path
from typing import Callable
from urllib.parse import urljoin

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parents[2]
SRC = REPO_ROOT / "src"
VENDOR_CACHE = HERE / ".vendor_cache"
DASHBOARD_MODULES = (
    "connectors/iframe-bridge.js", "components/echarts.js", "components/score_cards.js",
    "components/datatable.js", "components/filters.js",
)
# import ... from '<specifier>' / import '<specifier>' / import('<specifier>')
IMPORT = r"""((?:from|import)\s*\(?\s*)(['"])(%s[^'"]+)\2"""


def data_url(code: str) -> str:
    return "data:text/javascript;base64," + base64.b64encode(code.encode()).decode()


def download(url: str) -> str:
    with urllib.request.urlopen(url, timeout=30) as response:  # noqa: S310 - fixed https URLs written in src/
        return response.read().decode()


def vendor(url: str, cache_dir: Path = VENDOR_CACHE, fetch: Callable[[str], str] = download) -> str:
    """A library file, downloaded once then read from the cache."""
    path = cache_dir / re.sub(r"[^\w.@+-]", "_", url.split("://", 1)[1])
    if not path.exists():
        cache_dir.mkdir(parents=True, exist_ok=True)
        path.write_text(fetch(url), encoding="utf-8")
    return path.read_text(encoding="utf-8")


def bundle_dashboard(entries=DASHBOARD_MODULES, cache_dir: Path = VENDOR_CACHE, fetch: Callable[[str], str] = download) -> dict:
    """Returns `{"modules": [...], "importMap": {"imports": {...}}}` for `buildSrcdoc`."""
    imports: dict[str, str] = {}
    libraries: list[str] = []

    def load(path: Path) -> str:  # a BI Components module: embedded once, under a name
        name = "@bi-components/" + path.relative_to(REPO_ROOT).as_posix()
        if name not in imports:
            imports[name] = ""
            code = path.read_text(encoding="utf-8")
            libraries.extend(match[2] for match in re.findall(IMPORT % "https?://", code))
            imports[name] = data_url(re.sub(IMPORT % r"\.{1,2}/", lambda m: m[1] + m[2] + load((path.parent / m[3]).resolve()) + m[2], code))
        return name

    modules = [load(SRC / entry) for entry in entries]
    while libraries:  # third-party files, and the files they import themselves
        url = libraries.pop()
        if url in imports:
            continue

        def absolute(match: re.Match) -> str:
            dependency = urljoin(url, match[3])
            try:  # the scan is textual: only what can really be fetched is a dependency
                vendor(dependency, cache_dir, fetch)
            except Exception:  # noqa: BLE001
                return match[0]
            libraries.append(dependency)
            return match[1] + match[2] + dependency + match[2]

        imports[url] = data_url(re.sub(IMPORT % r"(?:\.{1,2})?/", absolute, vendor(url, cache_dir, fetch)))
    return {"modules": modules, "importMap": {"imports": imports}}


def host_bridge_url(path: Path = SRC / "connectors" / "host-bridge.js") -> str:
    """host-bridge.js and its relative imports as one importable `data:` URL."""
    code = path.read_text(encoding="utf-8")
    return data_url(re.sub(IMPORT % r"\.{1,2}/", lambda m: m[1] + m[2] + host_bridge_url((path.parent / m[3]).resolve()) + m[2], code))


def build_host_component_js(**bundle_options) -> str:
    """The inline ES module given to `st.components.v2.component(js=...)`."""
    return (
        HOST_COMPONENT_JS
        .replace("__HOST_BRIDGE_URL__", host_bridge_url())
        .replace("__BUNDLE__", json.dumps(bundle_dashboard(**bundle_options)))
    )


# Runs in the Streamlit page, with the privileges of the page: it never puts dashboard HTML in the
# page itself. The dashboard only ever lives in <iframe sandbox="allow-scripts">, behind HostBridge.
HOST_COMPONENT_JS = r"""
import { HostBridge, buildSrcdoc } from "__HOST_BRIDGE_URL__";

// BI Components modules and libraries for the iframe. Part of the component code: sent once, not on every rerun.
const BUNDLE = __BUNDLE__;
const COALESCING_WINDOW_MS = 10;
const instances = new WeakMap();  // parentElement -> state of one mounted dashboard

function create(parentElement, data) {
  const iframe = document.createElement("iframe");
  iframe.setAttribute("sandbox", "allow-scripts");  // scripts only, never allow-same-origin
  iframe.setAttribute("referrerpolicy", "no-referrer");
  iframe.title = "Dashboard";
  parentElement.querySelector(".bic-host-root").append(iframe);
  const inst = {
    iframe, unsettledSpecs: new Map(), inFlight: new Map(), timer: null,
    batchSeq: 0, rpcSeq: 0, lastPresetId: null, lastProfileId: null, lastTheme: null, setStateValue: null,
  };
  inst.bridge = new HostBridge({
    iframe,
    allowTableMode: false,
    dictionary: data.dictionary,
    valuesMetric: "orders",
    namedQueries: data.named_queries,
    sanitizeParams: (params) => (params.exclude_discounts === true ? { exclude_discounts: true } : {}),
    state: { dateRange: data.date_range, theme: data.theme, variables: { profile: data.profile_id, locale: "en-GB" } },
    // One Python rerun answers many queries: they are gathered, then sent together.
    resolveQuery(spec) {
      const excludeDiscounts = spec.params?.exclude_discounts === true || inst.bridge.state.options.exclude_discounts === true;
      const params = excludeDiscounts ? { exclude_discounts: true } : {};
      const payload = typeof spec === "string"
        ? { named: spec, filters: inst.bridge.state.filters, date_range: inst.bridge.state.dateRange, params }
        : { ...spec, params };
      const rpcId = `r${++inst.rpcSeq}`;
      const answer = new Promise((resolve, reject) => inst.inFlight.set(rpcId, { resolve, reject }));
      inst.unsettledSpecs.set(rpcId, payload);
      // Fixed window, never restarted by a new query: charts (t = 0) and batched score cards (t = 4 ms)
      // leave in the same batch. The batch holds every query still waiting, not only the new ones,
      // so nothing is lost when Streamlit drops a run to start a newer one.
      if (!inst.timer) {
        inst.timer = setTimeout(() => {
          inst.timer = null;
          if (inst.unsettledSpecs.size > 0) {
            inst.setStateValue("pending_queries", { seq: ++inst.batchSeq, queries: Object.fromEntries(inst.unsettledSpecs) });
          }
        }, COALESCING_WINDOW_MS);
      }
      return answer;
    },
  });
  return inst;
}

export default function ({ parentElement, data, setStateValue }) {
  let inst = instances.get(parentElement);
  if (!inst) {
    inst = create(parentElement, data);
    instances.set(parentElement, inst);
  }
  inst.setStateValue = setStateValue;

  // Answers computed by Python during the last rerun
  for (const [rpcId, outcome] of Object.entries(data.settled_queries || {})) {
    const waiting = inst.inFlight.get(rpcId);
    if (waiting) {
      inst.inFlight.delete(rpcId);
      inst.unsettledSpecs.delete(rpcId);
      if (outcome.error) { waiting.reject(new Error(outcome.error)); }
      else { waiting.resolve({ rows: outcome.rows, meta: outcome.meta }); }
    }
  }

  const profileChanged = inst.lastProfileId !== null && inst.lastProfileId !== data.profile_id;
  if (inst.lastPresetId !== data.preset_id) {
    // Another dashboard: the only case where the iframe document is replaced
    inst.inFlight.forEach((waiting) => waiting.reject(new Error("Dashboard replaced")));
    inst.inFlight.clear();
    inst.unsettledSpecs.clear();
    Object.assign(inst.bridge.state, { filters: {}, theme: data.theme, variables: { ...inst.bridge.state.variables, profile: data.profile_id } });
    inst.iframe.srcdoc = buildSrcdoc({ body: data.body_html, css: data.dashboard_css, theme: data.theme.mode, lang: "en", ...BUNDLE });
  }
  else if (profileChanged || inst.lastTheme !== data.theme.mode) {
    // Theme or user profile: pushed to the running dashboard, no reload, no flicker
    inst.bridge.setState({
      theme: data.theme,
      variables: { ...inst.bridge.state.variables, profile: data.profile_id },
      ...(profileChanged ? { filters: {} } : {}),
    });
  }
  inst.lastPresetId = data.preset_id;
  inst.lastProfileId = data.profile_id;
  inst.lastTheme = data.theme.mode;

  return () => {
    inst.bridge.destroy();
    clearTimeout(inst.timer);
    inst.iframe.remove();
    instances.delete(parentElement);
  };
}
"""
