-- One row per new-building application. "-I1" is the initial filing; later
-- suffixes are amendments to the same job. Withdrawn, incomplete and repeat
-- filings are removed in Python, where the rule is unit-tested.
SELECT job_filing_number, bin, borough, house_no, street_name, postcode,
       proposed_dwelling_units, proposed_no_of_stories, filing_status, filing_date
WHERE job_type = 'New Building'
  AND job_filing_number LIKE '%-I1'
  AND filing_date >= '{start}' AND filing_date < '{end}'
ORDER BY filing_date
LIMIT 50000
