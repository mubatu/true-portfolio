from datetime import date, timedelta

import pytest

from app.services import explore
from app.services.explore import (
    detail,
    list_public_portfolios,
    owner_label,
    period_return,
    public_allocation,
    shift_months,
    summary,
)

ROW = {
    "id": 9,
    "slug": "abc123",
    "name": "Buber Fon",
    "market": "BIST",
    "is_experimental": False,
    "end_date": None,
    "full_name": "Batuhan Buber",
}

# Keys that carry money, quantities or identity anywhere in the analysis.
PRIVATE_KEYS = {
    "market_value", "cash", "invested", "total_value", "realized_pl", "unrealized_pl",
    "dividend_income", "total_pl", "pl_pct", "quantity", "avg_cost", "price", "cost_basis",
    "total_invested", "portfolio_value", "in_the_safe", "commission_paid", "receipts",
    "user_id", "email", "full_name", "id", "portfolio_id", "dividends", "totals",
}


def point(day: date, twr: float) -> dict:
    return {
        "date": day.isoformat(),
        "market_value": 9000.0,
        "cash": 1000.0,
        "invested": 8000.0,
        "total_value": 10000.0,
        "realized_pl": 500.0,
        "unrealized_pl": 1500.0,
        "dividend_income": 0.0,
        "total_pl": 2000.0,
        "pl_pct": 25.0,
        "twr_pct": twr,
        "benchmark_close": 9000.0,
        "usd_close": 41.0,
        "gold_close": 5000.0,
    }


def position(ticker: str, quantity: float, value: float) -> dict:
    return {"ticker": ticker, "quantity": quantity, "market_value": value, "avg_cost": 10.0, "total_pl": 5.0}


def analysis(points: list[dict]) -> dict:
    return {
        "portfolio_id": 9,
        "performance_series": {"points": points},
        "positions": [position("AAA.IS", 100, 6000), position("BBB.IS", 50, 3000), position("CCC.IS", 0, 0)],
        "totals": {"portfolio_value": 9000.0, "in_the_safe": 1000.0, "total_invested": 8000.0},
        "dividends": {"receipts": [{"net_amount": 12.0}]},
    }


def walk_keys(value):
    if isinstance(value, dict):
        for k, v in value.items():
            yield k
            yield from walk_keys(v)
    elif isinstance(value, list):
        for v in value:
            yield from walk_keys(v)


def test_public_output_has_no_amounts_or_identity():
    days = [date(2025, 1, 1) + timedelta(days=n) for n in range(400)]
    a = analysis([point(d, n / 10) for n, d in enumerate(days)])
    for output in (summary(ROW, a), detail(ROW, a)):
        leaked = set(walk_keys(output)) & PRIVATE_KEYS
        assert not leaked, leaked
        assert "Buber" not in str(output["owner"])


def test_allocation_is_percentages_of_value_with_cash():
    alloc = public_allocation(analysis([]))
    assert alloc == {
        "positions": [{"ticker": "AAA.IS", "weight_pct": 60.0}, {"ticker": "BBB.IS", "weight_pct": 30.0}],
        "cash_pct": 10.0,
    }


def test_owner_label_shortens_the_name():
    assert owner_label("Batuhan Buber") == {"display_name": "Batuhan B.", "initials": "BB"}
    assert owner_label("ilker Mehmet ışık") == {"display_name": "ilker I.", "initials": "İI"}
    assert owner_label("Cher") == {"display_name": "Cher", "initials": "C"}
    assert owner_label("  ") == {"display_name": None, "initials": None}
    assert owner_label(None) == {"display_name": None, "initials": None}


def test_shift_months_clamps_to_month_end():
    assert shift_months(date(2026, 3, 31), -1) == date(2026, 2, 28)
    assert shift_months(date(2026, 1, 15), -12) == date(2025, 1, 15)


def test_period_return_uses_the_close_on_or_before_the_start():
    pts = [
        {"date": "2026-01-30", "twr_pct": 0.0},
        {"date": "2026-02-27", "twr_pct": 10.0},  # last close before 2026-02-28
        {"date": "2026-03-31", "twr_pct": 21.0},
    ]
    assert period_return(pts, 1) == 10.0  # 1.21 / 1.10
    assert period_return(pts, 12) is None  # history is shorter than a year
    assert period_return([], 1) is None


class FakeDB:
    """Returns ``rows`` for the public-portfolio query; counts rollbacks."""

    def __init__(self, rows: list[dict]):
        self.rows = rows
        self.rollbacks = 0

    def execute(self, *_args, **_kwargs):
        return self

    def mappings(self):
        return self

    def all(self):
        return self.rows

    def rollback(self):
        self.rollbacks += 1


def public_rows(*ids: int) -> list[dict]:
    return [{**ROW, "id": i, "slug": f"s{i}", "name": f"P{i}"} for i in ids]


def fake_analyses(monkeypatch, by_id: dict):
    """Serve ``by_id[id]`` as the analysis; an exception value is raised."""
    def fake(_db, portfolio_id, _end_date=None):
        result = by_id[portfolio_id]
        if isinstance(result, Exception):
            raise result
        return result
    monkeypatch.setattr(explore, "_analysis", fake)


def history(last_twr: float) -> dict:
    days = [date(2026, 1, 1) + timedelta(days=n) for n in range(3)]
    return analysis([point(d, t) for d, t in zip(days, [0.0, 1.0, last_twr])])


def test_list_skips_a_portfolio_whose_analysis_fails(monkeypatch):
    fake_analyses(monkeypatch, {1: history(5.0), 2: ArithmeticError("NaN quantity"), 3: history(9.0)})
    db = FakeDB(public_rows(1, 2, 3))
    items = list_public_portfolios(db)
    assert [i["slug"] for i in items] == ["s3", "s1"]
    assert db.rollbacks == 1


