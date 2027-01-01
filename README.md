# NYC Housing Pulse

A dashboard of New York City rents, building permits, proposed homes and sale prices, by borough and ZIP code. It is built from public city records and Zillow's rent index.

![Dashboard overview](docs/overview.jpg)

## What the data shows

Figures as of January 1, 2027.

1. **Developers are stopping just short of 100 homes.** Proposals for buildings with 90 to 99 homes went from 5 in 2023 to 158 in 2026. Only 3 buildings with 100 to 109 homes were proposed in 2026. The likely reason is the [485-x tax break](https://www.nyc.gov/site/hpd/services-and-information/tax-incentives-485-x.page), passed in April 2024, which sets minimum construction wages on projects with 100 or more homes.
2. **More homes are being proposed, and rents are still rising.** About 49,900 homes were proposed in 2026, up 20% from 2025. Typical asking rent reached $3,909 in November, up 5.8% in a year. Proposals take years to become homes, so this isn't evidence that building fails to slow rents.
3. **The growth is uneven.** Proposed homes more than doubled in Manhattan (up 115%) and fell 11.5% in Queens. The Bronx had the smallest rent increase, 2.8%.

| Trends | ZIP code map |
|---|---|
| ![Rent, homes and permit trends](docs/trends.jpg) | ![ZIP code map and table](docs/zip-map.jpg) |

## Problems in the raw data

Most of the work was finding records that look right but give wrong answers.

| Problem | Effect | Fix |
|---|---|---|
| The city adds a new row each time a permit is renewed | 38% of the past year's permit rows weren't new permits | Count initial permits only |
| When one buyer takes a whole building, the full price is listed against every unit | One $12M deal appeared as 69 sales of $12M, pushing July 2026's median to $1,065,000 | Count each deal once; the median becomes $925,000 |
| Withdrawn and incomplete applications stay in the file | 361 buildings nobody is currently proposing | Remove them, and count a building filed twice once |
| The newest month of sales is still being recorded | It always looks like a drop | Hold it back |
| A calendar-year comparison is nearly empty every January | Misleading headlines | Compare full 12-month periods |

## How it works

```
pipeline/queries/*.sql   the questions asked of NYC Open Data (SoQL, its SQL dialect)
pipeline/build_data.py   downloads, cleans and checks the data, then writes data/*.json
tests/                   tests for the rules that decide the published numbers
index.html, assets/      the dashboard: plain JavaScript and SVG, no libraries
```

The build stops if the boroughs don't add up to the city total or a number is implausible, so a bad download can't replace good data.

## Run it

Needs Python 3.9 or newer. There is nothing to install and no API key.

```bash
python3 -m http.server
```

Then open http://localhost:8000. To refresh the data (about 10 seconds):

```bash
python3 pipeline/build_data.py
```

To run the tests:

```bash
python3 -m unittest discover tests
```

## Limits

- Proposed homes are plans. Many are still under review, and some will never be built. Recent filings have had less time to be withdrawn.
- Rent is Zillow's smoothed asking rent for new leases, not what existing or rent-stabilized tenants pay.
- Median sale prices cover all property types, so they also move when the mix of sales changes.
- Permit and filing counts start in 2022, because the city changed filing systems during 2021.

Sources: [DOB permits](https://data.cityofnewyork.us/d/rbx6-tga4), [DOB job filings](https://data.cityofnewyork.us/d/w9ak-ipjd), [rolling sales](https://data.cityofnewyork.us/d/usep-8jbt), [annual sales](https://data.cityofnewyork.us/d/w2pb-icbu), [ZIP code areas](https://data.cityofnewyork.us/d/pri4-ifjk), [Zillow Observed Rent Index](https://www.zillow.com/research/data/). Not affiliated with the City of New York or Zillow.
