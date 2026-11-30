"""When FanGraphs refuses the MLB hub's pulls, MLB's own feed keeps signings and rosters current."""
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "tools"))
import mlb_hub_build as B
import mlb_hub_pull as P

TEAM_ABBR = {121: "NYM", 112: "CHC", 147: "NYY", 109: "ARI"}


def sfa(pid, name, team, desc, day="2026-11-25"):
    return {"id": 1, "person": {"id": pid, "fullName": name}, "toTeam": {"id": team}, "date": day,
            "typeCode": "SFA", "typeDesc": "Signed as Free Agent", "description": desc}


class Signings(unittest.TestCase):
    def test_only_free_agent_signings_count_and_minor_league_deals_say_so(self):
        trans = [
            sfa(669373, "Tarik Skubal", 121, "New York Mets signed free agent LHP Tarik Skubal."),
            sfa(663584, "Hayden Senger", 121, "New York Mets signed free agent C Hayden Senger to a minor league contract."),
            {"person": {"id": 670912}, "toTeam": {"id": 109}, "typeCode": "TR", "date": "2026-11-20",
             "description": "Arizona Diamondbacks traded LHP Luke Dotson to Boston Red Sox for RHP Johan Oviedo."},
            sfa(1, "Somebody", 999, "A team we don't know signed free agent RHP Somebody."),
        ]
        got = {r["id"]: r for r in P.signings_of(trans, TEAM_ABBR)}
        self.assertEqual(set(got), {669373, 663584})
        self.assertEqual(got[669373], {"id": 669373, "n": "Tarik Skubal", "to": "NYM", "date": "2026-11-25", "milb": 0})
        self.assertEqual(got[663584]["milb"], 1)

    def test_a_players_latest_signing_wins(self):
        trans = [sfa(5, "A Player", 147, "New York Yankees signed free agent RHP A Player.", "2026-11-28"),
                 sfa(5, "A Player", 121, "New York Mets signed free agent RHP A Player.", "2026-11-10")]
        self.assertEqual(P.signings_of(trans, TEAM_ABBR)[0]["to"], "NYY")


class Pull(unittest.TestCase):
    def test_pull_writes_dated_rosters_and_the_winters_signings(self):
        import json
        import tempfile
        from unittest import mock
        teams = [{"id": 100 + i, "abbreviation": v[0]} for i, v in enumerate(P.TEAMS.values())]
        teams[14]["abbreviation"] = "AZ"  # MLB's own code for Arizona
        asked = []

        def fake(path):
            asked.append(path)
            if path.startswith("teams?"):
                return {"teams": teams}
            if "/roster?" in path:
                return {"roster": [{"person": {"id": int(path.split("/")[1])}}]}
            return {"transactions": [sfa(669373, "Tarik Skubal", 100 + 24, "New York Mets signed free agent LHP Tarik Skubal.")]}
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(P, "mlb_get", fake), \
                mock.patch.object(P, "OUT", tmp), mock.patch.object(P.time, "sleep", lambda s: None):
            P.pull_mlb()
            with open(f"{tmp}/mlb.json") as f:
                out = json.load(f)
        self.assertEqual(len(out["rosters"]), 30)
        self.assertEqual(out["rosters"]["ARI"], [114])
        self.assertTrue(all("date=" in p for p in asked if "/roster?" in p), "rosters are asked for as of today")
        self.assertTrue(any(p.startswith("transactions?") for p in asked))
        self.assertEqual(out["signings"][0]["to"], "NYM")
        self.assertEqual(out["season"], P.season())


