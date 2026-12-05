"""What the Python port adds to, or does differently from, the JavaScript. Everything else is in test_fixtures.py.

    python3 -m unittest discover python/tests
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from bi_components import QueryError, compile_sql, restrict_filters, validate_spec  # noqa: E402
from bi_components._js import number_text, parse_int, same, text, truthy  # noqa: E402

TABLE = {"mode": "table", "table": "sales", "metrics": ["sum(revenue)"]}


class ValidateSpecTest(unittest.TestCase):

    def test_params_are_kept_when_the_application_validates_them(self):
        def sanitize_params(params):
            if params.get("scope") not in ("all", "like_for_like"):
                raise QueryError("Invalid scope")
            return {"scope": params["scope"]}

        raw = {"mode": "semantic", "metrics": ["revenue"], "params": {"scope": "like_for_like", "debug": True}}
        self.assertNotIn("params", validate_spec(raw))
        self.assertEqual(validate_spec(raw, sanitize_params=sanitize_params)["params"], {"scope": "like_for_like"})
        self.assertEqual(validate_spec({**TABLE, "params": {"scope": "all"}}, sanitize_params=sanitize_params)["params"], {"scope": "all"})
        self.assertEqual(validate_spec({"mode": "named", "name": "top", "params": {"scope": "all"}}, sanitize_params=sanitize_params)["params"], {"scope": "all"})
        with self.assertRaisesRegex(QueryError, "Invalid scope"):
            validate_spec({**raw, "params": {"scope": "everything"}}, sanitize_params=sanitize_params)
        with self.assertRaisesRegex(QueryError, "params must be an object"):
            validate_spec({**raw, "params": ["scope"]}, sanitize_params=sanitize_params)
        self.assertNotIn("params", validate_spec({**raw, "params": {"scope": "all"}}, sanitize_params=lambda params: {}))
        self.assertNotIn("params", validate_spec({"mode": "semantic", "metrics": ["revenue"]}, sanitize_params=sanitize_params))

    def test_a_named_query_keeps_the_selection_sent_with_it_once_checked(self):
        # <source-api> and the Streamlit component send the selection of the page with the name
        sent = {"mode": "named", "name": "top", "filters": {"channel": "Web"}, "date_range": ["2026-01-01", "2026-11-30"], "sql": "select 1"}
        self.assertEqual(validate_spec(sent), {"mode": "named", "name": "top", "filters": {"channel": "Web"}, "date_range": ["2026-01-01", "2026-11-30"]})
        self.assertEqual(validate_spec("top"), {"mode": "named", "name": "top", "filters": None, "date_range": None})
        with self.assertRaisesRegex(QueryError, "Filter values must be primitives"):
            validate_spec({**sent, "filters": {"channel": {"$ne": None}}})
        with self.assertRaisesRegex(QueryError, "date_range must be"):
            validate_spec({**sent, "date_range": ["2026-01-01", "tomorrow"]})

    def test_with_a_state_a_named_query_gets_that_selection_as_in_javascript(self):
        held = {"filters": {"channel": "Web"}, "date_range": ["2026-01-01", "2026-11-30"]}
        spec = validate_spec({"mode": "named", "name": "top", "filters": {"channel": "Store"}}, state=held)
        self.assertEqual(spec, {"mode": "named", "name": "top", "filters": {"channel": "Web"}, "date_range": ["2026-01-01", "2026-11-30"]})
        spec["filters"]["channel"] = "changed"  # a copy: the state of the application does not change
        self.assertEqual(held["filters"], {"channel": "Web"})
        self.assertEqual(validate_spec("top", state={"filters": {}, "dateRange": ["2026-01-01", "2026-01-31"]})["date_range"], ["2026-01-01", "2026-01-31"])

    def test_a_refusal_is_a_value_error(self):
        with self.assertRaises(ValueError):
            validate_spec({"mode": "sql", "sql": "select 1"})
        self.assertEqual(validate_spec({"mode": "semantic", "metrics": ["revenue"], "limit": 5.0})["limit"], 5)  # JSON: 5.0 is 5


class RestrictFiltersTest(unittest.TestCase):

    def test_allowed_values_written_in_python(self):
        self.assertEqual(restrict_filters({"region": "Bretagne"}, {"region": ("Bretagne", "Normandie")}), {"region": "Bretagne"})
        self.assertEqual(restrict_filters({"region": "Bretagne"}, {"region": {"Bretagne", "Normandie"}}), {"region": "Bretagne"})
        self.assertEqual(restrict_filters(None, {"region": ("Bretagne", "Normandie")}), {"region": ["Bretagne", "Normandie"]})
        for nothing in ((), set(), frozenset()):
            with self.subTest(allowed=nothing), self.assertRaisesRegex(QueryError, "Access denied: no access to any region"):
                restrict_filters(None, {"region": nothing})

    def test_the_filters_asked_are_not_changed(self):
        asked = {"region": ["Bretagne", "Corse"]}
        allowed = {"region": ["Bretagne"]}
        self.assertEqual(restrict_filters(asked, allowed), {"region": "Bretagne"})
        self.assertEqual(asked, {"region": ["Bretagne", "Corse"]})
        granted = restrict_filters(None, allowed)
        granted["region"].append("Corse")
        self.assertEqual(allowed, {"region": ["Bretagne"]})  # the rights are not changed either


class CompileSqlTest(unittest.TestCase):

    def test_an_empty_list_of_tables_allows_none(self):
        with self.assertRaisesRegex(QueryError, "Unknown table: sales"):
            compile_sql(TABLE, tables={})
        self.assertIn("from sales", compile_sql(TABLE))  # no list: nothing is checked, the query must be yours

    def test_a_spec_written_by_hand_with_the_wrong_types_is_refused(self):
        # The JavaScript stops on a TypeError, or reads a text as a list of letters
        for wrong, message in (({"metrics": "sum(revenue)"}, "metrics must be a list"), ({"dimensions": 5}, "dimensions must be a list"), ({"filters": ["region"]}, "filters must be an object")):
            with self.subTest(wrong=wrong), self.assertRaisesRegex(QueryError, message):
                compile_sql({**TABLE, **wrong})
        # A table that is not a text: the JavaScript writes String(table). Refused, with or without a list of tables
        for table in (["sales"], {"sales": 1}, 5, True):
            with self.subTest(table=table), self.assertRaisesRegex(QueryError, "Invalid table|Unknown table"):
                compile_sql({**TABLE, "table": table}, date_columns={"sales": "date"})
            with self.subTest(table=table, strict=True), self.assertRaisesRegex(QueryError, "Invalid table|Unknown table"):
                compile_sql({**TABLE, "table": table}, tables={"sales": ["region", "revenue"]})


class JavaScriptValuesTest(unittest.TestCase):
    """The few rules of JavaScript the port relies on to write the same SQL and refuse the same queries."""

    def test_numbers_are_written_as_javascript_writes_them(self):
        for value, expected in (
            (5, "5"), (5.0, "5"), (-3, "-3"), (0.5, "0.5"), (-0.0, "0"), (100.0, "100"), (1e21, "1e+21"), (1e20, "100000000000000000000"),
            (1e-7, "1e-7"), (0.000001, "0.000001"), (1.5e-10, "1.5e-10"), (123456.789, "123456.789"), (1e300, "1e+300"), (0.1 + 0.2, "0.30000000000000004"),
            (float("nan"), "NaN"), (float("inf"), "Infinity"), (float("-inf"), "-Infinity"), (2**70, str(2**70)),
        ):
            self.assertEqual(number_text(value), expected)

    def test_text_truth_and_equality(self):
        self.assertEqual([text(value) for value in (None, True, False, "x", 2.0, ["a", None, 1], {"a": 1})], ["null", "true", "false", "x", "2", "a,,1", "[object Object]"])
        self.assertEqual(text(None, missing=True), "undefined")
        self.assertEqual([truthy(value) for value in (None, False, 0, 0.0, "", float("nan"), [], {}, "0", 1)], [False] * 6 + [True] * 4)
        self.assertEqual([parse_int(value) for value in ("10; drop", " 12abc", "-3", "ten", None, True, 20.9, 1e21)], [10, 12, -3, None, None, None, 20, 1])
        self.assertTrue(same(1, 1.0))
        self.assertTrue(same("a", "a"))
        self.assertFalse(same(1, "1"))
        self.assertFalse(same(True, 1))
        self.assertTrue(same(None, None))


if __name__ == "__main__":
    unittest.main()
