"""Gives the playground what the sandboxed iframe runs, and the JavaScript of its interface.

- `srcdoc_options()`: the options of `buildSrcdoc` (host-bridge.js) saying what a dashboard gets:
  `bi-components.js` (the components, ECharts included, in one file) and stylesheets or scripts of your own.
  Either embedded in the frame, or left to the frame to download;
- `build_host_component_js()`: the JavaScript of the interface (`frontend/playground_ui.js`), which runs in the page.

`bi-components.js` is built from `src/` by `npm run build` at the root of the repository (into `dist/`), and
published with each version. To be embedded, it is read from `dist/` when it was built here, otherwise
downloaded once into `.vendor_cache/` (git-ignored), like the other resources and two fonts.
"""

from __future__ import annotations

import base64
import json
import re
import urllib.request
from pathlib import Path
from typing import Callable
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
PLAYGROUND = HERE.parent
FRONTEND = PLAYGROUND / "frontend"
REPO_ROOT = PLAYGROUND.parents[2]
SRC = REPO_ROOT / "src"
VENDOR_CACHE = PLAYGROUND / ".vendor_cache"
COMPONENTS_FILE = REPO_ROOT / "dist" / "bi-components.js"  # what `npm run build` writes
# The build of the main branch, published with the documentation. A released version is on npm, so also at
# https://cdn.jsdelivr.net/npm/bi-components@1.2.0/dist/bi-components.js
COMPONENTS_URL = "https://unytics.io/bi-components/dist/bi-components.js"
# import ... from '<specifier>' / import '<specifier>' / import('<specifier>')
IMPORT = r"""((?:from|import)\s*\(?\s*)(['"])(%s[^'"]+)\2"""


def data_url(code: str) -> str:
    return "data:text/javascript;base64," + base64.b64encode(code.encode()).decode()


def download(url: str) -> str:
    with urllib.request.urlopen(url, timeout=30) as response:  # noqa: S310 - fixed https URLs
        return response.read().decode()


def vendor(url: str, cache_dir: Path = VENDOR_CACHE, fetch: Callable[[str], str] = download) -> str:
    """A file, downloaded once then read from the cache."""
    path = cache_dir / re.sub(r"[^\w.@+-]", "_", url.split("://", 1)[1])
    if not path.exists():
        cache_dir.mkdir(parents=True, exist_ok=True)
        path.write_text(fetch(url), encoding="utf-8")
    return path.read_text(encoding="utf-8")


def srcdoc_options(
    inline: bool = True, resources=(), url: str = COMPONENTS_URL,
    cache_dir: Path = VENDOR_CACHE, fetch: Callable[[str], str] = download,
) -> dict:
    """The options of `buildSrcdoc` saying what the iframe gets, to spread into its call.

    - `resources`: stylesheets (`.css`) and classic scripts (`.js`) every dashboard gets, by their URL;
    - `url`: where `bi-components.js` is published;
    - `inline=True` embeds all of it in the frame, which then has no network access. The text of each file
      is read here, on the server, and travels in `contents`: the page downloads nothing either;
    - `inline=False` lets the frame download the files: its policy names each of them, and nothing else.
    """
    if not isinstance(inline, bool):
        raise ValueError(f"inline must be True or False, got {inline!r}")
    resources = list(resources)
    for file in (*resources, url):
        if not isinstance(file, str) or not re.match(r"https?://[^/]", file) or not urlsplit(file).path.lower().endswith((".css", ".js")):
            raise ValueError(f"The iframe gets stylesheets (.css) and scripts (.js) by their full address, got {file!r}")
    options = {"inline": inline, "resources": resources, "url": url}
    if inline:
        built = COMPONENTS_FILE.read_text(encoding="utf-8") if COMPONENTS_FILE.is_file() else vendor(url, cache_dir, fetch)
        options["contents"] = {**{file: vendor(file, cache_dir, fetch) for file in resources}, url: built}
    return options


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


def build_host_component_js(fetch_bytes: Callable[[str], bytes] = download_bytes, template: Path = FRONTEND / "playground_ui.js", **options) -> str:
    """The inline ES module given to `st.components.v2.component(js=...)`: the template, made self-contained.

    `options` are those of `srcdoc_options`."""
    cache_dir = options.get("cache_dir", VENDOR_CACHE)
    return (
        template.read_text(encoding="utf-8")
        .replace("__HOST_BRIDGE_URL__", host_bridge_url())
        .replace("__SRCDOC_OPTIONS__", json.dumps(srcdoc_options(**options)))
        .replace("__FONT_FACES__", json.dumps(font_faces(cache_dir, fetch_bytes)))
    )
