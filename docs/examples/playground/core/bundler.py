"""Packs BI Components for the playground, straight from `src/` at the root of the repository.

No npm, no build step, no copy of `src/`: the ES modules are read from disk, the same way `bundleModules`
of `src/connectors/host-bridge.js` reads them in a browser. They are either turned into `data:` URLs
embedded in the frame, or left to the frame to download from the address `src/` is published at.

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


MODULE_NAME = r"[\w@][\w@./-]*"


def address_rules(entries) -> list[tuple[str, str]]:
    """The addresses of an import map as rules, the most specific first: an exact address, or a prefix ending with "/"."""
    for origin, target in entries:
        if not (isinstance(target, str) and re.match(r"https?://[^/]", target)) or origin.endswith("/") != target.endswith("/"):
            raise ValueError(f'import_map: "{origin}" must be replaced by an http(s) address of a file, or a prefix ending with "/" by another prefix')
    return sorted(entries, key=lambda rule: -len(rule[0]))


def bundle_dashboard(
    modules=DASHBOARD_MODULES, styles=(), scripts=(), import_map=None, inline: bool = True,
    src_url: str = COMPONENTS_URL, cache_dir: Path = VENDOR_CACHE, fetch: Callable[[str], str] = download,
) -> dict:
    """Returns `{"modules", "importMap", "head", "allow"}`, to spread into `buildSrcdoc`.

    The same options as `bundleModules` of host-bridge.js:

    - `modules`: imported in every dashboard. A path such as `"components/echarts.js"` is a BI Components
      module: read in `src/` of this repository, and known to the frame by the address it is published at
      (`src_url`). A full URL is any other module;
    - `styles`, `scripts`: stylesheets and classic scripts, by their URL;
    - `import_map`: what the frame gets when code imports a key. `{"d3": url}` is a name a custom script
      imports. `{"https://cdn.jsdelivr.net/": "https://cdn.acme.com/"}` is an address, or a prefix ending
      with "/": your own copy of what the modules import.

    `inline=True` embeds all of it in the frame, which then has no network access. `inline=False` lets the
    frame download it: its policy names each file. A file written `{"url": ..., "inline": True / False}`
    decides for itself; the libraries the modules import by a full URL (ECharts) follow the option. A file
    the frame downloads may carry `"integrity": "sha384-..."`.

    With `inline=False`, the local `src/` is only read to list the files: it must be what `src_url` serves.

    `allow` lists what the frame may download (`{"scripts": [...], "styles": [...]}`): `buildSrcdoc` writes
    the Content Security Policy from it, so the policy itself is written in one place, host-bridge.js.
    """
    if not isinstance(inline, bool):
        raise ValueError(f"inline must be True or False, got {inline!r}")
    if not re.fullmatch(r"https?://[^\s?#]+/", src_url):
        raise ValueError(f'src_url is the address src/ is published at, ending with "/", got {src_url!r}')
    if not isinstance(import_map or {}, dict):
        raise ValueError(f"import_map must be a dict {{key: address}}, got {import_map!r}")

    def file_of(entry, where: str) -> dict:
        """One file of a list: its address, or `{"url", "inline", "integrity"}`."""
        file = {"url": entry} if isinstance(entry, str) else entry
        known = isinstance(file, dict) and set(file) <= {"url", "inline", "integrity"}
        if not known or not isinstance(file.get("url"), str) or not isinstance(file.get("inline", inline), bool):
            raise ValueError(f'{where}: a file is its address, or {{"url", "inline": True / False, "integrity"}}, got {entry!r}')
        embed = file.get("inline", inline)
        return {"url": file["url"], "embed": embed, "integrity": {"integrity": file["integrity"]} if not embed and file.get("integrity") else {}}

    def is_address(key) -> bool:
        return isinstance(key, str) and bool(re.match(r"https?://", key))

    rules = address_rules([(key, target) for key, target in (import_map or {}).items() if is_address(key)])
    names = []
    for name, target in (import_map or {}).items():
        if not is_address(name):
            if not (isinstance(name, str) and re.fullmatch(MODULE_NAME, name)):
                raise ValueError(f'import_map: "{name}" is neither an http(s) address nor a name such as "d3"')
            names.append((name, file_of(target, f"import_map.{name}")))
    unused = {origin for origin, _ in rules if not origin.endswith("/")}

    def located(url: str) -> str:  # where a module really is: its address, or the one the import map gives instead
        for origin, target in rules:
            if url.startswith(origin) if origin.endswith("/") else url == origin:
                unused.discard(origin)
                return target + url[len(origin):]
        return url

    def text(url: str) -> str:  # src/ is read on disk, the rest is downloaded once
        if url.startswith(src_url) and located(url) == url:
            return (SRC / url[len(src_url):]).read_text(encoding="utf-8")
        return vendor(located(url), cache_dir, fetch)

    known: dict[tuple[str, bool], tuple[str, list[tuple[str, bool]]]] = {}

    def read(url: str, third_party: bool) -> tuple[str, list[tuple[str, bool]]]:
        """A module: its code with every import made absolute, and what it imports."""
        if (url, third_party) not in known:
            code = text(url)
            dependencies = [] if third_party else [(match[2], True) for match in re.findall(IMPORT % "https?://", code)]

            def absolute(match: re.Match) -> str:
                dependency = urljoin(located(url), match[3])
                if third_party:
                    try:  # the scan is textual: only what can really be fetched is a dependency
                        text(dependency)
                    except Exception:  # noqa: BLE001
                        return match[0]
                dependencies.append((dependency, third_party))
                return match[1] + match[2] + dependency + match[2]

            known[(url, third_party)] = (re.sub(IMPORT % r"(?:\.{1,2})?/", absolute, code), list(dict.fromkeys(dependencies)))
        return known[(url, third_party)]

    imports: dict[str, str] = {}
    embedded: set[str] = set()
    loaded: dict[str, str] = {}  # address -> where the frame downloads it from

    def give(entry: str, embed: bool, third_party: bool) -> None:
        """Gives a module to the frame, with everything it imports."""
        pending = [(entry, embed, third_party)]
        while pending:
            url, embed, third_party = pending.pop()
            if url in embedded or (not embed and url in loaded):
                continue
            code, dependencies = read(url, third_party)
            if embed:
                embedded.add(url)
                imports[url] = data_url(code)
            else:
                loaded[url] = located(url)
            for dependency, library in dependencies:
                # A library imported by its full URL follows the option; anything else follows the file importing it
                pending.append((dependency, inline if library and not third_party else embed, library))

    given = [file_of(entry, "modules") for entry in modules]
    for file in given:
        if not re.match(r"https?://", file["url"]):  # a module of src/
            file["url"] = src_url + file["url"]
        give(file["url"], file["embed"], False)
    for _, file in names:
        give(file["url"], file["embed"], True)

    head: list[dict] = []
    allow: dict[str, list[str]] = {"scripts": [], "styles": []}

    def allowed(kind: str, url: str) -> None:
        source = file_source(url)
        if source not in allow[kind]:
            allow[kind].append(source)

    for file in (file_of(entry, "styles") for entry in styles):
        head.append({"type": "style", "text": vendor(file["url"], cache_dir, fetch)} if file["embed"] else {"type": "style", "href": file["url"], **file["integrity"]})
        if not file["embed"]:
            allowed("styles", file["url"])
    for file in (file_of(entry, "scripts") for entry in scripts):
        head.append({"type": "script", "src": data_url(vendor(file["url"], cache_dir, fetch)) if file["embed"] else file["url"], **file["integrity"]})
        if not file["embed"]:
            allowed("scripts", file["url"])

    # What the frame downloads: named in the policy, and sent by the import map to where it really is.
    # A module that was also embedded is not downloaded: its entry of the import map serves everyone.
    for url, location in loaded.items():
        if url not in embedded:
            allowed("scripts", location)
            if location != url:
                imports[url] = location
    hashes = {imports.get(file["url"], file["url"]): file["integrity"]["integrity"] for file in [*given, *(file for _, file in names)] if file["integrity"] and file["url"] not in embedded}
    for name, file in names:
        imports[name] = imports.get(file["url"], file["url"])  # an import map is not applied twice: the name gives the final address
    if unused:
        raise ValueError(f"import_map: no module imports {', '.join(sorted(unused))}. Check the address, and the version it holds")

    return {"modules": [file["url"] for file in given], "importMap": {"imports": imports, **({"integrity": hashes} if hashes else {})}, "head": head, "allow": allow}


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
