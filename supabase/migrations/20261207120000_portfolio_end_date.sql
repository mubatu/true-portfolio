-- A portfolio can end. From its end date on, the analysis counts every
-- holding as sold at that day's close (calculated, never written as
-- trades) and the portfolio is closed. The owner can change or remove the
-- date at any time; removing it reopens the portfolio.
--
-- No trade may be dated after the end date. Rows are written straight from
-- the browser through PostgREST, so both directions are checked here: a
-- trade after the end date, and an end date before an existing trade.
alter table public.portfolios
    add column end_date date,
    add constraint portfolios_end_date_check
        check (end_date between '1990-01-01' and '2100-12-31');

create function public.check_trade_before_portfolio_end()
returns trigger
language plpgsql
set search_path = public
as $$
begin
    if exists (
        select 1 from portfolios p
        where p.id = new.portfolio_id and new.date > p.end_date
    ) then
        raise exception 'trade_after_portfolio_end' using errcode = 'check_violation';
    end if;
    return new;
end;
$$;

create trigger transactions_before_portfolio_end
    before insert or update of date, portfolio_id on public.transactions
    for each row execute function public.check_trade_before_portfolio_end();

create function public.check_portfolio_end_after_trades()
returns trigger
language plpgsql
set search_path = public
as $$
begin
    if new.end_date is not null and exists (
        select 1 from transactions t
        where t.portfolio_id = new.id and t.date > new.end_date
    ) then
        raise exception 'portfolio_end_before_trade' using errcode = 'check_violation';
    end if;
    return new;
end;
$$;

create trigger portfolios_end_after_trades
    before update of end_date on public.portfolios
    for each row execute function public.check_portfolio_end_after_trades();
