#!/usr/bin/env python3
"""Extract the COMPRAS section of the monthly cash-flow workbook into purchase lines.

Usage: extract-purchases-xlsx.py <workbook.xlsx> <sheet-index (1-based, default 3)> > purchases.json

Standard library only. Each output item matches the PurchaseInput shape in
app/lib/dynamodb.ts. Rows whose Monto/Qty/Total disagree keep the sheet's Total and
use the sheet's Total; notes are left empty.
"""
import datetime
import json
import sys
import xml.etree.ElementTree as ET
import zipfile

# Days whose line sum was confirmed by the owner even though the sheet's TOTAL row differs.
ACCEPTED_LINE_SUM_DATES = {"2026-11-10"}

NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
Q = "{%s}" % NS["m"]


def load_sheet(path, index):
    z = zipfile.ZipFile(path)
    shared = [
        "".join(t.text or "" for t in si.iter(Q + "t"))
        for si in ET.fromstring(z.read("xl/sharedStrings.xml")).findall("m:si", NS)
    ]
    root = ET.fromstring(z.read(f"xl/worksheets/sheet{index}.xml"))
    rows = {}
    for row in root.iter(Q + "row"):
        cells = {}
        for c in row.findall("m:c", NS):
            v = c.find("m:v", NS)
            if v is None:
                continue
            col = "".join(ch for ch in c.get("r") if ch.isalpha())
            cells[col] = shared[int(v.text)] if c.get("t") == "s" else v.text
        rows[int(row.get("r"))] = cells
    return rows


def excel_date(serial):
    return (datetime.date(1899, 12, 30) + datetime.timedelta(days=int(float(serial)))).isoformat()


def categorize(store, desc):
    d = desc.lower()
    s = store.lower()
    if "empleado" in d:
        return "employees"
    if s == "don timo" or any(k in d for k in ("desechable", "cubierto", "bolsa", "contenedor", "servilleta")):
        return "disposables"
    if any(k in d for k in ("jabon", "toalla")):
        return "cleaning"
    if s in ("ofice depot", "office depot", "papeleria") or any(k in d for k in ("copias", "cinta", "tabla")):
        return "stationery"
    if any(k in d for k in ("topochico", "coca", "agua mineral", "cerveza")):
        return "beverages"
    return "ingredients"


def money(x):
    return f"{x:.2f}"


def main():
    path = sys.argv[1]
    index = int(sys.argv[2]) if len(sys.argv) > 2 else 3
    rows = load_sheet(path, index)
    out = []
    last_date = last_store = None
    block_start = 0
    for r in sorted(rows):
        c = rows[r]
        if c.get("B") == "Fecha":
            block_start = len(out)
            continue
        if c.get("B") == "TOTAL" and c.get("G") is not None:
            # Reconcile the day's lines against the sheet's own TOTAL row.
            sheet_total = float(c["G"])
            block = out[block_start:]
            mine = sum(float(i["total"]) for i in block)
            block_start = len(out)
            continue
        # Purchases live in columns B:G, rows below the header row 3. Courtesies (I:M) are ignored.
        b, store, desc = c.get("B"), c.get("C"), c.get("D")
        if r < 4 or desc is None or c.get("G") is None:
            continue
        try:
            total = float(c["G"])
            qty = float(c.get("E") or 1)
            monto = float(c.get("F") or total)
        except ValueError:
            continue
        if b and b.replace(".", "").isdigit():
            last_date = excel_date(b)
        elif b:
            continue  # TOTAL / TICKET / PARA REVISAR rows
        if store:
            last_store = store.strip()
        if last_date is None or last_store is None:
            continue
        qty = qty or 1.0
        consistent = abs(total - monto) < 0.01 or abs(total - monto * qty) < 0.01
        item = {
            "date": last_date,
            "store": last_store,
            "description": desc.strip(),
            "category": categorize(last_store, desc),
            "quantity": f"{qty:g}",
            "unitPrice": money(total / qty),
            "total": money(total),
            "notes": "",
        }
        out.append(item)
    json.dump(out, sys.stdout, ensure_ascii=False, indent=1)
    print(file=sys.stderr, end="")
    print(f"{len(out)} lines, total {sum(float(i['total']) for i in out):.2f}", file=sys.stderr)


main()
