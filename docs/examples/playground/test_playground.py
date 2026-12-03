"""Tests of the playground (Streamlit integration) that need neither a browser nor the network.

    python3 -m unittest docs/examples/playground/test_playground.py
"""

from __future__ import annotations

import base64
import json
import os
import re
import sys
import tempfile
import unittest
from unittest import mock
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from core import bundler, playground  # noqa: E402
from core.conversations import CONVERSATIONS  # noqa: E402
from core.semantic_engine import DIMENSIONS, METRICS, NAMED_QUERIES, PARAMS, SemanticEngine, restrict_filters, validate_spec  # noqa: E402

ORDERS = bundler.REPO_ROOT / "docs" / "examples" / "data" / "orders.csv"
ECHARTS = "https://cdn.jsdelivr.net/npm/echarts@6.1.0/dist/echarts.esm.min.js"
SSF = "https://cdn.jsdelivr.net/npm/ssf@0.11.2/+esm"
# What jsDelivr would answer: ssf imports another file by a root-relative address
FAKE_CDN = {
    ECHARTS: 'export const init = () => "echarts"; const text = `see "/not/a/module"`;',
    SSF: 'import frac from "/npm/frac@1.1.2/+esm";export default frac;',
    "https://cdn.jsdelivr.net/npm/frac@1.1.2/+esm": 'export default "frac";',
}
FRAC = "https://cdn.jsdelivr.net/npm/frac@1.1.2/+esm"
DAISY = "https://cdn.jsdelivr.net/npm/daisyui@5.8.3/daisyui.css"
TAILWIND = "https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4.3.5/dist/index.global.js"
D3 = "https://cdn.jsdelivr.net/npm/d3@7.9.0/+esm"
D3_ARRAY = "https://cdn.jsdelivr.net/npm/d3-array@3.2.4/+esm"
SRC_URL = bundler.COMPONENTS_URL
EXTRAS = {"styles": [{"url": DAISY, "integrity": "sha384-style"}], "scripts": [TAILWIND], "import_map": {"d3": {"url": D3, "integrity": "sha384-d3"}}}
FAKE_RESOURCES = {
    DAISY: ".btn{color:red}",
    TAILWIND: 'window.tailwind = "</script>";',
    D3: 'export * from "/npm/d3-array@3.2.4/+esm";',
    D3_ARRAY: "export const sum = () => 0;",
}


def decode(url: str) -> str:
    return base64.b64decode(url.split(",", 1)[1]).decode()


def semantic(**fields) -> dict:
    return {"mode": "semantic", "metrics": ["revenue"], **fields}


