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
    "units_per_carton": ["units per carton", "units/carton", "units_per_carton", "carton qty", "carton quantity", "carton size", "pcs per carton"],
    "component_code": ["component code", "component", "comp code", "comp_code", "component_code"],
    "qty_per_sku": ["qty per sku", "qty/sku", "qty_per_sku", "qty per unit", "quantity per sku", "component qty", "qty"],
    # Extended specs
    "assigned_unique_code": ["assigned unique code", "unique code", "uid", "assigned_unique_code"],
    "factory_code": ["factory code", "factory_code", "factory ref", "factory part code"],
    "net_weight_kg": ["net weight", "net wt", "net weight (kg)", "net weight (g)", "net_weight_kg", "net_weight_grams", "weight (kg)", "weight (g)", "weight"],
    "actual_ctc": ["actual ctc", "ctc", "center to center", "actual_ctc"],
    "threading": ["threading", "thread", "thread spec"],
    "product_unit": ["product unit", "unit", "uom", "product_unit"],
    # Primary packaging
    "hm_bag_code": ["hm bag code", "hm bag", "hm_bag_code", "hm bag pkg"],
    "ld_polybag_code": ["ld polybag code", "ld polybag", "lp polybag", "lp polybag code", "polybag code", "ld_polybag_code"],
    "inner_box_code": ["inner box code", "inner box", "inner_box_code"],
    "inner_box_quantity": ["inner box quantity", "inner box qty", "pcs per inner box", "inner_box_quantity"],
    "carton_code": ["carton code", "master carton code", "carton_code"],
    "carton_net_weight_kg": ["carton net weight", "carton net wt", "carton net weight (kg)", "carton_net_weight_kg"],
    "carton_gross_weight_kg": ["carton gross weight", "carton gross wt", "carton gross weight (kg)", "carton_gross_weight_kg"],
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
    """Parse SKU master Excel. Returns dict[sku_code] = {sku fields + bom_rows + assembly_rows + packaging_rows}.

    Supports multi-sheet workbook:
      • Sheet "SKU Master" (or active sheet / first sheet): SKU details + Hardware BOM lines
      • Sheet "Assembly Items" (optional): one row per assembly item per SKU
      • Sheet "Packaging Items" (optional): one row per packaging item per SKU
    """
    wb = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=True)

    # Find the SKU Master sheet (first sheet or by name)
    main_ws = None
    for sheetname in wb.sheetnames:
        if sheetname.strip().lower() in {"sku master", "sku", "bom", "hardware", "main"}:
            main_ws = wb[sheetname]
            break
    if main_ws is None:
        main_ws = wb.active

    grouped: dict = _parse_main_sku_sheet(main_ws)

    # Assembly Items sheet
    for sheetname in wb.sheetnames:
        if sheetname.strip().lower() in {"assembly items", "assembly", "assembly_items"}:
            _parse_extra_sku_sheet(wb[sheetname], grouped, target_key="assembly_rows", item_alias_set=_COMPONENT_CODE_ALIASES, item_key="component_code")
            break

    # Packaging Items sheet
    for sheetname in wb.sheetnames:
        if sheetname.strip().lower() in {"packaging items", "packaging", "packing items", "packing", "packaging_items"}:
            _parse_extra_sku_sheet(wb[sheetname], grouped, target_key="packaging_rows", item_alias_set=_PACKAGING_CODE_ALIASES, item_key="packaging_code")
            break

    return grouped


_COMPONENT_CODE_ALIASES = ["component code", "component", "comp code", "comp_code", "component_code", "code", "item code"]
_PACKAGING_CODE_ALIASES = ["packaging code", "packaging", "pack code", "pack_code", "packaging_code", "code", "item code"]


def _safe_float(v) -> float:
    try:
        return float(v) if v not in (None, "") else 0.0
    except (TypeError, ValueError):
        return 0.0


def _safe_int(v) -> int:
    try:
        return int(float(v)) if v not in (None, "") else 0
    except (TypeError, ValueError):
        return 0


