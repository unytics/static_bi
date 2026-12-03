"""Packs BI Components for the playground, straight from `src/` at the root of the repository.

No npm, no build step, no copy of `src/`: the ES modules are read from disk, the same way `bundleModules`
of `src/connectors/host-bridge.js` reads them in a browser. They are either turned into `data:` URLs
embedded in the frame, or left to the frame to load from the address `src/` is published at.

- `bundle_dashboard()`: what the sandboxed iframe needs (modules, import map, resources, what it may download);
- `build_host_component_js()`: the JavaScript of the interface (`frontend/playground_ui.js`), which runs in the page.

ECharts, ssf and two fonts are downloaded once from jsDelivr into `.vendor_cache/` (git-ignored): to be
embedded in the frame, or only read to find the files they import when the frame loads them itself.
"""

from __future__ import annotations

import base64
import json
import re
import urllib.request
from pathlib import Path
from typing import Callable
from urllib.parse import urljoin, urlsplit

HERE = Path(__file__).resolve().parent
PLAYGROUND = HERE.parent
FRONTEND = PLAYGROUND / "frontend"
REPO_ROOT = PLAYGROUND.parents[2]
SRC = REPO_ROOT / "src"
VENDOR_CACHE = PLAYGROUND / ".vendor_cache"
COMPONENTS_URL = "https://unytics.io/bi-components/src/"  # `src/` of the main branch, published with the documentation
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


def file_source(url: str) -> str:
    """One file the iframe may download, as a CSP source: this address and no other."""
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or parts.path.endswith("/") or re.search(r"[;,'\s\"]", parts.path):
        raise ValueError(f"The iframe cannot be allowed to load {url}: give the address of one file")
    return f"{parts.scheme}://{parts.netloc}{parts.path}"


def bundle_dashboard(entries=DASHBOARD_MODULES, cache_dir: Path = VENDOR_CACHE, fetch: Callable[[str], str] = download, components: str = "inline", libraries: str = "inline", resources=()) -> dict:
    """Returns `{"modules", "importMap", "head", "allow"}`, to spread into `buildSrcdoc`.

    - `components`: what happens to the BI Components modules. "inline" embeds them in the frame, read from
      `src/` of this repository. The address of a published `src/` (COMPONENTS_URL, or a pinned
      `https://cdn.jsdelivr.net/gh/unytics/bi-components@v1.1.0/src/`) lets the frame load them from there:
      the local `src/` is then only read to list the files, and must be the version published there.
    - `libraries`: what happens to the libraries the components import by their jsDelivr URL (ECharts...).
      "inline" embeds them in the frame, which then has no network access; "url" lets the frame load them
      itself, from these files and no other.
    - `resources`: files added to every dashboard, `{"style": url}`, `{"script": url}` or
      `{"module": url, "as": "d3"}` (importable by that name). Each one follows `libraries`, unless it
      says `"inline": True / False`. A file the frame loads may carry `"integrity": "sha384-..."`.

    `allow` lists what the frame may download (`{"scripts": [...], "styles": [...]}`): `buildSrcdoc` writes
    the Content Security Policy from it, so the policy itself is written in one place, host-bridge.js.
    """
    if libraries not in ("inline", "url"):
        raise ValueError(f'libraries must be "inline" or "url", got {libraries!r}')
    published = components != "inline"
    if published and not re.fullmatch(r"https?://[^\s?#]+/", components):
        raise ValueError(f'components must be "inline" or the address of a published src/ ending with "/", got {components!r}')
    imports: dict[str, str] = {}
    externals: list[str] = []
    allow: dict[str, list[str]] = {"scripts": [], "styles": []}

    def allowed(kind: str, url: str) -> None:
        source = file_source(url)
        if source not in allow[kind]:
            allow[kind].append(source)

    def load(path: Path) -> str:  # a BI Components module: embedded once under a name, or loaded from its address
        if published:
            name = components + path.relative_to(SRC).as_posix()
        else:
            name = "@bi-components/" + path.relative_to(REPO_ROOT).as_posix()
        if name not in imports:
            imports[name] = ""
            code = path.read_text(encoding="utf-8")
            externals.extend(match[2] for match in re.findall(IMPORT % "https?://", code))
            imports[name] = data_url(re.sub(IMPORT % r"\.{1,2}/", lambda m: m[1] + m[2] + load((path.parent / m[3]).resolve()) + m[2], code))
            if published:
                allowed("scripts", name)
        return name

    modules = [load(SRC / entry) for entry in entries]
    if published:  # the frame downloads the modules: nothing of them goes in the import map
        imports.clear()

    def walk(url: str) -> dict[str, str]:
        """A third-party module and every file it imports: `{address: code}`, imports made absolute."""
        files: dict[str, str] = {}
        pending = [url]
        while pending:
            current = pending.pop()
            if current in files:
                continue

            def absolute(match: re.Match) -> str:
                dependency = urljoin(current, match[3])
                try:  # the scan is textual: only what can really be fetched is a dependency
                    vendor(dependency, cache_dir, fetch)
                except Exception:  # noqa: BLE001
                    return match[0]
                pending.append(dependency)
                return match[1] + match[2] + dependency + match[2]

            files[current] = re.sub(IMPORT % r"(?:\.{1,2})?/", absolute, vendor(current, cache_dir, fetch))
        return files

    def module(url: str, inline: bool) -> None:
        for address, code in walk(url).items():
            if inline:
                imports[address] = data_url(code)
            else:  # the frame downloads the module itself: the policy names it, and the files it imports
                allowed("scripts", address)

    for library in dict.fromkeys(externals):
        module(library, libraries == "inline")

    head: list[dict] = []
    integrity: dict[str, str] = {}
    for resource in resources:
        kinds = [kind for kind in ("style", "script", "module") if isinstance(resource.get(kind), str)]
        if len(kinds) != 1:
            raise ValueError(f'A resource is {{"style": url}}, {{"script": url}} or {{"module": url, "as": name}}, got {resource!r}')
        kind, url = kinds[0], resource[kinds[0]]
        inline = resource.get("inline", libraries == "inline")
        checked = {"integrity": resource["integrity"]} if not inline and resource.get("integrity") else {}
        if kind == "module":
            if not re.fullmatch(r"[\w@][\w@./-]*", str(resource.get("as", ""))):
                raise ValueError(f'A module resource needs the name scripts import it by, such as {{"module": url, "as": "d3"}}, got {resource!r}')
            module(url, inline)
            imports[resource["as"]] = imports[url] if inline else url
            if checked:
                integrity[url] = checked["integrity"]
        elif kind == "style":
            head.append({"type": "style", "text": vendor(url, cache_dir, fetch)} if inline else {"type": "style", "href": url, **checked})
        else:
            head.append({"type": "script", "src": data_url(vendor(url, cache_dir, fetch)) if inline else url, **checked})
        if kind != "module" and not inline:
            allowed(f"{kind}s", url)

    return {"modules": modules, "importMap": {"imports": imports, **({"integrity": integrity} if integrity else {})}, "head": head, "allow": allow}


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
