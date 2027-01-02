"""CFBD parsing and closing-line grading for the College Football Hub (tools/cfbd_pull.py, tools/cfb_extras.py)."""
import pathlib, sys, unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "tools"))
import cfbd_pull as C  # noqa: E402
import cfb_extras as E  # noqa: E402
import cfb_build as B  # noqa: E402
from datetime import date  # noqa: E402


class Lines(unittest.TestCase):
    def test_home_favorite_becomes_a_positive_home_margin(self):
        rows = [{"id": 401, "lines": [{"provider": "Bovada", "spread": -3, "spreadOpen": -2.5},
                                      {"provider": "DraftKings", "spread": -7.5, "spreadOpen": -6, "overUnder": 51.5, "overUnderOpen": 50}]}]
        got = C.parse_lines(rows)["401"]
        self.assertEqual(got["book"], "DraftKings")
        self.assertEqual(got["close"], 7.5)
        self.assertEqual(got["open"], 6)
        self.assertEqual(got["total"], 51.5)

    def test_games_without_numbers_are_skipped(self):
        self.assertEqual(C.parse_lines([{"id": 1, "lines": [{"provider": "X", "spread": None, "spreadOpen": None}]}]), {})


class Grading(unittest.TestCase):
    def test_against_the_close_and_closing_line_value(self):
        # Hub had the home team by 10; opened 6, closed 8 (moved toward the hub); home won by 9
        ent = {"spread": 10, "open": 6, "close": 8, "final": [30, 21]}
        E.grade_close(ent)
        self.assertEqual(ent["atsClose"], "win")
        self.assertEqual(ent["clv"], 2.0)

    def test_market_moving_away_is_negative_and_a_push_is_a_push(self):
        ent = {"spread": -3, "open": 1, "close": 3, "final": [24, 21]}  # hub liked the road team; market moved to the home team
        E.grade_close(ent)
        self.assertEqual(ent["clv"], -2.0)
        self.assertEqual(ent["atsClose"], "push")


class Teams(unittest.TestCase):
    def test_advanced_and_sp_join_by_espn_id(self):
        ids = {"Georgia": "61"}
        adv = C.parse_advanced([{"team": "Georgia", "offense": {"ppa": 0.31, "successRate": 0.49, "passingPlays": {"ppa": 0.4}}, "defense": {"ppa": 0.05, "havoc": {"total": 0.2}}},
                                {"team": "Unknown", "offense": {}, "defense": {}}], ids)
        self.assertEqual(list(adv), ["61"])
        self.assertEqual(adv["61"]["off"]["epa"], 0.31)
        self.assertEqual(adv["61"]["def"]["havoc"], 0.2)
        sp = C.parse_sp([{"team": "Georgia", "rating": 27.44, "ranking": 1, "offense": {"rating": 40.1, "ranking": 3}, "defense": {"rating": 12.7, "ranking": 2}}], ids)
        self.assertEqual(sp["61"]["rating"], 27.4)
        self.assertEqual(sp["61"]["defRank"], 2)


class PlayoffSlots(unittest.TestCase):
    """ESPN's team schedules can keep a playoff opponent as TBD (id -2) after the bracket fills in; the 2027 quarterfinals
    showed Wake Forest v TBD and Georgia v TBD, and the ratings counted TBD as a team."""

    def game(self, home, away, at="2027-01-02T01:00Z"):
        return {"id": "401874321", "day": "2027-01-01", "at": at, "home": home, "away": away, "neutral": True, "state": "pre"}

    def test_each_schedule_keeps_the_real_team_the_other_one_has(self):
        for first, second in ((self.game("154", "-2"), self.game("-2", "251")), (self.game("-2", "251"), self.game("154", "-2"))):
            games = {}
            B.merge_schedule(games, {"401874321": dict(first)}); B.merge_schedule(games, {"401874321": dict(second)})
            self.assertEqual((games["401874321"]["home"], games["401874321"]["away"]), ("154", "251"))

    def test_the_scoreboard_fills_the_slot_and_moves_the_kickoff(self):
        g = self.game("154", "-2")
        B.apply_board(g, {"home": "154", "away": "251", "at": "2027-01-02T21:00Z"}, {"154", "251"})
        self.assertEqual(g["away"], "251")
        self.assertEqual((g["at"], g["day"]), ("2027-01-02T21:00Z", "2027-01-02"))
        g = self.game("154", "-2")
        B.apply_board(g, {"home": "154", "away": "999", "at": None}, {"154", "251"})
        self.assertEqual((g["away"], g["day"]), ("-2", "2027-01-01"), "a team the hub doesn't know, or no kickoff, changes nothing")

    def test_the_scoreboard_row_carries_the_teams_and_kickoff(self):
        rows = B.parse_board({"events": [{"id": "401874321", "date": "2027-01-02T21:00Z", "competitions": [{"status": {"type": {"state": "pre"}},
                              "competitors": [{"homeAway": "home", "id": "154"}, {"homeAway": "away", "id": "251"}]}]}]})
        self.assertEqual((rows["401874321"]["home"], rows["401874321"]["away"], rows["401874321"]["at"]), ("154", "251", "2027-01-02T21:00Z"))

    def test_a_line_logged_against_tbd_is_dropped(self):
        old = {"games": {"401874320": {"day": "2027-01-01", "home": "57", "away": "-2", "spread": 47.4, "final": [34, 21]},
                         "401874395": {"day": "2027-01-02", "home": "99", "away": "66", "spread": 15.4}}}
        log, _ = E.update_lines(old, {"games": []}, {}, 50.0, date(2027, 1, 2))
        self.assertEqual(list(log["games"]), ["401874395"])


if __name__ == "__main__":
    unittest.main()
