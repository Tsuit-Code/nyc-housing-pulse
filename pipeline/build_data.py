#!/usr/bin/env python3
"""
build_data.py: pull NYC housing data, clean it, and write the files the dashboard reads.

    python3 pipeline/build_data.py

Sources: NYC Open Data (permits, building filings, sales, ZIP outlines) and the
Zillow Observed Rent Index. Standard library only, and no API key needed.

Every comparison uses complete 12-month windows, so a January refresh is as
meaningful as a December one.
"""

from __future__ import annotations

import csv
import io
import json
import statistics
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
QUERIES = Path(__file__).resolve().parent / "queries"

PORTAL = "https://data.cityofnewyork.us/resource"
PERMITS, FILINGS = "rbx6-tga4", "w9ak-ipjd"
SALES_ROLLING, SALES_ANNUAL = "usep-8jbt", "w2pb-icbu"
ZIP_SHAPES = "pri4-ifjk"
ZORI = "https://files.zillowstatic.com/research/public_csvs/zori/{}_zori_uc_sfrcondomfr_sm_month.csv"

CITY = "New York City"
BOROUGHS = ["Manhattan", "Brooklyn", "Queens", "Bronx", "Staten Island"]
COUNTIES = {"New York County": "Manhattan", "Kings County": "Brooklyn", "Queens County": "Queens",
            "Bronx County": "Bronx", "Richmond County": "Staten Island"}
SALES_BOROUGHS = dict(zip("12345", ["Manhattan", "Bronx", "Brooklyn", "Queens", "Staten Island"]))

FIRST_MONTH = "2021-01"
# Buildings-department filings moved to the DOB NOW system in stages during 2021,
# so its counts are only comparable from 2022.
DOB_FIRST_MONTH = "2022-01"
# Never reviewed, or given up on: not homes anyone is currently proposing.
DEAD_STATUSES = {"Filing Withdrawn", "Incomplete"}


# ------------------------------------------------------------------ months

def add_months(month: str, n: int) -> str:
    """add_months('2026-11', 2) -> '2027-01'"""
    y, m = map(int, month.split("-"))
    i = y * 12 + (m - 1) + n
    return f"{i // 12}-{i % 12 + 1:02d}"


def month_range(first: str, last: str) -> list[str]:
    out = []
    while first <= last:
        out.append(first)
        first = add_months(first, 1)
    return out


def last_complete_month(today: date) -> str:
    return add_months(f"{today.year}-{today.month:02d}", -1)


def window(series: dict[str, float], end: str, n: int = 12) -> float:
    """Total of the n months ending with `end`."""
    return sum(series.get(m, 0) for m in month_range(add_months(end, 1 - n), end))


def pct(new: float, old: float) -> float | None:
    return round((new / old - 1) * 100, 1) if old else None


def quarters(series: dict[str, float], last: str) -> list[dict]:
    """Complete calendar quarters only: a part-finished quarter would look like a drop."""
    out, q = [], DOB_FIRST_MONTH
    while add_months(q, 2) <= last:
        out.append({"q": f"{q[:4]} Q{(int(q[5:]) + 2) // 3}", "v": round(window(series, add_months(q, 2), 3))})
        q = add_months(q, 3)
    return out


# ------------------------------------------------------------------ fetching

def get(url: str, tries: int = 4) -> bytes:
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(url, timeout=180) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code not in (429, 500, 502, 503, 504) or attempt == tries - 1:
                raise RuntimeError(f"HTTP {e.code} from {url[:90]}: {e.read()[:200]!r}") from e
        except (urllib.error.URLError, TimeoutError):
            if attempt == tries - 1:
                raise
        time.sleep(3 * (attempt + 1))
    raise AssertionError("unreachable")


def query(dataset: str, name: str, **params) -> list[dict]:
    """Run queries/<name>.sql against one NYC Open Data dataset."""
    text = (QUERIES / f"{name}.sql").read_text()
    sql = " ".join(line for line in text.splitlines() if not line.startswith("--"))
    return json.loads(get(f"{PORTAL}/{dataset}.json?$query=" + urllib.parse.quote(sql.format(**params))))


def zori(level: str) -> list[dict]:
    return list(csv.DictReader(io.StringIO(get(ZORI.format(level)).decode())))


# ------------------------------------------------------------------ cleaning

def borough(name) -> str | None:
    return next((b for b in BOROUGHS if b.upper() == str(name or "").strip().upper()), None)


