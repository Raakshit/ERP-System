"""Backend E2E tests for MRP Phase 2 — Suppliers & Purchase Requisitions."""
import os
import time
import uuid
import pytest
import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL", "").rstrip("/")
if not BASE_URL:
    try:
        with open("/app/frontend/.env") as f:
            for line in f:
                if line.startswith("REACT_APP_BACKEND_URL="):
                    BASE_URL = line.split("=", 1)[1].strip().rstrip("/")
                    break
    except Exception:
        pass

API = f"{BASE_URL}/api"

ADMIN = {"email": "admin@prodflow.com", "password": "admin123"}
SUPER = {"email": "supervisor@prodflow.com", "password": "super123"}
MANAGER = {"email": "manager@prodflow.com", "password": "mgr123"}


def _login(creds):
    s = requests.Session()
    r = s.post(f"{API}/auth/login", json=creds, timeout=15)
    assert r.status_code == 200, f"login failed: {r.status_code} {r.text}"
    return s


@pytest.fixture(scope="module")
def admin():
    return _login(ADMIN)


@pytest.fixture(scope="module")
def supervisor():
    return _login(SUPER)


@pytest.fixture(scope="module")
def manager():
    # Manager may not exist if seed doesn't include it
    s = requests.Session()
    r = s.post(f"{API}/auth/login", json=MANAGER, timeout=15)
    if r.status_code != 200:
        pytest.skip(f"Manager not seeded: {r.status_code}")
    return s


@pytest.fixture(scope="module")
def non_hw_components(admin):
    """Return at least 3 non-Hardware components for PR lines."""
    r = admin.get(f"{API}/components", timeout=15)
    assert r.status_code == 200
    comps = r.json()
    non_hw = [c for c in comps if (c.get("category") or "").lower() != "hardware"]
    if len(non_hw) < 3:
        # Fall back to any non-Hardware-tagged - use first 3
        non_hw = comps[:3]
    assert len(non_hw) >= 3, "Need at least 3 components in DB"
    return non_hw


# ---------------- SUPPLIERS ----------------
class TestSuppliers:
    _created_ids: list = []

    def test_supplier_crud(self, admin, non_hw_components):
        ts = int(time.time())
        code = f"TEST-SUP-{ts}"
        comp_ids = [non_hw_components[0]["id"], non_hw_components[1]["id"]]
        # CREATE
        r = admin.post(f"{API}/suppliers", json={
            "code": code, "name": "Test Vendor",
            "lead_time_days": 5, "payment_terms": "Net 30",
            "components_supplied": comp_ids,
        }, timeout=10)
        assert r.status_code == 200, r.text
        sup = r.json()
        assert sup["code"] == code.upper()
        assert sup["lead_time_days"] == 5
        assert len(sup["components_supplied"]) == 2
        sid = sup["id"]
        TestSuppliers._created_ids.append(sid)

        # GET LIST – verify persistence
        r = admin.get(f"{API}/suppliers", timeout=10)
        assert r.status_code == 200
        assert any(x["id"] == sid for x in r.json())

        # DUPLICATE -> 409
        r = admin.post(f"{API}/suppliers", json={
            "code": code, "name": "Dup",
            "components_supplied": [],
        }, timeout=10)
        assert r.status_code == 409, r.text

        # UPDATE
        r = admin.put(f"{API}/suppliers/{sid}", json={
            "code": code, "name": "Test Vendor Updated",
            "lead_time_days": 7, "payment_terms": "Net 45",
            "components_supplied": [comp_ids[0]],
        }, timeout=10)
        assert r.status_code == 200, r.text
        assert r.json()["name"] == "Test Vendor Updated"
        assert len(r.json()["components_supplied"]) == 1

    def test_supervisor_can_edit(self, admin, supervisor, non_hw_components):
        ts = int(time.time())
        code = f"TEST-SUP-EDIT-{ts}"
        r = admin.post(f"{API}/suppliers", json={
            "code": code, "name": "S Edit",
            "components_supplied": [],
        }, timeout=10)
        assert r.status_code == 200
        sid = r.json()["id"]
        TestSuppliers._created_ids.append(sid)

        # Supervisor PUT
        r = supervisor.put(f"{API}/suppliers/{sid}", json={
            "code": code, "name": "S Edit by Super",
            "components_supplied": [],
        }, timeout=10)
        assert r.status_code == 200
        assert r.json()["name"] == "S Edit by Super"

    def test_supervisor_cannot_delete(self, admin, supervisor):
        ts = int(time.time())
        code = f"TEST-SUP-DEL-{ts}"
        r = admin.post(f"{API}/suppliers", json={
            "code": code, "name": "Del Test",
            "components_supplied": [],
        }, timeout=10)
        sid = r.json()["id"]
        TestSuppliers._created_ids.append(sid)

        # Supervisor DELETE -> 403
        r = supervisor.delete(f"{API}/suppliers/{sid}", timeout=10)
        assert r.status_code == 403, r.text

        # Admin DELETE -> 200
        r = admin.delete(f"{API}/suppliers/{sid}", timeout=10)
        assert r.status_code == 200
        TestSuppliers._created_ids.remove(sid)

    def test_manager_can_get_but_not_create(self, manager):
        # GET allowed
        r = manager.get(f"{API}/suppliers", timeout=10)
        assert r.status_code == 200
        # POST forbidden
        r = manager.post(f"{API}/suppliers", json={
            "code": "MGR-NOPE", "name": "x", "components_supplied": [],
        }, timeout=10)
        assert r.status_code == 403

    @classmethod
    def teardown_class(cls):
        # Cleanup any remaining suppliers (some may be referenced by PRs and blocked - ignore failures)
        s = _login(ADMIN)
        for sid in cls._created_ids:
            try:
                s.delete(f"{API}/suppliers/{sid}", timeout=10)
            except Exception:
                pass


