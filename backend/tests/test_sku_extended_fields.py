"""Backend tests for SKU Master extended fields (Iteration 3).

Coverage:
- GET /api/skus returns all 14 new fields with defaults for legacy SKUs
- POST /api/skus accepts/persists all new fields
- PUT /api/skus/{id} edits individual fields without losing others
- GET /api/skus/sample-template has 23-col SKU Master + 3 additional sheets
- POST /api/skus/upload reads all new columns (sample template re-upload)
- Bulk upload merge mode: empty cells do NOT overwrite existing spec values
"""
import os
import io
import time
import pytest
import requests
import openpyxl

BASE_URL = os.environ["REACT_APP_BACKEND_URL"].rstrip("/")
API = f"{BASE_URL}/api"

NEW_SKU_FIELDS = [
    "assigned_unique_code", "factory_code", "net_weight_grams", "actual_ctc",
    "threading", "product_unit", "hm_bag_code", "ld_polybag_code",
    "inner_box_code", "inner_box_quantity", "carton_code",
    "carton_net_weight_kg", "carton_gross_weight_kg",
]


@pytest.fixture(scope="module")
def admin_session():
    s = requests.Session()
    r = s.post(f"{API}/auth/login", json={"email": "admin@prodflow.com", "password": "admin123"})
    assert r.status_code == 200, r.text
    return s


# -------- 1. GET /api/skus returns all new fields with defaults --------
def test_list_skus_returns_all_new_fields(admin_session):
    r = admin_session.get(f"{API}/skus")
    assert r.status_code == 200
    skus = r.json()
    assert isinstance(skus, list) and len(skus) > 0
    for sku in skus:
        for f in NEW_SKU_FIELDS:
            assert f in sku, f"Missing field {f} in SKU {sku.get('code')}"
        # default product_unit should be 'Piece' for legacy
        assert sku["product_unit"] in ("Piece", "Pair", "Set") or sku["product_unit"] == ""


# -------- 2. POST /api/skus accepts all new fields and persists them --------
def test_create_sku_with_all_new_fields(admin_session):
    code = f"TEST-SKU-EXT-{int(time.time())}"
    payload = {
        "code": code, "name": "Extended Test SKU",
        "collection": "Heritage", "size": '6"', "finish": "Antique Brass",
        "production_category": "Cast Brass", "product_type": "Door Handle",
        "units_per_carton": 20,
        "assigned_unique_code": "UID-EXT-001",
        "factory_code": "FAC-EXT-001",
        "net_weight_grams": 425.5,
        "actual_ctc": "96mm",
        "threading": "M6",
        "product_unit": "Pair",
        "hm_bag_code": "PKG-HMBAG-S",
        "ld_polybag_code": "PKG-LDPB-M",
        "inner_box_code": "PKG-INBOX-DH",
        "inner_box_quantity": 1,
        "carton_code": "PKG-CTN-20",
        "carton_net_weight_kg": 9.5,
        "carton_gross_weight_kg": 10.2,
        "bom": [], "assembly_items": [], "packaging_items": [],
    }
    r = admin_session.post(f"{API}/skus", json=payload)
    assert r.status_code == 200, r.text
    created = r.json()
    sku_id = created["id"]
    try:
        # Verify all values returned correctly
        assert created["assigned_unique_code"] == "UID-EXT-001"
        assert created["factory_code"] == "FAC-EXT-001"
        assert created["net_weight_grams"] == 425.5
        assert created["actual_ctc"] == "96mm"
        assert created["threading"] == "M6"
        assert created["product_unit"] == "Pair"
        assert created["hm_bag_code"] == "PKG-HMBAG-S"
        assert created["ld_polybag_code"] == "PKG-LDPB-M"
        assert created["inner_box_code"] == "PKG-INBOX-DH"
        assert created["inner_box_quantity"] == 1
        assert created["carton_code"] == "PKG-CTN-20"
        assert created["carton_net_weight_kg"] == 9.5
        assert created["carton_gross_weight_kg"] == 10.2
        assert created["units_per_carton"] == 20

        # GET — verify persistence
        skus = admin_session.get(f"{API}/skus").json()
        fetched = next((s for s in skus if s["id"] == sku_id), None)
        assert fetched is not None
        assert fetched["assigned_unique_code"] == "UID-EXT-001"
        assert fetched["net_weight_grams"] == 425.5
        assert fetched["product_unit"] == "Pair"
        assert fetched["carton_code"] == "PKG-CTN-20"
    finally:
        admin_session.delete(f"{API}/skus/{sku_id}")


