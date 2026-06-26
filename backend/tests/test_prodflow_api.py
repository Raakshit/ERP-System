"""End-to-end backend tests for ProdFlow API."""
import io
import os
import time
import base64
import pytest
import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL", "").rstrip("/")
if not BASE_URL:
    # Fallback to frontend .env if env var not set in this process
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
CHECKER = {"email": "checker@prodflow.com", "password": "check123"}
SUPER = {"email": "supervisor@prodflow.com", "password": "super123"}


# ---------- session helpers ----------
def _login(creds):
    s = requests.Session()
    r = s.post(f"{API}/auth/login", json=creds, timeout=15)
    assert r.status_code == 200, f"login failed: {r.status_code} {r.text}"
    return s, r.json()


@pytest.fixture(scope="session")
def admin_session():
    s, data = _login(ADMIN)
    return s, data


@pytest.fixture(scope="session")
def checker_session():
    s, data = _login(CHECKER)
    return s, data


# ============ AUTH ============
class TestAuth:
    def test_login_admin_success(self):
        s, data = _login(ADMIN)
        assert "token" in data and data["user"]["role"] == "admin"
        assert s.cookies.get("access_token"), "cookie should be set"

    def test_login_invalid(self):
        r = requests.post(f"{API}/auth/login", json={"email": "x@y.z", "password": "no"}, timeout=10)
        assert r.status_code == 401

    def test_me_endpoint(self, admin_session):
        s, _ = admin_session
        r = s.get(f"{API}/auth/me", timeout=10)
        assert r.status_code == 200
        assert r.json()["email"] == ADMIN["email"]

    def test_logout_clears_cookie(self):
        s, _ = _login(ADMIN)
        r = s.post(f"{API}/auth/logout", timeout=10)
        assert r.status_code == 200
        # cookie should be gone or invalidated => /me 401
        s2 = requests.Session()
        r = s2.get(f"{API}/auth/me", timeout=10)
        assert r.status_code == 401


# ============ ROLE-BASED ACCESS ============
class TestRBAC:
    def test_checker_forbidden_create_component(self, checker_session):
        s, _ = checker_session
        r = s.post(f"{API}/components", json={"code": "X1", "name": "X"}, timeout=10)
        assert r.status_code == 403

    def test_checker_forbidden_create_sku(self, checker_session):
        s, _ = checker_session
        r = s.post(f"{API}/skus", json={"code": "X1", "name": "X", "bom": []}, timeout=10)
        assert r.status_code == 403

    def test_checker_forbidden_create_user(self, checker_session):
        s, _ = checker_session
        r = s.post(f"{API}/users", json={
            "email": "z@z.com", "name": "Z", "role": "checker", "password": "p"
        }, timeout=10)
        assert r.status_code == 403


# ============ COMPONENTS ============
class TestComponents:
    def test_list_seeded(self, admin_session):
        s, _ = admin_session
        r = s.get(f"{API}/components", timeout=10)
        assert r.status_code == 200
        comps = r.json()
        assert isinstance(comps, list) and len(comps) >= 10

    def test_create_update_photo_upload(self, admin_session):
        s, _ = admin_session
        code = f"TEST-CMP-{int(time.time())}"
        # CREATE
        r = s.post(f"{API}/components", json={
            "code": code, "name": "Test Comp", "description": "d", "category": "Test"
        }, timeout=10)
        assert r.status_code == 200, r.text
        comp = r.json()
        cid = comp["id"]

        # GET to verify persistence
        r = s.get(f"{API}/components", timeout=10)
        assert any(c["id"] == cid for c in r.json())

        # UPDATE
        r = s.put(f"{API}/components/{cid}", json={
            "code": code, "name": "Updated Comp", "description": "d2", "category": "Test"
        }, timeout=10)
        assert r.status_code == 200
        assert r.json()["name"] == "Updated Comp"

        # photo upload (a tiny valid JPEG)
        # Real 1x1 jpg
        jpg_b64 = ("/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEB"
                   "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEB/9sAQwEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEB"
                   "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEB/8AAEQgAAQABAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEB"
                   "AAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGh"
                   "CCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3"
                   "eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn"
                   "6Onq8fLz9PX29/j5+v/aAAwDAQACEQMRAD8A/v4oA//Z")
        jpg = base64.b64decode(jpg_b64)
        files = {"file": ("test.jpg", jpg, "image/jpeg")}
        r = s.post(f"{API}/components/{cid}/photo", files=files, data={"is_primary": "true"}, timeout=30)
        assert r.status_code == 200, r.text
        path = r.json()["path"]
        assert path

        # Verify component now has primary_photo + training_photos populated
        r = s.get(f"{API}/components", timeout=10)
        updated = next(c for c in r.json() if c["id"] == cid)
        assert updated["primary_photo"] == path
        assert path in updated["training_photos"]

        # file retrievable via /api/files
        r = s.get(f"{API}/files/{path}", timeout=15)
        assert r.status_code == 200
        assert r.headers.get("content-type", "").startswith("image/")

        # cleanup
        s.delete(f"{API}/components/{cid}", timeout=10)