# ---------------- PURCHASE REQUISITIONS ----------------
@pytest.fixture(scope="module")
def pr_supplier(admin, non_hw_components):
    code = f"TEST-PR-SUP-{uuid.uuid4().hex[:8]}"
    r = admin.post(f"{API}/suppliers", json={
        "code": code, "name": "PR Vendor",
        "lead_time_days": 10, "payment_terms": "Net 30",
        "components_supplied": [c["id"] for c in non_hw_components[:3]],
    }, timeout=10)
    assert r.status_code == 200
    sup = r.json()
    yield sup
    # Try to delete (will fail if PRs reference it — that's OK)
    try:
        admin.delete(f"{API}/suppliers/{sup['id']}", timeout=10)
    except Exception:
        pass


class TestPRCreateAndList:
    def test_create_pr_with_two_lines_auto_number(self, admin, pr_supplier, non_hw_components):
        c1, c2 = non_hw_components[0], non_hw_components[1]
        r = admin.post(f"{API}/purchase-requisitions", json={
            "supplier_id": pr_supplier["id"],
            "lines": [
                {"component_id": c1["id"], "qty": 10, "rate": 5.0},
                {"component_id": c2["id"], "qty": 4, "rate": 2.5},
            ],
        }, timeout=15)
        assert r.status_code == 200, r.text
        pr = r.json()
        # auto pr_number PR-YYYY-####
        assert pr["pr_number"].startswith("SPO-2026-"), pr["pr_number"]
        parts = pr["pr_number"].split("-")
        assert len(parts) == 3 and len(parts[2]) == 4 and parts[2].isdigit()
        # supplier metadata enriched
        assert pr["supplier_code"] == pr_supplier["code"]
        assert pr["supplier_name"] == pr_supplier["name"]
        assert pr["supplier_lead_time_days"] == 10
        # subtotal = 10*5 + 4*2.5 = 60
        assert abs(pr["subtotal"] - 60.0) < 0.01
        assert pr["status"] == "draft"
        assert len(pr["lines"]) == 2
        # cleanup
        admin.delete(f"{API}/purchase-requisitions/{pr['id']}", timeout=10)

    def test_create_pr_empty_lines_400(self, admin, pr_supplier):
        r = admin.post(f"{API}/purchase-requisitions", json={
            "supplier_id": pr_supplier["id"], "lines": [],
        }, timeout=10)
        assert r.status_code == 400, r.text

    def test_create_pr_invalid_component_400(self, admin, pr_supplier):
        r = admin.post(f"{API}/purchase-requisitions", json={
            "supplier_id": pr_supplier["id"],
            "lines": [{"component_id": "non-existent-id", "qty": 5, "rate": 1}],
        }, timeout=10)
        assert r.status_code == 400, r.text

    def test_create_pr_qty_zero_400(self, admin, pr_supplier, non_hw_components):
        r = admin.post(f"{API}/purchase-requisitions", json={
            "supplier_id": pr_supplier["id"],
            "lines": [{"component_id": non_hw_components[0]["id"], "qty": 0, "rate": 1}],
        }, timeout=10)
        assert r.status_code == 400, r.text

    def test_list_filters(self, admin, pr_supplier, non_hw_components):
        # Create a draft PR
        r = admin.post(f"{API}/purchase-requisitions", json={
            "supplier_id": pr_supplier["id"],
            "lines": [{"component_id": non_hw_components[0]["id"], "qty": 3, "rate": 1}],
        }, timeout=10)
        assert r.status_code == 200
        pr_id = r.json()["id"]

        # Filter by status=draft
        r = admin.get(f"{API}/purchase-requisitions?status=draft", timeout=10)
        assert r.status_code == 200
        assert all(p["status"] == "draft" for p in r.json())
        assert any(p["id"] == pr_id for p in r.json())

        # Filter by supplier_id
        r = admin.get(f"{API}/purchase-requisitions?supplier_id={pr_supplier['id']}", timeout=10)
        assert r.status_code == 200
        assert all(p["supplier_id"] == pr_supplier["id"] for p in r.json())

        # Cleanup
        admin.delete(f"{API}/purchase-requisitions/{pr_id}", timeout=10)

    def test_manager_cannot_create_pr(self, manager, pr_supplier, non_hw_components):
        r = manager.post(f"{API}/purchase-requisitions", json={
            "supplier_id": pr_supplier["id"],
            "lines": [{"component_id": non_hw_components[0]["id"], "qty": 1, "rate": 1}],
        }, timeout=10)
        assert r.status_code == 403


