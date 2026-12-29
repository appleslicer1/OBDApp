"""Erzeugt src/data/obdb-i4.json und src/data/fixtures-2023.json aus einem Klon
von https://github.com/OBDb/bmw-i4 (CC BY-SA 4.0).

Aufruf: python3 -I scripts/import-obdb.py /pfad/zum/klon
"""
import json
import pathlib
import subprocess
import sys

import yaml

src = pathlib.Path(sys.argv[1])
out = pathlib.Path(__file__).resolve().parent.parent / "src" / "data"
commit = subprocess.check_output(["git", "-C", str(src), "rev-parse", "HEAD"], text=True).strip()
meta = {"source": "https://github.com/OBDb/bmw-i4", "commit": commit, "license": "CC BY-SA 4.0"}

data = json.loads((src / "signalsets/v3/default.json").read_text())
commands = []
for c in data["commands"]:
    assert c["hdr"] == "6F1" and list(c["cmd"]) == ["22"], c
    commands.append({
        "ecu": c["eax"],
        "did": c["cmd"]["22"],
        "confirmed2023": not c.get("dbg", False),
        "signals": [{"id": s["id"], "name": s["name"], "fmt": s["fmt"]} for s in c["signals"]],
    })
(out / "obdb-i4.json").write_text(json.dumps({**meta, "commands": commands}, indent=1) + "\n")

cases = []
for f in sorted((src / "tests/test_cases/2023/commands").glob("*.yaml")):
    d = yaml.safe_load(f.read_text())
    ecu, did = d["command_id"].split(".")[1][1:], d["command_id"].split(".22")[1][:4]
    for t in d["test_cases"]:
        cases.append({"ecu": ecu, "did": did, "response": t["response"].split(), "expected": t["expected_values"]})
(out / "fixtures-2023.json").write_text(json.dumps({**meta, "cases": cases}, indent=1) + "\n")
print(len(commands), "Abfragen,", sum(len(c["signals"]) for c in commands), "Signale,", len(cases), "Testfälle")