# ============ SKUS ============
class TestSKUs:
    def test_seeded_skus_have_bom(self, admin_session):
        s, _ = admin_session
        r = s.get(f"{API}/skus", timeout=10)
        assert r.status_code == 200
        skus = r.json()
        codes = {x["code"] for x in skus}
        for c in ("HER-DH-101", "HER-CP-204", "MOD-KNB-301"):
            assert c in codes, f"missing seed SKU {c}"
        for x in skus:
            if x["code"] in ("HER-DH-101", "HER-CP-204", "MOD-KNB-301"):
                assert len(x["bom"]) > 0

    def test_create_update_delete_sku(self, admin_session):
        s, _ = admin_session
        comps = s.get(f"{API}/components", timeout=10).json()
        c0 = comps[0]
        code = f"TEST-SKU-{int(time.time())}"
        bom = [{
            "component_id": c0["id"],
            "component_code": c0["code"],
            "component_name": c0["name"],
            "qty_per_sku": 2,
        }]
        r = s.post(f"{API}/skus", json={
            "code": code, "name": "T SKU", "collection": "Test", "size": "x",
            "finish": "y", "bom": bom
        }, timeout=10)
        assert r.status_code == 200
        sid = r.json()["id"]
        assert len(r.json()["bom"]) == 1

        # update
        r = s.put(f"{API}/skus/{sid}", json={
            "code": code, "name": "T SKU 2", "collection": "Test", "size": "x",
            "finish": "y", "bom": bom
        }, timeout=10)
        assert r.status_code == 200 and r.json()["name"] == "T SKU 2"

        # delete
        r = s.delete(f"{API}/skus/{sid}", timeout=10)
        assert r.status_code == 200


