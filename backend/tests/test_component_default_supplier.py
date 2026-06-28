"""Tests for preferred_supplier_id (Default Supplier) on Components."""
import os
import time
import pytest
import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL", "").rstrip("/")
if not BASE_URL:
    # Fallback for in-container execution
    BASE_URL = "http://localhost:8001"


@pytest.fixture(scope="module")
def admin_token():
    r = requests.post(
        f"{BASE_URL}/api/auth/login",
        json={"email": "admin@prodflow.com", "password": "admin123"},
    )
    assert r.status_code == 200, f"login failed: {r.status_code} {r.text}"
    tok = r.json().get("token") or r.json().get("access_token")
    if not tok:
        # cookie based - use session
        pytest.skip("No token returned; cookie-based session not supported here")
    return tok


@pytest.fixture(scope="module")
def client(admin_token):
    s = requests.Session()
    s.headers.update({
        "Content-Type": "application/json",
        "Authorization": f"Bearer {admin_token}",
    })
    return s


@pytest.fixture(scope="module")
def supplier_id(client):
    code = f"TEST-SUP-DS-{int(time.time())}"
    r = client.post(
        f"{BASE_URL}/api/suppliers",
        json={
            "code": code,
            "name": "Default Supplier Test Co",
            "lead_time_days": 7,
            "components_supplied": [],
        },
    )
    assert r.status_code in (200, 201), f"create supplier: {r.status_code} {r.text}"
    sup = r.json()
    yield sup["id"]
    # cleanup
    try:
        client.delete(f"{BASE_URL}/api/suppliers/{sup['id']}")
    except Exception:
        pass


class TestComponentPreferredSupplier:
    """POST/GET/PUT /api/components should persist preferred_supplier_id."""

    def test_create_component_with_preferred_supplier(self, client, supplier_id):
        code = f"TEST-COMP-DS-{int(time.time())}"
        payload = {
            "code": code,
            "name": "TEST Default Supplier Component",
            "category": "Assembly",
            "subtype": "",
            "material": "Steel",
            "weight_kg": 0.1,
            "preferred_supplier_id": supplier_id,
        }
        r = client.post(f"{BASE_URL}/api/components", json=payload)
        assert r.status_code in (200, 201), f"create: {r.status_code} {r.text}"
        data = r.json()
        assert data["code"] == code
        assert data.get("preferred_supplier_id") == supplier_id
        comp_id = data["id"]

        # GET listing should contain it with same supplier
        rg = client.get(f"{BASE_URL}/api/components")
        assert rg.status_code == 200
        found = next((c for c in rg.json() if c["id"] == comp_id), None)
        assert found is not None
        assert found.get("preferred_supplier_id") == supplier_id

        # cleanup
        client.delete(f"{BASE_URL}/api/components/{comp_id}")

    def test_update_component_preferred_supplier(self, client, supplier_id):
        # create without preferred supplier
        code = f"TEST-COMP-DS2-{int(time.time())}"
        r = client.post(
            f"{BASE_URL}/api/components",
            json={
                "code": code,
                "name": "TEST Update Default Supplier",
                "category": "Fasteners",
                "preferred_supplier_id": "",
            },
        )
        assert r.status_code in (200, 201)
        comp = r.json()
        assert comp.get("preferred_supplier_id", "") == ""
        comp_id = comp["id"]

        # update with preferred supplier
        up = client.put(
            f"{BASE_URL}/api/components/{comp_id}",
            json={
                "code": code,
                "name": "TEST Update Default Supplier",
                "category": "Fasteners",
                "preferred_supplier_id": supplier_id,
            },
        )
        assert up.status_code == 200, f"update: {up.status_code} {up.text}"
        assert up.json().get("preferred_supplier_id") == supplier_id

        # verify via GET list
        rg = client.get(f"{BASE_URL}/api/components")
        found = next((c for c in rg.json() if c["id"] == comp_id), None)
        assert found is not None
        assert found.get("preferred_supplier_id") == supplier_id

        # clear it
        clr = client.put(
            f"{BASE_URL}/api/components/{comp_id}",
            json={
                "code": code,
                "name": "TEST Update Default Supplier",
                "category": "Fasteners",
                "preferred_supplier_id": "",
            },
        )
        assert clr.status_code == 200
        assert clr.json().get("preferred_supplier_id", "") == ""

        # cleanup
        client.delete(f"{BASE_URL}/api/components/{comp_id}")
