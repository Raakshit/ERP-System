"""Excel upload parser for PO production sheets.

Expected columns (case-insensitive, flexible):
PO number | collection name | product code | product name | size | finish | po qty
"""
import io
from typing import List
import openpyxl


COLUMN_ALIASES = {
    "po_number": ["po number", "po no", "po", "po#", "po_number", "purchase order"],
    "collection": ["collection name", "collection", "collection_name"],
    "product_code": ["product code", "sku code", "code", "product_code", "sku"],
    "product_name": ["product name", "sku name", "name", "product_name", "description"],
    "size": ["size"],
    "finish": ["finish", "finishing"],
    "qty": ["po qty", "qty", "quantity", "po_qty", "order qty", "order_qty"],
}


def _normalize_header(s: str) -> str:
    return (s or "").strip().lower().replace("\n", " ")


def _map_headers(headers: List[str]) -> dict:
    """Returns {logical_key: column_index}."""
    mapping = {}
    norm = [_normalize_header(h) for h in headers]
    for key, aliases in COLUMN_ALIASES.items():
        for i, h in enumerate(norm):
            if h in aliases or any(a == h for a in aliases):
                mapping[key] = i
                break
    return mapping


def parse_po_excel(file_bytes: bytes) -> List[dict]:
    """Parse Excel file. Returns list of rows as dicts.
    Each row: po_number, collection, product_code, product_name, size, finish, qty
    """
    wb = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=True)
    ws = wb.active
    rows_iter = ws.iter_rows(values_only=True)
    headers = next(rows_iter, None)
    if not headers:
        return []

    mapping = _map_headers([str(h) if h is not None else "" for h in headers])
    required = ["po_number", "product_code", "product_name", "qty"]
    missing = [r for r in required if r not in mapping]
    if missing:
        raise ValueError(f"Missing required columns: {missing}. Expected: PO Number, Product Code, Product Name, PO Qty")

    out = []
    for row in rows_iter:
        if row is None or all(c is None for c in row):
            continue
        def get(k):
            idx = mapping.get(k)
            if idx is None or idx >= len(row):
                return ""
            v = row[idx]
            return "" if v is None else v

        try:
            qty = float(get("qty") or 0)
        except (TypeError, ValueError):
            qty = 0.0
        if qty <= 0:
            continue
        po_number = str(get("po_number")).strip()
        product_code = str(get("product_code")).strip()
        if not po_number or not product_code:
            continue
        out.append({
            "po_number": po_number,
            "collection": str(get("collection")).strip(),
            "product_code": product_code,
            "product_name": str(get("product_name")).strip(),
            "size": str(get("size")).strip(),
            "finish": str(get("finish")).strip(),
            "qty": qty,
        })
    return out


def build_sample_template() -> bytes:
    """Generate a sample Excel template with headers + 2 example rows."""
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "PO Production Sheet"
    headers = ["PO Number", "Collection Name", "Product Code", "Product Name", "Size", "Finish", "PO Qty"]
    ws.append(headers)
    ws.append(["PO-2025-001", "Heritage", "HER-DH-101", "Heritage Door Handle", '6"', "Antique Brass", 120])
    ws.append(["PO-2025-001", "Heritage", "HER-CP-204", "Heritage Cabinet Pull", '4"', "Antique Brass", 240])
    # widths
    for i, w in enumerate([16, 18, 16, 26, 10, 18, 10], start=1):
        ws.column_dimensions[chr(64 + i)].width = w
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.read()
