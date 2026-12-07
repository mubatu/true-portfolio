"""
Import a fund's prices from TEFAS's "Fon Verileri" Excel export (admin only).

Fund prices come from TEFAS's API automatically, but only for the last
five years, and the API is undocumented. Use this for older prices or when
the API is down. Users cannot upload prices: they are shared by every
portfolio holding the fund.

Run from backend/ (uses DATABASE_URL from backend/.env):

    venv/bin/python -m scripts.import_tefas_excel IPB ~/Downloads/TEFASExport_IPB.xlsx

By default only days that have no stored price are added. With
--overwrite, stored prices that differ from the file are replaced too.
Shows what will change and asks before writing (--yes skips the question).
"""

import argparse
import sys
from pathlib import Path

from app.core.markets import get_market_config
from app.db import SessionLocal
from app.services.market_data import load_closes, save_imported_closes
from app.services.tefas import InvalidFundPrices, normalize_fund_code, parse_price_export

EXAMPLES = 5


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("fund_code", help="TEFAS fund code, e.g. IPB")
    parser.add_argument("file", type=Path, help="TEFAS 'Fon Verileri' Excel export (.xlsx)")
    parser.add_argument("--overwrite", action="store_true", help="also replace stored prices that differ")
    parser.add_argument("--yes", action="store_true", help="write without asking")
    args = parser.parse_args()

    try:
        code = normalize_fund_code(args.fund_code)
    except InvalidFundPrices:
        print(f"Not a TEFAS fund code: {args.fund_code} (3 letters or digits, e.g. IPB)", file=sys.stderr)
        return 1
    try:
        prices = parse_price_export(args.file.read_bytes())
    except (InvalidFundPrices, OSError) as exc:
        print(f"Cannot read {args.file}: {exc}", file=sys.stderr)
        return 1

    ticker = code + get_market_config("TEFAS").yfinance_suffix
    days = sorted(prices)
    print(f"{args.file.name}: {len(days)} prices for {ticker}, {days[0]} – {days[-1]}")

    db = SessionLocal()
    try:
        stored = load_closes(db, [ticker], days[0], days[-1]).get(ticker, {})
        new = {d: p for d, p in prices.items() if d not in stored}
        differing = {d: p for d, p in prices.items() if d in stored and stored[d] != p}

        print(f"  new days:       {len(new)}")
        print(f"  already stored: {len(prices) - len(new) - len(differing)} same, {len(differing)} different")
        for d in sorted(differing)[:EXAMPLES]:
            print(f"    {d}: stored {stored[d]}, file {differing[d]}")
        if differing and not args.overwrite:
            print("  different prices are kept (use --overwrite to replace them)")

        to_write = {**new, **differing} if args.overwrite else new
        if not to_write:
            print("Nothing to write.")
            return 0
        if not args.yes and input(f"Write {len(to_write)} prices? [y/N] ").strip().lower() != "y":
            print("Cancelled.")
            return 1

        save_imported_closes(db, ticker, to_write)
        print(f"Wrote {len(to_write)} prices for {ticker}.")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
