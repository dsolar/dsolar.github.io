"""The Torvik history fills itself from each day's pull now that Torvik's archive is gone (tools/torvik.py)."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from torvik import day_from_current  # noqa: E402

TEAMS = {"248": [12, 126.7, 93.6, 66.5, 0.95], "356": [3, 130.5, 98.1, 74.5, 0.97]}


class DayFromCurrent(unittest.TestCase):
    def test_midday_pull_fills_the_day_before(self):
        hist = {}
        self.assertEqual(day_from_current(hist, TEAMS, "2026-12-09T17:48Z"), "20261208")
        self.assertEqual(hist["20261208"], {"248": [126.7, 93.6, 66.5], "356": [130.5, 98.1, 74.5]})

    def test_eastern_date_not_utc(self):
        # 12:30am UTC on Dec 10 is still Dec 9 in Boston, so it stands for Dec 8
        self.assertEqual(day_from_current({}, TEAMS, "2026-12-10T00:30Z"), "20261208")

    def test_archive_day_wins(self):
        hist = {"20261208": {"248": [1, 2, 3]}}
        day_from_current(hist, TEAMS, "2026-12-09T17:48Z")
        self.assertEqual(hist["20261208"], {"248": [1, 2, 3]})

    def test_bad_stamp_changes_nothing(self):
        hist = {}
        self.assertIsNone(day_from_current(hist, TEAMS, None))
        self.assertEqual(hist, {})


if __name__ == "__main__":
    unittest.main()
