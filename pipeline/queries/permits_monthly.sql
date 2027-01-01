-- Building permits by borough and month.
-- "Initial Permit" only: DOB adds a new row each time a permit is renewed, and
-- renewals are more than a third of all rows.
SELECT borough, date_trunc_ym(issued_date) AS month, count(*) AS permits
WHERE filing_reason = 'Initial Permit'
  AND issued_date >= '{start}' AND issued_date < '{end}'
GROUP BY borough, month
ORDER BY month
LIMIT 50000
