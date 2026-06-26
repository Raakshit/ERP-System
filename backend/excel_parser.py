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
    "bubble_bag_code": ["bubble bag code", "bubble bag", "bb code", "bb", "bubble_bag_code"],
    "inner_box_code": ["inner box code", "inner box", "inner_box_code"],
    "inner_box_quantity": ["inner box quantity", "inner box qty", "pcs per inner box", "inner_box_quantity"],
    "carton_code": ["carton code", "master carton code", "carton_code"],
    "carton_net_weight_kg": ["carton net weight", "carton net wt", "carton net weight (kg)", "carton_net_weight_kg"],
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

    4-tab workbook layout:
      • Tab 1 "Hardware BOM"      — SKU Code · Component Code · Qty per SKU
      • Tab 2 "Assembly Items"    — SKU Code · Component Code · Qty per SKU
      • Tab 3 "Packaging Items"   — SKU Code · Packaging Code · Qty per SKU
      • Tab 4 "SKU Attributes"    — SKU Code + all SKU-level metadata columns

    Backwards-compat fallback: if no "SKU Attributes" tab is found, the first sheet is parsed as
    the legacy mixed format (metadata + Hardware BOM lines together).
    """
    wb = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=True)
    grouped: dict = {}

    def find_sheet(*names):
        names_lc = {n.strip().lower() for n in names}
        for sn in wb.sheetnames:
            if sn.strip().lower() in names_lc:
                return wb[sn]
        return None

    attrs_ws = find_sheet("sku attributes", "attributes", "sku attrs", "sku info", "metadata")
    hardware_ws = find_sheet("hardware bom", "hardware", "bom")
    assembly_ws = find_sheet("assembly bom", "assembly items", "assembly", "assembly_items")
    fasteners_ws = find_sheet("fasteners bom", "fasteners items", "fasteners", "fasteners_items")
    packaging_ws = find_sheet("packaging bom", "packaging items", "packaging", "packing items", "packing", "packaging_items")

    if attrs_ws is not None:
        # NEW FORMAT
        _parse_attributes_sheet(attrs_ws, grouped)
        if hardware_ws is not None:
            _parse_extra_sku_sheet(hardware_ws, grouped, target_key="bom_rows",
                                   item_alias_set=_COMPONENT_CODE_ALIASES, item_key="component_code")
    else:
        # LEGACY mixed-format fallback (single "SKU Master" sheet with metadata + Hardware BOM)
        main_ws = find_sheet("sku master", "sku", "main") or wb.active
        grouped.update(_parse_main_sku_sheet(main_ws))

    if assembly_ws is not None:
        _parse_extra_sku_sheet(assembly_ws, grouped, target_key="assembly_rows",
                               item_alias_set=_COMPONENT_CODE_ALIASES, item_key="component_code")
    if fasteners_ws is not None:
        _parse_extra_sku_sheet(fasteners_ws, grouped, target_key="fasteners_rows",
                               item_alias_set=_COMPONENT_CODE_ALIASES, item_key="component_code")
    if packaging_ws is not None:
        _parse_extra_sku_sheet(packaging_ws, grouped, target_key="packaging_rows",
                               item_alias_set=_PACKAGING_CODE_ALIASES, item_key="packaging_code")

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
                "bubble_bag_code": str(get("bubble_bag_code")).strip(),
                "inner_box_code": str(get("inner_box_code")).strip(),
                "inner_box_quantity": _safe_int(get("inner_box_quantity")),
                "carton_code": str(get("carton_code")).strip(),
                "carton_net_weight_kg": _safe_float(get("carton_net_weight_kg")),
                "bom_rows": [],
                "assembly_rows": [],
                "fasteners_rows": [],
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


def _parse_attributes_sheet(ws, grouped: dict):
    """Parse the SKU Attributes tab — one row per SKU containing all metadata (no BOM)."""
    rows_iter = ws.iter_rows(values_only=True)
    headers = next(rows_iter, None)
    if not headers:
        return

    mapping = _map_sku_headers([str(h) if h is not None else "" for h in headers])
    if "sku_code" not in mapping:
        raise ValueError(
            "Missing required column 'SKU Code' in SKU Attributes sheet."
        )
    if "sku_name" not in mapping:
        # Allow merge-style attribute updates where only some fields are present
        pass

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
            grouped[sku_code] = {
                "code": sku_code,
                "name": str(get("sku_name")).strip(),
                "collection": str(get("collection")).strip(),
                "size": str(get("size")).strip(),
                "finish": str(get("finish")).strip(),
                "production_category": str(get("production_category")).strip(),
                "product_type": str(get("product_type")).strip(),
                "units_per_carton": _safe_int(get("units_per_carton")),
                "assigned_unique_code": str(get("assigned_unique_code")).strip(),
                "factory_code": str(get("factory_code")).strip(),
                "net_weight_kg": _safe_float(get("net_weight_kg")),
                "actual_ctc": str(get("actual_ctc")).strip(),
                "threading": str(get("threading")).strip(),
                "product_unit": str(get("product_unit")).strip(),
                "hm_bag_code": str(get("hm_bag_code")).strip(),
                "ld_polybag_code": str(get("ld_polybag_code")).strip(),
                "bubble_bag_code": str(get("bubble_bag_code")).strip(),
                "inner_box_code": str(get("inner_box_code")).strip(),
                "inner_box_quantity": _safe_int(get("inner_box_quantity")),
                "carton_code": str(get("carton_code")).strip(),
                "carton_net_weight_kg": _safe_float(get("carton_net_weight_kg")),
                "bom_rows": [],
                "assembly_rows": [],
                "fasteners_rows": [],
                "packaging_rows": [],
            }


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
                "fasteners_rows": [],
                "packaging_rows": [],
            }
        grouped[sku_code][target_key].append({
            item_key: item_code,
            "qty_per_sku": qty,
        })


def build_sku_sample_template() -> bytes:
    wb = openpyxl.Workbook()

    # ─── Tab 1: Hardware BOM ───
    ws1 = wb.active
    ws1.title = "Hardware BOM"
    ws1.append(["SKU Code", "Component Code", "Qty per SKU"])
    ws1.append(["HER-DH-101", "CMP-PLT-DH", 1])
    ws1.append(["HER-DH-101", "CMP-LVR-CP", 2])
    ws1.append(["HER-CP-204", "CMP-LVR-CP", 1])
    for i, w in enumerate([16, 22, 14], start=1):
        ws1.column_dimensions[chr(64 + i)].width = w

    # ─── Tab 2: Assembly BOM ───
    asy = wb.create_sheet("Assembly BOM")
    asy.append(["SKU Code", "Assembly Type", "Component Code", "Qty per SKU"])
    asy.append(["HER-DH-101", "Washer",  "CMP-WSR-12",  4])
    asy.append(["HER-DH-101", "Spring",  "CMP-SPRG-S",  2])
    asy.append(["HER-CP-204", "Circlip", "CMP-CLIP-M",  1])
    for i, w in enumerate([16, 18, 22, 14], start=1):
        asy.column_dimensions[chr(64 + i)].width = w

    # ─── Tab 3: Fasteners BOM ───
    fas = wb.create_sheet("Fasteners BOM")
    fas.append(["SKU Code", "Fastener Type", "Component Code", "Qty per SKU"])
    fas.append(["HER-DH-101", "Machine Screw", "CMP-SCR-PH-4x20", 4])
    fas.append(["HER-CP-204", "Bolt",          "CMP-BOLT-M6-25",  2])
    for i, w in enumerate([16, 18, 22, 14], start=1):
        fas.column_dimensions[chr(64 + i)].width = w

    # ─── Tab 4: Packaging BOM ───
    pkg = wb.create_sheet("Packaging BOM")
    pkg.append(["SKU Code", "Packaging Type", "Packaging Code", "Qty per SKU"])
    pkg.append(["HER-DH-101", "HM Bag",     "PKG-HMBAG-S",  1])
    pkg.append(["HER-DH-101", "LD Polybag", "PKG-LDPB-M",   1])
    pkg.append(["HER-DH-101", "Inner Box",  "PKG-INBOX-DH", 1])
    pkg.append(["HER-DH-101", "Carton",     "PKG-CTN-20",   0.05])
    pkg.append(["HER-CP-204", "HM Bag",     "PKG-HMBAG-S",  1])
    pkg.append(["HER-CP-204", "Bubble Wrap","PKG-BWRAP",    0.1])
    for i, w in enumerate([16, 18, 22, 14], start=1):
        pkg.column_dimensions[chr(64 + i)].width = w

    # ─── Tab 5: SKU Attributes ───
    attr = wb.create_sheet("SKU Attributes")
    attr_headers = [
        "SKU Code", "SKU Name", "Assigned Unique Code", "Factory Code",
        "Production Category", "Product Type", "Product Unit",
        "Collection", "Size", "Finish",
        "Net Weight (kg)", "Actual CTC",
    ]
    attr.append(attr_headers)
    attr.append([
        "HER-DH-101", "Heritage Door Handle", "UID-DH-001", "FAC-DH-101",
        "Cast Brass", "Door Handle", "Pair",
        "Heritage", '6"', "Antique Brass",
        0.42, "96mm",
    ])
    attr.append([
        "HER-CP-204", "Heritage Cabinet Pull", "UID-CP-204", "FAC-CP-204",
        "Cast Brass", "Cabinet Pull", "Piece",
        "Heritage", '4"', "Antique Brass",
        0.18, "128mm",
    ])
    attr_widths = [16, 26, 18, 16, 18, 18, 12, 16, 10, 18, 14, 12]
    for i, w in enumerate(attr_widths, start=1):
        col_letter = openpyxl.utils.get_column_letter(i)
        attr.column_dimensions[col_letter].width = w

    # ─── Instructions ───
    note_ws = wb.create_sheet("Instructions")
    instructions = [
        ["This workbook has 5 tabs. Each tab has ONE responsibility."],
        [""],
        ["TAB 1 — Hardware BOM:    one row per (SKU, Hardware Component, Qty/SKU)."],
        ["TAB 2 — Assembly BOM:    one row per (SKU, Assembly Component, Qty/SKU). Assembly Type column is informational — copies the component's subtype."],
        ["TAB 3 — Fasteners BOM:   one row per (SKU, Fasteners Component, Qty/SKU). Fastener Type column is informational."],
        ["TAB 4 — Packaging BOM:   one row per (SKU, Packaging Component, Qty/SKU). All packaging — including HM Bag / LD Polybag / Inner Box / Master Carton — is now captured here. Packaging Type column is informational."],
        ["TAB 5 — SKU Attributes:  one row per SKU — only core SKU-level metadata (name, codes, weight, CTC). Packaging/threading/carton info now lives in the BOM tabs."],
        [""],
        ["Component Codes (for Tabs 1-4) MUST already exist in Component Master with the matching category."],
        ["Product Unit must be one of: Piece · Pair · Set"],
        ["For Carton qty: use a fractional Qty/SKU (e.g. 0.05 = 1 carton holds 20 pieces). For Inner Box: e.g. 1 = one per piece, or 0.25 = one inner box per 4 pieces."],
        ["Net Weight is per single piece in kilograms."],
        [""],
        ["MERGE BEHAVIOUR: For existing SKU Codes, each tab is MERGED independently — duplicate rows are replaced; existing items not in the file are PRESERVED. Empty attribute cells on Tab 5 do NOT overwrite existing values."],
    ]
    for row in instructions:
        note_ws.append(row)
    note_ws.column_dimensions["A"].width = 130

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