def by_place(rows: list[dict], value: str) -> dict[str, dict[str, float]]:
    """{place: {month: total}} with the citywide total added."""
    out = {p: defaultdict(float) for p in [CITY, *BOROUGHS]}
    for r in rows:
        b = borough(r.get("borough"))
        if b and r.get("month"):
            out[b][r["month"][:7]] += float(r[value])
            out[CITY][r["month"][:7]] += float(r[value])
    return out


def clean_filings(rows: list[dict]) -> tuple[list[dict], dict]:
    """Drop withdrawn and incomplete filings, then keep only the newest filing per
    building (BIN), so a project that was filed again isn't counted twice."""
    live, dead = [], 0
    for r in rows:
        if r.get("filing_status") in DEAD_STATUSES:
            dead += 1
            continue
        live.append({**r, "units": int(float(r.get("proposed_dwelling_units") or 0)), "month": r["filing_date"][:7]})
    newest: dict[str, dict] = {}
    for r in live:
        key = r.get("bin") or r["job_filing_number"]
        if key not in newest or r["filing_date"] > newest[key]["filing_date"]:
            newest[key] = r
    kept = sorted(newest.values(), key=lambda r: r["filing_date"])
    return kept, {"withdrawn_or_incomplete": dead, "repeat_filings": len(live) - len(kept)}


def one_per_deal(rows: list[dict]) -> list[dict]:
    """When a buyer takes a whole building, the city lists the full price against every
    unit: one $12M deal becomes 69 "sales" at $12M each. Keep one row per deal."""
    deals = {}
    for r in rows:
        deals.setdefault((r["borough"], r.get("block"), r["sale_date"][:10], float(r["sale_price"])), r)
    return list(deals.values())


def rent_series(row: dict) -> dict[str, int]:
    return {k[:7]: round(float(v)) for k, v in row.items()
            if k and k[:2] == "20" and k[:7] >= FIRST_MONTH and v}


def simplify(ring: list, tol: float) -> list:
    """Douglas-Peucker line simplification."""
    if len(ring) < 3:
        return ring
    (x1, y1), (x2, y2) = ring[0], ring[-1]
    dx, dy = x2 - x1, y2 - y1
    norm = (dx * dx + dy * dy) ** 0.5
    far, idx = 0.0, 0
    for i, (x, y) in enumerate(ring[1:-1], 1):
        d = abs(dy * (x - x1) - dx * (y - y1)) / norm if norm else ((x - x1) ** 2 + (y - y1) ** 2) ** 0.5
        if d > far:
            far, idx = d, i
    if far <= tol:
        return [ring[0], ring[-1]]
    return simplify(ring[:idx + 1], tol)[:-1] + simplify(ring[idx:], tol)


def simplify_geometry(geom: dict, tol: float = 0.00025) -> list:
    """MultiPolygon -> list of rings with few points, rounded to about 1 m."""
    rings = []
    for poly in geom["coordinates"]:
        for ring in poly:
            s = simplify([tuple(p[:2]) for p in ring], tol)
            if len(s) >= 4:
                rings.append([[round(x, 5), round(y, 5)] for x, y in s])
    return rings


# ------------------------------------------------------------------ measures

def build_rents() -> tuple[dict, str]:
    rents = {}
    for r in zori("City"):
        if r["RegionName"] == "New York" and r["State"] == "NY":
            rents[CITY] = rent_series(r)
    for r in zori("County"):
        if r["State"] == "NY" and r["RegionName"] in COUNTIES:
            rents[COUNTIES[r["RegionName"]]] = rent_series(r)
    missing = {CITY, *BOROUGHS} - rents.keys()
    if missing:
        raise RuntimeError(f"Zillow file has no rows for {missing}")
    return rents, min(max(s) for s in rents.values())


