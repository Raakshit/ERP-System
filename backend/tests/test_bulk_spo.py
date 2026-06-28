"""
Tests for Bulk Create SPO flow:
- /api/mrp/shortages enriches rows with preferred_supplier_{id,code,name}
- Seed multi-supplier setup: assign 2 different preferred suppliers to 2 shortage components
- Verify multi-SPO creation via /api/purchase-requisitions
"""
import os
import requests
import pytest

def _load_backend_url():
    url = os.environ.get("REACT_APP_BACKEND_URL")
    if not url:
        env_path = "/app/frontend/.env"
        if os.path.exists(env_path):
            with open(env_path) as f:
                for line in f:
                    if line.startswith("REACT_APP_BACKEND_URL="):
                        url = line.split("=", 1)[1].strip()
                        break
    if not url:
        raise RuntimeError("REACT_APP_BACKEND_URL not set")
    return url.rstrip("/")


BASE_URL = _load_backend_url()
ADMIN = {"email": "admin@prodflow.com", "password": "admin123"}


@pytest.fixture(scope="module")
def client():
    s = requests.Session()
    r = s.post(f"{BASE_URL}/api/auth/login", json=ADMIN)
    assert r.status_code == 200, f"login failed: {r.status_code} {r.text}"
    token = r.json().get("token") or r.json().get("access_token")
    if token:
        s.headers["Authorization"] = f"Bearer {token}"
    return s


# --- Shortages endpoint enrichment ---
class TestShortagesEnrichment:
    def test_shortages_rows_have_supplier_fields(self, client):
        r = client.get(f"{BASE_URL}/api/mrp/shortages")
        assert r.status_code == 200, r.text
        body = r.json()
        assert "rows" in body
        if not body["rows"]:
            pytest.skip("No shortage rows present in dataset")
        for row in body["rows"]:
            assert "preferred_supplier_id" in row, f"missing preferred_supplier_id: {row}"
            assert "preferred_supplier_code" in row
            assert "preferred_supplier_name" in row


# --- Multi-supplier seed + bulk SPO creation ---
class TestBulkSPOFlow:
    @pytest.fixture(scope="class")
    def suppliers(self, client):
        # Make sure we have at least 2 suppliers
        r = client.get(f"{BASE_URL}/api/suppliers")
        assert r.status_code == 200
        sups = r.json()
        existing_codes = {s["code"]: s for s in sups}

        wanted = [
            ("SUP-TEST-A", "Test Supplier Alpha"),
            ("SUP-TEST-B", "Test Supplier Beta"),
        ]
        created = []
        for code, name in wanted:
            if code in existing_codes:
                created.append(existing_codes[code])
                continue
            payload = {"code": code, "name": name, "phone": "0000000000", "email": f"{code.lower()}@test.com"}
            cr = client.post(f"{BASE_URL}/api/suppliers", json=payload)
            assert cr.status_code in (200, 201), cr.text
            created.append(cr.json())
        assert len(created) >= 2
        return created

    @pytest.fixture(scope="class")
    def shortage_components(self, client, suppliers):
        # Pick two distinct shortage components and assign a default supplier to each
        r = client.get(f"{BASE_URL}/api/mrp/shortages")
        assert r.status_code == 200
        rows = r.json()["rows"]
        if len(rows) < 2:
            pytest.skip("Need >=2 shortage rows to test multi-supplier flow")
        a, b = rows[0], rows[1]

        # PATCH reorder-policy to set preferred_supplier_id
        for row, sup in [(a, suppliers[0]), (b, suppliers[1])]:
            pr = client.patch(
                f"{BASE_URL}/api/components/{row['component_id']}/reorder-policy",
                json={"preferred_supplier_id": sup["id"]},
            )
            assert pr.status_code in (200, 204), f"failed to set supplier on {row['component_code']}: {pr.status_code} {pr.text}"
        return [(a, suppliers[0]), (b, suppliers[1])]

    def test_shortages_reflect_assigned_suppliers(self, client, shortage_components):
        r = client.get(f"{BASE_URL}/api/mrp/shortages")
        assert r.status_code == 200
        rows = {row["component_id"]: row for row in r.json()["rows"]}
        for comp, sup in shortage_components:
            row = rows.get(comp["component_id"])
            assert row is not None, f"component {comp['component_code']} not in shortages"
            assert row["preferred_supplier_id"] == sup["id"], (
                f"expected supplier {sup['id']}, got {row['preferred_supplier_id']}"
            )
            assert row["preferred_supplier_code"] == sup["code"]
            assert row["preferred_supplier_name"] == sup["name"]

    def test_bulk_create_two_spos(self, client, shortage_components):
        created_prs = []
        for comp, sup in shortage_components:
            payload = {
                "supplier_id": sup["id"],
                "expected_date": None,
                "notes": "bulk-test",
                "source": "shortages-bulk",
                "lines": [{
                    "component_id": comp["component_id"],
                    "qty": max(1, int(comp.get("shortage") or 1)),
                    "rate": 0,
                    "scope": comp.get("scope") or "GLOBAL",
                }],
            }
            r = client.post(f"{BASE_URL}/api/purchase-requisitions", json=payload)
            assert r.status_code in (200, 201), f"PR create failed: {r.status_code} {r.text}"
            pr = r.json()
            assert pr.get("supplier_id") == sup["id"]
            assert len(pr.get("lines", [])) >= 1
            created_prs.append(pr)
        assert len(created_prs) == 2

        # Verify they show up in listing
        lr = client.get(f"{BASE_URL}/api/purchase-requisitions")
        assert lr.status_code == 200
        all_ids = {p["id"] for p in lr.json()}
        for pr in created_prs:
            assert pr["id"] in all_ids, f"PR {pr['id']} missing in listing"