class BundlerTest(unittest.TestCase):

    def setUp(self):
        self.cache = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.fetched: list[str] = []

    def fetch(self, url: str) -> str:
        self.fetched.append(url)
        return {**FAKE_CDN, **FAKE_RESOURCES}[url]  # KeyError for anything that is not a real file

    def bundle(self, **options) -> dict:
        return bundler.bundle_dashboard(cache_dir=self.cache, fetch=self.fetch, **options)

    def test_modules_are_read_from_src_and_embedded_once(self):
        bundle = self.bundle()
        imports = bundle["importMap"]["imports"]
        # The frame imports each module by the address it is published at; the import map gives the embedded copy
        self.assertEqual(bundle["modules"], [SRC_URL + entry for entry in bundler.DASHBOARD_MODULES])
        for shared in ("dashboard.js", "components/base_chart.js", "query_spec.js"):
            self.assertIn(SRC_URL + shared, imports)
        # A data: URL cannot resolve a relative import: they are all made absolute
        chart = decode(imports[SRC_URL + "components/echarts.js"])
        self.assertIn(f"from '{SRC_URL}components/base_chart.js'", chart)
        self.assertIn(f"from '{ECHARTS}'", chart)
        for name, url in imports.items():
            self.assertTrue(url.startswith("data:text/javascript;base64,"), name)
            self.assertNotRegex(decode(url), r"""(?:from|import)\s*\(?\s*['"]\.{0,2}/""", name)
        # The embedded code is the file on disk, not a copy kept somewhere else
        self.assertEqual(decode(imports[SRC_URL + "format.js"]), (bundler.SRC / "format.js").read_text(encoding="utf-8"))
        self.assertEqual(self.bundle(modules=[{"url": entry} for entry in bundler.DASHBOARD_MODULES]), bundle)

    def test_libraries_are_inlined_with_their_own_imports_and_cached(self):
        imports = self.bundle()["importMap"]["imports"]
        self.assertEqual({name for name in imports if not name.startswith(SRC_URL)}, set(FAKE_CDN))
        self.assertIn('from "https://cdn.jsdelivr.net/npm/frac@1.1.2/+esm"', decode(imports[SSF]))
        self.assertEqual(decode(imports[ECHARTS]), FAKE_CDN[ECHARTS])  # text that only looks like an import is untouched
        downloads = len(self.fetched)
        self.bundle()
        self.assertEqual(len([url for url in self.fetched[downloads:] if url in FAKE_CDN]), 0, "second build reads the cache")
        self.assertEqual(len(list(self.cache.iterdir())), 3)

    def test_inline_is_the_default_and_allows_no_download(self):
        bundle = self.bundle(**EXTRAS)
        self.assertEqual(bundle["allow"], {"scripts": [], "styles": []})
        self.assertNotIn("integrity", bundle["importMap"])
        self.assertEqual(bundle["head"][0], {"type": "style", "text": FAKE_RESOURCES[DAISY]})
        self.assertEqual(decode(bundle["head"][1]["src"]), FAKE_RESOURCES[TAILWIND])
        self.assertIn(f'from "{D3_ARRAY}"', decode(bundle["importMap"]["imports"]["d3"]))
        self.assertEqual(decode(bundle["importMap"]["imports"][D3_ARRAY]), FAKE_RESOURCES[D3_ARRAY])

    def test_downloaded_files_are_named_one_by_one(self):
        self.bundle(**EXTRAS)
        downloads = len(self.fetched)
        bundle = self.bundle(**EXTRAS, inline=False)
        self.assertEqual(bundle["modules"], [SRC_URL + entry for entry in bundler.DASHBOARD_MODULES])
        # Nothing is embedded: the import map only holds the name a script imports, and the hash to check
        self.assertEqual(bundle["importMap"], {"imports": {"d3": D3}, "integrity": {D3: "sha384-d3"}})
        self.assertEqual(bundle["head"], [{"type": "style", "href": DAISY, "integrity": "sha384-style"}, {"type": "script", "src": TAILWIND}])
        self.assertEqual(bundle["allow"]["styles"], [DAISY])
        # The policy names every module, including those only imported by another one, and what the libraries import
        ours = [url for url in bundle["allow"]["scripts"] if url.startswith(SRC_URL)]
        for module in (*bundler.DASHBOARD_MODULES, "dashboard.js", "format.js", "query_spec.js", "components/base_chart.js"):
            self.assertIn(SRC_URL + module, ours)
        for url in ours:
            self.assertTrue((bundler.SRC / url[len(SRC_URL):]).is_file(), url)
        self.assertEqual(sorted(set(bundle["allow"]["scripts"]) - set(ours)), sorted([ECHARTS, SSF, FRAC, TAILWIND, D3, D3_ARRAY]))
        self.assertEqual(self.fetched[downloads:], [], "the server reads its cache, and never needs the stylesheet or the script")
        # Another published src/
        pinned = self.bundle(inline=False, src_url="https://cdn.jsdelivr.net/gh/unytics/bi-components@v1.1.0/src/")
        self.assertEqual(pinned["modules"][0], "https://cdn.jsdelivr.net/gh/unytics/bi-components@v1.1.0/src/connectors/iframe-bridge.js")

    def test_one_file_can_be_embedded_or_downloaded_whatever_the_others_do(self):
        # Everything downloaded, except our modules: the libraries they import follow the option
        ours = self.bundle(modules=[{"url": entry, "inline": True} for entry in bundler.DASHBOARD_MODULES], inline=False)
        self.assertTrue(all(name.startswith(SRC_URL) and url.startswith("data:") for name, url in ours["importMap"]["imports"].items()))
        self.assertEqual(sorted(ours["allow"]["scripts"]), sorted([ECHARTS, SSF, FRAC]))
        # Everything embedded, except one stylesheet and one module: what it shares with the others is embedded once
        mixed = self.bundle(modules=["components/echarts.js", {"url": "components/datatable.js", "inline": False}], styles=[{"url": DAISY, "inline": False}], scripts=[TAILWIND])
        self.assertEqual(mixed["allow"], {"scripts": [SRC_URL + "components/datatable.js"], "styles": [DAISY]})
        self.assertTrue(mixed["importMap"]["imports"][SRC_URL + "dashboard.js"].startswith("data:"))
        self.assertTrue(mixed["head"][1]["src"].startswith("data:text/javascript;base64,"))

    def test_an_address_of_the_import_map_gives_your_own_copies(self):
        mirror = {"https://cdn.jsdelivr.net/": "https://cdn.acme.com/"}
        own = {url.replace("cdn.jsdelivr.net", "cdn.acme.com"): code for url, code in FAKE_CDN.items()}
        self.fetch = lambda url: (self.fetched.append(url), {**own, **FAKE_CDN}[url])[1]
        loaded = self.bundle(inline=False, import_map=mirror)
        self.assertEqual(loaded["importMap"]["imports"], {ECHARTS: ECHARTS.replace("jsdelivr.net", "acme.com"), SSF: SSF.replace("jsdelivr.net", "acme.com")})
        self.assertEqual(sorted(url for url in loaded["allow"]["scripts"] if not url.startswith(SRC_URL)), sorted(own))
        self.assertTrue(all("jsdelivr" not in url for url in self.fetched))
        embedded = self.bundle(import_map=mirror)
        self.assertEqual(decode(embedded["importMap"]["imports"][ECHARTS]), FAKE_CDN[ECHARTS])
        self.assertEqual(embedded["allow"], {"scripts": [], "styles": []})
        with self.assertRaisesRegex(ValueError, "no module imports .*echarts@5"):
            self.bundle(import_map={ECHARTS.replace("@6.1.0", "@5.0.0"): "https://cdn.acme.com/echarts.js"})
        named = self.bundle(modules=[], inline=False, import_map={**mirror, "ssf": SSF})
        self.assertEqual(named["importMap"]["imports"]["ssf"], SSF.replace("jsdelivr.net", "acme.com"))
        for wrong in ("https://cdn.acme.com", {"https://cdn.jsdelivr.net/": "https://cdn.acme.com"}, {ECHARTS: "/libs/echarts.js"}, {"./d3": D3}, {"d3": 3}):
            with self.subTest(import_map=wrong), self.assertRaisesRegex(ValueError, "import_map"):
                self.bundle(import_map=wrong)

    def test_files_are_the_address_of_one_file(self):
        for options, message in (
            ({"styles": [{"href": DAISY}]}, "styles: a file is"),
            ({"styles": [None]}, "styles: a file is"),
            ({"scripts": [{"url": TAILWIND, "as": "tailwind"}]}, "scripts: a file is"),
            ({"styles": [{"url": DAISY, "inline": "no"}]}, "styles: a file is"),
            ({"styles": ["https://cdn.jsdelivr.net/npm/daisyui@5.8.3/"], "inline": False}, "address of one file"),
            ({"scripts": ["https://cdn.jsdelivr.net/a;b.js"], "inline": False}, "address of one file"),
            ({"inline": "url"}, "inline must be"),
            ({"src_url": "https://unytics.io/bi-components/src"}, "src_url"),
            ({"src_url": "inline"}, "src_url"),
        ):
            with self.subTest(options=options), self.assertRaisesRegex(ValueError, message):
                self.bundle(**options)

    def test_the_playground_embeds_nothing_and_names_exact_files(self):
        extras = {"styles": playground.DASHBOARD_STYLES, "scripts": playground.DASHBOARD_SCRIPTS, "inline": False}
        js = bundler.build_host_component_js(cache_dir=self.cache, fetch=self.fetch, fetch_bytes=lambda url: b"font", **extras)
        embedded = json.loads(js.split("const BUNDLE = ", 1)[1].split(";\nconst COALESCING_WINDOW_MS", 1)[0])
        self.assertEqual([resource.get("href") or resource.get("src") for resource in embedded["head"]], [DAISY, TAILWIND])
        self.assertEqual(embedded["importMap"], {"imports": {}})  # no code of the frame is carried in the page
        self.assertNotIn("data:", json.dumps(embedded))
        for url in embedded["allow"]["scripts"] + embedded["allow"]["styles"]:
            self.assertRegex(url, r"^https://(unytics\.io/bi-components/src/[\w/-]+\.js$|cdn\.jsdelivr\.net/npm/(@[\w-]+/)?[\w-]+@\d+\.\d+\.\d+/)", "one file")
        local = [{"url": module, "inline": True} for module in bundler.DASHBOARD_MODULES]
        for env, expected in (
            ({}, {"modules": bundler.DASHBOARD_MODULES, "src_url": bundler.COMPONENTS_URL, **extras}),
            ({"BI_COMPONENTS_URL": "http://localhost:9000/src/"}, {"modules": bundler.DASHBOARD_MODULES, "src_url": "http://localhost:9000/src/", **extras}),
            ({"BI_COMPONENTS_URL": "inline"}, {"modules": local, **extras}),
        ):
            with mock.patch.object(playground, "build_host_component_js", return_value="js") as build, mock.patch.dict(os.environ, env):
                if not env:
                    os.environ.pop("BI_COMPONENTS_URL", None)
                playground.interface_js.cache_clear()
                self.assertEqual(playground.interface_js(), "js")
                playground.interface_js.cache_clear()
            build.assert_called_once_with(**expected)

    def test_host_component_is_one_inline_module(self):
        js = bundler.build_host_component_js(cache_dir=self.cache, fetch=self.fetch, fetch_bytes=lambda url: b"font")
        self.assertIn("export default function ({ parentElement, data, setStateValue })", js)
        self.assertNotIn("__BUNDLE__", js)
        self.assertNotIn("__HOST_BRIDGE_URL__", js)
        host_bridge = decode(js.split('import { HostBridge, buildSrcdoc } from "', 1)[1].split('"', 1)[0])
        self.assertIn("export class HostBridge", host_bridge)
        self.assertNotRegex(host_bridge, r"""from\s*['"]\.{1,2}/""")
        embedded = json.loads(js.split("const BUNDLE = ", 1)[1].split(";\nconst COALESCING_WINDOW_MS", 1)[0])
        self.assertEqual(embedded, self.bundle())
        # The rules of the integration, as written in the component
        self.assertIn('iframe.setAttribute("sandbox", "allow-scripts")', js)
        self.assertIn("allowTableMode: false", js)
        self.assertIn("COALESCING_WINDOW_MS = 10", js)
        self.assertNotIn("clearTimeout(inst.timer);\n      inst.timer = setTimeout", js)  # the window is never restarted
        for legacy in ("window.Streamlit", "setComponentValue", "setFrameHeight", "declare_component"):
            self.assertNotIn(legacy, js)
        # The interface: dashboard HTML only goes to the sandboxed frame, or is shown as escaped text
        self.assertIn("iframe.srcdoc = buildSrcdoc({ body: dashboard.html", js)
        self.assertIn('slot("code").innerHTML = highlight(dashboard.html.trim())', js)
        self.assertIn("return escapeHtml(source)", js)
        self.assertIn("profile: inst.ui.profile, queries:", js)  # who is looking travels with every batch

    def test_the_streamlit_example_uses_the_same_bundle_and_rules(self):
        template = HERE.parent / "streamlit-basic" / "dashboard_component.js"
        js = bundler.build_host_component_js(cache_dir=self.cache, fetch=self.fetch, fetch_bytes=lambda url: b"font", template=template)
        self.assertNotIn("__BUNDLE__", js)
        self.assertNotIn("__HOST_BRIDGE_URL__", js)
        self.assertIn('iframe.setAttribute("sandbox", "allow-scripts")', js)
        self.assertIn("allowTableMode: false", js)

    def test_fonts_are_embedded_when_they_can_be_fetched(self):
        css = bundler.font_faces(self.cache, lambda url: b"font")
        self.assertEqual(css.count("@font-face"), len(bundler.FONTS))
        self.assertIn(base64.b64encode(b"font").decode(), css)

        def offline(url):
            raise OSError("no network")

        with tempfile.TemporaryDirectory() as empty:
            self.assertEqual(bundler.font_faces(Path(empty), offline), "")  # system fonts are used instead
            js = bundler.build_host_component_js(cache_dir=self.cache, fetch=self.fetch, fetch_bytes=offline)
        self.assertIn("const FONT_FACES = ", js)


