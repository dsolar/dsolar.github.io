#!/usr/bin/env python3
"""One-off: run tools/tennis_slam.py for the 2026 US Open (a finished Slam, for the tests) and for the current or next
Slam, and save both in tools/api_probe_out.json."""
import json, os, subprocess
out = {}
for k, slam in (("uso", "uso-2026"), ("now", "")):
    path = f"/tmp/slam-{k}.json"
    r = subprocess.run(["python3", "tools/tennis_slam.py"], env=dict(os.environ, SLAM=slam, OUT=path), capture_output=True, text=True)
    out[k] = {"stdout": r.stdout[-500:], "stderr": r.stderr[-800:], "data": json.load(open(path)) if os.path.exists(path) else None}
json.dump(out, open("tools/api_probe_out.json", "w"), separators=(",", ":"), ensure_ascii=False)
