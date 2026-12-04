"""The JavaScript of the playground's interface (`frontend/playground_ui.js`), made ready to run in the page.

`build_host_component_js()` fills in what the template leaves open:

- where the page imports `embedDashboard` from: `bi-components-host.js`, by its address. Each frame then loads
  the `bi-components.js` next to it (the components, ECharts included);
- the stylesheets and scripts every dashboard gets (`resources` of `embedDashboard`), which the frame downloads;
- two fonts.

Both files are built from `src/` by `npm run build` at the root of the repository (into `dist/`): the
documentation site publishes the build of the main branch, and npm each released version.
"""

from __future__ import annotations

import base64
import json
import os
import re
import urllib.request
from pathlib import Path
from typing import Callable

HERE = Path(__file__).resolve().parent
PLAYGROUND = HERE.parent
FRONTEND = PLAYGROUND / "frontend"
REPO_ROOT = PLAYGROUND.parents[2]
VENDOR_CACHE = PLAYGROUND / ".vendor_cache"
# The build of the main branch, published with the documentation. A released version is on npm, so also at
# https://cdn.jsdelivr.net/npm/bi-components@1.3.0/dist/bi-components.js
COMPONENTS_URL = "https://unytics.io/bi-components/dist/bi-components.js"


def components_url() -> str:
    """The address of `bi-components.js` the frames load: `BI_COMPONENTS_URL`, or the build of the main branch.

    To try a change made to `src/`: `npm run build`, serve the repository (`python3 -m http.server 8000`),
    then `BI_COMPONENTS_URL=http://localhost:8000/dist/bi-components.js`."""
    return os.environ.get("BI_COMPONENTS_URL") or COMPONENTS_URL


def host_address(url: str = COMPONENTS_URL) -> str:
    """The address of `bi-components-host.js`, published next to `bi-components.js`: the page imports
    `embedDashboard` from it, and its frames load the `bi-components.js` next to it."""
    if not re.fullmatch(r"https?://[^/?#]+/(?:[^?#]*/)?bi-components\.js", url):
        raise ValueError(f"Give the full address of bi-components.js, got {url!r}")
    return url[: -len("bi-components.js")] + "bi-components-host.js"


def frame_resources(resources) -> list[str]:
    """Stylesheets (`.css`) and classic scripts (`.js`) every dashboard gets, by their URL: `resources` of `embedDashboard`."""
    resources = list(resources)
    for file in resources:
        if not isinstance(file, str) or not re.match(r"https?://[^/]", file) or not file.split("?", 1)[0].split("#", 1)[0].lower().endswith((".css", ".js")):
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
    template: Path = FRONTEND / "playground_ui.js", resources=(), url: str = COMPONENTS_URL,
    cache_dir: Path = VENDOR_CACHE, fetch_bytes: Callable[[str], bytes] = download_bytes,
) -> str:
    """The inline ES module given to `st.components.v2.component(js=...)`, or served as a file: the template, filled in."""
    return (
        template.read_text(encoding="utf-8")
        .replace("__BI_COMPONENTS_HOST__", host_address(url))
        .replace("__RESOURCES__", json.dumps(frame_resources(resources)))
        .replace("__FONT_FACES__", json.dumps(font_faces(cache_dir, fetch_bytes)))
    )