def build_sales(today: date) -> tuple[dict, dict, str, int]:
    """Monthly medians, 12-month medians (this year, last year), the last usable month,
    and how many repeated rows were removed."""
    start, end = f"{FIRST_MONTH}-01", f"{today.year + 1}-01-01"
    rolling = query(SALES_ROLLING, "sales", start=start, end=end)
    first_rolling = min(r["sale_date"][:7] for r in rolling)
    # The newest month is still being recorded (deeds arrive late), so leave it out.
    last = add_months(max(r["sale_date"][:7] for r in rolling), -1)
    annual = query(SALES_ANNUAL, "sales", start=start, end=f"{first_rolling}-01")
    prices = {p: defaultdict(list) for p in [CITY, *BOROUGHS]}
    rows = annual + rolling
    deals = one_per_deal(rows)
    for r in deals:
        m, b = r["sale_date"][:7], SALES_BOROUGHS.get(str(r["borough"]).strip())
        if b and m <= last:
            prices[b][m].append(float(r["sale_price"]))
            prices[CITY][m].append(float(r["sale_price"]))

    def median12(p, end_month):
        vals = [v for m in month_range(add_months(end_month, -11), end_month) for v in prices[p].get(m, [])]
        return round(statistics.median(vals)) if vals else None

    monthly = {p: {m: round(statistics.median(v)) for m, v in sorted(s.items())} for p, s in prices.items()}
    year = {p: {"now": median12(p, last), "before": median12(p, add_months(last, -12))} for p in prices}
    return monthly, year, last, len(rows) - len(deals)