def test_list_skips_non_finite_returns(monkeypatch):
    fake_analyses(monkeypatch, {1: history(5.0), 2: history(float("inf")), 3: history(float("nan"))})
    assert [i["slug"] for i in list_public_portfolios(FakeDB(public_rows(1, 2, 3)))] == ["s1"]


def test_list_raises_when_every_analysis_fails(monkeypatch):
    fake_analyses(monkeypatch, {1: RuntimeError("db down"), 2: RuntimeError("db down")})
    with pytest.raises(RuntimeError, match="db down"):
        list_public_portfolios(FakeDB(public_rows(1, 2)))


def test_empty_list_is_not_an_error():
    assert list_public_portfolios(FakeDB([])) == []


# ── Cache: one analysis at a time, stale copies refreshed in the background ──


@pytest.fixture
def cache_env(monkeypatch):
    """Empty cache, a settable clock and a fake analysis that counts calls."""
    import threading

    monkeypatch.setattr(explore, "_cache", {})
    monkeypatch.setattr(explore, "_build_locks", {})
    monkeypatch.setattr(explore, "_refreshing", set())
    env = {"now": 1000.0, "calls": 0, "result": {"v": 1}, "gate": None, "fail": False,
           "threads": [], "sessions_closed": 0}
    monkeypatch.setattr(explore.time, "monotonic", lambda: env["now"])

    def fake_analyze(_db, _pid):
        env["calls"] += 1
        if env["gate"] is not None:
            env["gate"].wait(2)
        if env["fail"]:
            raise RuntimeError("sync failed")
        return dict(env["result"])

    class FakeSession:
        def close(self):
            env["sessions_closed"] += 1

    real_thread = threading.Thread

    def recording_thread(*args, **kwargs):
        thread = real_thread(*args, **kwargs)
        env["threads"].append(thread)
        return thread

    monkeypatch.setattr(explore, "analyze_portfolio", fake_analyze)
    monkeypatch.setattr(explore, "SessionLocal", FakeSession)
    monkeypatch.setattr(explore.threading, "Thread", recording_thread)
    return env


def finish_refreshes(env):
    for thread in env["threads"]:
        thread.join(2)


def test_fresh_copy_is_reused(cache_env):
    assert explore._analysis(None, 1) == {"v": 1}
    cache_env["now"] += explore.CACHE_SECONDS - 1
    assert explore._analysis(None, 1) == {"v": 1}
    assert cache_env["calls"] == 1


def test_visitors_arriving_together_share_one_analysis(cache_env):
    import threading

    cache_env["gate"] = threading.Event()
    results = []
    visitors = [threading.Thread(target=lambda: results.append(explore._analysis(None, 1))) for _ in range(5)]
    for v in visitors:
        v.start()
    cache_env["gate"].set()
    for v in visitors:
        v.join(2)
    assert results == [{"v": 1}] * 5
    assert cache_env["calls"] == 1


def test_stale_copy_is_served_and_refreshed_in_background(cache_env):
    explore._analysis(None, 1)
    cache_env["now"] += explore.CACHE_SECONDS + 1
    cache_env["result"] = {"v": 2}

    assert explore._analysis(None, 1) == {"v": 1}  # no waiting
    finish_refreshes(cache_env)
    assert explore._analysis(None, 1) == {"v": 2}
    assert cache_env["calls"] == 2
    assert cache_env["sessions_closed"] == 1


def test_failed_refresh_keeps_the_old_copy(cache_env):
    explore._analysis(None, 1)
    cache_env["now"] += explore.CACHE_SECONDS + 1
    cache_env["fail"] = True

    assert explore._analysis(None, 1) == {"v": 1}
    finish_refreshes(cache_env)
    assert explore._refreshing == set()  # the next visit may try again
    assert explore._analysis(None, 1) == {"v": 1}
    finish_refreshes(cache_env)
    assert cache_env["calls"] == 3


def test_very_old_copy_is_not_served(cache_env):
    explore._analysis(None, 1)
    cache_env["now"] += explore.MAX_STALE_SECONDS
    cache_env["result"] = {"v": 2}
    assert explore._analysis(None, 1) == {"v": 2}
    assert cache_env["threads"] == []


def test_changing_the_end_date_skips_the_stored_copy(cache_env):
    explore._analysis(None, 1)
    cache_env["result"] = {"v": 2, "closing": {"end_date": "2025-06-30", "closed": True}}

    # Closing (or reopening) the portfolio shows at once, not after the cache time.
    assert explore._analysis(None, 1, date(2025, 6, 30))["v"] == 2
    assert explore._analysis(None, 1, date(2025, 6, 30))["v"] == 2
    assert cache_env["calls"] == 2


def test_summary_says_whether_the_portfolio_is_closed():
    points = [point(date(2025, 1, 2), 0.0), point(date(2025, 1, 3), 5.0)]
    assert summary(ROW, analysis(points))["closed"] is False
    closed = {**analysis(points), "closing": {"end_date": "2025-01-03", "closed": True, "sales": []}}
    assert summary(ROW, closed)["closed"] is True
    assert summary(ROW, closed)["end_date"] == "2025-01-03"


def test_closed_portfolio_shows_what_it_held_on_its_last_day():
    closed = {
        "totals": {"portfolio_value": 0.0, "in_the_safe": 1000.0},
        "positions": [position("AAA.IS", 0, 0.0)],
        "closing": {"closed": True, "sales": [{"ticker": "AAA.IS", "quantity": 6, "price": 100.0}]},
    }
    assert public_allocation(closed) == {
        "positions": [{"ticker": "AAA.IS", "weight_pct": 60.0}],
        "cash_pct": 40.0,
    }