class ValidationTest(unittest.TestCase):

    def test_clean_spec(self):
        spec = validate_spec(semantic(
            dimensions=["country"], date_granularity="month", date_range=["2026-01-01", "2026-11-30"], filters={"channel": ["Web", "Store"]},
            period_comparison_method="yoy", sort_by="date", sort_ascending=True, limit=10, params={"exclude_discounts": True},
        ))
        self.assertEqual(spec["metrics"], ["revenue"])
        self.assertEqual(spec["date_range"][0].isoformat(), "2026-01-01")
        self.assertEqual(spec["params"], {"exclude_discounts": True})

    def test_rejections(self):
        bad = [
            None, "select * from orders", [], {"mode": "table", "table": "orders", "metrics": ["sum(revenue)"]},
            semantic(metrics=["salary"]), semantic(metrics=["sum(revenue)"]), semantic(metrics="revenue"), semantic(metrics=[]),
            semantic(dimensions=["customer_email"]), semantic(attributes=["anything"]),
            semantic(filters={"password": "x"}), semantic(filters={"country": {"$ne": None}}), semantic(filters={"country": "x" * 300}),
            semantic(date_range=["2026-01-01"]), semantic(date_range=["2026-01-01", "2026-11-30' or 1=1"]),
            semantic(date_granularity="second"), semantic(period_comparison_method="drop"),
            semantic(sort_by="orders"), semantic(sort_by="date"), semantic(sort_by="revenue; drop table orders"),
            semantic(limit=0), semantic(limit="5"), semantic(limit=10**9), semantic(limit=True),
            semantic(params={"exclude_discounts": "yes"}), semantic(params={"is_admin": True}),
            semantic(row_level_filters={}), semantic(is_admin=True), semantic(sql="select 1"),
        ]
        for spec in bad:
            with self.subTest(spec=spec), self.assertRaises((ValueError, TypeError)):
                validate_spec(spec)

    def test_sort_on_the_time_column_needs_a_granularity(self):
        self.assertEqual(validate_spec(semantic(date_granularity="month", sort_by="date"))["sort_by"], "date")
        self.assertEqual(validate_spec(semantic(dimensions=["country"], sort_by="country"))["sort_by"], "country")

    def test_values_of_a_dimension(self):
        self.assertEqual(validate_spec({"mode": "semantic", "metrics": [], "dimensions": ["channel"]})["metrics"], [])


