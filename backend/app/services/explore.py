"""
Explore: public portfolios as everyone may see them.

The full analysis is computed as for the owner, then reduced to what is
safe to publish: dates, the time-weighted return (unit price), public
market closes for comparison and the current allocation as percentages.
No amount of money, quantity, price paid, transaction, user id or e-mail
ever leaves this module. The reducers below are pure; the loaders read
the DB and reuse ``analyze_portfolio`` (with its once-a-day sync).
"""

import calendar
import math
import threading
import time
from datetime import date

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.db import SessionLocal
from app.services.portfolio_service import analyze_portfolio

# Comparison closes are public market data.
_POINT_FIELDS = ("date", "twr_pct", "benchmark_close", "usd_close", "gold_close")
SPARKLINE_DAYS = 90
# Explore is open to anyone: reuse an analysis for a while instead of
# replaying the ledger on every visit. After this long a visit still gets
# the stored copy at once and the analysis is refreshed in the background,
# so an owner's new trade shows up a little after it.
CACHE_SECONDS = 10 * 60
# A copy older than this (refreshes kept failing) is not served; the
# visitor waits for a fresh analysis instead.
MAX_STALE_SECONDS = 24 * 60 * 60

# portfolio id → (computed at, analysis)
_cache: dict[int, tuple[float, dict]] = {}
_cache_lock = threading.Lock()
# One analysis at a time per portfolio: visitors arriving together wait
# for it instead of each running their own (with its own market-data sync).
_build_locks: dict[int, threading.Lock] = {}
_refreshing: set[int] = set()


# ── Pure reducers ───────────────────────────────────────────────────


def public_points(analysis: dict) -> list[dict]:
    return [{k: p[k] for k in _POINT_FIELDS} for p in analysis["performance_series"]["points"]]


def public_allocation(analysis: dict) -> dict:
    """Open positions and cash as % of the portfolio's current value. A
    closed portfolio shows what it held on its last day, before the
    closing sale turned it all into cash."""
    totals = analysis["totals"]
    total = totals["portfolio_value"] + totals["in_the_safe"]
    if total <= 0:
        return {"positions": [], "cash_pct": 0.0}
    sales = analysis.get("closing", {}).get("sales") or []
    if sales:
        values = {s["ticker"]: s["quantity"] * s["price"] for s in sales}
    else:
        values = {
            p["ticker"]: p["market_value"]
            for p in analysis["positions"]
            if p["quantity"] > 0 and p["market_value"] > 0
        }
    positions = [
        {"ticker": ticker, "weight_pct": round(value / total * 100, 2)}
        for ticker, value in values.items()
        if value > 0
    ]
    positions.sort(key=lambda p: p["weight_pct"], reverse=True)
    cash = max(total - sum(values.values()), 0.0)
    return {"positions": positions, "cash_pct": round(cash / total * 100, 2)}


def shift_months(day: date, months: int) -> date:
    """Same rule as the frontend's ``shiftMonths``: clamp to month end."""
    total = day.year * 12 + day.month - 1 + months
    year, month = divmod(total, 12)
    month += 1
    return date(year, month, min(day.day, calendar.monthrange(year, month)[1]))


def period_return(points: list[dict], months: int) -> float | None:
    """Unit price change over the last ``months``, %, as the frontend's
    returns table computes it; None if the history is shorter."""
    if not points:
        return None
    last = points[-1]
    start = shift_months(date.fromisoformat(last["date"]), -months).isoformat()
    if start < points[0]["date"]:
        return None
    base = next(p for p in reversed(points) if p["date"] <= start)
    return round(((1 + last["twr_pct"] / 100) / (1 + base["twr_pct"] / 100) - 1) * 100, 4)


def _tr_upper(s: str) -> str:
    return s.replace("i", "İ").replace("ı", "I").upper()


def owner_label(full_name: str | None) -> dict:
    """"Batuhan Buber" → "Batuhan B." and "BB"; never the full name."""
    parts = (full_name or "").split()
    if not parts:
        return {"display_name": None, "initials": None}
    first, last = parts[0], parts[-1] if len(parts) > 1 else None
    return {
        "display_name": f"{first} {_tr_upper(last[0])}." if last else first,
        "initials": _tr_upper(first[0] + (last[0] if last else "")),
    }


def summary(row: dict, analysis: dict) -> dict:
    points = public_points(analysis)
    last = points[-1] if points else None
    return {
        "slug": row["slug"],
        "name": row["name"],
        "market": row["market"],
        "is_experimental": row["is_experimental"],
        "owner": owner_label(row["full_name"]),
        "start_date": points[0]["date"] if points else None,
        "end_date": last["date"] if last else None,
        # Ended by its owner: the series stops at the end date.
        "closed": analysis.get("closing", {}).get("closed", False),
        "return_pct": last["twr_pct"] if last else None,
        "return_1m_pct": period_return(points, 1),
        "return_1y_pct": period_return(points, 12),
        "sparkline": [p["twr_pct"] for p in points[-SPARKLINE_DAYS:]],
    }