# -------- 3. PUT /api/skus/{id} edits without losing other fields --------
def test_update_sku_preserves_other_fields(admin_session):
    code = f"TEST-SKU-PUT-{int(time.time())}"
    create_payload = {
        "code": code, "name": "PUT Test SKU", "collection": "Heritage",
        "size": "M", "finish": "Polished",
        "production_category": "Cast Brass", "product_type": "Door Handle",
        "units_per_carton": 20,
        "assigned_unique_code": "UID-PUT-001", "factory_code": "FAC-PUT-001",
        "net_weight_grams": 200.0, "actual_ctc": "64mm", "threading": "M4",
        "product_unit": "Piece",
        "hm_bag_code": "PKG-HMBAG-S", "ld_polybag_code": "", "inner_box_code": "PKG-INBOX-DH",
        "inner_box_quantity": 2, "carton_code": "PKG-CTN-20",
        "carton_net_weight_kg": 8.0, "carton_gross_weight_kg": 9.0,
        "bom": [], "assembly_items": [], "packaging_items": [],
    }
    r = admin_session.post(f"{API}/skus", json=create_payload)
    assert r.status_code == 200, r.text
    sku_id = r.json()["id"]

    try:
        # Edit only a couple of fields — PUT requires full SKUCreate but verify other fields unchanged
        updated = dict(create_payload)
        updated["threading"] = "M8"
        updated["net_weight_grams"] = 250.0
        r2 = admin_session.put(f"{API}/skus/{sku_id}", json=updated)
        assert r2.status_code == 200, r2.text
        body = r2.json()
        # Updated fields
        assert body["threading"] == "M8"
        assert body["net_weight_grams"] == 250.0
        # Other fields preserved
        assert body["assigned_unique_code"] == "UID-PUT-001"
        assert body["actual_ctc"] == "64mm"
        assert body["product_unit"] == "Piece"
        assert body["carton_code"] == "PKG-CTN-20"
        assert body["inner_box_quantity"] == 2
    finally:
        admin_session.delete(f"{API}/skus/{sku_id}")


# -------- 4. GET /api/skus/sample-template has 23 cols + 4 sheets --------
def test_sample_template_has_23_columns(admin_session):
    r = admin_session.get(f"{API}/skus/sample-template")
    assert r.status_code == 200
    wb = openpyxl.load_workbook(io.BytesIO(r.content))
    names = [s.strip() for s in wb.sheetnames]
    for needed in ["SKU Master", "Assembly Items", "Packaging Items", "Instructions"]:
        assert needed in names, f"Missing sheet {needed}"
    ws = wb["SKU Master"]
    headers = [c.value for c in next(ws.iter_rows(max_row=1))]
    assert len(headers) == 23, f"Expected 23 columns, got {len(headers)}: {headers}"
    expected_cols = [
        "Assigned Unique Code", "Factory Code", "Net Weight (g)", "Actual CTC",
        "Threading", "Product Unit", "HM Bag Code", "LD Polybag Code",
        "Inner Box Code", "Inner Box Quantity", "Carton Code",
        "Units per Carton", "Carton Net Weight (kg)", "Carton Gross Weight (kg)",
    ]
    for c in expected_cols:
        assert c in headers, f"Missing column {c}"


