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


# ============================================================
# SKU MASTER EXCEL UPLOAD
# Format: one row per BOM line. Multiple rows with the same SKU Code = multiple components.
# Columns: SKU Code | SKU Name | Collection | Size | Finish | Component Code | Qty per SKU
# ============================================================
SKU_COLUMN_ALIASES = {
    "sku_code": ["sku code", "code", "sku", "product code", "sku_code"],
    "sku_name": ["sku name", "name", "product name", "sku_name"],
    "collection": ["collection name", "collection"],
    "size": ["size"],
    "finish": ["finish", "finishing"],
    "production_category": ["production category", "prod category", "production_category", "prod_category"],
    "product_type": ["product type", "type", "product_type"],
    "component_code": ["component code", "component", "comp code", "comp_code", "component_code"],
    "qty_per_sku": ["qty per sku", "qty/sku", "qty_per_sku", "qty per unit", "quantity per sku", "component qty", "qty"],
}


def _map_sku_headers(headers: List[str]) -> dict:
    mapping = {}
    norm = [_normalize_header(h) for h in headers]
    for key, aliases in SKU_COLUMN_ALIASES.items():
        for i, h in enumerate(norm):
            if h in aliases:
                mapping[key] = i
                break
    return mapping


def parse_sku_excel(file_bytes: bytes) -> dict:
    """Parse SKU master Excel. Returns dict[sku_code] = {sku fields + bom list}."""
    wb = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=True)
    ws = wb.active
    rows_iter = ws.iter_rows(values_only=True)
    headers = next(rows_iter, None)
    if not headers:
        return {}

    mapping = _map_sku_headers([str(h) if h is not None else "" for h in headers])
    required = ["sku_code", "sku_name", "component_code", "qty_per_sku"]
    missing = [r for r in required if r not in mapping]
    if missing:
        raise ValueError(
            f"Missing required columns: {missing}. "
            "Expected: SKU Code, SKU Name, Collection, Size, Finish, Component Code, Qty per SKU"
        )

    grouped: dict = {}
    for row in rows_iter:
        if row is None or all(c is None for c in row):
            continue

        def get(k):
            idx = mapping.get(k)
            if idx is None or idx >= len(row):
                return ""
            v = row[idx]
            return "" if v is None else v

        sku_code = str(get("sku_code")).strip()
        comp_code = str(get("component_code")).strip()
        if not sku_code or not comp_code:
            continue
        try:
            qty = float(get("qty_per_sku") or 0)
        except (TypeError, ValueError):
            qty = 0.0
        if qty <= 0:
            continue

        if sku_code not in grouped:
            grouped[sku_code] = {
                "code": sku_code,
                "name": str(get("sku_name")).strip(),
                "collection": str(get("collection")).strip(),
                "size": str(get("size")).strip(),
                "finish": str(get("finish")).strip(),
                "production_category": str(get("production_category")).strip(),
                "product_type": str(get("product_type")).strip(),
                "bom_rows": [],
            }
        grouped[sku_code]["bom_rows"].append({
            "component_code": comp_code,
            "qty_per_sku": qty,
        })
    return grouped


