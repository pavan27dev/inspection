"""Builds the checklist seed file from the scoring workbook.

Usage:
    python3 extract_checklist.py "Home Inspection Scoring Algorithm - 5 Star Rating.xlsx" checklist-v1.json

Reads the nine space sheets, groups the ones that hold the same questions into one
template each, and writes every question with its severity, defect category and
defect levels exactly as typed in the workbook. Nothing is reworded and no score is
calculated here: scoring lives in apps/api/src/modules/scoring/scoring.ts.

Requires openpyxl (pip install openpyxl).
"""
import hashlib
import json
import sys

import openpyxl

SRC, DST = sys.argv[1], sys.argv[2]

# Template key, display name, and the sheets that carry it. The first sheet is the one read.
TEMPLATES = [
    ("BEDROOM", "Bedroom", ["Bedroom1", "Bedroom2", "Bedroom3"]),
    ("BATHROOM", "Bathroom", ["Bathroom1", "Bathroom2"]),
    ("KITCHEN", "Kitchen", ["Kitchen"]),
    ("COMMON_AREA", "Common area", ["Common Area(Living)", "Common Area(Utility)"]),
    ("EXTERNAL", "External", ["External(Utility)"]),
]
# The nine spaces the workbook rates, in its order. A new inspection starts with these.
DEFAULT_SPACES = [
    ("Bedroom 1", "BEDROOM"), ("Bedroom 2", "BEDROOM"), ("Bedroom 3", "BEDROOM"),
    ("Bathroom 1", "BATHROOM"), ("Bathroom 2", "BATHROOM"), ("Kitchen", "KITCHEN"),
    ("Common Area (Living)", "COMMON_AREA"), ("Common Area (Utility)", "COMMON_AREA"),
    ("External (Utility)", "EXTERNAL"),
]
SEVERITIES = {"Significant": "SIGNIFICANT", "Moderate": "MODERATE", "Aesthetic": "AESTHETIC"}
COL = {"no": 1, "parameter": 2, "text": 3, "severity": 4, "category": 5}
LEVEL_COLS = range(11, 15)  # K to N: Slight, Noticeable, Widespread, Severe


def clean(value):
    return None if value is None or str(value).strip() == "" else " ".join(str(value).split())


def questions_of(ws):
    out = []
    for r in range(2, ws.max_row + 1):
        number, text = ws.cell(r, COL["no"]).value, clean(ws.cell(r, COL["text"]).value)
        if not isinstance(number, (int, float)) or not text:
            continue
        severity = clean(ws.cell(r, COL["severity"]).value)
        if severity not in SEVERITIES:
            raise SystemExit(f"{ws.title} row {r}: unknown severity {severity!r}")
        raw = [ws.cell(r, c).value for c in LEVEL_COLS]
        levels = [level for level in (clean(value) for value in raw) if level]
        if not levels:
            raise SystemExit(f"{ws.title} row {r}: no defect levels")
        # The workbook divides by COUNTA of the level cells, which also counts a cell that
        # holds only a space. The count is kept as the workbook has it, so scores agree.
        level_count = sum(1 for value in raw if value not in (None, ""))
        out.append({
            "no": int(number),
            "row": r,
            "parameter": clean(ws.cell(r, COL["parameter"]).value),
            "category": clean(ws.cell(r, COL["category"]).value),
            "text": text,
            "severity": SEVERITIES[severity],
            "levels": levels,
            "levelCount": level_count,
        })
    return out


wb = openpyxl.load_workbook(SRC, data_only=False)
guide = wb["Rating Guide"]
weights = {SEVERITIES[guide.cell(r, 1).value]: float(guide.cell(r, 2).value)
           for r in range(1, guide.max_row + 1) if guide.cell(r, 1).value in SEVERITIES}
scale = float(guide["B2"].value)

templates, notes = [], []
for key, name, sheets in TEMPLATES:
    first = questions_of(wb[sheets[0]])
    for other in sheets[1:]:
        rows = questions_of(wb[other])
        if len(rows) != len(first):
            raise SystemExit(f"{other} has {len(rows)} questions, {sheets[0]} has {len(first)}")
        for a, b in zip(first, rows):
            same_scoring = (a["severity"], a["levelCount"], len(a["levels"])) == (b["severity"], b["levelCount"], len(b["levels"]))
            if not same_scoring:
                raise SystemExit(f"{other} question {b['no']} scores differently from {sheets[0]}")
            if (a["text"], a["levels"], a["category"]) != (b["text"], b["levels"], b["category"]):
                notes.append(f"{other} question {b['no']} is worded differently from {sheets[0]}; the {sheets[0]} wording is used.")
    for q in first:
        if q["levelCount"] != len(q["levels"]):
            notes.append(f"{name} question {q['no']} ({q['text'][:60]}): the workbook counts {q['levelCount']} defect levels "
                         f"but only {len(q['levels'])} has text, because an unused level cell holds a space. "
                         f"Scores follow the workbook's count.")
    templates.append({"key": key, "name": name, "sourceSheet": sheets[0], "sheets": sheets,
                      "questions": [{k: v for k, v in q.items() if k != "row"} for q in first]})

with open(SRC, "rb") as handle:
    sha256 = hashlib.sha256(handle.read()).hexdigest()

json.dump({
    "versionNo": 1,
    "name": "Home Inspection Scoring Algorithm - 5 Star Rating",
    "source": {"sha256": sha256, "sheets": [s for _, _, group in TEMPLATES for s in group]},
    "rules": {"weights": weights, "maximumStars": scale, "defaultSpaces": [{"name": n, "templateKey": k} for n, k in DEFAULT_SPACES]},
    "notes": notes,
    "templates": templates,
}, open(DST, "w"), ensure_ascii=False, separators=(",", ":"))
print("templates:", {t["key"]: len(t["questions"]) for t in templates}, "| weights:", weights, "| stars:", scale, "| wording notes:", len(notes))
