"""Backend tests for SKU 3-section update + Packaging Master CRUD/template/upload."""
import os
import io
import time
import pytest
import requests
import openpyxl

BASE_URL = os.environ["REACT_APP_BACKEND_URL"].rstrip("/")
API = f"{BASE_URL}/api"


@pytest.fixture(scope="module")
def admin_session():
    s = requests.Session()
    r = s.post(f"{API}/auth/login", json={"email": "admin@prodflow.com", "password": "admin123"})
    assert r.status_code == 200, r.text
    return s


# ---------------- Packaging Master ----------------
def test_list_packagings_includes_seed(admin_session):
    r = admin_session.get(f"{API}/packagings")
    assert r.status_code == 200
    items = r.json()
    codes = {p["code"] for p in items}
    # PKG-HMBAG-S should be present per agent context
    assert "PKG-HMBAG-S" in codes, f"Expected seed PKG-HMBAG-S, found: {codes}"


def test_packaging_types_endpoint(admin_session):
    r = admin_session.get(f"{API}/packagings/types")
    assert r.status_code == 200
    types = r.json()
    assert "HM Bag" in types and "LD Polybag" in types


def test_create_packaging_and_persist(admin_session):
    code = f"TEST-PKG-{int(time.time())}"
    payload = {
        "code": code, "name": "Test LD Polybag M", "type": "LD Polybag",
        "size": "M", "material": "LDPE", "weight_grams": 8,
        "dimensions": "20x30 cm", "description": "Test created by pytest",
    }
    r = admin_session.post(f"{API}/packagings", json=payload)
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["code"] == code.upper()
    assert data["weight_grams"] == 8
    pid = data["id"]

    # Verify list contains it
    r2 = admin_session.get(f"{API}/packagings")
    codes = {p["code"] for p in r2.json()}
    assert code.upper() in codes

    # Cleanup
    admin_session.delete(f"{API}/packagings/{pid}")


def test_packaging_template_download(admin_session):
    r = admin_session.get(f"{API}/packagings/sample-template")
    assert r.status_code == 200
    assert "spreadsheet" in r.headers["content-type"]
    wb = openpyxl.load_workbook(io.BytesIO(r.content))
    assert "Packaging Master" in wb.sheetnames
    assert "Instructions" in wb.sheetnames


def test_packaging_bulk_upload(admin_session):
    # download template and re-upload
    r = admin_session.get(f"{API}/packagings/sample-template")
    assert r.status_code == 200
    files = {"file": ("packaging_master_template.xlsx", r.content,
                      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")}
    r2 = admin_session.post(f"{API}/packagings/upload", files=files)
    assert r2.status_code == 200, r2.text
    body = r2.json()
    assert "created" in body and "updated" in body
    assert (body["created"] + body["updated"]) >= 5


# ---------------- SKU Master ----------------
def test_sku_template_has_three_sheets(admin_session):
    r = admin_session.get(f"{API}/skus/sample-template")
    assert r.status_code == 200
    wb = openpyxl.load_workbook(io.BytesIO(r.content))
    names = [s.strip() for s in wb.sheetnames]
    assert "SKU Master" in names
    assert "Assembly Items" in names
    assert "Packaging Items" in names
    assert "Instructions" in names
    # Header check on SKU Master
    ws = wb["SKU Master"]
    headers = [c.value for c in next(ws.iter_rows(max_row=1))]
    assert "Units per Carton" in headers


def test_list_skus_has_new_fields(admin_session):
    r = admin_session.get(f"{API}/skus")
    assert r.status_code == 200
    skus = r.json()
    assert len(skus) > 0
    s = skus[0]
    # New fields should be present and not crash
    assert "units_per_carton" in s
    assert "assembly_items" in s
    assert "packaging_items" in s


def test_create_sku_with_three_sections_and_persist(admin_session):
    # Get a component & packaging to reference
    comps = admin_session.get(f"{API}/components").json()
    packs = admin_session.get(f"{API}/packagings").json()
    assert comps and packs, "Need at least 1 component and 1 packaging seeded"
    c1 = comps[0]
    c2 = comps[1] if len(comps) > 1 else comps[0]
    pkg = next((p for p in packs if p["code"] == "PKG-HMBAG-S"), packs[0])

    code = f"TEST-SKU-3SEC-{int(time.time())}"
    payload = {
        "code": code,
        "name": "Test 3-Section SKU",
        "collection": "Test",
        "size": "M",
        "finish": "Polished",
        "production_category": "Cast Brass",
        "product_type": "Door Handle",
        "units_per_carton": 20,
        "bom": [{
            "component_id": c1["id"], "component_code": c1["code"],
            "component_name": c1["name"], "qty_per_sku": 2,
        }],
        "assembly_items": [{
            "component_id": c2["id"], "component_code": c2["code"],
            "component_name": c2["name"], "qty_per_sku": 4,
        }],
        "packaging_items": [{
            "packaging_id": pkg["id"], "packaging_code": pkg["code"],
            "packaging_name": pkg["name"], "qty_per_sku": 1,
        }],
    }
    r = admin_session.post(f"{API}/skus", json=payload)
    assert r.status_code == 200, r.text
    created = r.json()
    assert created["units_per_carton"] == 20
    assert len(created["bom"]) == 1
    assert len(created["assembly_items"]) == 1
    assert len(created["packaging_items"]) == 1
    sku_id = created["id"]

    # GET to verify persistence
    listed = admin_session.get(f"{API}/skus").json()
    fetched = next((s for s in listed if s["id"] == sku_id), None)
    assert fetched is not None
    assert fetched["units_per_carton"] == 20
    assert len(fetched["assembly_items"]) == 1
    assert fetched["packaging_items"][0]["packaging_code"] == pkg["code"]

    # Cleanup
    admin_session.delete(f"{API}/skus/{sku_id}")


def test_sku_bulk_upload_multi_sheet(admin_session):
    """Upload the sample template - tests parsing all 3 sheets. Returns missing_components and missing_packagings."""
    r = admin_session.get(f"{API}/skus/sample-template")
    assert r.status_code == 200
    files = {"file": ("sku_master_template.xlsx", r.content,
                      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")}
    r2 = admin_session.post(f"{API}/skus/upload", files=files)
    assert r2.status_code == 200, r2.text
    body = r2.json()
    assert "missing_components" in body
    assert "missing_packagings" in body
    assert "created" in body and "updated" in body
