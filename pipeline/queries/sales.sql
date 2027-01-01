-- Individual property sales. Transfers at $10,000 or less are mostly family
-- transfers and corrections, not market sales. Medians are calculated in
-- Python because one 12-month window spans two city files.
SELECT borough, block, sale_date, sale_price
WHERE sale_price > 10000
  AND sale_date >= '{start}' AND sale_date < '{end}'
ORDER BY sale_date, borough, sale_price
LIMIT 500000