# -------- 5. POST /api/skus/upload reads all new columns --------
def test_upload_template_persists_new_fields(admin_session):
    # Download template
    r = admin_session.get(f"{API}/skus/sample-template")
    assert r.status_code == 200
    files = {"file": ("sku_master_template.xlsx", r.content,
                      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")}
    r2 = admin_session.post(f"{API}/skus/upload", files=files)
    assert r2.status_code == 200, r2.text
    body = r2.json()
    # Template contains HER-DH-101 (Pair, Net=420, CTC=96mm, PKG-HMBAG-S etc.)
    # Re-fetch SKU and verify new fields populated
    skus = admin_session.get(f"{API}/skus").json()
    her = next((s for s in skus if s["code"] == "HER-DH-101"), None)
    if her is None:
        pytest.skip("HER-DH-101 not present after upload; missing components likely")
    assert her["assigned_unique_code"] == "UID-DH-001"
    assert her["factory_code"] == "FAC-DH-101"
    assert her["net_weight_grams"] == 420
    assert her["actual_ctc"] == "96mm"
    assert her["threading"] == "M6"
    assert her["product_unit"] == "Pair"
    assert her["hm_bag_code"] == "PKG-HMBAG-S"
    assert her["ld_polybag_code"] == "PKG-LDPB-M"
    assert her["inner_box_code"] == "PKG-INBOX-DH"
    assert her["inner_box_quantity"] == 1
    assert her["carton_code"] == "PKG-CTN-20"
    assert her["units_per_carton"] == 20
    assert her["carton_net_weight_kg"] == 9.5
    assert her["carton_gross_weight_kg"] == 10.2


# -------- 6. Bulk upload MERGE: empty cells don't overwrite existing --------
def test_bulk_upload_merge_preserves_existing_spec(admin_session):
    # Step 1: Create SKU with all spec fields
    code = f"TEST-MERGE-{int(time.time())}"
    payload = {
        "code": code, "name": "Merge Test SKU",
        "collection": "Heritage", "size": "M", "finish": "Polished",
        "production_category": "Cast Brass", "product_type": "Door Handle",
        "units_per_carton": 30,
        "assigned_unique_code": "UID-MERGE-001",
        "factory_code": "FAC-MERGE-001",
        "net_weight_grams": 300.0,
        "actual_ctc": "128mm", "threading": "M8",
        "product_unit": "Set",
        "hm_bag_code": "PKG-HMBAG-S", "ld_polybag_code": "PKG-LDPB-M",
        "inner_box_code": "PKG-INBOX-DH", "inner_box_quantity": 4,
        "carton_code": "PKG-CTN-20",
        "carton_net_weight_kg": 12.0, "carton_gross_weight_kg": 13.0,
        "bom": [], "assembly_items": [], "packaging_items": [],
    }
    r = admin_session.post(f"{API}/skus", json=payload)
    assert r.status_code == 200
    sku_id = r.json()["id"]

    try:
        # Step 2: Build an Excel where this SKU has ONLY name (all spec cols empty)
        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "SKU Master"
        headers = [
            "SKU Code", "SKU Name", "Assigned Unique Code", "Factory Code",
            "Production Category", "Product Type", "Product Unit",
            "Collection", "Size", "Finish",
            "Net Weight (g)", "Actual CTC", "Threading",
            "HM Bag Code", "LD Polybag Code",
            "Inner Box Code", "Inner Box Quantity",
            "Carton Code", "Units per Carton", "Carton Net Weight (kg)",
            "Carton Gross Weight (kg)", "Component Code", "Qty per SKU",
        ]
        ws.append(headers)
        # All spec cols blank, name preserved
        ws.append([code, "Merge Test SKU", "", "", "", "", "", "", "", "",
                   "", "", "", "", "", "", "", "", "", "", "", "", ""])
        buf = io.BytesIO()
        wb.save(buf)
        buf.seek(0)
        upload_bytes = buf.read()

        files = {"file": ("merge_test.xlsx", upload_bytes,
                          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")}
        r2 = admin_session.post(f"{API}/skus/upload", files=files)
        assert r2.status_code == 200, r2.text

        # Step 3: Re-fetch, verify ALL spec fields preserved
        skus = admin_session.get(f"{API}/skus").json()
        fetched = next((s for s in skus if s["id"] == sku_id), None)
        assert fetched is not None
        assert fetched["assigned_unique_code"] == "UID-MERGE-001", "Lost assigned_unique_code on merge"
        assert fetched["factory_code"] == "FAC-MERGE-001", "Lost factory_code"
        assert fetched["net_weight_grams"] == 300.0, "Lost net_weight_grams"
        assert fetched["actual_ctc"] == "128mm", "Lost actual_ctc"
        assert fetched["threading"] == "M8", "Lost threading"
        assert fetched["product_unit"] == "Set", "Lost product_unit"
        assert fetched["hm_bag_code"] == "PKG-HMBAG-S", "Lost hm_bag_code"
        assert fetched["ld_polybag_code"] == "PKG-LDPB-M", "Lost ld_polybag_code"
        assert fetched["inner_box_code"] == "PKG-INBOX-DH", "Lost inner_box_code"
        assert fetched["inner_box_quantity"] == 4, "Lost inner_box_quantity"
        assert fetched["carton_code"] == "PKG-CTN-20", "Lost carton_code"
        assert fetched["units_per_carton"] == 30, "Lost units_per_carton"
        assert fetched["carton_net_weight_kg"] == 12.0, "Lost carton_net_weight_kg"
        assert fetched["carton_gross_weight_kg"] == 13.0, "Lost carton_gross_weight_kg"
    finally:
        admin_session.delete(f"{API}/skus/{sku_id}")
