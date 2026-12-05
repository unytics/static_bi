"""Hooks of mkdocs (see `hooks` in mkdocs.yml).

Writes two files at the root of the site, for agents that read documentation as text (https://llmstxt.org/):

- llms.txt: the pages of the navigation, with their addresses;
- llms-full.txt: their Markdown, one page after the other.

Only the pages of the navigation: a page that no menu links to is not listed here either.
"""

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


def on_page_markdown(markdown, page, config, files):
    _markdown[page.file.src_uri] = markdown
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