class RowLevelSecurityTest(unittest.TestCase):
    ALLOWED = {"country": ["France", "Germany", "Spain"]}

    def test_intersection(self):
        self.assertEqual(restrict_filters(None, self.ALLOWED), {"country": ["France", "Germany", "Spain"]})
        self.assertEqual(restrict_filters({"channel": "Web"}, self.ALLOWED), {"channel": "Web", "country": ["France", "Germany", "Spain"]})
        self.assertEqual(restrict_filters({"country": "France"}, self.ALLOWED), {"country": ["France"]})  # a click still narrows
        self.assertEqual(restrict_filters({"country": ["Spain", "Italy"]}, self.ALLOWED), {"country": ["Spain"]})
        self.assertEqual(restrict_filters({"country": "Italy"}, {}), {"country": "Italy"})

    def test_fails_closed(self):
        for empty in ([], None):
            with self.subTest(allowed=empty), self.assertRaisesRegex(PermissionError, "Access denied"):
                restrict_filters(None, {"country": empty})
            with self.subTest(allowed=empty, asked="France"), self.assertRaisesRegex(PermissionError, "Access denied"):
                restrict_filters({"country": "France"}, {"country": empty})
        with self.assertRaisesRegex(PermissionError, "Access denied"):
            restrict_filters({"country": "Italy"}, self.ALLOWED)
        with self.assertRaisesRegex(PermissionError, "Access denied"):
            restrict_filters({"country": ["Italy", "Belgium"]}, self.ALLOWED)