def size_bands(filings: list[dict], last: str) -> list[dict]:
    """Buildings filed just under and just over 100 homes, by 12-month window."""
    out = []
    for back in range((len(month_range(DOB_FIRST_MONTH, last)) // 12) - 1, -1, -1):
        end = add_months(last, -12 * back)
        rows = [r for r in filings if add_months(end, -11) <= r["month"] <= end]
        out.append({"end": end, "b80_89": sum(80 <= r["units"] <= 89 for r in rows),
                    "b90_99": sum(90 <= r["units"] <= 99 for r in rows),
                    "b100_109": sum(100 <= r["units"] <= 109 for r in rows),
                    "b100_plus": sum(r["units"] >= 100 for r in rows)})
    return out


def build(today: date) -> tuple[dict, dict]:
    last = last_complete_month(today)
    start, end = f"{DOB_FIRST_MONTH}-01", f"{add_months(last, 1)}-01"
    w_now = {"start": f"{add_months(last, -11)}-01", "end": end}
    w_before = {"start": f"{add_months(last, -23)}-01", "end": w_now["start"]}

    # Most of the run is waiting on downloads, so fetch side by side. Four at a
    # time keeps well inside the portal's limits for callers without an API key.
    print("downloading…")
    with ThreadPoolExecutor(max_workers=4) as pool:
        jobs = {
            "sales": pool.submit(build_sales, today),
            "filings": pool.submit(query, FILINGS, "new_building_filings", start=start, end=end),
            "shapes": pool.submit(query, ZIP_SHAPES, "zip_shapes"),
            "rents": pool.submit(build_rents),
            "zip_rents": pool.submit(zori, "Zip"),
            "permits": pool.submit(query, PERMITS, "permits_monthly", start=start, end=end),
            "types_now": pool.submit(query, PERMITS, "permits_by_type", **w_now),
            "types_before": pool.submit(query, PERMITS, "permits_by_type", **w_before),
            "reasons": pool.submit(query, PERMITS, "permit_reasons", **w_now),
            "zip_permits": pool.submit(query, PERMITS, "permits_by_zip", **w_now),
        }
        got = {name: job.result() for name, job in jobs.items()}
    print("calculating…")
    rents, rent_last = got["rents"]
    permits = by_place(got["permits"], "permits")
    types = defaultdict(lambda: defaultdict(lambda: [0, 0]))
    for i, w in enumerate(("types_now", "types_before")):
        for r in got[w]:
            b = borough(r.get("borough"))
            if b and r.get("work_type"):
                for p in (b, CITY):
                    types[p][r["work_type"]][i] += int(r["permits"])
    reasons = {r.get("filing_reason"): int(r["permits"]) for r in got["reasons"]}
    filings, dropped = clean_filings(got["filings"])
    homes = by_place(filings, "units")
    sales, sales_year, sales_last, repeat_sales = got["sales"]

    shapes = got["shapes"]
    area_of, zips, geo = {}, {}, []
    for s in shapes:
        code = s["modzcta"]
        if not s.get("the_geom") or code == "99999":
            continue
        geo.append({"zip": code, "rings": simplify_geometry(s["the_geom"])})
        zips[code] = {"zip": code, "pop": int(float(s.get("pop_est") or 0)), "homes": 0, "permits": 0,
                      "rent": None, "rentChange": None, "boro": None}
        for z in s["label"].replace(" ", "").split(","):
            area_of[z] = code
    for r in got["zip_rents"]:
        code = area_of.get(r["RegionName"])
        # An area can cover several ZIPs; use the rent for the one it is named after.
        if r["State"] == "NY" and code == r["RegionName"]:
            s = rent_series(r)
            zips[code].update(rent=s.get(rent_last), boro=COUNTIES.get(r["CountyName"]))
            if s.get(rent_last):
                zips[code]["rentChange"] = pct(s[rent_last], s.get(add_months(rent_last, -12), 0))
    homes_from = add_months(last, -23)
    votes = defaultdict(lambda: defaultdict(int))
    for r in filings:
        code = area_of.get(str(r.get("postcode") or "")[:5])
        if code:
            votes[code][borough(r["borough"])] += 1
            if r["month"] >= homes_from:
                zips[code]["homes"] += r["units"]
    for r in got["zip_permits"]:
        code = area_of.get(str(r["zip"])[:5])
        if code:
            zips[code]["permits"] += int(r["permits"])
    for code, z in zips.items():
        if not z["boro"] and votes[code]:
            z["boro"] = max(votes[code], key=votes[code].get)

    places = {}
    for p in [CITY, *BOROUGHS]:
        rent, before = rents[p][rent_last], rents[p][add_months(rent_last, -12)]
        pn, pb = window(permits[p], last), window(permits[p], add_months(last, -12))
        hn, hb = window(homes[p], last), window(homes[p], add_months(last, -12))
        top = sorted(types[p].items(), key=lambda kv: -kv[1][0])
        places[p] = {
            "rent": {"now": rent, "before": before, "change": pct(rent, before), "monthly": rents[p]},
            "permits": {"now": int(pn), "before": int(pb), "change": pct(pn, pb),
                        "quarterly": quarters(permits[p], last),
                        "types": [{"type": t, "now": a, "before": b} for t, (a, b) in top[:10]]},
            "homes": {"now": int(hn), "before": int(hb), "change": pct(hn, hb), "quarterly": quarters(homes[p], last)},
            "sales": {**sales_year[p], "change": pct(sales_year[p]["now"], sales_year[p]["before"]),
                      "monthly": sales[p]},
        }

    # The 15 largest in each borough; the citywide 15 are always among them.
    recent = sorted((r for r in filings if r["month"] >= add_months(last, -11)), key=lambda r: -r["units"])
    biggest = sorted((r for b in BOROUGHS for r in [r for r in recent if borough(r["borough"]) == b][:15]),
                     key=lambda r: -r["units"])
    data = {
        "built": today.isoformat(), "through": {"rent": rent_last, "dob": last, "sales": sales_last,
                                                "homesFrom": homes_from},
        "places": places,
        "sizeBands": size_bands(filings, last),
        "projects": [{"address": " ".join(f"{r.get('house_no', '')} {r.get('street_name', '')}".split()).title(),
                      "boro": borough(r["borough"]), "zip": str(r.get("postcode") or "")[:5], "homes": r["units"],
                      "floors": int(float(r.get("proposed_no_of_stories") or 0)),
                      "filed": r["filing_date"][:10], "status": r.get("filing_status")} for r in biggest],
        "zips": sorted(zips.values(), key=lambda z: z["zip"]),
        "cleaning": {**dropped, "repeat_sales": repeat_sales, "permit_rows": sum(reasons.values()),
                     "permit_rows_removed": sum(reasons.values()) - reasons.get("Initial Permit", 0)},
    }
    check(data)
    return data, {"areas": geo}


def check(d: dict) -> None:
    """Stop rather than publish numbers that can't be right."""
    city = d["places"][CITY]
    for key in ("permits", "homes"):
        parts = sum(d["places"][b][key]["now"] for b in BOROUGHS)
        if parts != city[key]["now"]:
            raise RuntimeError(f"{key}: boroughs add to {parts}, city says {city[key]['now']}")
    if not 1000 < city["rent"]["now"] < 15000:
        raise RuntimeError(f"implausible rent {city['rent']['now']}")
    for p, v in d["places"].items():
        for key in ("permits", "homes"):
            if v[key]["now"] <= 0:
                raise RuntimeError(f"{p}: no {key} in the last 12 months")


def main():
    data, geo = build(date.today())
    (ROOT / "data").mkdir(exist_ok=True)
    (ROOT / "data" / "housing.json").write_text(json.dumps(data, separators=(",", ":")))
    (ROOT / "data" / "zip_shapes.json").write_text(json.dumps(geo, separators=(",", ":")))
    for f in ("housing.json", "zip_shapes.json"):
        print(f"data/{f}: {(ROOT / 'data' / f).stat().st_size / 1024:.0f} KB")


if __name__ == "__main__":
    main()