class TestPRLifecycle:
    @pytest.fixture
    def fresh_pr(self, admin, pr_supplier, non_hw_components):
        c = non_hw_components[0]
        r = admin.post(f"{API}/purchase-requisitions", json={
            "supplier_id": pr_supplier["id"],
            "lines": [{"component_id": c["id"], "qty": 100, "rate": 1.0}],
        }, timeout=10)
        assert r.status_code == 200
        pr = r.json()
        yield pr
        # cleanup attempt
        try:
            admin.delete(f"{API}/purchase-requisitions/{pr['id']}", timeout=10)
        except Exception:
            pass

    def test_update_draft_then_400_after_send(self, admin, fresh_pr, pr_supplier, non_hw_components):
        pr_id = fresh_pr["id"]
        c = non_hw_components[0]
        # Update draft – OK
        r = admin.put(f"{API}/purchase-requisitions/{pr_id}", json={
            "supplier_id": pr_supplier["id"],
            "notes": "edited",
            "lines": [{"component_id": c["id"], "qty": 100, "rate": 1.5}],
        }, timeout=10)
        assert r.status_code == 200
        assert r.json()["notes"] == "edited"
        # subtotal updated
        assert abs(r.json()["subtotal"] - 150.0) < 0.01

        # Send
        r = admin.post(f"{API}/purchase-requisitions/{pr_id}/send", timeout=10)
        assert r.status_code == 200
        assert r.json()["status"] == "sent"
        assert r.json()["sent_at"]

        # Update after send -> 400
        r = admin.put(f"{API}/purchase-requisitions/{pr_id}", json={
            "supplier_id": pr_supplier["id"],
            "lines": [{"component_id": c["id"], "qty": 100, "rate": 2.0}],
        }, timeout=10)
        assert r.status_code == 400

        # Send again -> 400
        r = admin.post(f"{API}/purchase-requisitions/{pr_id}/send", timeout=10)
        assert r.status_code == 400

        # Delete after send -> 400
        r = admin.delete(f"{API}/purchase-requisitions/{pr_id}", timeout=10)
        assert r.status_code == 400

    def test_partial_then_full_receipt_creates_inventory_adjustments(
        self, admin, fresh_pr, pr_supplier
    ):
        pr_id = fresh_pr["id"]
        line_id = fresh_pr["lines"][0]["id"]
        comp_id = fresh_pr["lines"][0]["component_id"]

        # Send first
        r = admin.post(f"{API}/purchase-requisitions/{pr_id}/send", timeout=10)
        assert r.status_code == 200

        # Receive 60 of 100 -> partial
        r = admin.post(f"{API}/purchase-requisitions/{pr_id}/receive", json={
            "lines": [{"line_id": line_id, "qty_received": 60}],
            "invoice_no": "INV-T1",
        }, timeout=10)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["status"] == "partial"
        assert body["lines"][0]["received_qty"] == 60
        assert body["last_received_at"]

        # Receive 40 more -> received
        r = admin.post(f"{API}/purchase-requisitions/{pr_id}/receive", json={
            "lines": [{"line_id": line_id, "qty_received": 40}],
            "invoice_no": "INV-T2",
        }, timeout=10)
        assert r.status_code == 200, r.text
        assert r.json()["status"] == "received"
        assert r.json()["lines"][0]["received_qty"] == 100

        # Receive again -> 400
        r = admin.post(f"{API}/purchase-requisitions/{pr_id}/receive", json={
            "lines": [{"line_id": line_id, "qty_received": 5}],
        }, timeout=10)
        assert r.status_code == 400
        assert "received" in r.json()["detail"].lower()

        # Verify inventory_adjustments docs created (client_code=GLOBAL)
        r = admin.get(
            f"{API}/wip/component-inventory/adjustments?client_code=GLOBAL&component_id={comp_id}",
            timeout=10,
        )
        assert r.status_code == 200
        adjs = r.json()
        pr_adjs = [a for a in adjs if a.get("pr_id") == pr_id and a.get("type") == "receipt"]
        assert len(pr_adjs) == 2, f"expected 2 receipt adj docs, got {len(pr_adjs)}"
        assert sum(a["qty"] for a in pr_adjs) == 100

    def test_receipt_exceeds_remaining_returns_400(self, admin, fresh_pr):
        pr_id = fresh_pr["id"]
        line_id = fresh_pr["lines"][0]["id"]
        # Send first
        admin.post(f"{API}/purchase-requisitions/{pr_id}/send", timeout=10)
        # Try to receive 150 vs qty=100
        r = admin.post(f"{API}/purchase-requisitions/{pr_id}/receive", json={
            "lines": [{"line_id": line_id, "qty_received": 150}],
        }, timeout=10)
        assert r.status_code == 400, r.text
        assert "exceeds" in r.json()["detail"].lower()

    def test_receive_on_draft_returns_400(self, admin, fresh_pr):
        pr_id = fresh_pr["id"]
        line_id = fresh_pr["lines"][0]["id"]
        # Don't send. Try receive.
        r = admin.post(f"{API}/purchase-requisitions/{pr_id}/receive", json={
            "lines": [{"line_id": line_id, "qty_received": 10}],
        }, timeout=10)
        assert r.status_code == 400

    def test_close_works_on_sent_not_on_draft(self, admin, pr_supplier, non_hw_components):
        c = non_hw_components[0]
        # PR-1 -> draft, attempt close (per PRD this should be 400)
        r = admin.post(f"{API}/purchase-requisitions", json={
            "supplier_id": pr_supplier["id"],
            "lines": [{"component_id": c["id"], "qty": 5, "rate": 1}],
        }, timeout=10)
        pr1 = r.json()
        r = admin.post(f"{API}/purchase-requisitions/{pr1['id']}/close", timeout=10)
        # NOTE: Spec says close should fail on draft. Capture actual behavior.
        # Current backend allows closing from draft (no guard).
        # We assert the spec behavior; if backend allows, this test will FAIL and reveal the gap.
        assert r.status_code == 400, (
            f"SPEC VIOLATION: close on draft returned {r.status_code} "
            f"(spec requires 400). Body: {r.text}"
        )
        # Cleanup either way
        admin.post(f"{API}/purchase-requisitions/{pr1['id']}/close", timeout=10)
        admin.delete(f"{API}/purchase-requisitions/{pr1['id']}", timeout=10)

        # PR-2 -> sent then close
        r = admin.post(f"{API}/purchase-requisitions", json={
            "supplier_id": pr_supplier["id"],
            "lines": [{"component_id": c["id"], "qty": 5, "rate": 1}],
        }, timeout=10)
        pr2 = r.json()
        admin.post(f"{API}/purchase-requisitions/{pr2['id']}/send", timeout=10)
        r = admin.post(f"{API}/purchase-requisitions/{pr2['id']}/close", timeout=10)
        assert r.status_code == 200
        assert r.json()["status"] == "closed"

    def test_delete_draft_ok(self, admin, pr_supplier, non_hw_components):
        c = non_hw_components[0]
        r = admin.post(f"{API}/purchase-requisitions", json={
            "supplier_id": pr_supplier["id"],
            "lines": [{"component_id": c["id"], "qty": 5, "rate": 1}],
        }, timeout=10)
        pr_id = r.json()["id"]
        r = admin.delete(f"{API}/purchase-requisitions/{pr_id}", timeout=10)
        assert r.status_code == 200
        # Verify gone
        r = admin.get(f"{API}/purchase-requisitions/{pr_id}", timeout=10)
        assert r.status_code == 404


class TestSupplierDeleteBlocked:
    def test_cannot_delete_supplier_with_pr(self, admin, non_hw_components):
        ts = int(time.time())
        # Create supplier
        r = admin.post(f"{API}/suppliers", json={
            "code": f"TEST-LK-{ts}", "name": "Locked Vendor",
            "components_supplied": [non_hw_components[0]["id"]],
        }, timeout=10)
        assert r.status_code == 200
        sid = r.json()["id"]
        # Create PR using this supplier
        r = admin.post(f"{API}/purchase-requisitions", json={
            "supplier_id": sid,
            "lines": [{"component_id": non_hw_components[0]["id"], "qty": 1, "rate": 1}],
        }, timeout=10)
        assert r.status_code == 200
        pr_id = r.json()["id"]
        # Try delete -> 400
        r = admin.delete(f"{API}/suppliers/{sid}", timeout=10)
        assert r.status_code == 400, r.text
        assert "cannot delete" in r.json()["detail"].lower() or "used" in r.json()["detail"].lower()
        # Cleanup
        admin.delete(f"{API}/purchase-requisitions/{pr_id}", timeout=10)
        admin.delete(f"{API}/suppliers/{sid}", timeout=10)
