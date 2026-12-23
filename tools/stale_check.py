"""Fails (exit 1) when a published file's browser pull is older than allowed, so a missed pull turns the scheduled
GitHub run red and GitHub emails David, instead of the site quietly keeping old numbers.

Usage: python3 tools/stale_check.py <file.json> <max hours> [--once]   (reads the file's "pulled" stamp, ISO UTC)
--once: fail only in the first day past the limit, then pass with a warning, so a pull that's off for a while (David's
computer away over a vacation) raises one alert, not one a day; the page says how old its numbers are meanwhile.
Used by torvik.yml (--once) and nba-tracking.yml, whose pulls run through David's Chrome (the sites refuse cloud servers)."""
import json
import sys
from datetime import datetime, timezone


def main():
    path, hours, once = sys.argv[1], float(sys.argv[2]), "--once" in sys.argv[3:]
    try:
        pulled = json.load(open(path)).get("pulled") or ""
        when = datetime.strptime(pulled[:16], "%Y-%m-%dT%H:%M").replace(tzinfo=timezone.utc)
    except Exception as e:
        sys.exit(f"{path}: can't read its pull time ({e})")
    age = (datetime.now(timezone.utc) - when).total_seconds() / 3600
    if age > hours and once and age > hours + 24:
        print(f"::warning::{path} was last pulled {pulled} ({age:.0f} hours ago). Already flagged once; the page shows its age.")
        return
    if age > hours:
        sys.exit(f"{path} was last pulled {pulled} ({age:.0f} hours ago, limit {hours:.0f}). The browser pull has missed: "
                 "run it in Chrome (see the script named in the workflow file) or check that the scheduled task can reach Chrome.")
    print(f"{path}: pulled {pulled}, {age:.1f} hours ago (limit {hours:.0f})")


if __name__ == "__main__":
    main()
