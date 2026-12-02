"""Packs BI Components for the playground, straight from `src/` at the root of the repository.

No npm, no build step, no copy of `src/`: the ES modules are read from disk and turned into
`data:` URLs, the same way `bundleModules` of `src/connectors/host-bridge.js` does in a browser.

- `bundle_dashboard()`: what the sandboxed iframe needs (modules + import map, libraries inlined);
- `build_host_component_js()`: the JavaScript of the interface (`frontend/playground_ui.js`), which runs in the page.

ECharts, ssf and two fonts are downloaded once from jsDelivr into `.vendor_cache/` (git-ignored).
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
PLAYGROUND = HERE.parent
FRONTEND = PLAYGROUND / "frontend"
REPO_ROOT = PLAYGROUND.parents[2]
SRC = REPO_ROOT / "src"
VENDOR_CACHE = PLAYGROUND / ".vendor_cache"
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


# Open-source fonts (OFL) embedded in the page, so the playground looks the same everywhere.
FONTS = {
    "BIC Sans": "https://cdn.jsdelivr.net/npm/@fontsource-variable/inter@5.3.0/files/inter-latin-wght-normal.woff2",
    "BIC Serif": "https://cdn.jsdelivr.net/npm/@fontsource-variable/source-serif-4@5.3.1/files/source-serif-4-latin-wght-normal.woff2",
}


def download_bytes(url: str) -> bytes:
    with urllib.request.urlopen(url, timeout=30) as response:  # noqa: S310 - fixed https URLs written above
        return response.read()


def font_faces(cache_dir: Path = VENDOR_CACHE, fetch_bytes: Callable[[str], bytes] = download_bytes) -> str:
    """`@font-face` rules with the fonts inlined. A font that cannot be fetched is left to the system fonts."""
    rules = []
    for family, url in FONTS.items():
        path = cache_dir / re.sub(r"[^\w.@+-]", "_", url.split("://", 1)[1])
        try:
            if not path.exists():
                cache_dir.mkdir(parents=True, exist_ok=True)
                path.write_bytes(fetch_bytes(url))
            encoded = base64.b64encode(path.read_bytes()).decode()
        except Exception:  # noqa: BLE001 - the page falls back to system fonts
            continue
        rules.append(f'@font-face {{ font-family: "{family}"; font-style: normal; font-weight: 200 900; font-display: swap; src: url(data:font/woff2;base64,{encoded}) format("woff2"); }}')
    return "\n".join(rules)


def build_host_component_js(fetch_bytes: Callable[[str], bytes] = download_bytes, template: Path = FRONTEND / "playground_ui.js", **bundle_options) -> str:
    """The inline ES module given to `st.components.v2.component(js=...)`: the template, made self-contained."""
    cache_dir = bundle_options.get("cache_dir", VENDOR_CACHE)
    return (
        template.read_text(encoding="utf-8")
        .replace("__HOST_BRIDGE_URL__", host_bridge_url())
        .replace("__BUNDLE__", json.dumps(bundle_dashboard(**bundle_options)))
        .replace("__FONT_FACES__", json.dumps(font_faces(cache_dir, fetch_bytes)))
    )
