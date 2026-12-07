-- Sane values for transactions. Rows are written straight from the browser
-- through PostgREST, so the table is the only place that can enforce them.
-- A NaN, infinite or year-0001 value made the analysis fail, and one such
-- public portfolio took down the whole Explore list.
--
-- In Postgres 'NaN' compares greater than every number, so the upper bounds
-- also keep NaN and 'Infinity' out. Bounds are far beyond real trades
-- (adjusted values can grow with later splits).
alter table public.transactions
    add constraint transactions_operation_check
        check (operation in ('buy', 'sell', 'rights_sale')),
    add constraint transactions_ticker_check
        check (ticker ~ '^[A-Z0-9]+\.[A-Z]+$'),
    add constraint transactions_quantity_check
        check (quantity > 0 and quantity < 1e12),
    add constraint transactions_price_check
        check (price >= 0 and price < 1e9),
    add constraint transactions_adjusted_quantity_check
        check (adjusted_quantity > 0 and adjusted_quantity < 1e15),
    add constraint transactions_adjusted_price_check
        check (adjusted_price >= 0 and adjusted_price < 1e12),
    add constraint transactions_date_check
        check (date between '1990-01-01' and '2100-12-31');