def build_sku_sample_template() -> bytes:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "SKU Master"
    headers = ["SKU Code", "SKU Name", "Collection", "Size", "Finish", "Production Category", "Product Type", "Component Code", "Qty per SKU"]
    ws.append(headers)
    sample_rows = [
        ["HER-DH-101", "Heritage Door Handle", "Heritage", '6"', "Antique Brass", "Cast Brass", "Door Handle", "CMP-PLT-DH", 1],
        ["HER-DH-101", "Heritage Door Handle", "Heritage", '6"', "Antique Brass", "Cast Brass", "Door Handle", "CMP-LVR-CP", 2],
        ["HER-DH-101", "Heritage Door Handle", "Heritage", '6"', "Antique Brass", "Cast Brass", "Door Handle", "CMP-BLT-M12", 4],
        ["HER-DH-101", "Heritage Door Handle", "Heritage", '6"', "Antique Brass", "Cast Brass", "Door Handle", "CMP-NUT-M12", 4],
        ["HER-CP-204", "Heritage Cabinet Pull", "Heritage", '4"', "Antique Brass", "Cast Brass", "Cabinet Pull", "CMP-LVR-CP", 1],
        ["HER-CP-204", "Heritage Cabinet Pull", "Heritage", '4"', "Antique Brass", "Cast Brass", "Cabinet Pull", "CMP-SCR-PH", 2],
    ]
    for r in sample_rows:
        ws.append(r)
    for i, w in enumerate([16, 26, 16, 10, 18, 18, 18, 16, 12], start=1):
        ws.column_dimensions[chr(64 + i)].width = w
    # Add helpful note row
    note_ws = wb.create_sheet("Instructions")
    note_ws.append(["One row = one BOM line. Repeat the same SKU Code for each component in its BOM."])
    note_ws.append(["Component Codes MUST already exist in the Component Master."])
    note_ws.append(["MERGE BEHAVIOUR: For existing SKU Codes, BOM lines are MERGED — duplicate component rows are replaced with the new qty, other existing BOM lines are preserved. New SKU Codes are added fresh."])
    note_ws.column_dimensions["A"].width = 100
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.read()


# ============================================================
# COMPONENT MASTER EXCEL UPLOAD
# Columns: Code | Name | Category | Description
# ============================================================
COMPONENT_COLUMN_ALIASES = {
    "code": ["code", "component code", "comp code"],
    "name": ["name", "component name", "comp name"],
    "category": ["category", "type", "group"],
    "description": ["description", "desc", "details"],
}


def _map_component_headers(headers: List[str]) -> dict:
    mapping = {}
    norm = [_normalize_header(h) for h in headers]
    for key, aliases in COMPONENT_COLUMN_ALIASES.items():
        for i, h in enumerate(norm):
            if h in aliases:
                mapping[key] = i
                break
    return mapping


def parse_component_excel(file_bytes: bytes) -> List[dict]:
    wb = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=True)
    ws = wb.active
    rows_iter = ws.iter_rows(values_only=True)
    headers = next(rows_iter, None)
    if not headers:
        return []

    mapping = _map_component_headers([str(h) if h is not None else "" for h in headers])
    required = ["code", "name"]
    missing = [r for r in required if r not in mapping]
    if missing:
        raise ValueError(
            f"Missing required columns: {missing}. Expected: Code, Name, Category, Description"
        )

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

        code = str(get("code")).strip()
        name = str(get("name")).strip()
        if not code or not name:
            continue
        out.append({
            "code": code,
            "name": name,
            "category": str(get("category")).strip(),
            "description": str(get("description")).strip(),
        })
    return out


def build_component_sample_template() -> bytes:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Component Master"
    ws.append(["Code", "Name", "Category", "Description"])
    samples = [
        ["CMP-BLT-M12", "Steel Bolt M12", "Hardware Items", "Stainless steel hex bolt, M12 thread, 50mm length"],
        ["CMP-NUT-M12", "Hex Nut M12", "Hardware Items", "Stainless steel hex nut matching M12 bolt"],
        ["CMP-WSR-12", "Washer 12mm", "Hardware Items", "Flat washer, 12mm inner diameter"],
        ["CMP-SCR-PH-4x20", "Phillips Screw 4x20", "Assembly Items", "Phillips head wood screw, 4x20mm, brass plated"],
        ["CMP-BOX-S1", "Small Polybag", "Packing Items", "Clear LDPE polybag, 10x15cm"],
    ]
    for r in samples:
        ws.append(r)
    for i, w in enumerate([18, 28, 16, 50], start=1):
        ws.column_dimensions[chr(64 + i)].width = w
    note_ws = wb.create_sheet("Instructions")
    note_ws.append(["One row per component. Existing components (matched by Code) will be UPDATED with the new Name/Category/Description; new codes are created."])
    note_ws.append(["Code and Name are required. Category should be one of: Hardware Items, Assembly Items, Packing Items"])
    note_ws.append(["Photos cannot be uploaded via Excel — add training photos individually from the Components page after import."])
    note_ws.column_dimensions["A"].width = 110
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.read()

    buf.seek(0)
    return buf.read()
