"""Rules that decide the published numbers. Run: python3 -m unittest discover tests"""
import sys
import unittest
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "pipeline"))
import build_data as b


def filing(job, units, filed, status="Approved", bin_="1", boro="Queens"):
    return {"job_filing_number": job, "bin": bin_, "borough": boro, "filing_date": f"{filed}T00:00:00.000",
            "filing_status": status, "proposed_dwelling_units": str(units)}


class Months(unittest.TestCase):
    def test_add_months_crosses_years(self):
        self.assertEqual(b.add_months("2026-11", 2), "2027-01")
        self.assertEqual(b.add_months("2026-01", -1), "2025-12")
        self.assertEqual(b.add_months("2026-12", -12), "2025-12")

    def test_last_complete_month_on_new_years_day(self):
        self.assertEqual(b.last_complete_month(date(2027, 1, 1)), "2026-12")

    def test_window_is_exactly_twelve_months(self):
        series = {m: 1 for m in b.month_range("2020-01", "2026-12")}
        self.assertEqual(b.window(series, "2026-12"), 12)

    def test_part_finished_quarter_is_left_out(self):
        series = {m: 1 for m in b.month_range("2022-01", "2022-08")}
        self.assertEqual([q["q"] for q in b.quarters(series, "2022-08")], ["2022 Q1", "2022 Q2"])

    def test_change_from_zero_is_unknown_not_infinite(self):
        self.assertIsNone(b.pct(5, 0))
        self.assertEqual(b.pct(110, 100), 10.0)


class Filings(unittest.TestCase):
    def test_withdrawn_and_incomplete_are_dropped(self):
        kept, dropped = b.clean_filings([filing("a", 50, "2026-01-01", "Filing Withdrawn", "1"),
                                         filing("b", 60, "2026-01-01", "Incomplete", "2"),
                                         filing("c", 70, "2026-01-01", "Objections", "3")])
        self.assertEqual([r["units"] for r in kept], [70])
        self.assertEqual(dropped["withdrawn_or_incomplete"], 2)

    def test_same_building_filed_twice_counts_once_using_the_newest(self):
        kept, dropped = b.clean_filings([filing("new", 90, "2026-02-01"), filing("old", 40, "2025-02-01")])
        self.assertEqual([(r["units"], r["month"]) for r in kept], [(90, "2026-02")])
        self.assertEqual(dropped["repeat_filings"], 1)

    def test_missing_building_number_never_merges_filings(self):
        kept, _ = b.clean_filings([filing("a", 1, "2026-01-01", bin_=None), filing("b", 2, "2026-01-01", bin_=None)])
        self.assertEqual(len(kept), 2)

    def test_size_bands_edges(self):
        rows, _ = b.clean_filings([filing(str(u), u, "2026-06-01", bin_=str(u)) for u in (89, 90, 99, 100, 109, 110)])
        last = b.size_bands(rows, "2026-12")[-1]
        self.assertEqual((last["b80_89"], last["b90_99"], last["b100_109"], last["b100_plus"]), (1, 2, 2, 3))


class Sales(unittest.TestCase):
    def test_whole_building_deal_counts_once(self):
        deal = {"borough": "4", "block": "5040", "sale_date": "2026-07-31T00:00:00.000", "sale_price": "11992650"}
        other = {**deal, "sale_price": "800000"}
        next_day = {**deal, "sale_date": "2026-08-01T00:00:00.000"}
        self.assertEqual(len(b.one_per_deal([deal] * 69 + [other, next_day])), 3)


class Places(unittest.TestCase):
    def test_boroughs_add_up_to_city_whatever_the_spelling(self):
        out = b.by_place([{"borough": "BROOKLYN", "month": "2026-01-01", "permits": "3"},
                          {"borough": "Queens", "month": "2026-01-01", "permits": "4"},
                          {"borough": "Yonkers", "month": "2026-01-01", "permits": "9"}], "permits")
        self.assertEqual(out[b.CITY]["2026-01"], 7)

    def test_check_rejects_totals_that_do_not_add_up(self):
        place = {"rent": {"now": 3000}, "permits": {"now": 1}, "homes": {"now": 1}}
        with self.assertRaises(RuntimeError):
            b.check({"places": {p: place for p in [b.CITY, *b.BOROUGHS]}})


class Shapes(unittest.TestCase):
    def test_simplify_keeps_corners_and_drops_points_on_the_line(self):
        square = [(0, 0), (0.5, 0), (1, 0), (1, 1), (0, 1), (0, 0)]
        self.assertEqual(b.simplify(square, 0.01), [(0, 0), (1, 0), (1, 1), (0, 1), (0, 0)])


if __name__ == "__main__":
    unittest.main()