def _parse_main_sku_sheet(ws) -> dict:
    rows_iter = ws.iter_rows(values_only=True)
    headers = next(rows_iter, None)
    if not headers:
        return {}

    mapping = _map_sku_headers([str(h) if h is not None else "" for h in headers])
    required = ["sku_code", "sku_name"]
    missing = [r for r in required if r not in mapping]
    if missing:
        raise ValueError(
            f"Missing required columns in SKU Master sheet: {missing}. "
            "Expected: SKU Code, SKU Name (and optionally Collection, Size, Finish, Production Category, Product Type, Units per Carton, Component Code, Qty per SKU)"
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
        if not sku_code:
            continue

        if sku_code not in grouped:
            try:
                upc = int(float(get("units_per_carton") or 0))
            except (TypeError, ValueError):
                upc = 0
            grouped[sku_code] = {
                "code": sku_code,
                "name": str(get("sku_name")).strip(),
                "collection": str(get("collection")).strip(),
                "size": str(get("size")).strip(),
                "finish": str(get("finish")).strip(),
                "production_category": str(get("production_category")).strip(),
                "product_type": str(get("product_type")).strip(),
                "units_per_carton": upc,
                # Extended specs
                "assigned_unique_code": str(get("assigned_unique_code")).strip(),
                "factory_code": str(get("factory_code")).strip(),
                "net_weight_kg": _safe_float(get("net_weight_kg")),
                "actual_ctc": str(get("actual_ctc")).strip(),
                "threading": str(get("threading")).strip(),
                "product_unit": str(get("product_unit")).strip(),
                "hm_bag_code": str(get("hm_bag_code")).strip(),
                "ld_polybag_code": str(get("ld_polybag_code")).strip(),
                "inner_box_code": str(get("inner_box_code")).strip(),
                "inner_box_quantity": _safe_int(get("inner_box_quantity")),
                "carton_code": str(get("carton_code")).strip(),
                "carton_net_weight_kg": _safe_float(get("carton_net_weight_kg")),
                "carton_gross_weight_kg": _safe_float(get("carton_gross_weight_kg")),
                "bom_rows": [],
                "assembly_rows": [],
                "packaging_rows": [],
            }

        comp_code = str(get("component_code")).strip()
        if not comp_code:
            continue
        try:
            qty = float(get("qty_per_sku") or 0)
        except (TypeError, ValueError):
            qty = 0.0
        if qty <= 0:
            continue
        grouped[sku_code]["bom_rows"].append({
            "component_code": comp_code,
            "qty_per_sku": qty,
        })
    return grouped


def _parse_extra_sku_sheet(ws, grouped: dict, target_key: str, item_alias_set: list, item_key: str):
    """Parse an Assembly or Packaging sheet. Columns: SKU Code | Item Code | Qty per SKU."""
    rows_iter = ws.iter_rows(values_only=True)
    headers = next(rows_iter, None)
    if not headers:
        return

    norm = [_normalize_header(h) for h in headers]
    sku_idx = None
    item_idx = None
    qty_idx = None
    for i, h in enumerate(norm):
        if sku_idx is None and h in {"sku code", "sku", "product code"}:
            sku_idx = i
        if item_idx is None and h in item_alias_set:
            item_idx = i
        if qty_idx is None and h in SKU_COLUMN_ALIASES["qty_per_sku"]:
            qty_idx = i
    if sku_idx is None or item_idx is None or qty_idx is None:
        # silently skip — sheet may be just instructions
        return

    for row in rows_iter:
        if row is None or all(c is None for c in row):
            continue
        sku_code = str(row[sku_idx] or "").strip() if sku_idx < len(row) else ""
        item_code = str(row[item_idx] or "").strip() if item_idx < len(row) else ""
        if not sku_code or not item_code:
            continue
        try:
            qty = float(row[qty_idx] or 0) if qty_idx < len(row) else 0.0
        except (TypeError, ValueError):
            qty = 0.0
        if qty <= 0:
            continue
        # ensure parent SKU row exists (allow assembly/packaging rows for SKUs not in main sheet — would skip in upload)
        if sku_code not in grouped:
            grouped[sku_code] = {
                "code": sku_code,
                "name": "",
                "collection": "",
                "size": "",
                "finish": "",
                "production_category": "",
                "product_type": "",
                "units_per_carton": 0,
                "bom_rows": [],
                "assembly_rows": [],
                "packaging_rows": [],
            }
        grouped[sku_code][target_key].append({
            item_key: item_code,
            "qty_per_sku": qty,
        })


def build_sku_sample_template() -> bytes:
    wb = openpyxl.Workbook()
    # Sheet 1: SKU Master (hardware BOM + SKU fields)
    ws = wb.active
    ws.title = "SKU Master"
    headers = [
        "SKU Code", "SKU Name", "Assigned Unique Code", "Factory Code",
        "Production Category", "Product Type", "Product Unit",
        "Collection", "Size", "Finish",
        "Net Weight (kg)", "Actual CTC", "Threading",
        "HM Bag Code", "LD Polybag Code",
        "Inner Box Code", "Inner Box Quantity",
        "Carton Code", "Units per Carton", "Carton Net Weight (kg)", "Carton Gross Weight (kg)",
        "Component Code", "Qty per SKU",
    ]
    ws.append(headers)
    sample_rows = [
        ["HER-DH-101", "Heritage Door Handle", "UID-DH-001", "FAC-DH-101",
         "Cast Brass", "Door Handle", "Pair", "Heritage", '6"', "Antique Brass",
         0.42, "96mm", "M6",
         "PKG-HMBAG-S", "PKG-LDPB-M", "PKG-INBOX-DH", 1,
         "PKG-CTN-20", 20, 9.5, 10.2,
         "CMP-PLT-DH", 1],
        ["HER-DH-101", "Heritage Door Handle", "", "", "", "", "",
         "", "", "", "", "", "", "", "", "", "", "", "", "", "",
         "CMP-LVR-CP", 2],
        ["HER-CP-204", "Heritage Cabinet Pull", "UID-CP-204", "FAC-CP-204",
         "Cast Brass", "Cabinet Pull", "Piece", "Heritage", '4"', "Antique Brass",
         0.18, "128mm", "M4",
         "PKG-HMBAG-S", "", "PKG-INBOX-DH", 4,
         "PKG-CTN-20", 50, 11.0, 12.4,
         "CMP-LVR-CP", 1],
    ]
    for r in sample_rows:
        ws.append(r)
    widths = [16, 26, 18, 16, 18, 18, 12, 16, 10, 18, 13, 12, 12, 16, 16, 16, 14, 16, 14, 18, 20, 16, 12]
    for i, w in enumerate(widths, start=1):
        col_letter = openpyxl.utils.get_column_letter(i)
        ws.column_dimensions[col_letter].width = w

    # Sheet 2: Assembly Items
    asy = wb.create_sheet("Assembly Items")
    asy.append(["SKU Code", "Component Code", "Qty per SKU"])
    asy.append(["HER-DH-101", "CMP-SCR-PH-4x20", 4])
    asy.append(["HER-DH-101", "CMP-WSR-12", 4])
    asy.append(["HER-CP-204", "CMP-SCR-PH-4x20", 2])
    for i, w in enumerate([16, 22, 14], start=1):
        asy.column_dimensions[chr(64 + i)].width = w

    # Sheet 3: Packaging Items (extras not covered by the primary packaging fields above)
    pkg = wb.create_sheet("Packaging Items")
    pkg.append(["SKU Code", "Packaging Code", "Qty per SKU"])
    pkg.append(["HER-DH-101", "PKG-BWRAP", 0.2])
    pkg.append(["HER-CP-204", "PKG-BWRAP", 0.1])
    for i, w in enumerate([16, 22, 14], start=1):
        pkg.column_dimensions[chr(64 + i)].width = w

    # Instructions
    note_ws = wb.create_sheet("Instructions")
    instructions = [
        ["SHEET 1 — SKU Master: One row = one Hardware BOM line. Repeat the SKU Code for each hardware component. Fill SKU-level fields (Assigned Unique Code, Factory Code, Net Weight, CTC, Threading, packaging codes etc.) on the FIRST row of each SKU — subsequent rows for the same SKU can leave them blank."],
        ["SHEET 2 — Assembly Items: assembly screws, washers, springs — one row per (SKU, Component)."],
        ["SHEET 3 — Packaging Items: ADDITIONAL packaging (e.g. bubble wrap, tape, labels). The PRIMARY packaging — HM Bag / LD Polybag / Inner Box / Carton — is set via the SKU Master sheet columns directly."],
        ["Component Codes MUST already exist in Component Master. Packaging Codes (including HM Bag / LD Polybag / Inner Box / Carton) MUST already exist in Packaging Master."],
        ["Product Unit must be one of: Piece · Pair · Set"],
        ["Inner Box Quantity = pieces per inner box. Units per Carton = pieces per master carton."],
        ["Net Weight is per single piece in kilograms. Carton Net/Gross Weight are per full master carton in kilograms."],
        ["MERGE BEHAVIOUR: For existing SKU Codes, each section is MERGED — duplicate item rows are replaced; existing items not in the file are PRESERVED. Empty SKU-level cells will not overwrite existing values."],
    ]
    for row in instructions:
        note_ws.append(row)
    note_ws.column_dimensions["A"].width = 120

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
        if not code:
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
    note_ws.append(["One row per component. New codes are CREATED; existing codes are MERGED — only non-empty cells overwrite the existing values, blanks are PRESERVED."])
    note_ws.append(["Code and Name are required. Category should be one of: Hardware Items, Assembly Items, Packing Items"])
    note_ws.append(["Photos cannot be uploaded via Excel — add training photos individually from the Components page after import."])
    note_ws.column_dimensions["A"].width = 110
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.read()


# ============================================================
# PACKAGING MASTER EXCEL UPLOAD
# Columns: Code | Name | Type | Size | Material | Weight (kg) | Dimensions | Description
# ============================================================
PACKAGING_COLUMN_ALIASES = {
    "code": ["code", "packaging code", "pack code"],
    "name": ["name", "packaging name", "pack name"],
    "type": ["type", "category"],
    "size": ["size"],
    "material": ["material"],
    "weight_kg": ["weight (kg)", "weight (g)", "weight", "weight_kg", "weight_grams", "weight g", "weight kg", "wt (kg)", "wt (g)", "wt"],
    "dimensions": ["dimensions", "dim", "lxbxh"],
    "description": ["description", "desc", "details"],
}


def _map_packaging_headers(headers: List[str]) -> dict:
    mapping = {}
    norm = [_normalize_header(h) for h in headers]
    for key, aliases in PACKAGING_COLUMN_ALIASES.items():
        for i, h in enumerate(norm):
            if h in aliases:
                mapping[key] = i
                break
    return mapping


def parse_packaging_excel(file_bytes: bytes) -> List[dict]:
    wb = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=True)
    ws = wb.active
    rows_iter = ws.iter_rows(values_only=True)
    headers = next(rows_iter, None)
    if not headers:
        return []

    mapping = _map_packaging_headers([str(h) if h is not None else "" for h in headers])
    required = ["code", "name"]
    missing = [r for r in required if r not in mapping]
    if missing:
        raise ValueError(
            f"Missing required columns: {missing}. Expected: Code, Name, Type, Size, Material, Weight (kg), Dimensions, Description"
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

        code = str(get("code")).strip().upper()
        name = str(get("name")).strip()
        if not code:
            continue
        try:
            wt = float(get("weight_kg") or 0)
        except (TypeError, ValueError):
            wt = 0.0
        out.append({
            "code": code,
            "name": name,
            "type": str(get("type")).strip(),
            "size": str(get("size")).strip(),
            "material": str(get("material")).strip(),
            "weight_kg": wt,
            "dimensions": str(get("dimensions")).strip(),
            "description": str(get("description")).strip(),
        })
    return out


def build_packaging_sample_template() -> bytes:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Packaging Master"
    ws.append(["Code", "Name", "Type", "Size", "Material", "Weight (kg)", "Dimensions", "Description"])
    samples = [
        ["PKG-HMBAG-S", "HM Bag Small", "HM Bag", "S", "HDPE", 0.005, "15x20 cm", "Heat-sealed bag for small fittings"],
        ["PKG-LDPB-M", "LD Polybag Medium", "LD Polybag", "M", "LDPE", 0.008, "20x30 cm", "Clear LDPE polybag for handles"],
        ["PKG-INBOX-DH", "Inner Box — Door Handle", "Inner Box", "DH", "Corrugated Board", 0.08, "30x10x5 cm", "Single-piece inner carton"],
        ["PKG-CTN-20", "Master Carton — 20pc", "Carton", "20", "5-ply Corrugated", 0.85, "60x40x30 cm", "Holds 20 inner boxes"],
        ["PKG-BWRAP", "Bubble Wrap Roll", "Bubble Wrap", "—", "PE", 0, "—", "Cut to wrap individual pieces"],
    ]
    for r in samples:
        ws.append(r)
    for i, w in enumerate([18, 28, 14, 10, 18, 12, 18, 50], start=1):
        ws.column_dimensions[chr(64 + i)].width = w
    note_ws = wb.create_sheet("Instructions")
    note_ws.append(["One row per packaging material. Code is the unique reference (e.g. PKG-HMBAG-S)."])
    note_ws.append(["Type should be one of: HM Bag, LD Polybag, Inner Box, Carton, Bubble Wrap, Tape, Label, Other"])
    note_ws.append(["MERGE BEHAVIOUR: New codes are CREATED; existing codes are MERGED — only non-empty cells overwrite existing values, blanks are PRESERVED."])
    note_ws.column_dimensions["A"].width = 110
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.read()