class EngineTest(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        cls.engine = SemanticEngine(ORDERS)

    def test_dataset_and_dictionary(self):
        self.assertEqual(self.engine.connection.execute("select count(*) from orders").fetchone()[0], 3836)
        self.assertEqual(self.engine.dictionary, {
            "metrics": ["revenue", "net_revenue", "orders", "units", "avg_order_value", "discount_rate"],
            "dimensions": ["country", "channel", "category"],
            "attributes": [],
        })

    def test_metrics_and_formats(self):
        result = self.engine.query(semantic(metrics=list(self.engine.dictionary["metrics"])))
        row = result["rows"][0]
        self.assertEqual(row["orders"], 3836)
        self.assertAlmostEqual(row["revenue"], 1121103.01, places=2)
        self.assertAlmostEqual(row["avg_order_value"], row["revenue"] / row["orders"])
        self.assertLess(row["net_revenue"], row["revenue"])
        self.assertTrue(0 < row["discount_rate"] < 0.1)
        self.assertEqual(result["meta"]["formats"], {"revenue": "eur", "net_revenue": "eur", "orders": "int", "units": "int", "avg_order_value": "eur", "discount_rate": "pct"})
        self.assertEqual(result["meta"]["labels"]["avg_order_value"], "Average order value")
        json.dumps(result)  # everything is JSON friendly

    def test_dimensions_filters_sort_and_limit(self):
        rows = self.engine.query(semantic(dimensions=["country"], sort_by="revenue"))["rows"]
        self.assertEqual([row["country"] for row in rows], ["France", "Germany", "Spain", "Italy", "Belgium"])
        rows = self.engine.query(semantic(dimensions=["country"], filters={"country": ["Italy", "Spain"], "channel": "Web"}, sort_by="country", sort_ascending=True, limit=1))["rows"]
        self.assertEqual([row["country"] for row in rows], ["Italy"])
        self.assertEqual(self.engine.query(semantic(filters={"country": "Atlantis"}, dimensions=["country"]))["rows"], [])

    def test_values_are_parameters_never_sql(self):
        hostile = "x'); drop table orders; --"
        self.assertEqual(self.engine.query(semantic(dimensions=["country"], filters={"country": hostile}))["rows"], [])
        self.assertEqual(self.engine.connection.execute("select count(*) from orders").fetchone()[0], 3836)

    def test_time_series(self):
        result = self.engine.query(semantic(date_granularity="month", date_range=["2026-09-01", "2026-11-30"]))
        self.assertEqual([row["date"] for row in result["rows"]], ["2026-09-01", "2026-10-01", "2026-11-01"])
        self.assertEqual(result["meta"]["time_col"], "date")
        for granularity, first in (("day", "2026-09-01"), ("week", "2026-08-31"), ("quarter", "2026-07-01"), ("year", "2026-01-01")):
            rows = self.engine.query(semantic(date_granularity=granularity, date_range=["2026-09-01", "2026-11-30"]))["rows"]
            self.assertEqual(rows[0]["date"], first, granularity)
        latest_first = self.engine.query(semantic(date_granularity="month", sort_by="date"))["rows"]
        self.assertEqual(latest_first[0]["date"], "2026-11-01")

    def test_period_comparisons(self):
        current = self.engine.query(semantic(date_range=["2026-09-01", "2026-11-30"], period_comparison_method="yoy"))
        last_year = self.engine.query(semantic(date_range=["2025-09-01", "2025-11-30"]))["rows"][0]["revenue"]
        row = current["rows"][0]
        self.assertAlmostEqual(row["revenue_prev"], last_year)
        self.assertAlmostEqual(row["revenue_variation"], (row["revenue"] - last_year) / last_year)
        self.assertEqual(current["meta"]["comparisons"], {"revenue": "revenue_prev"})
        # month over month and previous period, aligned on the buckets of the current period
        october = self.engine.query(semantic(date_range=["2026-10-01", "2026-10-31"]))["rows"][0]["revenue"]
        mom = self.engine.query(semantic(date_range=["2026-11-01", "2026-11-30"], period_comparison_method="mom"))["rows"][0]
        self.assertAlmostEqual(mom["revenue_prev"], october)
        previous = self.engine.query(semantic(date_range=["2026-11-11", "2026-11-20"]))["rows"][0]["revenue"]
        prev_period = self.engine.query(semantic(date_range=["2026-11-21", "2026-11-30"], period_comparison_method="prev_period", date_granularity="year"))["rows"][0]
        self.assertAlmostEqual(prev_period["revenue_prev"], previous)
        self.assertEqual(prev_period["date"], "2026-01-01")
        # No data one year before the first months: no comparison value, no division by zero
        early = self.engine.query(semantic(date_range=["2025-06-01", "2025-06-30"], period_comparison_method="yoy"))["rows"][0]
        self.assertIsNone(early["revenue_prev"])
        self.assertIsNone(early["revenue_variation"])

    def test_exclude_discounts_param(self):
        everything = self.engine.query(semantic(metrics=["orders", "discount_rate"]))["rows"][0]
        without = self.engine.query(semantic(metrics=["orders", "discount_rate"], params={"exclude_discounts": True}))["rows"][0]
        self.assertLess(without["orders"], everything["orders"])
        self.assertEqual(without["discount_rate"], 0)

    def test_values_of_a_dimension(self):
        rows = self.engine.query({"mode": "semantic", "metrics": [], "dimensions": ["channel"]})["rows"]
        self.assertEqual(rows, [{"channel": "Marketplace"}, {"channel": "Store"}, {"channel": "Web"}])

    def test_named_queries_stay_on_the_server(self):
        self.assertEqual(list(NAMED_QUERIES), ["category_mix"])
        result = self.engine.query({"named": "category_mix", "filters": {"channel": "Web"}, "date_range": ["2026-01-01", "2026-11-30"], "params": {}})
        self.assertEqual({row["category"] for row in result["rows"]}, {"Glasses", "Sunglasses", "Lenses", "Accessories"})
        self.assertEqual(set(result["rows"][0]), {"category", "revenue", "orders", "avg_order_value"})
        for hostile in ({"named": "users"}, {"named": ["category_mix"]}, {"named": "category_mix", "filters": {"password": "x"}}):
            with self.subTest(payload=hostile), self.assertRaises(ValueError):
                self.engine.query(hostile)
        # The stored definition wins over anything sent next to the name
        overridden = self.engine.query({"named": "category_mix", "metrics": ["units"], "dimensions": ["country"]})
        self.assertEqual(set(overridden["rows"][0]), {"category", "revenue", "orders", "avg_order_value"})

    def test_row_level_security_in_queries(self):
        western_europe = {"country": ["France", "Germany", "Spain"]}
        rows = self.engine.query(semantic(dimensions=["country"]), western_europe)["rows"]
        self.assertEqual({row["country"] for row in rows}, {"France", "Germany", "Spain"})
        clicked = self.engine.query(semantic(dimensions=["country"], filters={"country": "Spain"}), western_europe)["rows"]
        self.assertEqual([row["country"] for row in clicked], ["Spain"])
        values = self.engine.query({"mode": "semantic", "metrics": [], "dimensions": ["country"]}, western_europe)["rows"]
        self.assertEqual(len(values), 3)  # filter controls only list what the user may see
        for filters, allowed in (({"country": "Italy"}, western_europe), (None, {"country": []}), (None, {"country": None})):
            with self.subTest(filters=filters, allowed=allowed), self.assertRaisesRegex(PermissionError, "Access denied"):
                self.engine.query(semantic(filters=filters) if filters else semantic(), allowed)
        with self.assertRaisesRegex(PermissionError, "Access denied"):
            self.engine.query({"named": "category_mix"}, {"country": []})


class ConversationsTest(unittest.TestCase):
    """The recorded conversations are what a model following system_prompt.md would write."""

    NAMES = re.compile(r'\b(measure|measures|by|breakdown-by|dimension|sort-by|option)="([^"]*)"')
    INVENTED = {"profit_margin"}  # the conversation about a measure that does not exist

    def dashboards(self):
        for conversation in CONVERSATIONS:
            for message in conversation["messages"]:
                if "dashboard" in message:
                    yield conversation["id"], message["dashboard"]

    def test_every_conversation_ends_with_a_dashboard(self):
        self.assertEqual(len({conversation["id"] for conversation in CONVERSATIONS}), len(CONVERSATIONS))
        for conversation in CONVERSATIONS:
            with self.subTest(conversation=conversation["id"]):
                self.assertEqual(conversation["messages"][0]["role"], "user")
                self.assertIn("dashboard", conversation["messages"][-1])

    def test_dashboards_only_use_the_dictionary(self):
        known = set(METRICS) | set(DIMENSIONS) | set(PARAMS)
        invented = set()
        for conversation_id, dashboard in self.dashboards():
            used = {name.strip() for _, value in self.NAMES.findall(dashboard["html"]) for name in value.split(",")}
            unknown = used - known
            invented |= unknown
            with self.subTest(conversation=conversation_id, dashboard=dashboard["title"]):
                self.assertLessEqual(unknown, self.INVENTED if conversation_id == "unknown-measure" else set())
        self.assertEqual(invented, self.INVENTED)

    def test_ordinary_dashboards_reference_nothing_outside_the_frame(self):
        for conversation_id, dashboard in self.dashboards():
            if conversation_id != "stress-test":  # that one tries, and is stopped by the sandbox
                with self.subTest(conversation=conversation_id, dashboard=dashboard["title"]):
                    self.assertNotRegex(dashboard["html"], r"https?://|\bfetch\(|\bimport\b")

    def test_dashboards_contain_no_css_only_classes(self):
        for conversation_id, dashboard in self.dashboards():
            with self.subTest(conversation=conversation_id, dashboard=dashboard["title"]):
                self.assertNotRegex(dashboard["html"], r"<style|\bstyle=|\.style\b|cssText")
                self.assertRegex(dashboard["html"], r'class="[^"]*\b(card|stats|tabs|grid)\b')
        css = (HERE / "core" / "dashboard.css").read_text(encoding="utf-8")
        self.assertNotRegex(css, r"url\(|@import|https?://")

    def test_system_prompt_has_the_dictionary_placeholders(self):
        prompt = (HERE / "core" / "system_prompt.md").read_text(encoding="utf-8")
        for expected in ("{{metrics}}", "{{dimensions}}", "<score-card", "<bar-chart", "<data-table", "window.dashboard.query", "Tailwind CSS 4", "daisyUI 5", "Never write CSS"):
            self.assertIn(expected, prompt)


class ServersTest(unittest.TestCase):
    """Two interchangeable servers: same interface, same data, same answers."""

    BATCH = {
        "by_country": {"mode": "semantic", "metrics": ["revenue", "orders"], "dimensions": ["country"]},
        "unknown": {"mode": "semantic", "metrics": ["salary"]},
        "named": {"named": "category_mix"},
    }

    def test_batches_are_answered_for_the_viewer(self):
        answers, figures = playground.answer_batch(self.BATCH, "western_europe")
        self.assertEqual({row["country"] for row in answers["by_country"]["rows"]}, {"France", "Germany", "Spain"})
        self.assertIn("Unknown metrics: salary", answers["unknown"]["error"])
        self.assertEqual(figures["total"], 3)
        for nobody in ("unprovisioned", "not_a_profile", None):  # an unknown viewer sees nothing
            with self.subTest(profile=nobody):
                refused, _ = playground.answer_batch(self.BATCH, nobody)
                self.assertTrue(all("error" in answer for answer in refused.values()), refused)
        with self.assertRaises(ValueError):
            playground.answer_batch({str(index): {} for index in range(playground.MAX_QUERIES_PER_BATCH + 1)}, "global_hq")

    def test_static_data_names_the_server_and_hides_the_rules(self):
        data = playground.static_data(server="X")
        self.assertEqual(data["server"], "X")
        self.assertEqual([profile["id"] for profile in data["profiles"]], list(playground.PROFILES))
        self.assertNotIn("row_level_filters", json.dumps(data))  # what each viewer may see stays on the server

    def test_fastapi_gives_the_same_answers_as_the_core(self):
        try:
            from fastapi.testclient import TestClient
        except ImportError:
            self.skipTest("FastAPI (or httpx) is not installed")
        sys.path.insert(0, str(HERE / "servers" / "fastapi"))
        with mock.patch.object(playground, "interface_js", return_value="export const startHttp = () => {};"):
            import main
            client = TestClient(main.app)
            base = main.BASE
            page = client.get(f"{base}/")
            self.assertEqual(page.status_code, 200)
            version = re.search(r'import \{ startHttp \} from "\./playground\.js\?v=(\w{16})"', page.text)[1]
            self.assertEqual(page.headers["cache-control"], "no-cache")  # the page itself is always checked
            self.assertIn('<meta property="og:image" content="https://unytics.io/bi-components/assets/social.png">', page.text)
            self.assertIn('<meta property="og:title" content="BI Components playground', page.text)
            script = client.get(f"{base}/playground.js?v={version}")
            self.assertEqual(script.headers["content-type"].split(";")[0], "text/javascript")
            self.assertIn("immutable", script.headers["cache-control"])  # kept for good under its fingerprint
            self.assertEqual(client.get(f"{base}/playground.js").headers["cache-control"], "no-cache")
            self.assertEqual(client.get(f"{base}/playground.js?v=0000000000000000").headers["cache-control"], "no-cache")
            etag = client.get(f"{base}/api/config").headers["etag"]
            unchanged = client.get(f"{base}/api/config", headers={"If-None-Match": etag})
            self.assertEqual((unchanged.status_code, unchanged.content), (304, b""))
            self.assertIn(".pg {", client.get(f"{base}/playground.css").text)
            self.assertEqual(client.get(f"{base}/api/config").json(), json.loads(json.dumps(playground.static_data(server="FastAPI"))))
            for profile in ("global_hq", "western_europe", "unprovisioned", "not_a_profile"):
                with self.subTest(profile=profile):
                    response = client.post(f"{base}/api/queries", json={"profile": profile, "queries": self.BATCH})
                    self.assertEqual(response.status_code, 200)
                    expected, _ = playground.answer_batch(self.BATCH, profile)
                    self.assertEqual(response.json()["answers"], json.loads(json.dumps(expected, default=str)))
            too_many = {str(index): {} for index in range(playground.MAX_QUERIES_PER_BATCH + 1)}
            self.assertEqual(client.post(f"{base}/api/queries", json={"profile": "global_hq", "queries": too_many}).status_code, 422)
            self.assertEqual(client.post(f"{base}/api/queries", json={"queries": "select 1"}).status_code, 422)

    def test_the_streamlit_server_uses_the_same_core(self):
        source = (HERE / "servers" / "streamlit" / "app.py").read_text(encoding="utf-8")
        self.assertIn("playground.answer_batch(missing, profile_id)", source)
        self.assertIn('playground.static_data(server="Streamlit")', source)
        self.assertNotIn("duckdb", source)   # no engine, no rule of its own
        fastapi_source = (HERE / "servers" / "fastapi" / "main.py").read_text(encoding="utf-8")
        self.assertIn("playground.answer_batch(batch.queries, batch.profile)", fastapi_source)
        self.assertNotIn("streamlit", fastapi_source.split('"""', 2)[2])


if __name__ == "__main__":
    unittest.main()