class OfficialSignings(unittest.TestCase):
    def setUp(self):
        self.rows = [
            {"fg": "22267", "id": 669373, "n": "Tarik Skubal"},
            {"fg": "sa3063811", "n": "Teruaki Sato"},  # signed from Japan: no MLB id in the class yet
            {"fg": "19354", "id": 670042, "n": "Luke Raley"},
            {"fg": "18568", "id": 650333, "n": "Luis Arraez", "to": "NYY", "yrs": 3, "tot": 45000000},
        ]
        self.mlb = {"season": 2027, "signings": [
            {"id": 669373, "n": "Tarik Skubal", "to": "NYM", "milb": 0},
            {"id": 831664, "n": "Teruaki Satō", "to": "CHC", "milb": 0},
            {"id": 670042, "n": "Luke Raley", "to": "TEX", "milb": 1},
            {"id": 650333, "n": "Luis Arraez", "to": "MIA", "milb": 0},
            {"id": 845258, "n": "Kleiwer Rodriguez", "to": "CIN", "milb": 1},  # not in the class
        ]}

    def test_class_players_match_by_id_or_by_name_and_take_the_team(self):
        deals = {d["fg"]: d for d in B.official_signings(self.rows, self.mlb, 2027)}
        self.assertEqual(set(deals), {"22267", "sa3063811", "19354", "18568"})
        self.assertEqual(deals["sa3063811"]["id"], 831664)
        self.assertEqual(deals["19354"]["ctype"], "MiLB")
        self.assertNotIn("tot", deals["22267"])

    def test_another_seasons_feed_is_ignored(self):
        self.assertEqual(B.official_signings(self.rows, dict(self.mlb, season=2026), 2027), [])

    def test_they_only_fill_gaps_after_payroll_and_reported_terms(self):
        rows = [dict(r) for r in self.rows]
        reports = {"2027": [{"fg": "22267", "id": 669373, "n": "Tarik Skubal", "to": "NYM", "yrs": 9,
                             "tot": 450000000, "ctype": "Free Agent"}]}
        B.reconcile_signings(rows, None, reports, 2027, B.official_signings(rows, self.mlb, 2027))
        by = {r["fg"]: r for r in rows}
        self.assertEqual((by["22267"]["to"], by["22267"]["yrs"], by["22267"]["aav"]), ("NYM", 9, 50000000))
        self.assertEqual((by["sa3063811"]["to"], by["sa3063811"]["id"]), ("CHC", 831664))
        self.assertNotIn("aav", by["sa3063811"])  # terms pending
        self.assertEqual(by["19354"]["ctype"], "MiLB")
        self.assertEqual(by["18568"]["to"], "NYY", "a team already on the row is kept")


class Rosters(unittest.TestCase):
    def players(self):
        return [{"id": 1, "n": "Traded Hitter", "t": "NYY", "g": "sl", "pos": "RF", "role": "3", "p": 0},
                {"id": 2, "n": "Claimed Reliever", "t": "TB", "g": "bp", "role": "MID", "p": 1, "sp": 0},
                {"id": 3, "n": "Stays Put", "t": "CHC", "g": "sp", "p": 1, "sp": 1},
                {"id": 4, "n": "Free Agent", "t": "DET", "g": "sp", "p": 1, "sp": 1},
                {"id": "fg77", "n": "No MLB Id", "t": "SEA", "g": "min", "p": 0}]

    MLB = {"pulled": "2026-11-29", "rosters": {"BOS": [1], "SEA": [2], "CHC": [3], "NYM": [4]}}

    def test_moves_follow_mlb_only_when_the_depth_charts_were_missed(self):
        self.assertEqual(B.follow_mlb_rosters(self.players(), self.MLB, set(), []), [])
        ps = self.players()
        moved = B.follow_mlb_rosters(ps, self.MLB, {4}, ["rosters", "proj"])
        self.assertEqual([p["id"] for p in moved], [1, 2])
        hitter, reliever = ps[0], ps[1]
        self.assertEqual((hitter["t"], hitter["g"], hitter["sig"], hitter["mv"]), ("BOS", "bn", 1, 1))
        self.assertNotIn("role", hitter)
        self.assertEqual((reliever["t"], reliever["g"]), ("SEA", "bp"))
        self.assertIn("Mariners", reliever["acq"])
        self.assertEqual(ps[3]["t"], "DET", "free agents are left to the signings")
        self.assertEqual(ps[2]["t"], "CHC")


if __name__ == "__main__":
    unittest.main()
