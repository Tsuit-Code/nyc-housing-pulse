-- Initial permits by kind of work, one 12-month window.
SELECT borough, work_type, count(*) AS permits
WHERE filing_reason = 'Initial Permit'
  AND issued_date >= '{start}' AND issued_date < '{end}'
GROUP BY borough, work_type
LIMIT 50000
