-- How many permit rows are renewals? Used to report what the filter removes.
SELECT filing_reason, count(*) AS permits
WHERE issued_date >= '{start}' AND issued_date < '{end}'
GROUP BY filing_reason