def detail(row: dict, analysis: dict) -> dict:
    points = public_points(analysis)
    return {
        **{k: v for k, v in summary(row, analysis).items() if k != "sparkline"},
        "points": points,
        "allocation": public_allocation(analysis),
    }


# ── Loaders ─────────────────────────────────────────────────────────

_PUBLIC_SELECT = """
    SELECT p.id, p.slug, p.name, p.market, p.is_experimental, p.end_date, pr.full_name
    FROM portfolios p
    LEFT JOIN profiles pr ON pr.id = p.user_id
    WHERE p.is_public
      AND EXISTS (SELECT 1 FROM transactions t WHERE t.portfolio_id = p.id)
"""


def _cached(portfolio_id: int, end_date: date | None = None) -> tuple[float, dict] | None:
    """``(age in seconds, analysis)`` of the stored copy, if any. A copy made
    before the owner changed the end date does not count: closing or
    reopening a portfolio shows at once."""
    with _cache_lock:
        hit = _cache.get(portfolio_id)
    if hit is None or _end_date_of(hit[1]) != (end_date.isoformat() if end_date else None):
        return None
    return (time.monotonic() - hit[0], hit[1])


def _end_date_of(analysis: dict) -> str | None:
    return analysis.get("closing", {}).get("end_date")


def _build_lock(portfolio_id: int) -> threading.Lock:
    with _cache_lock:
        return _build_locks.setdefault(portfolio_id, threading.Lock())


def _compute(db: Session, portfolio_id: int) -> dict:
    result = analyze_portfolio(db, portfolio_id)
    with _cache_lock:
        _cache[portfolio_id] = (time.monotonic(), result)
    return result


def _analysis(db: Session, portfolio_id: int, end_date: date | None = None) -> dict:
    hit = _cached(portfolio_id, end_date)
    if hit and hit[0] < MAX_STALE_SECONDS:
        if hit[0] >= CACHE_SECONDS:
            _refresh_in_background(portfolio_id, end_date)
        return hit[1]

    with _build_lock(portfolio_id):
        # Someone else may have computed it while this request waited.
        hit = _cached(portfolio_id, end_date)
        if hit and hit[0] < CACHE_SECONDS:
            return hit[1]
        return _compute(db, portfolio_id)


def _refresh_in_background(portfolio_id: int, end_date: date | None = None) -> None:
    with _cache_lock:
        if portfolio_id in _refreshing:
            return
        _refreshing.add(portfolio_id)
    threading.Thread(target=_refresh, args=(portfolio_id, end_date), daemon=True).start()


def _refresh(portfolio_id: int, end_date: date | None = None) -> None:
    """Recompute a stale copy with its own DB session (the request's closes
    when it returns). On failure the old copy stays."""
    try:
        with _build_lock(portfolio_id):
            hit = _cached(portfolio_id, end_date)
            if hit and hit[0] < CACHE_SECONDS:
                return
            db = SessionLocal()
            try:
                _compute(db, portfolio_id)
            finally:
                db.close()
    except Exception as exc:
        print(f"Explore: refreshing portfolio {portfolio_id} failed: {exc!r}")
    finally:
        with _cache_lock:
            _refreshing.discard(portfolio_id)


def _is_finite(item: dict) -> bool:
    """JSON cannot carry NaN or infinity; such a summary would fail the
    whole response."""
    numbers = [item["return_pct"], item["return_1m_pct"], item["return_1y_pct"], *item["sparkline"]]
    return all(n is None or math.isfinite(n) for n in numbers)


def list_public_portfolios(db: Session) -> list[dict]:
    """Public portfolios with a history. One whose analysis fails (bad data,
    a market data error) is left out so it cannot break the list for every
    visitor; if all of them fail, the error is raised."""
    rows = db.execute(text(_PUBLIC_SELECT)).mappings().all()
    items, errors = [], []
    for row in rows:
        try:
            item = summary(dict(row), _analysis(db, row["id"], row["end_date"]))
        except Exception as exc:  # any failure skips this portfolio only
            db.rollback()
            print(f"Explore: analysis of portfolio {row['id']} failed: {exc!r}")
            errors.append(exc)
            continue
        if item["end_date"] is not None and _is_finite(item):
            items.append(item)
    if errors and len(errors) == len(rows):
        raise errors[-1]
    # Best performer first; the order is stable for ties.
    return sorted(items, key=lambda i: i["return_pct"], reverse=True)


def get_public_portfolio(db: Session, slug: str) -> dict | None:
    row = db.execute(text(_PUBLIC_SELECT + " AND p.slug = :slug"), {"slug": slug}).mappings().first()
    if row is None:
        return None
    return detail(dict(row), _analysis(db, row["id"], row["end_date"]))
