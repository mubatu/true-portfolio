"""A portfolio's end date: everything still held is sold at that day's
close (calculated only), and the analysis stops there."""

from datetime import date, timedelta
from decimal import Decimal as D

from app.services.analysis import build_analysis
from app.services.ledger import LedgerTransaction
from app.services.portfolio_service import closing_sales_at

MON, TUE, WED, THU, FRI, SAT = (date(2025, 3, 3) + timedelta(days=n) for n in range(6))
OPEN = [MON, TUE, WED, THU, FRI]


def trade(day, op, ticker, qty, price, rate="0"):
    return LedgerTransaction(day, ticker, op, D(qty), D(price), D(rate))


def test_everything_held_is_sold_at_the_end_date_close():
    trades = [
        trade(MON, "buy", "AAA.IS", "10", "100", "0.0002"),
        trade(MON, "buy", "BBB.IS", "5", "50"),
        trade(TUE, "sell", "BBB.IS", "5", "60"),
    ]
    closes = {"AAA.IS": {MON: D(100), WED: D(130), THU: D(150)}}

    sales = closing_sales_at(trades, closes, OPEN, WED)

    # Only the holding left; at its close on the end date, with its own rate.
    assert sales == [trade(WED, "sell", "AAA.IS", "10", "130", "0.0002")]


def test_end_on_a_closed_market_day_sells_at_the_last_close_before_it():
    trades = [trade(MON, "buy", "AAA.IS", "10", "100")]
    closes = {"AAA.IS": {MON: D(100), FRI: D(120)}}

    [sale] = closing_sales_at(trades, closes, OPEN, SAT)

    assert (sale.date, sale.price) == (FRI, D(120))


def test_holding_without_a_close_is_sold_at_its_cost():
    trades = [trade(MON, "buy", "AAA.IS", "4", "25"), trade(TUE, "buy", "AAA.IS", "4", "35")]

    [sale] = closing_sales_at(trades, {}, OPEN, WED)

    assert sale.price == D(30)


def test_nothing_held_needs_no_sale():
    trades = [trade(MON, "buy", "AAA.IS", "10", "100"), trade(TUE, "sell", "AAA.IS", "10", "110")]
    assert closing_sales_at(trades, {}, OPEN, WED) == []
    assert closing_sales_at([], {}, OPEN, WED) == []


def test_trades_after_the_end_are_not_sold():
    trades = [trade(MON, "buy", "AAA.IS", "10", "100"), trade(THU, "buy", "BBB.IS", "1", "1")]
    sales = closing_sales_at(trades, {"AAA.IS": {MON: D(100)}}, OPEN, TUE)
    assert [s.ticker for s in sales] == ["AAA.IS"]


def test_closed_portfolio_ends_in_cash_at_the_end_date():
    trades = [trade(MON, "buy", "AAA.IS", "10", "100")]
    closes = {"AAA.IS": {MON: D(100), TUE: D(110), WED: D(130), THU: D(150)}}
    sales = closing_sales_at(trades, closes, OPEN, WED)

    result = build_analysis(trades + sales, closes, [], [MON, TUE, WED], as_of=WED)

    totals = result["totals"]
    assert totals["portfolio_value"] == 0
    assert totals["in_the_safe"] == 1300.0
    assert totals["realized_pl"] == 300.0
    [position] = result["positions"]
    assert position["quantity"] == 0
    assert position["closed_on"] == WED.isoformat()

    points = result["performance_series"]["points"]
    assert [p["date"] for p in points] == [MON.isoformat(), TUE.isoformat(), WED.isoformat()]
    # The sale itself does not move the unit price: same value, now in cash.
    assert points[-1]["twr_pct"] == 30.0
    assert points[-1]["market_value"] == 0
    assert points[-1]["cash"] == 1300.0
