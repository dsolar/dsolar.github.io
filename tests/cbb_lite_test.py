"""players.json writes shared fields once (tools/cbb_lite.py); reading it back must give every player his fields again."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from cbb_lite import HEAD, slim, unslim  # noqa: E402

UP = "2026-12-09T11:00:00+00:00"
PLAYERS = [
    {"id": "1", "name": "A", "updated": UP, "source": "ESPN team roster statistics", "statsSource": "ESPN season stats",
     "head": HEAD.format(id="1"), "stats": {"pts": 12.34567, "gp": 10},
     "url": "https://www.espn.com/mens-college-basketball/player/stats/_/id/1/a-b"},
    {"id": "2", "name": "B", "updated": "2026-11-18T22:33:29+00:00", "source": "ESPN season stats (missing from ESPN's roster)",
     "stats": {"fgPct": 58.44155550003052}},
]


class SlimRoundTrip(unittest.TestCase):
    def test_fields_come_back(self):
        back = {p["id"]: p for p in unslim(slim([dict(p) for p in PLAYERS], UP))["players"]}
        a, b = back["1"], back["2"]
        self.assertEqual((a["updated"], a["source"], a["statsSource"], a["head"]), (UP, PLAYERS[0]["source"], "ESPN season stats", HEAD.format(id="1")))
        self.assertEqual(b["updated"], PLAYERS[1]["updated"])
        self.assertEqual(b["source"], PLAYERS[1]["source"])
        self.assertNotIn("statsSource", b)              # had none: the default must not fill one in
        self.assertNotIn("head", b)                     # had no photo
        self.assertEqual(a["stats"], {"pts": 12.3, "gp": 10})
        self.assertEqual(b["stats"]["fgPct"], 58.4)
        self.assertEqual(a["url"], PLAYERS[0]["url"])
        self.assertNotIn("url", b)                      # had none

    def test_shared_fields_written_once(self):
        p = slim([dict(PLAYERS[0])], UP)["players"][0]
        for k in ("updated", "source", "statsSource", "head", "url"):
            self.assertNotIn(k, p)


if __name__ == "__main__":
    unittest.main()
