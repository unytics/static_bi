"""Hooks of mkdocs (see `hooks` in mkdocs.yml).

Writes two files at the root of the site, for agents that read documentation as text (https://llmstxt.org/):

- llms.txt: the pages of the navigation, with their addresses;
- llms-full.txt: their Markdown, one page after the other.

Only the pages of the navigation: a page that no menu links to is not listed here either.
"""

import re
from pathlib import Path

_markdown: dict[str, str] = {}
_sections: list[tuple[str, list]] = []


def _walk(items, trail, sections):
    """Groups the pages of the navigation under the titles that lead to them."""
    for item in items:
        if item.is_page and item.file.src_uri.endswith(".md"):
            title = " · ".join(trail) or "Main pages"
            group = next((pages for name, pages in sections if name == title), None)
            if group is None:
                group = []
                sections.append((title, group))
            group.append(item)
        elif item.is_section:
            _walk(item.children, [*trail, item.title], sections)


def on_nav(nav, config, files):
    _sections.clear()
    _markdown.clear()
    _walk(nav.items, [], _sections)
    return nav


# A line `--8<-- "path"` includes a file (pymdownx.snippets), after this hook has seen the page: the
# included text is put here, so that llms-full.txt holds it and not the directive.
_INCLUDE = re.compile(r'^([ \t]*)--8<--\s+"([^"]+)"[ \t]*$', re.MULTILINE)


def _with_includes(markdown, root):
    def include(match):
        indent, path = match.groups()
        file = root / path
        if not file.is_file():
            return match.group(0)
        return "\n".join(indent + line if line else line for line in file.read_text(encoding="utf-8").splitlines())

    return _INCLUDE.sub(include, markdown)


def on_page_markdown(markdown, page, config, files):
    _markdown[page.file.src_uri] = _with_includes(markdown, Path(config["config_file_path"]).parent)
    return markdown


def on_post_build(config):
    site = Path(config["site_dir"])
    name, description = config["site_name"], config.get("site_description") or ""

    index = [f"# {name}", "", f"> {description}", ""]
    full = [f"# {name}", "", f"> {description}", ""]
    for title, pages in _sections:
        index += [f"## {title}", ""]
        for page in pages:
            index.append(f"- [{page.title}]({page.canonical_url})")
            text = _markdown.get(page.file.src_uri, "").strip()
            full += ["---", "", f"Page: {page.title}", f"Address: {page.canonical_url}", "", text, ""]
        index.append("")
    index += ["## Optional", "", f"- [All the pages in one file]({config['site_url']}llms-full.txt)", ""]

    (site / "llms.txt").write_text("\n".join(index), encoding="utf-8")
    (site / "llms-full.txt").write_text("\n".join(full), encoding="utf-8")
