#!/usr/bin/env python3
"""One-off: build Pools practice mode's last-season data (tools/practice_data.py) and save it in tools/api_probe_out.json."""
import glob, json, os, subprocess
r = subprocess.run(["python3", "tools/practice_data.py"], capture_output=True, text=True)
out = {"stdout": r.stdout[-2000:], "stderr": r.stderr[-3000:], "files": {}}
for f in glob.glob("fantasy-kit/data/practice/*.json"):
    out["files"][os.path.basename(f)] = json.load(open(f))
json.dump(out, open("tools/api_probe_out.json", "w"), separators=(",", ":"), ensure_ascii=False)
