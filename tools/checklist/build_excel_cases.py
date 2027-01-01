"""Builds the test cases that hold the scoring code to the workbook's own arithmetic.

Step 1 (variant):  python3 build_excel_cases.py variant  workbook.xlsx variant.xlsx
    Writes a copy of the workbook in which the answers cycle through every option:
    Satisfactory, each defect level, Others, Not Applicable and blank.
Step 2:            soffice --headless --convert-to xlsx --outdir recalculated variant.xlsx
    LibreOffice (or Excel: open, save) recalculates every formula.
Step 3 (cases):    python3 build_excel_cases.py cases recalculated/variant.xlsx excel-cases.json
    Records, for every question row, the answer given and the Score and Max Score the
    spreadsheet calculated, plus each sheet's totals and star rating.

apps/api/src/modules/scoring/scoring.spec.ts replays these cases through the scoring code.
"""
import json
import sys

import openpyxl

SHEETS = {"Bedroom1": "BEDROOM", "Bedroom2": "BEDROOM", "Bedroom3": "BEDROOM", "Bathroom1": "BATHROOM",
          "Bathroom2": "BATHROOM", "Kitchen": "KITCHEN", "Common Area(Living)": "COMMON_AREA",
          "Common Area(Utility)": "COMMON_AREA", "External(Utility)": "EXTERNAL"}


def question_rows(ws):
    return [r for r in range(2, ws.max_row + 1) if isinstance(ws.cell(r, 1).value, (int, float)) and ws.cell(r, 3).value]


def levels_of(ws, r):
    # Only levels with text can be chosen; a cell holding just a space is not an option.
    return [str(ws.cell(r, c).value) for c in range(11, 15) if str(ws.cell(r, c).value or "").strip() != ""]


def variant(src, dst):
    wb = openpyxl.load_workbook(src)
    k = 0
    for name in SHEETS:
        ws = wb[name]
        for r in question_rows(ws):
            options = ["Satisfactory"] + levels_of(ws, r) + ["Others", "Not Applicable", None]
            ws.cell(r, 6).value = options[k % len(options)]
            k += 1
    wb.save(dst)


def cases(src, dst):
    wb = openpyxl.load_workbook(src, data_only=True)
    number = lambda v: None if v in (None, "") else round(float(v), 10)
    sheets = []
    for name, key in SHEETS.items():
        ws = wb[name]
        answers, scores, maxima = [], [], []
        for r in question_rows(ws):
            given, levels = ws.cell(r, 6).value, levels_of(ws, r)
            code = ("" if given in (None, "") else "S" if given == "Satisfactory" else "O" if given == "Others"
                    else "N" if given == "Not Applicable" else str(levels.index(str(given)) + 1))
            answers.append(code)
            scores.append(number(ws.cell(r, 7).value))
            maxima.append(number(ws.cell(r, 8).value))
        # The totals block sits under the questions: "Total" then "Star Rating" in column G.
        total_row = next(r for r in range(2, ws.max_row + 1) if ws.cell(r, 7).value == "Total")
        star_row = next(r for r in range(2, ws.max_row + 1) if ws.cell(r, 7).value == "Star Rating")
        sheets.append({"sheet": name, "templateKey": key, "answers": answers, "scores": scores, "maxScores": maxima,
                       "sheetMax": number(ws.cell(total_row, 8).value), "sheetActual": number(ws.cell(total_row, 9).value),
                       "sheetRating": number(ws.cell(star_row, 8).value)})
    json.dump({"sheets": sheets}, open(dst, "w"), separators=(",", ":"))
    print({s["sheet"]: (len(s["answers"]), s["sheetRating"]) for s in sheets})


{"variant": variant, "cases": cases}[sys.argv[1]](sys.argv[2], sys.argv[3])