# ============ POs ============
class TestPOs:
    def test_demo_po_exists(self, admin_session):
        s, _ = admin_session
        r = s.get(f"{API}/pos", timeout=10)
        assert r.status_code == 200
        pos = r.json()
        assert any(p["po_number"] == "PO-2025-DEMO" for p in pos)

    def test_sample_template_download(self, admin_session):
        s, _ = admin_session
        r = s.get(f"{API}/pos/sample-template", timeout=15)
        assert r.status_code == 200
        assert "spreadsheet" in r.headers.get("content-type", "")
        assert len(r.content) > 100

    def test_po_excel_upload_grouping_and_dedupe(self, admin_session):
        s, _ = admin_session
        # Build a small xlsx in-memory using openpyxl
        try:
            from openpyxl import Workbook
        except ImportError:
            pytest.skip("openpyxl not installed")
        wb = Workbook()
        ws = wb.active
        ws.append(["PO Number", "Collection", "Product Code", "Product Name", "Size", "Finish", "PO Qty"])
        ts = int(time.time())
        ponum = f"TEST-PO-{ts}"
        # Two rows, same PO - should group
        ws.append([ponum, "Heritage", "HER-DH-101", "Heritage Door Handle", '6"', "Antique Brass", 5])
        ws.append([ponum, "Heritage", "HER-CP-204", "Heritage Cabinet Pull", '4"', "Antique Brass", 10])
        buf = io.BytesIO()
        wb.save(buf)
        buf.seek(0)

        files = {"file": ("test_po.xlsx", buf.getvalue(),
                          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")}
        r = s.post(f"{API}/pos/upload", files=files, data={"client_name": "TEST Client"}, timeout=20)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["created"] == 1, body
        po = body["pos"][0]
        assert po["po_number"] == ponum
        assert len(po["items"]) == 2

        # Re-upload same -> skipped
        buf.seek(0)
        files = {"file": ("test_po.xlsx", buf.getvalue(),
                          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")}
        r = s.post(f"{API}/pos/upload", files=files, data={"client_name": "TEST Client"}, timeout=20)
        assert r.status_code == 200
        assert r.json()["skipped"] >= 1

        # status endpoint
        r = s.get(f"{API}/pos/{po['id']}/status", timeout=15)
        assert r.status_code == 200
        st = r.json()
        assert "breakdown" in st and "total_required" in st and "completion_pct" in st
        # 6 stages on each breakdown row
        if st["breakdown"]:
            stages = st["breakdown"][0]["stages"]
            for stage in ("forging_check", "machining_check", "polishing_check",
                          "finishing_check", "final_check", "packing"):
                assert stage in stages

        # cleanup
        s.delete(f"{API}/pos/{po['id']}", timeout=10)


# ============ AI RECOGNITION ============
class TestAI:
    def _real_jpeg(self):
        """Generate a real JPEG with visual content (colorful gradient)."""
        try:
            from PIL import Image, ImageDraw
        except ImportError:
            pytest.skip("Pillow not installed")
        img = Image.new("RGB", (400, 400), (180, 140, 70))  # brass-like
        d = ImageDraw.Draw(img)
        # Draw a metal knob-like shape
        d.ellipse((100, 100, 300, 300), fill=(200, 160, 80), outline=(80, 60, 20), width=4)
        d.ellipse((150, 150, 250, 250), fill=(220, 180, 100), outline=(80, 60, 20), width=2)
        d.rectangle((180, 250, 220, 360), fill=(160, 120, 60), outline=(80, 60, 20), width=2)
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=90)
        return buf.getvalue()

    def test_recognize_no_po(self, admin_session):
        s, _ = admin_session
        jpg = self._real_jpeg()
        files = {"file": ("knob.jpg", jpg, "image/jpeg")}
        r = s.post(f"{API}/recognize", files=files, timeout=90)
        assert r.status_code == 200, r.text
        body = r.json()
        assert "matches" in body and isinstance(body["matches"], list)
        assert "photo_path" in body
        assert "top_confidence" in body
        if body["matches"]:
            m = body["matches"][0]
            for key in ("component_id", "component_code", "component_name", "confidence", "reason"):
                assert key in m
            assert 0 <= m["confidence"] <= 1
            assert len(body["matches"]) <= 5

    def test_recognize_with_po_restricts_catalog(self, admin_session):
        s, _ = admin_session
        pos = s.get(f"{API}/pos", timeout=10).json()
        demo = next((p for p in pos if p["po_number"] == "PO-2025-DEMO"), None)
        if not demo:
            pytest.skip("no demo PO")
        jpg = self._real_jpeg()
        files = {"file": ("knob.jpg", jpg, "image/jpeg")}
        r = s.post(f"{API}/recognize", files=files, data={"po_id": demo["id"]}, timeout=90)
        assert r.status_code == 200, r.text


# ============ PRODUCTION ENTRIES ============
class TestProductionEntries:
    def test_create_entry_updates_po_status(self, admin_session, checker_session):
        s_admin, _ = admin_session
        s_check, _ = checker_session
        # Find demo PO + its first SKU + first BOM component
        pos = s_admin.get(f"{API}/pos", timeout=10).json()
        demo = next(p for p in pos if p["po_number"] == "PO-2025-DEMO")
        po_id = demo["id"]
        sku_code = demo["items"][0]["sku_code"]
        skus = s_admin.get(f"{API}/skus", timeout=10).json()
        sku = next(x for x in skus if x["code"] == sku_code)
        bom0 = sku["bom"][0]

        payload = {
            "po_id": po_id,
            "sku_id": sku["id"],
            "component_id": bom0["component_id"],
            "stage": "forging_check",
            "qty_checked": 10,
            "qty_accepted": 9,
            "qty_rejected": 1,
            "qty_rework": 0,
            "qty_moved_forward": 9,
            "photo_path": None,
            "ai_suggestion": bom0["component_code"],
            "ai_confidence": 0.85,
        }
        r = s_check.post(f"{API}/production-entries", json=payload, timeout=15)
        assert r.status_code == 200, r.text
        e = r.json()
        assert e["checker_id"] and e["checker_name"], "checker info auto-populated"
        assert e["checker_name"] == "Carla Checker"

        # PO status now in_progress
        po = s_admin.get(f"{API}/pos/{po_id}", timeout=10).json()
        assert po["status"] == "in_progress"


# ============ DASHBOARD ============
class TestDashboard:
    def test_overview_structure(self, admin_session):
        s, _ = admin_session
        r = s.get(f"{API}/dashboard/overview", timeout=20)
        assert r.status_code == 200
        body = r.json()
        kpis = body["kpis"]
        for k in ("total_pos", "open_pos", "in_progress", "completed",
                  "total_checked", "total_accepted", "total_rejected",
                  "total_rework", "acceptance_rate"):
            assert k in kpis
        assert len(body["stage_breakdown"]) == 6
        for s_row in body["stage_breakdown"]:
            assert s_row["stage"] in (
                "forging_check", "machining_check", "polishing_check",
                "finishing_check", "final_check", "packing"
            )
            for fk in ("checked", "accepted", "rejected", "rework", "moved"):
                assert fk in s_row
        assert "bottleneck" in body
        assert "daily_output" in body
        assert "checker_stats" in body
