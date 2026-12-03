"""The JavaScript of the playground's interface (`frontend/playground_ui.js`), made ready to run in the page.

`build_host_component_js()` fills in what the template leaves open:

- where the page imports BI Components from: `bi-components.js`, one file holding `HostBridge`, `buildSrcdoc`
  and what a sandboxed frame runs (the components, ECharts included). By its address, or embedded in the
  code of the page;
- the stylesheets and scripts every dashboard gets (`resources` of `buildSrcdoc`), which the frame downloads;
- two fonts.

`bi-components.js` is built from `src/` by `npm run build` at the root of the repository (into `dist/`), and
published with each version. To be embedded, it is read from `dist/` when it was built here, otherwise
downloaded once into `.vendor_cache/` (git-ignored), like the fonts.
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
VENDOR_CACHE = PLAYGROUND / ".vendor_cache"
COMPONENTS_FILE = REPO_ROOT / "dist" / "bi-components.js"  # what `npm run build` writes
# The build of the main branch, published with the documentation. A released version is on npm, so also at
# https://cdn.jsdelivr.net/npm/bi-components@1.2.0/dist/bi-components.js
COMPONENTS_URL = "https://unytics.io/bi-components/dist/bi-components.js"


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


def components_address(url: str = COMPONENTS_URL, embed: bool = False, cache_dir: Path = VENDOR_CACHE, fetch: Callable[[str], str] = download) -> str:
    """What the page imports BI Components from: its address, or the file itself as a `data:` URL.

    Embedded, the page needs nothing from the network to show a dashboard: the build of this repository
    (`dist/`) is used when there is one, otherwise the published file is downloaded once.
    """
    if not re.match(r"https?://[^/]", url) or not urlsplit(url).path.endswith(".js"):
        raise ValueError(f"BI Components is imported from the full address of bi-components.js, got {url!r}")
    if not embed:
        return url
    return data_url(COMPONENTS_FILE.read_text(encoding="utf-8") if COMPONENTS_FILE.is_file() else vendor(url, cache_dir, fetch))


def frame_resources(resources) -> list[str]:
    """Stylesheets (`.css`) and classic scripts (`.js`) every dashboard gets, by their URL: `resources` of `buildSrcdoc`."""
    resources = list(resources)
    for file in resources:
        if not isinstance(file, str) or not re.match(r"https?://[^/]", file) or not urlsplit(file).path.lower().endswith((".css", ".js")):
            raise ValueError(f"The iframe gets stylesheets (.css) and scripts (.js) by their full address, got {file!r}")
    return resources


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


def build_host_component_js(
    template: Path = FRONTEND / "playground_ui.js", resources=(), url: str = COMPONENTS_URL, embed: bool = False,
    cache_dir: Path = VENDOR_CACHE, fetch: Callable[[str], str] = download, fetch_bytes: Callable[[str], bytes] = download_bytes,
) -> str:
    """The inline ES module given to `st.components.v2.component(js=...)`, or served as a file: the template, filled in."""
    return (
        template.read_text(encoding="utf-8")
        .replace("__BI_COMPONENTS__", components_address(url, embed, cache_dir, fetch))
        .replace("__RESOURCES__", json.dumps(frame_resources(resources)))
        .replace("__FONT_FACES__", json.dumps(font_faces(cache_dir, fetch_bytes)))
    )
