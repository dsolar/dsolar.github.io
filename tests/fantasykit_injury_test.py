"""Draft Lab's injury timelines: when a hurt NBA player is expected back, from ESPN's return date or the note."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools"))
from fantasykit_data import injury_back  # noqa: E402


def back(note, day="2026-12-28", ret=None):
    return injury_back(["Out", note, day] + ([ret] if ret else []))[1]


class InjuryBack(unittest.TestCase):
    def test_espn_return_date_wins(self):
        self.assertEqual(back("re-evaluated in two weeks", ret="2027-01-20"), "2027-01-20")
        self.assertEqual(back("torn ACL", day="2026-09-21", ret="2027-07-01"), "season")

    def test_timelines_use_the_longer_end(self):
        self.assertEqual(back("will be re-evaluated in approximately two weeks"), "2027-01-11")
        self.assertEqual(back("he'll be re-evaluated in 7-10 days"), "2027-01-07")
        self.assertEqual(back("out three to four weeks"), "2027-01-25")
        self.assertEqual(back("re-evaluated in approximately four months"), "2027-04-27")

    def test_season_and_named_points(self):
        self.assertEqual(back("is expected to miss the 2026-27 season"), "season")
        self.assertEqual(back("sidelined until at least the All-Star break"), "2027-02-19")
        self.assertEqual(back("out until at least mid-January"), "2027-01-15")

    def test_a_single_game_is_not_a_timeline(self):
        self.assertIsNone(back("has been ruled out for Wednesday's game against Houston"))
        self.assertIsNone(back("missed the last two games"))
        self.assertIsNone(back("out indefinitely"))


if __name__ == "__main__":
    unittest.main()
