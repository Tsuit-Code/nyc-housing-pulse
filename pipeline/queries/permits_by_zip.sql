-- Initial permits by ZIP code, one 12-month window.
SELECT zip_code AS zip, count(*) AS permits
WHERE filing_reason = 'Initial Permit'
  AND issued_date >= '{start}' AND issued_date < '{end}'
  AND zip_code IS NOT NULL
GROUP BY zip
LIMIT 50000
