"""Main FastAPI server for ProdFlow factory production tracking app."""
from dotenv import load_dotenv
from pathlib import Path

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

import logging
import math
import os
import uuid
from datetime import datetime, timezone, timedelta
from typing import List, Optional

from fastapi import (
    Depends,
    FastAPI,
    APIRouter,
    File,
    Form,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
)
from fastapi.responses import StreamingResponse, HTMLResponse
from motor.motor_asyncio import AsyncIOMotorClient
from pydantic import BaseModel
from starlette.middleware.cors import CORSMiddleware
import io

from ai_recognition import recognize_component
from auth import (
    auth_dependency,
    create_access_token,
    hash_password,
    require_role,
    verify_password,
)
from excel_parser import (
    build_component_sample_template,
    build_sample_template,
    build_sku_sample_template,
    parse_component_excel,
    parse_po_excel,
    parse_sku_excel,
)
from models import (
    BOMItem,
    BOMTemplateApply,
    BOMTemplateCreate,
    COMPONENT_CATEGORIES,
    ComponentCreate,
    ComponentSubtypeCreate,
    PRODUCTION_STAGES,
    STAGE_LABELS,
    ProductionEntryCreate,
    SKUCreate,
    UserCreate,
    new_id,
    now_iso,
)
from seed_data import seed_admin_user, seed_demo_data
from storage import APP_NAME, get_object, guess_mime, init_storage, put_object

logger = logging.getLogger("prodflow")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s | %(message)s")

# ---------- App & DB ----------
mongo_url = os.environ["MONGO_URL"]
client = AsyncIOMotorClient(mongo_url)
db = client[os.environ["DB_NAME"]]

app = FastAPI(title="ProdFlow API")
app.state.db = db

api = APIRouter(prefix="/api")


@app.on_event("startup")
async def on_startup():
    # indexes
    await db.users.create_index("email", unique=True)
    await db.components.create_index("code", unique=True)
    await db.skus.create_index("code", unique=True)
    await db.pos.create_index("po_number")
    await db.production_entries.create_index("po_id")
    await db.production_entries.create_index([("created_at", -1)])
    await db.clients.create_index("code", unique=True)
    await db.finishes.create_index("code", unique=True)

    # storage
    init_storage()

    # One-time data migration: rename weight_grams → weight_kg (÷1000), net_weight_grams → net_weight_kg (÷1000)
    await _migrate_weight_units(db)

    # Migration: rename legacy production stage key `final_check` → `assembly`
    res = await db.production_entries.update_many(
        {"stage": "final_check"}, {"$set": {"stage": "assembly"}}
    )
    if res.modified_count:
        logger.info(f"Migrated {res.modified_count} production entries: final_check → assembly")

    # One-time migration: legacy POs using status "open" become "confirmed" so
    # they continue to count toward MRP demand. New POs created post-migration
    # start as "draft" and require explicit confirmation.
    open_res = await db.pos.update_many({"status": "open"}, {"$set": {"status": "confirmed"}})
    if open_res.modified_count:
        logger.info(f"Migrated {open_res.modified_count} POs: open → confirmed")

    # Seed default component subtypes (idempotent)
    await _seed_component_subtypes(db)

    # seed
    await seed_admin_user(db)
    await seed_demo_data(db)

    # Write test credentials
    try:
        creds_dir = Path("/app/memory")
        creds_dir.mkdir(parents=True, exist_ok=True)
        (creds_dir / "test_credentials.md").write_text(
            "# Test Credentials\n\n"
            "## Admin\n- Email: admin@prodflow.com\n- Password: admin123\n- Role: admin\n\n"
            "## Supervisor\n- Email: supervisor@prodflow.com\n- Password: super123\n- Role: supervisor\n\n"
            "## Checker\n- Email: checker@prodflow.com\n- Password: check123\n- Role: checker\n\n"
            "## Manager\n- Email: manager@prodflow.com\n- Password: mgr123\n- Role: manager\n\n"
            "## Auth Endpoints\n- POST /api/auth/login\n- POST /api/auth/logout\n- GET /api/auth/me\n"
        )
    except Exception as e:
        logger.warning(f"Could not write test_credentials.md: {e}")

    logger.info("Startup complete")


@app.on_event("shutdown")
async def on_shutdown():
    client.close()


async def _migrate_weight_units(db):
    """Idempotent startup migrations:
       1. weight_grams → weight_kg (÷1000) on packagings + skus (legacy field name)
       2. Normalize component categories: 'Hardware Items'→'Hardware', 'Assembly Items'→'Assembly',
          'Packing Items'/'Packaging Items'→'Packaging'
       3. Fold legacy `packagings` collection into `components` (category='Packaging') — preserving ids
       4. SKU.packaging_items: rename packaging_id/code/name → component_id/code/name; add empty fasteners_items
    """
    # 1a. Legacy packagings collection: convert weight_grams → weight_kg
    n = 0
    async for p in db.packagings.find({"weight_grams": {"$exists": True}}, {"_id": 0, "id": 1, "weight_grams": 1}):
        await db.packagings.update_one(
            {"id": p["id"]},
            {"$set": {"weight_kg": round((p.get("weight_grams") or 0) / 1000.0, 6)}, "$unset": {"weight_grams": ""}},
        )
        n += 1
    if n:
        logger.info(f"Migrated weight_grams → weight_kg on {n} packagings")

    # 1b. SKU net_weight_grams → net_weight_kg
    n = 0
    async for s in db.skus.find({"net_weight_grams": {"$exists": True}}, {"_id": 0, "id": 1, "net_weight_grams": 1}):
        await db.skus.update_one(
            {"id": s["id"]},
            {"$set": {"net_weight_kg": round((s.get("net_weight_grams") or 0) / 1000.0, 6)}, "$unset": {"net_weight_grams": ""}},
        )
        n += 1
    if n:
        logger.info(f"Migrated net_weight_grams → net_weight_kg on {n} SKUs")

    # 2. Normalize component categories
    cat_map = {
        "Hardware Items": "Hardware",
        "Assembly Items": "Assembly",
        "Packing Items": "Packaging",
        "Packaging Items": "Packaging",
    }
    for old, new in cat_map.items():
        res = await db.components.update_many({"category": old}, {"$set": {"category": new}})
        if res.modified_count:
            logger.info(f"Renamed {res.modified_count} components: '{old}' → '{new}'")

    # 3. Fold packagings collection into components with category='Packaging' (preserving id)
    n_migrated = 0
    async for p in db.packagings.find({}, {"_id": 0}):
        existing = await db.components.find_one({"id": p["id"]})
        if existing:
            # If id collision (unlikely), ensure category is set to Packaging
            await db.components.update_one(
                {"id": p["id"]},
                {"$set": {"category": "Packaging"}},
            )
        else:
            attrs = {}
            if p.get("dimensions"):
                attrs["dimensions"] = p["dimensions"]
            if p.get("size"):
                attrs["size"] = p["size"]
            await db.components.insert_one({
                "id": p["id"],  # preserve id
                "code": p["code"],
                "name": p["name"],
                "description": p.get("description", ""),
                "category": "Packaging",
                "subtype": p.get("type", ""),
                "material": p.get("material", ""),
                "weight_kg": p.get("weight_kg", 0),
                "length_mm": 0,
                "width_mm": 0,
                "height_mm": 0,
                "attributes": attrs,
                "primary_photo": None,
                "training_photos": [],
                "created_at": p.get("created_at", now_iso()),
            })
            n_migrated += 1
    if n_migrated:
        logger.info(f"Folded {n_migrated} packagings into components")

    # 4. SKU packaging_items: packaging_* → component_*  +  ensure fasteners_items default
    n = 0
    async for s in db.skus.find({}, {"_id": 0, "id": 1, "packaging_items": 1, "fasteners_items": 1}):
        update = {}
        pkg_items = s.get("packaging_items") or []
        needs_pkg_rewrite = any("packaging_id" in it for it in pkg_items)
        if needs_pkg_rewrite:
            new_items = [{
                "component_id": it.get("packaging_id") or it.get("component_id", ""),
                "component_code": it.get("packaging_code") or it.get("component_code", ""),
                "component_name": it.get("packaging_name") or it.get("component_name", ""),
                "qty_per_sku": it.get("qty_per_sku", 0),
            } for it in pkg_items]
            update["packaging_items"] = new_items
        if "fasteners_items" not in s:
            update["fasteners_items"] = []
        if update:
            await db.skus.update_one({"id": s["id"]}, {"$set": update})
            n += 1
    if n:
        logger.info(f"Migrated SKU packaging_items + added fasteners_items on {n} SKUs")


# ============================================================
# DEFAULT COMPONENT SUBTYPES (seed on startup; idempotent)
# These attribute fields are UNIQUE to the subtype — they do NOT duplicate the
# standard form fields (Material, Weight (kg), Length/Width/Height (mm))
# which now live on every Component regardless of category.
# ============================================================
DEFAULT_SUBTYPES = {
    "Assembly": [
        {"name": "Washer",       "fields": [
            {"key": "inner_diameter_mm", "label": "Inner Dia (mm)", "type": "number"},
            {"key": "outer_diameter_mm", "label": "Outer Dia (mm)", "type": "number"},
            {"key": "thickness_mm", "label": "Thickness (mm)", "type": "number"},
            {"key": "type", "label": "Type (Flat / Spring / Lock / Star)", "type": "text"},
            {"key": "finish", "label": "Finish", "type": "text"},
        ]},
        {"name": "Spring",       "fields": [
            {"key": "type", "label": "Type (Compression / Extension / Torsion)", "type": "text"},
            {"key": "wire_diameter_mm", "label": "Wire Dia (mm)", "type": "number"},
            {"key": "outer_diameter_mm", "label": "Outer Dia (mm)", "type": "number"},
            {"key": "free_length_mm", "label": "Free Length (mm)", "type": "number"},
            {"key": "active_coils", "label": "Active Coils", "type": "number"},
            {"key": "spring_rate", "label": "Spring Rate (N/mm)", "type": "number"},
        ]},
        {"name": "Circlip",      "fields": [
            {"key": "type", "label": "Type (Internal / External)", "type": "text"},
            {"key": "shaft_bore_mm", "label": "Shaft / Bore Dia (mm)", "type": "number"},
            {"key": "thickness_mm", "label": "Thickness (mm)", "type": "number"},
            {"key": "standard", "label": "Standard (DIN 471 / 472 / etc.)", "type": "text"},
        ]},
        {"name": "Grub Screw",   "fields": [
            {"key": "thread", "label": "Thread (M3 / M4 / M5 / …)", "type": "text"},
            {"key": "drive_type", "label": "Drive (Hex / Slot / Phillips)", "type": "text"},
            {"key": "point_type", "label": "Point (Cup / Cone / Flat / Dog)", "type": "text"},
            {"key": "finish", "label": "Finish", "type": "text"},
        ]},
        {"name": "Brass Pin",    "fields": [
            {"key": "type", "label": "Type (Solid / Hollow / Spring / Roll)", "type": "text"},
            {"key": "diameter_mm", "label": "Diameter (mm)", "type": "number"},
            {"key": "tolerance", "label": "Tolerance (m6 / h7 / ±0.05 …)", "type": "text"},
            {"key": "finish", "label": "Finish", "type": "text"},
        ]},
        {"name": "Dowel Pin",    "fields": [
            {"key": "diameter_mm", "label": "Diameter (mm)", "type": "number"},
            {"key": "tolerance", "label": "Tolerance (m6 / h7 / …)", "type": "text"},
            {"key": "hardness_hrc", "label": "Hardness (HRC)", "type": "number"},
        ]},
        {"name": "O-Ring",       "fields": [
            {"key": "inner_diameter_mm", "label": "Inner Dia (mm)", "type": "number"},
            {"key": "cross_section_mm", "label": "Cross-section (mm)", "type": "number"},
            {"key": "compound", "label": "Compound (NBR / EPDM / Silicone / Viton)", "type": "text"},
            {"key": "hardness_shore_a", "label": "Hardness (Shore A)", "type": "number"},
        ]},
        {"name": "Bush",         "fields": [
            {"key": "type", "label": "Type (Plain / Flanged / Self-lubricating)", "type": "text"},
            {"key": "inner_diameter_mm", "label": "Bore (mm)", "type": "number"},
            {"key": "outer_diameter_mm", "label": "Outer Dia (mm)", "type": "number"},
        ]},
        {"name": "Magnet",       "fields": [
            {"key": "type", "label": "Type (Neodymium / Ferrite / SmCo)", "type": "text"},
            {"key": "grade", "label": "Grade (N35 / N42 / Y30 / …)", "type": "text"},
            {"key": "shape", "label": "Shape (Disc / Block / Ring / Cylinder)", "type": "text"},
            {"key": "pull_force_kg", "label": "Pull Force (kg)", "type": "number"},
        ]},
        {"name": "Bearing",      "fields": [
            {"key": "type", "label": "Type (Ball / Roller / Needle / Thrust)", "type": "text"},
            {"key": "bore_mm", "label": "Bore (mm)", "type": "number"},
            {"key": "outer_diameter_mm", "label": "Outer Dia (mm)", "type": "number"},
            {"key": "standard", "label": "Designation (6201 / 608ZZ / …)", "type": "text"},
        ]},
    ],
    "Fasteners": [
        {"name": "Wood Screw",          "fields": [
            {"key": "thread", "label": "Thread / Gauge (e.g. #6 / 4mm)", "type": "text"},
            {"key": "head_type", "label": "Head Type (Pan / Flat / Csk / Round)", "type": "text"},
            {"key": "drive_type", "label": "Drive (Phillips / Pozi / Slot / Hex)", "type": "text"},
            {"key": "point_type", "label": "Point (Sharp / Self-drilling)", "type": "text"},
            {"key": "finish", "label": "Finish (Brass / Zinc / Black Oxide)", "type": "text"},
        ]},
        {"name": "Machine Screw",       "fields": [
            {"key": "thread", "label": "Thread (M3 / M4 / M5 / M6 / …)", "type": "text"},
            {"key": "head_type", "label": "Head Type (Pan / Csk / Round / Cheese)", "type": "text"},
            {"key": "drive_type", "label": "Drive (Phillips / Slot / Pozi)", "type": "text"},
            {"key": "grade", "label": "Grade (4.8 / 8.8 / A2 / A4)", "type": "text"},
            {"key": "finish", "label": "Finish", "type": "text"},
            {"key": "standard", "label": "Standard (DIN 84 / ISO 7045 / …)", "type": "text"},
        ]},
        {"name": "Self-Tapping Screw",  "fields": [
            {"key": "thread", "label": "Thread / Gauge", "type": "text"},
            {"key": "head_type", "label": "Head Type", "type": "text"},
            {"key": "drive_type", "label": "Drive", "type": "text"},
            {"key": "point_type", "label": "Point (Type A / B / AB / 17)", "type": "text"},
            {"key": "finish", "label": "Finish", "type": "text"},
        ]},
        {"name": "Hex Bolt",            "fields": [
            {"key": "thread", "label": "Thread (M5 / M6 / M8 / …)", "type": "text"},
            {"key": "grade", "label": "Grade (4.8 / 8.8 / 10.9 / 12.9 / A2 / A4)", "type": "text"},
            {"key": "head_type", "label": "Head Type (Hex / Flange / Square)", "type": "text"},
            {"key": "finish", "label": "Finish (Zinc / Black / HDG)", "type": "text"},
            {"key": "standard", "label": "Standard (DIN 933 / 931 / …)", "type": "text"},
        ]},
        {"name": "Allen Bolt",          "fields": [
            {"key": "thread", "label": "Thread", "type": "text"},
            {"key": "head_type", "label": "Head Type (SHCS / BHCS / FHCS / Low-Head)", "type": "text"},
            {"key": "grade", "label": "Grade (8.8 / 10.9 / 12.9 / A2)", "type": "text"},
            {"key": "finish", "label": "Finish", "type": "text"},
        ]},
        {"name": "Carriage Bolt",       "fields": [
            {"key": "thread", "label": "Thread", "type": "text"},
            {"key": "grade", "label": "Grade", "type": "text"},
            {"key": "finish", "label": "Finish", "type": "text"},
        ]},
        {"name": "Anchor Bolt",         "fields": [
            {"key": "thread", "label": "Thread", "type": "text"},
            {"key": "type", "label": "Type (Wedge / Sleeve / Drop-in / Chemical)", "type": "text"},
            {"key": "finish", "label": "Finish", "type": "text"},
        ]},
        {"name": "Hex Nut",             "fields": [
            {"key": "thread", "label": "Thread", "type": "text"},
            {"key": "type", "label": "Type (Standard / Thin / Heavy / Castle / Wing / Cap)", "type": "text"},
            {"key": "grade", "label": "Grade (4 / 6 / 8 / A2 / A4)", "type": "text"},
            {"key": "finish", "label": "Finish", "type": "text"},
        ]},
        {"name": "Lock Nut",            "fields": [
            {"key": "thread", "label": "Thread", "type": "text"},
            {"key": "type", "label": "Type (Nylock / Stover / Castle / Flange)", "type": "text"},
            {"key": "grade", "label": "Grade", "type": "text"},
            {"key": "finish", "label": "Finish", "type": "text"},
        ]},
        {"name": "Rivet",               "fields": [
            {"key": "type", "label": "Type (Solid / Pop / Blind / Tubular / Semi-tubular)", "type": "text"},
            {"key": "diameter_mm", "label": "Diameter (mm)", "type": "number"},
            {"key": "grip_range_mm", "label": "Grip Range (mm)", "type": "text"},
            {"key": "finish", "label": "Finish", "type": "text"},
        ]},
        {"name": "Threaded Insert",     "fields": [
            {"key": "thread", "label": "Internal Thread", "type": "text"},
            {"key": "outer_diameter_mm", "label": "Outer Dia (mm)", "type": "number"},
            {"key": "type", "label": "Type (Heat-set / Press-fit / Self-tapping / Helicoil)", "type": "text"},
        ]},
    ],
    "Packaging": [
        {"name": "HM Bag",       "fields": [
            {"key": "gsm", "label": "GSM (microns × density)", "type": "number"},
            {"key": "sealing_type", "label": "Sealing (Heat-seal / Self-seal / Open-top)", "type": "text"},
            {"key": "print", "label": "Print (Plain / 1-colour / Multi-colour)", "type": "text"},
            {"key": "transparency", "label": "Transparency (Clear / Translucent / Opaque)", "type": "text"},
        ]},
        {"name": "LD Polybag",   "fields": [
            {"key": "gsm", "label": "GSM (microns × density)", "type": "number"},
            {"key": "self_adhesive_flap", "label": "Self-adhesive Flap? (Yes / No)", "type": "text"},
            {"key": "print", "label": "Print", "type": "text"},
            {"key": "transparency", "label": "Transparency", "type": "text"},
        ]},
        {"name": "Bubble Bag",   "fields": [
            {"key": "bubble_size_mm", "label": "Bubble Size (mm)", "type": "number"},
            {"key": "layers", "label": "Layers (Single / Double)", "type": "text"},
            {"key": "sealing_type", "label": "Sealing (Self-seal / Open)", "type": "text"},
        ]},
        {"name": "Bubble Wrap",  "fields": [
            {"key": "bubble_size_mm", "label": "Bubble Size (mm)", "type": "number"},
            {"key": "roll_width_mm", "label": "Roll Width (mm)", "type": "number"},
            {"key": "roll_length_m", "label": "Roll Length (m)", "type": "number"},
        ]},
        {"name": "Dibbi",        "fields": [
            {"key": "ply", "label": "Ply (3-ply / 5-ply / 7-ply)", "type": "text"},
            {"key": "outer_gsm", "label": "Outer GSM", "type": "number"},
            {"key": "inner_gsm", "label": "Inner GSM", "type": "number"},
            {"key": "fluting_grade", "label": "Fluting Grade (A / B / C / E / F)", "type": "text"},
            {"key": "bursting_strength", "label": "Bursting Strength (kgf/cm²)", "type": "number"},
            {"key": "print_type", "label": "Print (None / 1-col / CMYK / Pantone)", "type": "text"},
            {"key": "lamination", "label": "Lamination (Matte / Gloss / None)", "type": "text"},
        ]},
        {"name": "Inner Box",    "fields": [
            {"key": "ply", "label": "Ply (3-ply / 5-ply)", "type": "text"},
            {"key": "outer_gsm", "label": "Outer GSM", "type": "number"},
            {"key": "inner_gsm", "label": "Inner GSM", "type": "number"},
            {"key": "fluting_grade", "label": "Fluting Grade", "type": "text"},
            {"key": "bursting_strength", "label": "Bursting Strength (kgf/cm²)", "type": "number"},
            {"key": "print_type", "label": "Print", "type": "text"},
        ]},
        {"name": "Carton",       "fields": [
            {"key": "ply", "label": "Ply (3 / 5 / 7-ply)", "type": "text"},
            {"key": "outer_gsm", "label": "Outer GSM", "type": "number"},
            {"key": "inner_gsm", "label": "Inner GSM", "type": "number"},
            {"key": "fluting_grade", "label": "Fluting Grade (A / B / C / E)", "type": "text"},
            {"key": "bursting_strength", "label": "Bursting Strength (kgf/cm²)", "type": "number"},
            {"key": "edge_crush_test", "label": "ECT (lb/in)", "type": "number"},
        ]},
        {"name": "Tape",         "fields": [
            {"key": "length_m", "label": "Length (m)", "type": "number"},
            {"key": "adhesive_type", "label": "Adhesive (Acrylic / Hot-melt / Rubber)", "type": "text"},
            {"key": "colour", "label": "Colour (Clear / Brown / Printed)", "type": "text"},
        ]},
        {"name": "Label",        "fields": [
            {"key": "substrate", "label": "Substrate (Paper / Polyester / Vinyl / Synthetic)", "type": "text"},
            {"key": "adhesive_type", "label": "Adhesive (Permanent / Removable / Freezer)", "type": "text"},
            {"key": "print_type", "label": "Print (Thermal / Direct / Pre-printed)", "type": "text"},
            {"key": "finish", "label": "Finish (Matte / Gloss / Lamination)", "type": "text"},
        ]},
        {"name": "Foam Insert",  "fields": [
            {"key": "type", "label": "Type (EPE / EVA / PU / PE)", "type": "text"},
            {"key": "density_kgm3", "label": "Density (kg/m³)", "type": "number"},
            {"key": "colour", "label": "Colour", "type": "text"},
        ]},
        {"name": "Strapping",    "fields": [
            {"key": "strap_material", "label": "Material (PP / PET / Steel)", "type": "text"},
            {"key": "tensile_strength_kg", "label": "Tensile Strength (kg)", "type": "number"},
        ]},
        {"name": "Shrink Wrap",  "fields": [
            {"key": "thickness_microns", "label": "Thickness (microns)", "type": "number"},
            {"key": "roll_width_mm", "label": "Roll Width (mm)", "type": "number"},
            {"key": "shrink_ratio", "label": "Shrink Ratio (%)", "type": "number"},
        ]},
        {"name": "Silica Gel",   "fields": [
            {"key": "weight_grams", "label": "Sachet Weight (g)", "type": "number"},
            {"key": "indicating", "label": "Indicating? (Yes / No)", "type": "text"},
        ]},
    ],
}

# Reserved standard form keys — these MUST NOT appear in any subtype's fields list
# (the form already renders them as core fields on every category).
_RESERVED_SUBTYPE_KEYS = {"material", "weight", "weight_kg", "length_mm", "width_mm", "height_mm"}

# Legacy seed keys (from the original sparse default fields) — when an existing subtype's
# fields are entirely composed of these we know it was auto-seeded, never user-customised,
# and can be safely upgraded to the new comprehensive defaults.
_LEGACY_SEED_KEYS = _RESERVED_SUBTYPE_KEYS | {
    "size", "thread", "head_type", "finish", "thickness_mm", "wire_diameter_mm",
    "diameter_mm", "outer_gsm", "inner_gsm", "fluting_strength", "gsm",
}


async def _seed_component_subtypes(db):
    # ONE-TIME seeding only. Once the component_subtypes collection has any
    # document, we never re-seed — so subtypes the user deletes do not come
    # back on the next restart. The cleanup pass for reserved keys still runs
    # on every boot because it's idempotent and only strips invalid fields.
    existing_count = await db.component_subtypes.count_documents({})
    inserted, upgraded, cleaned = 0, 0, 0
    if existing_count == 0:
        for category, subtypes in DEFAULT_SUBTYPES.items():
            for s in subtypes:
                await db.component_subtypes.insert_one({
                    "id": new_id(),
                    "category": category,
                    "name": s["name"],
                    "fields": s["fields"],
                    "created_at": now_iso(),
                })
                inserted += 1

    # Cleanup pass: strip reserved keys from ALL subtypes (covers legacy entries).
    async for st in db.component_subtypes.find({}, {"_id": 0, "id": 1, "fields": 1}):
        fields = st.get("fields") or []
        pruned = [f for f in fields if isinstance(f, dict) and f.get("key") not in _RESERVED_SUBTYPE_KEYS]
        if len(pruned) != len(fields):
            await db.component_subtypes.update_one(
                {"id": st["id"]}, {"$set": {"fields": pruned}}
            )
            cleaned += 1

    if inserted or upgraded or cleaned:
        logger.info(f"Component subtypes — inserted: {inserted}, upgraded to defaults: {upgraded}, cleaned reserved keys: {cleaned}")


# ---------- helpers ----------
def strip_id(doc: dict | None) -> dict | None:
    if doc is None:
        return None
    doc.pop("_id", None)
    doc.pop("password_hash", None)
    return doc


async def list_docs(coll, query: dict | None = None, sort=None, limit: int = 1000):
    cursor = coll.find(query or {}, {"_id": 0, "password_hash": 0})
    if sort:
        cursor = cursor.sort(sort)
    return await cursor.to_list(limit)


# ============================================================
# AUTH
# ============================================================
class LoginRequest(BaseModel):
    email: str
    password: str


def _set_auth_cookie(response: Response, token: str):
    response.set_cookie(
        key="access_token", value=token, httponly=True,
        secure=False, samesite="lax", max_age=43200, path="/",
    )


@api.post("/auth/login")
async def login(payload: LoginRequest, response: Response):
    email = payload.email.strip().lower()
    user = await db.users.find_one({"email": email})
    if not user or not verify_password(payload.password, user["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    token = create_access_token(user["id"], user["email"], user["role"])
    _set_auth_cookie(response, token)
    return {
        "token": token,
        "user": {
            "id": user["id"],
            "email": user["email"],
            "name": user["name"],
            "role": user["role"],
        },
    }


@api.post("/auth/logout")
async def logout(response: Response, _user: dict = Depends(auth_dependency)):
    response.delete_cookie("access_token", path="/")
    return {"ok": True}


@api.get("/auth/me")
async def me(user: dict = Depends(auth_dependency)):
    return user


# ============================================================
# USERS (admin)
# ============================================================
@api.get("/users")
async def list_users(_admin: dict = Depends(require_role("admin"))):
    return await list_docs(db.users, sort=[("created_at", -1)])


@api.post("/users")
async def create_user(payload: UserCreate, _admin: dict = Depends(require_role("admin"))):
    if payload.role not in {"admin", "supervisor", "manager", "checker"}:
        raise HTTPException(status_code=400, detail="Invalid role")
    if await db.users.find_one({"email": payload.email.lower()}):
        raise HTTPException(status_code=409, detail="Email already registered")
    doc = {
        "id": new_id(),
        "email": payload.email.lower(),
        "name": payload.name,
        "role": payload.role,
        "password_hash": hash_password(payload.password),
        "created_at": now_iso(),
    }
    await db.users.insert_one(doc)
    return strip_id(doc)


@api.delete("/users/{user_id}")
async def delete_user(user_id: str, admin: dict = Depends(require_role("admin"))):
    if admin["id"] == user_id:
        raise HTTPException(status_code=400, detail="Cannot delete yourself")
    res = await db.users.delete_one({"id": user_id})
    if res.deleted_count == 0:
        raise HTTPException(status_code=404, detail="User not found")
    return {"ok": True}


# ============================================================
# COMPONENTS
# ============================================================
# ============================================================
# CLIENTS
# ============================================================
class ClientCreate(BaseModel):
    code: str
    name: str
    contact_person: Optional[str] = ""
    email: Optional[str] = ""
    phone: Optional[str] = ""
    address: Optional[str] = ""
    notes: Optional[str] = ""


@api.get("/clients")
async def list_clients(_user=Depends(auth_dependency)):
    return await list_docs(db.clients, sort=[("name", 1)], limit=100000)


@api.post("/clients")
async def create_client(payload: ClientCreate, _user=Depends(require_role("admin", "supervisor"))):
    code = payload.code.strip().upper()
    if not code or not payload.name.strip():
        raise HTTPException(status_code=400, detail="Code and name required")
    if await db.clients.find_one({"code": code}):
        raise HTTPException(status_code=409, detail="Client code already exists")
    doc = {
        "id": new_id(),
        "code": code,
        "name": payload.name.strip(),
        "contact_person": payload.contact_person or "",
        "email": payload.email or "",
        "phone": payload.phone or "",
        "address": payload.address or "",
        "notes": payload.notes or "",
        "created_at": now_iso(),
    }
    await db.clients.insert_one(doc)
    return strip_id(doc)


@api.put("/clients/{client_id}")
async def update_client(client_id: str, payload: ClientCreate, _user=Depends(require_role("admin", "supervisor"))):
    code = payload.code.strip().upper()
    existing = await db.clients.find_one({"code": code})
    if existing and existing["id"] != client_id:
        raise HTTPException(status_code=409, detail="Client code already exists")
    res = await db.clients.update_one(
        {"id": client_id},
        {"$set": {
            "code": code,
            "name": payload.name.strip(),
            "contact_person": payload.contact_person or "",
            "email": payload.email or "",
            "phone": payload.phone or "",
            "address": payload.address or "",
            "notes": payload.notes or "",
        }},
    )
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="Client not found")
    # Propagate name/code to existing POs
    await db.pos.update_many(
        {"client_id": client_id},
        {"$set": {"client_name": payload.name.strip(), "client_code": code}},
    )
    return strip_id(await db.clients.find_one({"id": client_id}))


@api.delete("/clients/{client_id}")
async def delete_client(client_id: str, _user=Depends(require_role("admin"))):
    in_use = await db.pos.count_documents({"client_id": client_id})
    if in_use:
        raise HTTPException(status_code=400, detail=f"Client used by {in_use} PO(s); cannot delete")
    res = await db.clients.delete_one({"id": client_id})
    if res.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Client not found")
    return {"ok": True}


# ============================================================
# FINISHES
# ============================================================
class FinishCreate(BaseModel):
    code: str
    name: str
    description: Optional[str] = ""


@api.get("/finishes")
async def list_finishes(_user=Depends(auth_dependency)):
    return await list_docs(db.finishes, sort=[("name", 1)], limit=100000)


@api.post("/finishes")
async def create_finish(payload: FinishCreate, _user=Depends(require_role("admin", "supervisor"))):
    code = payload.code.strip().upper()
    if not code or not payload.name.strip():
        raise HTTPException(status_code=400, detail="Code and name required")
    if await db.finishes.find_one({"code": code}):
        raise HTTPException(status_code=409, detail="Finish code already exists")
    doc = {
        "id": new_id(),
        "code": code,
        "name": payload.name.strip(),
        "description": payload.description or "",
        "created_at": now_iso(),
    }
    await db.finishes.insert_one(doc)
    return strip_id(doc)


@api.put("/finishes/{finish_id}")
async def update_finish(finish_id: str, payload: FinishCreate, _user=Depends(require_role("admin", "supervisor"))):
    code = payload.code.strip().upper()
    existing = await db.finishes.find_one({"code": code})
    if existing and existing["id"] != finish_id:
        raise HTTPException(status_code=409, detail="Finish code already exists")
    res = await db.finishes.update_one(
        {"id": finish_id},
        {"$set": {
            "code": code,
            "name": payload.name.strip(),
            "description": payload.description or "",
        }},
    )
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="Finish not found")
    return strip_id(await db.finishes.find_one({"id": finish_id}))


@api.delete("/finishes/{finish_id}")
async def delete_finish(finish_id: str, _user=Depends(require_role("admin"))):
    res = await db.finishes.delete_one({"id": finish_id})
    if res.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Finish not found")
    return {"ok": True}


# ============================================================
# SUPPLIERS (MRP Phase 2)
# ============================================================
class SupplierCreate(BaseModel):
    code: str
    name: str
    contact_person: Optional[str] = ""
    email: Optional[str] = ""
    phone: Optional[str] = ""
    address: Optional[str] = ""
    gst_number: Optional[str] = ""
    lead_time_days: Optional[int] = 0
    payment_terms: Optional[str] = ""
    components_supplied: List[str] = []  # list of component_id
    notes: Optional[str] = ""


@api.get("/suppliers")
async def list_suppliers(_user=Depends(auth_dependency)):
    return await list_docs(db.suppliers, sort=[("name", 1)], limit=100000)


@api.post("/suppliers")
async def create_supplier(payload: SupplierCreate, _user=Depends(require_role("admin", "supervisor"))):
    code = payload.code.strip().upper()
    if not code or not payload.name.strip():
        raise HTTPException(status_code=400, detail="Code and name required")
    if await db.suppliers.find_one({"code": code}):
        raise HTTPException(status_code=409, detail="Supplier code already exists")
    components_supplied = list(payload.components_supplied or [])
    doc = {
        "id": new_id(),
        "code": code,
        "name": payload.name.strip(),
        "contact_person": payload.contact_person or "",
        "email": payload.email or "",
        "phone": payload.phone or "",
        "address": payload.address or "",
        "gst_number": payload.gst_number or "",
        "lead_time_days": int(payload.lead_time_days or 0),
        "payment_terms": payload.payment_terms or "",
        "components_supplied": components_supplied,
        "notes": payload.notes or "",
        "created_at": now_iso(),
    }
    await db.suppliers.insert_one(doc)
    # Auto-link: set this supplier as default for every component it supplies.
    if components_supplied:
        await db.components.update_many(
            {"id": {"$in": components_supplied}},
            {"$set": {"preferred_supplier_id": doc["id"]}},
        )
    return strip_id(doc)


@api.put("/suppliers/{supplier_id}")
async def update_supplier(supplier_id: str, payload: SupplierCreate, _user=Depends(require_role("admin", "supervisor"))):
    code = payload.code.strip().upper()
    existing = await db.suppliers.find_one({"code": code})
    if existing and existing["id"] != supplier_id:
        raise HTTPException(status_code=409, detail="Supplier code already exists")
    # Snapshot the previous components_supplied list so we can diff added/removed.
    prev = await db.suppliers.find_one({"id": supplier_id}, {"_id": 0, "components_supplied": 1})
    if not prev:
        raise HTTPException(status_code=404, detail="Supplier not found")
    old_supplied = set(prev.get("components_supplied") or [])
    new_supplied = list(payload.components_supplied or [])
    new_supplied_set = set(new_supplied)
    added = new_supplied_set - old_supplied
    removed = old_supplied - new_supplied_set

    await db.suppliers.update_one(
        {"id": supplier_id},
        {"$set": {
            "code": code,
            "name": payload.name.strip(),
            "contact_person": payload.contact_person or "",
            "email": payload.email or "",
            "phone": payload.phone or "",
            "address": payload.address or "",
            "gst_number": payload.gst_number or "",
            "lead_time_days": int(payload.lead_time_days or 0),
            "payment_terms": payload.payment_terms or "",
            "components_supplied": new_supplied,
            "notes": payload.notes or "",
        }},
    )

    # Auto-link/unlink: keep each component's preferred_supplier_id in sync with
    # the Supplier Master selections.
    # • Added → this supplier becomes the default (overrides any previous default).
    # • Removed → clear default ONLY if it currently points at this supplier
    #   (don't stomp on another supplier's existing assignment).
    if added:
        await db.components.update_many(
            {"id": {"$in": list(added)}},
            {"$set": {"preferred_supplier_id": supplier_id}},
        )
    if removed:
        await db.components.update_many(
            {"id": {"$in": list(removed)}, "preferred_supplier_id": supplier_id},
            {"$set": {"preferred_supplier_id": ""}},
        )
    return strip_id(await db.suppliers.find_one({"id": supplier_id}))


@api.delete("/suppliers/{supplier_id}")
async def delete_supplier(supplier_id: str, _user=Depends(require_role("admin"))):
    in_use = await db.purchase_requisitions.count_documents({"supplier_id": supplier_id})
    if in_use:
        raise HTTPException(status_code=400, detail=f"Supplier used by {in_use} PR(s); cannot delete")
    res = await db.suppliers.delete_one({"id": supplier_id})
    if res.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Supplier not found")
    # Clear preferred_supplier_id on every component that pointed at this supplier.
    await db.components.update_many(
        {"preferred_supplier_id": supplier_id},
        {"$set": {"preferred_supplier_id": ""}},
    )
    return {"ok": True}


# ============================================================
# PURCHASE REQUISITIONS (MRP Phase 2)
# ============================================================
# Statuses: draft → sent → partial → received | closed
PR_STATUSES = ["draft", "sent", "partial", "received", "closed"]


class PRLineIn(BaseModel):
    component_id: str
    qty: float
    rate: Optional[float] = 0
    scope: Optional[str] = "GLOBAL"   # GLOBAL or client_code (Hardware items)
    store: Optional[str] = "main"     # main | machine | polish (only relevant for HW)
    notes: Optional[str] = ""


class PRCreate(BaseModel):
    supplier_id: str
    expected_date: Optional[str] = None
    notes: Optional[str] = ""
    lines: List[PRLineIn]
    source: Optional[str] = "manual"  # "manual" | "shortages"


class PRReceiveLine(BaseModel):
    line_id: str
    qty_received: float
    store: Optional[str] = None
    client_code: Optional[str] = None


class PRReceive(BaseModel):
    lines: List[PRReceiveLine]
    invoice_no: Optional[str] = ""
    challan_no: Optional[str] = ""
    received_date: Optional[str] = None
    notes: Optional[str] = ""


# ── Multi-SPO GRN payload (preferred new path) ──────────────────
class GRNLineIn(BaseModel):
    pr_id: str
    line_id: str
    qty_received: float
    store: Optional[str] = None
    client_code: Optional[str] = None


class GRNCreate(BaseModel):
    challan_no: Optional[str] = ""
    invoice_no: Optional[str] = ""
    received_date: Optional[str] = None
    notes: Optional[str] = ""
    lines: List[GRNLineIn]


async def _next_grn_number() -> str:
    year = datetime.now(timezone.utc).strftime("%Y")
    res = await db.counters.find_one_and_update(
        {"_id": f"grn_seq_{year}"},
        {"$inc": {"seq": 1}},
        upsert=True,
        return_document=True,
    )
    seq = (res or {}).get("seq", 1)
    return f"GRN-{year}-{seq:04d}"


async def _build_grn(payload_lines: list, challan_no: str, invoice_no: str,
                     received_date: str, notes: str, user: dict) -> dict:
    """Shared GRN materialiser used by both the new GRN endpoint and the legacy
    per-SPO /receive endpoint. Validates against parent SPOs, mutates SPO line
    received_qty / status, generates inventory_adjustments stamped with grn id."""
    if not payload_lines:
        raise HTTPException(status_code=400, detail="At least one line is required")

    # Group by pr_id, load each SPO once
    pr_ids = list({li["pr_id"] for li in payload_lines if li.get("pr_id")})
    prs = await db.purchase_requisitions.find({"id": {"$in": pr_ids}}, {"_id": 0}).to_list(len(pr_ids))
    if len(prs) != len(pr_ids):
        raise HTTPException(status_code=404, detail="One or more SPOs not found")
    pr_by_id = {p["id"]: p for p in prs}
    for p in prs:
        if p["status"] not in ("sent", "partial"):
            raise HTTPException(status_code=400, detail=f"Cannot receive against {p['pr_number']} ({p['status']})")

    # All SPOs must share supplier (one GRN, one supplier)
    sup_ids = {p["supplier_id"] for p in prs}
    if len(sup_ids) > 1:
        raise HTTPException(status_code=400, detail="All selected SPOs must belong to the same supplier")
    supplier_id = next(iter(sup_ids))
    supplier = await db.suppliers.find_one({"id": supplier_id}, {"_id": 0}) or {}

    recv_date = (received_date or now_iso()[:10])
    grn_number = await _next_grn_number()
    grn_id = new_id()
    challan_no = (challan_no or "").strip()
    invoice_no = (invoice_no or "").strip()

    grn_lines: list[dict] = []
    inventory_docs: list[dict] = []

    for li in payload_lines:
        pr = pr_by_id.get(li["pr_id"])
        sp_line = next((ln for ln in pr["lines"] if ln["id"] == li["line_id"]), None)
        if not sp_line:
            raise HTTPException(status_code=400, detail=f"Line {li['line_id']} not found on {pr['pr_number']}")
        qty = float(li.get("qty_received") or 0)
        if qty <= 0:
            continue
        remaining = float(sp_line["qty"]) - float(sp_line.get("received_qty", 0) or 0)
        # Over-receipt is allowed (supplier sometimes ships more than ordered).
        # We still capture the over-delta on the line so it can be audited /
        # surfaced in the UI. The standard "completed" status check below uses
        # received_qty >= qty, so over-received lines mark the SPO complete.
        over_qty = max(0.0, qty - remaining)

        sp_line["received_qty"] = float(sp_line.get("received_qty", 0) or 0) + qty

        cc = (li.get("client_code") or sp_line.get("scope") or "GLOBAL").strip() or "GLOBAL"
        store = (li.get("store") or sp_line.get("store") or "main").strip().lower()
        if store not in ("machine", "polish", "main"):
            store = "main"

        adj_id = new_id()
        reason_bits = [f"GRN {grn_number}", f"SPO {pr['pr_number']}"]
        if challan_no:
            reason_bits.append(f"challan {challan_no}")
        if invoice_no:
            reason_bits.append(f"inv {invoice_no}")
        inventory_docs.append({
            "id": adj_id,
            "client_code": cc,
            "component_id": sp_line["component_id"],
            "component_code": sp_line.get("component_code", ""),
            "component_name": sp_line.get("component_name", ""),
            "store": store,
            "type": "receipt",
            "qty": qty,
            "reason": " · ".join(reason_bits),
            "vendor_name": supplier.get("name", ""),
            "invoice_no": invoice_no,
            "challan_no": challan_no,
            "effective_date": recv_date,
            "created_at": now_iso(),
            "created_by": user["id"],
            "created_by_name": user["name"],
            "pr_id": pr["id"],
            "pr_number": pr["pr_number"],
            "pr_line_id": sp_line["id"],
            "grn_id": grn_id,
            "grn_number": grn_number,
        })

        grn_lines.append({
            "id": new_id(),
            "pr_id": pr["id"],
            "pr_number": pr["pr_number"],
            "pr_line_id": sp_line["id"],
            "component_id": sp_line["component_id"],
            "component_code": sp_line.get("component_code", ""),
            "component_name": sp_line.get("component_name", ""),
            "category": sp_line.get("category", ""),
            "subtype": sp_line.get("subtype", ""),
            "qty_received": qty,
            "over_qty": round(over_qty, 4),
            "store": store,
            "scope": cc,
            "rate": float(sp_line.get("rate") or 0),
            "amount": qty * float(sp_line.get("rate") or 0),
            "inventory_adjustment_id": adj_id,
        })

    if not grn_lines:
        raise HTTPException(status_code=400, detail="No non-zero receipt qty provided")

    # Persist GRN + adjustments + SPO updates
    if inventory_docs:
        await db.inventory_adjustments.insert_many(inventory_docs)

    grn_doc = {
        "id": grn_id,
        "grn_number": grn_number,
        "supplier_id": supplier_id,
        "supplier_code": supplier.get("code", ""),
        "supplier_name": supplier.get("name", ""),
        "challan_no": challan_no,
        "invoice_no": invoice_no,
        "received_date": recv_date,
        "notes": (notes or "").strip(),
        "pr_ids": list({ln["pr_id"] for ln in grn_lines}),
        "pr_numbers": sorted({ln["pr_number"] for ln in grn_lines}),
        "lines": grn_lines,
        "total_qty": round(sum(ln["qty_received"] for ln in grn_lines), 2),
        "total_amount": round(sum(ln["amount"] for ln in grn_lines), 2),
        "created_at": now_iso(),
        "created_by": user["id"],
        "created_by_name": user["name"],
    }
    await db.grns.insert_one(grn_doc)
    grn_doc = strip_id(grn_doc)

    # Update each parent SPO line + status
    for pr in prs:
        all_full = all(
            float(li.get("received_qty", 0) or 0) >= float(li["qty"]) - 1e-6
            for li in pr["lines"]
        )
        any_received = any(float(li.get("received_qty", 0) or 0) > 0 for li in pr["lines"])
        new_status = "received" if all_full else ("partial" if any_received else pr["status"])
        await db.purchase_requisitions.update_one(
            {"id": pr["id"]},
            {"$set": {
                "lines": pr["lines"],
                "status": new_status,
                "last_received_at": now_iso(),
            }},
        )

    return grn_doc


@api.post("/purchase-requisitions/{pr_id}/receive")
async def receive_pr(pr_id: str, payload: PRReceive, user=Depends(require_role("admin", "supervisor"))):
    """Legacy single-SPO receive — now creates a GRN internally."""
    if not payload.lines:
        raise HTTPException(status_code=400, detail="At least one receipt line is required")
    lines = [
        {"pr_id": pr_id, "line_id": rcv.line_id, "qty_received": rcv.qty_received,
         "store": rcv.store, "client_code": rcv.client_code}
        for rcv in payload.lines
    ]
    grn = await _build_grn(
        payload_lines=lines,
        challan_no=payload.challan_no or "",
        invoice_no=payload.invoice_no or "",
        received_date=payload.received_date,
        notes=payload.notes or "",
        user=user,
    )
    return strip_id(await db.purchase_requisitions.find_one({"id": pr_id}, {"_id": 0})) | {"grn": grn}


@api.post("/grns")
async def create_grn(payload: GRNCreate, user=Depends(require_role("admin", "supervisor"))):
    """Multi-SPO GRN — one challan covering lines from multiple SPOs (same supplier)."""
    lines = [
        {"pr_id": li.pr_id, "line_id": li.line_id, "qty_received": li.qty_received,
         "store": li.store, "client_code": li.client_code}
        for li in payload.lines
    ]
    grn = await _build_grn(
        payload_lines=lines,
        challan_no=payload.challan_no or "",
        invoice_no=payload.invoice_no or "",
        received_date=payload.received_date,
        notes=payload.notes or "",
        user=user,
    )
    return grn


@api.get("/grns")
async def list_grns(
    supplier_id: Optional[str] = None,
    pr_id: Optional[str] = None,
    start: Optional[str] = None,
    end: Optional[str] = None,
    _user=Depends(auth_dependency),
):
    q: dict = {}
    if supplier_id:
        q["supplier_id"] = supplier_id
    if pr_id:
        q["pr_ids"] = pr_id
    if start:
        q.setdefault("created_at", {})["$gte"] = f"{start}T00:00:00"
    if end:
        q.setdefault("created_at", {})["$lte"] = f"{end}T23:59:59"
    return await list_docs(db.grns, q, sort=[("created_at", -1)], limit=2000)


@api.get("/grns/{grn_id}")
async def get_grn(grn_id: str, _user=Depends(auth_dependency)):
    doc = await db.grns.find_one({"id": grn_id}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="GRN not found")
    return doc


@api.get("/purchase-requisitions/{pr_id}/grns")
async def list_grns_for_pr(pr_id: str, _user=Depends(auth_dependency)):
    return await list_docs(db.grns, {"pr_ids": pr_id}, sort=[("created_at", -1)], limit=500)


@api.get("/grns/{grn_id}/print", response_class=HTMLResponse)
async def print_grn(grn_id: str):
    grn = await db.grns.find_one({"id": grn_id}, {"_id": 0})
    if not grn:
        raise HTTPException(status_code=404, detail="GRN not found")
    company = await _load_company_settings()
    rows_html = ""
    for idx, li in enumerate(grn.get("lines", []), start=1):
        cat = li.get("category", "")
        if li.get("subtype"):
            cat += f" · {li['subtype']}"
        rows_html += f"""
        <tr>
          <td style="text-align:center">{idx}</td>
          <td><div class="mono" style="font-weight:700">{li.get('component_code','')}</div><div style="font-size:11px;color:#475569">{li.get('component_name','')}</div></td>
          <td class="mono" style="font-size:11px">{li.get('pr_number','')}</td>
          <td class="mono" style="font-size:10px;color:#64748b;text-transform:uppercase;letter-spacing:0.12em">{cat}</td>
          <td style="text-align:right" class="mono">{li.get('qty_received',0):g}</td>
          <td style="text-align:right" class="mono">{li.get('rate',0):.2f}</td>
          <td style="text-align:right" class="mono">₹ {li.get('amount',0):,.2f}</td>
        </tr>"""
    spo_chips = " · ".join(grn.get("pr_numbers") or [])
    html = f"""<!DOCTYPE html><html><head><meta charset="utf-8"/><title>{grn['grn_number']} · {grn.get('supplier_name','')}</title>
<style>
*{{box-sizing:border-box;}} body{{font-family:ui-sans-serif,system-ui,-apple-system,Arial,sans-serif;color:#0f172a;margin:0;padding:28px;}}
.mono{{font-family:ui-monospace,Consolas,monospace;}}
header{{display:flex;justify-content:space-between;border-bottom:2px solid #0f172a;padding-bottom:12px;margin-bottom:20px;}}
h1{{font-size:24px;margin:0;letter-spacing:-0.02em;}}
.meta{{font-size:10px;color:#64748b;text-transform:uppercase;letter-spacing:0.16em;}}
h2{{font-size:11px;text-transform:uppercase;letter-spacing:0.18em;color:#334155;margin:18px 0 8px;font-weight:700;}}
.grid2{{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-bottom:18px;}}
.box{{border:1px solid #e2e8f0;padding:12px 14px;}}
.name{{font-size:15px;font-weight:700;}}
table{{width:100%;border-collapse:collapse;font-size:12px;margin-top:8px;}}
th,td{{border-bottom:1px solid #e2e8f0;padding:7px 9px;text-align:left;vertical-align:top;}}
th{{font-size:10px;text-transform:uppercase;letter-spacing:0.14em;color:#475569;background:#f8fafc;}}
tbody tr:nth-child(even) td{{background:#fafbfc;}}
.totals{{margin-top:14px;display:flex;justify-content:flex-end;}}
.totals table{{width:320px;}}
.totals td{{border:none;padding:4px 0;font-size:12px;}}
.totals .grand td{{border-top:2px solid #0f172a;padding-top:8px;font-size:14px;font-weight:700;}}
.badge{{display:inline-block;padding:2px 8px;font-size:10px;text-transform:uppercase;letter-spacing:0.16em;font-weight:700;color:#fff;background:#059669;}}
.btn{{background:#0f172a;color:#fff;padding:8px 14px;font-size:11px;letter-spacing:0.12em;text-transform:uppercase;border:none;cursor:pointer;}}
.sig{{margin-top:28px;display:grid;grid-template-columns:1fr 1fr;gap:24px;}}
.sig .line{{border-top:1px solid #0f172a;padding-top:6px;font-size:11px;color:#475569;text-transform:uppercase;letter-spacing:0.12em;}}
@media print{{ .no-print{{display:none;}} body{{padding:12mm;}} }}
</style></head><body>
<header>
  <div><div class="meta">Goods Receipt Note · against SPO {spo_chips}</div><h1>{grn['grn_number']}</h1>
  <div class="mono" style="margin-top:4px;font-size:11px;color:#475569">Received {grn.get('received_date','')}</div></div>
  <div style="text-align:right"><span class="badge">RECEIVED</span><button class="btn no-print" onclick="window.print()" style="margin-top:8px;display:block;margin-left:auto">Save as PDF</button></div>
</header>
<div class="grid2">
  <div class="box"><h2>From (Supplier)</h2><div class="name">{grn.get('supplier_name','—')}</div><div class="mono" style="font-size:11px;color:#475569">{grn.get('supplier_code','')}</div>{f'<div style="font-size:11px;color:#475569;margin-top:4px"><strong>Challan:</strong> {grn.get("challan_no","")}</div>' if grn.get("challan_no") else ''}{f'<div style="font-size:11px;color:#475569"><strong>Invoice:</strong> {grn.get("invoice_no","")}</div>' if grn.get("invoice_no") else ''}</div>
  <div class="box"><h2>To (Buyer)</h2><div class="name">{company.get('company_name','ProdFlow Factory Ops')}</div>{f'<div style="font-size:11px;color:#475569">{company.get("address","")}</div>' if company.get("address") else ''}{f'<div style="font-size:11px;color:#475569"><strong>GSTIN:</strong> {company.get("gst_number","")}</div>' if company.get("gst_number") else ''}</div>
</div>
<h2>Items Received</h2>
<table><thead><tr><th style="width:36px;text-align:center">#</th><th>Component</th><th>SPO #</th><th>Category</th><th style="text-align:right">Qty</th><th style="text-align:right">Rate (₹)</th><th style="text-align:right">Amount (₹)</th></tr></thead><tbody>{rows_html}</tbody></table>
<div class="totals"><table>
<tr><td style="color:#475569">Total Pieces</td><td class="mono" style="text-align:right">{int(grn.get('total_qty',0)):,}</td></tr>
<tr class="grand"><td>Grand Total</td><td class="mono" style="text-align:right">₹ {grn.get('total_amount',0):,.2f}</td></tr>
</table></div>
{f'<div style="margin-top:18px;padding:10px 12px;background:#f8fafc;border-left:3px solid #0f172a"><div class="mono" style="font-size:10px;text-transform:uppercase;letter-spacing:0.16em;color:#475569">Notes</div><div style="font-size:12px;margin-top:4px;white-space:pre-wrap">{grn.get("notes","")}</div></div>' if grn.get("notes") else ''}
<div class="sig"><div class="line">Received by · {grn.get('created_by_name','')}</div><div class="line">Supplier signature</div></div>
<p style="margin-top:24px;font-size:10px;color:#94a3b8" class="mono">Generated {now_iso()[:19]} UTC · ProdFlow GRN</p>
</body></html>"""
    return HTMLResponse(html)


async def _next_pr_number() -> str:
    """Atomic per-year counter: SPO-YYYY-#### (4 digits, zero-padded)."""
    year = datetime.now(timezone.utc).strftime("%Y")
    res = await db.counters.find_one_and_update(
        {"_id": f"pr_seq_{year}"},
        {"$inc": {"seq": 1}},
        upsert=True,
        return_document=True,
    )
    seq = (res or {}).get("seq", 1)
    return f"SPO-{year}-{seq:04d}"


async def _enrich_pr_lines(lines_in: List[PRLineIn]) -> List[dict]:
    """Resolve component metadata for each line; assign per-line ids."""
    cids = [li.component_id for li in lines_in if li.component_id]
    comps = await db.components.find({"id": {"$in": cids}}, {"_id": 0}).to_list(len(cids))
    by_id = {c["id"]: c for c in comps}
    enriched: List[dict] = []
    for li in lines_in:
        c = by_id.get(li.component_id)
        if not c:
            raise HTTPException(status_code=400, detail=f"Component not found: {li.component_id}")
        if li.qty is None or li.qty <= 0:
            raise HTTPException(status_code=400, detail=f"Line qty must be > 0 for {c.get('code')}")
        enriched.append({
            "id": new_id(),
            "component_id": c["id"],
            "component_code": c.get("code", ""),
            "component_name": c.get("name", ""),
            "category": c.get("category", ""),
            "subtype": c.get("subtype", ""),
            "scope": (li.scope or "GLOBAL").strip() or "GLOBAL",
            "store": (li.store or "main").strip().lower() or "main",
            "qty": float(li.qty),
            "rate": float(li.rate or 0),
            "amount": float(li.qty) * float(li.rate or 0),
            "received_qty": 0.0,
            "notes": li.notes or "",
        })
    return enriched


@api.get("/purchase-requisitions")
async def list_prs(
    status: Optional[str] = None,
    supplier_id: Optional[str] = None,
    _user=Depends(auth_dependency),
):
    q: dict = {}
    if status and status != "all":
        if status not in PR_STATUSES:
            raise HTTPException(status_code=400, detail=f"Invalid status. Must be one of {PR_STATUSES}")
        q["status"] = status
    if supplier_id:
        q["supplier_id"] = supplier_id
    return await list_docs(db.purchase_requisitions, q, sort=[("created_at", -1)], limit=5000)


@api.get("/purchase-requisitions/{pr_id}")
async def get_pr(pr_id: str, _user=Depends(auth_dependency)):
    doc = await db.purchase_requisitions.find_one({"id": pr_id}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="PR not found")
    return doc


@api.post("/purchase-requisitions")
async def create_pr(payload: PRCreate, user=Depends(require_role("admin", "supervisor"))):
    supplier = await db.suppliers.find_one({"id": payload.supplier_id}, {"_id": 0})
    if not supplier:
        raise HTTPException(status_code=404, detail="Supplier not found")
    if not payload.lines:
        raise HTTPException(status_code=400, detail="At least one line is required")
    lines = await _enrich_pr_lines(payload.lines)
    pr_no = await _next_pr_number()
    doc = {
        "id": new_id(),
        "pr_number": pr_no,
        "supplier_id": supplier["id"],
        "supplier_code": supplier["code"],
        "supplier_name": supplier["name"],
        "supplier_lead_time_days": supplier.get("lead_time_days", 0),
        "status": "draft",
        "expected_date": payload.expected_date or "",
        "notes": payload.notes or "",
        "source": payload.source or "manual",
        "lines": lines,
        "subtotal": round(sum(li["amount"] for li in lines), 2),
        "created_at": now_iso(),
        "created_by": user["id"],
        "created_by_name": user["name"],
        "sent_at": None,
        "last_received_at": None,
    }
    await db.purchase_requisitions.insert_one(doc)
    return strip_id(doc)


@api.put("/purchase-requisitions/{pr_id}")
async def update_pr(pr_id: str, payload: PRCreate, _user=Depends(require_role("admin", "supervisor"))):
    pr = await db.purchase_requisitions.find_one({"id": pr_id}, {"_id": 0})
    if not pr:
        raise HTTPException(status_code=404, detail="PR not found")
    if pr["status"] != "draft":
        raise HTTPException(status_code=400, detail="Only draft PRs can be edited")
    supplier = await db.suppliers.find_one({"id": payload.supplier_id}, {"_id": 0})
    if not supplier:
        raise HTTPException(status_code=404, detail="Supplier not found")
    if not payload.lines:
        raise HTTPException(status_code=400, detail="At least one line is required")
    lines = await _enrich_pr_lines(payload.lines)
    await db.purchase_requisitions.update_one(
        {"id": pr_id},
        {"$set": {
            "supplier_id": supplier["id"],
            "supplier_code": supplier["code"],
            "supplier_name": supplier["name"],
            "supplier_lead_time_days": supplier.get("lead_time_days", 0),
            "expected_date": payload.expected_date or "",
            "notes": payload.notes or "",
            "lines": lines,
            "subtotal": round(sum(li["amount"] for li in lines), 2),
        }},
    )
    return strip_id(await db.purchase_requisitions.find_one({"id": pr_id}))


@api.post("/purchase-requisitions/{pr_id}/send")
async def send_pr(pr_id: str, _user=Depends(require_role("admin", "supervisor"))):
    pr = await db.purchase_requisitions.find_one({"id": pr_id}, {"_id": 0})
    if not pr:
        raise HTTPException(status_code=404, detail="PR not found")
    if pr["status"] != "draft":
        raise HTTPException(status_code=400, detail=f"PR is already {pr['status']}")
    await db.purchase_requisitions.update_one(
        {"id": pr_id}, {"$set": {"status": "sent", "sent_at": now_iso()}}
    )
    return strip_id(await db.purchase_requisitions.find_one({"id": pr_id}))


@api.post("/purchase-requisitions/{pr_id}/close")
async def close_pr(pr_id: str, _user=Depends(require_role("admin", "supervisor"))):
    pr = await db.purchase_requisitions.find_one({"id": pr_id}, {"_id": 0})
    if not pr:
        raise HTTPException(status_code=404, detail="PR not found")
    if pr["status"] == "closed":
        return strip_id(pr)
    if pr["status"] == "draft":
        raise HTTPException(status_code=400, detail="Cannot close a draft PR — delete it instead")
    await db.purchase_requisitions.update_one(
        {"id": pr_id}, {"$set": {"status": "closed"}}
    )
    return strip_id(await db.purchase_requisitions.find_one({"id": pr_id}))


@api.delete("/purchase-requisitions/{pr_id}")
async def delete_pr(pr_id: str, _user=Depends(require_role("admin", "supervisor"))):
    pr = await db.purchase_requisitions.find_one({"id": pr_id}, {"_id": 0})
    if not pr:
        raise HTTPException(status_code=404, detail="PR not found")
    if pr["status"] not in ("draft",):
        raise HTTPException(status_code=400, detail="Only draft PRs can be deleted")
    await db.purchase_requisitions.delete_one({"id": pr_id})
    return {"ok": True}


# ============================================================
# COMPANY SETTINGS (single doc — used on printable PR)
# ============================================================
class CompanySettings(BaseModel):
    company_name: Optional[str] = ""
    address: Optional[str] = ""
    gst_number: Optional[str] = ""
    email: Optional[str] = ""
    phone: Optional[str] = ""
    website: Optional[str] = ""
    terms_and_conditions: Optional[str] = ""
    default_gst_pct: Optional[float] = 18.0
    logo_path: Optional[str] = ""


async def _load_company_settings() -> dict:
    doc = await db.settings.find_one({"id": "company"}, {"_id": 0})
    if doc:
        return doc
    return {
        "id": "company",
        "company_name": os.environ.get("BUYER_NAME", "ProdFlow Factory Ops"),
        "address": os.environ.get("BUYER_ADDRESS", ""),
        "gst_number": os.environ.get("BUYER_GST", ""),
        "email": os.environ.get("BUYER_EMAIL", ""),
        "phone": os.environ.get("BUYER_PHONE", ""),
        "website": "",
        "terms_and_conditions": "",
        "default_gst_pct": 18.0,
        "logo_path": "",
    }


@api.get("/settings/company")
async def get_company_settings(_user=Depends(auth_dependency)):
    return await _load_company_settings()


@api.put("/settings/company")
async def update_company_settings(payload: CompanySettings, _user=Depends(require_role("admin"))):
    doc = {
        "id": "company",
        "company_name": (payload.company_name or "").strip(),
        "address": (payload.address or "").strip(),
        "gst_number": (payload.gst_number or "").strip(),
        "email": (payload.email or "").strip(),
        "phone": (payload.phone or "").strip(),
        "website": (payload.website or "").strip(),
        "terms_and_conditions": (payload.terms_and_conditions or "").strip(),
        "default_gst_pct": float(payload.default_gst_pct or 18.0),
        # logo_path is set via dedicated upload endpoint; keep existing if not in payload
    }
    existing = await db.settings.find_one({"id": "company"}, {"_id": 0}) or {}
    if payload.logo_path is not None:
        doc["logo_path"] = (payload.logo_path or "").strip()
    else:
        doc["logo_path"] = existing.get("logo_path", "")
    doc["updated_at"] = now_iso()
    await db.settings.update_one({"id": "company"}, {"$set": doc}, upsert=True)
    return doc


@api.post("/settings/company/logo")
async def upload_company_logo(file: UploadFile = File(...), _user=Depends(require_role("admin"))):
    fname = (file.filename or "logo.png").lower()
    ext = fname.rsplit(".", 1)[-1] if "." in fname else "png"
    if ext not in {"jpg", "jpeg", "png", "webp", "svg"}:
        raise HTTPException(status_code=400, detail="Only JPG/PNG/WEBP/SVG allowed")
    path = f"{APP_NAME}/settings/logo-{uuid.uuid4()}.{ext}"
    data = await file.read()
    result = put_object(path, data, file.content_type or guess_mime(fname))
    storage_path = result["path"]
    await db.settings.update_one(
        {"id": "company"},
        {"$set": {"id": "company", "logo_path": storage_path, "updated_at": now_iso()}},
        upsert=True,
    )
    return {"path": storage_path}


@api.get("/purchase-requisitions/{pr_id}/print", response_class=HTMLResponse)
async def print_pr(pr_id: str, gst_pct: Optional[float] = None):
    """Vendor-friendly printable purchase requisition (open in new tab → Save as PDF)."""
    pr = await db.purchase_requisitions.find_one({"id": pr_id}, {"_id": 0})
    if not pr:
        raise HTTPException(status_code=404, detail="PR not found")
    supplier = await db.suppliers.find_one({"id": pr.get("supplier_id")}, {"_id": 0}) or {}

    # Buyer info from settings (fallback to env defaults)
    company = await _load_company_settings()
    buyer = {
        "name":    company.get("company_name") or "ProdFlow Factory Ops",
        "address": company.get("address") or "",
        "gst":     company.get("gst_number") or "",
        "email":   company.get("email") or "",
        "phone":   company.get("phone") or "",
        "website": company.get("website") or "",
    }
    if gst_pct is None:
        gst_pct = float(company.get("default_gst_pct") or 18.0)
    terms = (company.get("terms_and_conditions") or "").strip()
    logo_path = company.get("logo_path") or ""

    # Math
    lines = pr.get("lines", []) or []
    subtotal = float(pr.get("subtotal") or sum((li.get("qty") or 0) * (li.get("rate") or 0) for li in lines))
    gst_amount = round(subtotal * (gst_pct / 100.0), 2)
    grand_total = round(subtotal + gst_amount, 2)

    # Render rows
    rows_html = ""
    if not lines:
        rows_html = '<tr><td colspan="7" style="text-align:center;padding:24px;color:#94a3b8">No line items.</td></tr>'
    else:
        for idx, li in enumerate(lines, start=1):
            qty = float(li.get("qty") or 0)
            rate = float(li.get("rate") or 0)
            amt = qty * rate
            cat_sub = li.get("category", "")
            if li.get("subtype"):
                cat_sub += f" · {li['subtype']}"
            rows_html += f"""
            <tr>
              <td style="text-align:center">{idx}</td>
              <td>
                <div class="mono" style="font-weight:700">{li.get('component_code','')}</div>
                <div style="font-size:11px;color:#475569">{li.get('component_name','')}</div>
                <div class="mono" style="font-size:9px;color:#94a3b8;text-transform:uppercase;letter-spacing:0.12em;margin-top:1px">{cat_sub}</div>
              </td>
              <td style="text-align:right" class="mono">{qty:g}</td>
              <td style="text-align:right" class="mono">{rate:.2f}</td>
              <td style="text-align:right" class="mono">₹ {amt:,.2f}</td>
              <td>{li.get('notes','') or ''}</td>
            </tr>"""

    # Status badge color
    status_colors = {
        "draft":    ("#475569", "#e2e8f0"),
        "sent":     ("#fff",    "#2563eb"),
        "partial":  ("#fff",    "#d97706"),
        "received": ("#fff",    "#059669"),
        "closed":   ("#fff",    "#64748b"),
    }
    fg, bg = status_colors.get(pr.get("status", ""), ("#475569", "#e2e8f0"))

    buyer_lines = ""
    for k, v in [("Address", buyer["address"]), ("GSTIN", buyer["gst"]), ("Email", buyer["email"]), ("Phone", buyer["phone"]), ("Web", buyer.get("website"))]:
        if v:
            buyer_lines += f'<div style="font-size:11px;color:#475569"><strong style="color:#0f172a">{k}:</strong> {v}</div>'

    sup_lines = ""
    for k, v in [
        ("Address", supplier.get("address")),
        ("GSTIN", supplier.get("gst_number")),
        ("Contact", supplier.get("contact_person")),
        ("Email", supplier.get("email")),
        ("Phone", supplier.get("phone")),
    ]:
        if v:
            sup_lines += f'<div style="font-size:11px;color:#475569"><strong style="color:#0f172a">{k}:</strong> {v}</div>'

    notes_html = ""
    if pr.get("notes"):
        notes_html = f"""
          <div style="margin-top:18px;padding:10px 12px;background:#f8fafc;border-left:3px solid #0f172a">
            <div class="mono" style="font-size:10px;text-transform:uppercase;letter-spacing:0.16em;color:#475569">Notes</div>
            <div style="font-size:12px;color:#1e293b;margin-top:4px;white-space:pre-wrap">{pr['notes']}</div>
          </div>"""

    terms_html = ""
    if terms:
        terms_html = f"""
          <div style="margin-top:14px;padding:10px 12px;border:1px solid #e2e8f0">
            <div class="mono" style="font-size:10px;text-transform:uppercase;letter-spacing:0.16em;color:#475569">Terms &amp; Conditions</div>
            <div style="font-size:11px;color:#334155;margin-top:4px;white-space:pre-wrap">{terms}</div>
          </div>"""

    logo_html = ""
    if logo_path:
        try:
            data, ctype = get_object(logo_path)
            import base64
            b64 = base64.b64encode(data).decode("ascii")
            logo_html = f'<img src="data:{ctype};base64,{b64}" alt="logo" style="max-height:48px;margin-bottom:8px;object-fit:contain" />'
        except Exception:
            logo_html = ""

    html = f"""<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>{pr['pr_number']} · {pr.get('supplier_name','Supplier')}</title>
  <style>
    * {{ box-sizing: border-box; }}
    body {{ font-family: ui-sans-serif, system-ui, -apple-system, Arial, sans-serif; color: #0f172a; margin: 0; padding: 28px; background: #fff; }}
    .mono {{ font-family: ui-monospace, "SF Mono", Consolas, monospace; }}
    .meta {{ font-size: 10px; color:#64748b; text-transform:uppercase; letter-spacing:0.16em; }}
    header {{ display:flex; justify-content:space-between; align-items:flex-start; border-bottom:2px solid #0f172a; padding-bottom:14px; margin-bottom:22px; }}
    h1 {{ font-size: 26px; margin: 0; letter-spacing: -0.02em; }}
    h2 {{ font-size: 11px; text-transform:uppercase; letter-spacing:0.18em; color:#334155; margin: 0 0 8px; font-weight:700; }}
    .grid2 {{ display:grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-bottom: 18px; }}
    .box {{ border:1px solid #e2e8f0; padding: 12px 14px; }}
    .name {{ font-size: 15px; font-weight:700; color:#0f172a; }}
    table {{ width:100%; border-collapse: collapse; font-size: 12px; margin-top: 8px; }}
    th, td {{ border-bottom: 1px solid #e2e8f0; padding: 8px 10px; text-align:left; vertical-align: top; }}
    th {{ font-size: 10px; text-transform:uppercase; letter-spacing:0.14em; color:#475569; background:#f8fafc; }}
    tbody tr:nth-child(even) td {{ background: #fafbfc; }}
    .totals {{ margin-top: 14px; display:flex; justify-content: flex-end; }}
    .totals table {{ width: 320px; }}
    .totals td {{ border:none; padding: 4px 0; font-size: 12px; }}
    .totals .grand td {{ border-top: 2px solid #0f172a; padding-top: 8px; font-size: 14px; font-weight: 700; }}
    .badge {{ display:inline-block; padding: 2px 8px; font-size: 10px; text-transform:uppercase; letter-spacing:0.16em; font-weight:700; color:{fg}; background:{bg}; }}
    .btn {{ background:#0f172a; color:#fff; padding: 8px 14px; font-size: 11px; letter-spacing:0.12em; text-transform:uppercase; border:none; cursor:pointer; }}
    .footer {{ margin-top: 36px; border-top: 1px solid #e2e8f0; padding-top: 12px; font-size: 11px; color: #475569; display:flex; justify-content:space-between; }}
    .sig {{ margin-top: 28px; display:grid; grid-template-columns: 1fr 1fr; gap: 24px; }}
    .sig .line {{ border-top: 1px solid #0f172a; padding-top: 6px; font-size: 11px; color:#475569; text-transform:uppercase; letter-spacing:0.12em; }}
    @media print {{ .no-print {{ display:none; }} body {{ padding: 12mm; }} }}
  </style>
</head>
<body>
  <header>
    <div>
      <div class="meta">Supplier Purchase Order</div>
      <h1>{pr['pr_number']}</h1>
      <div class="mono" style="margin-top:4px;font-size:11px;color:#475569">
        Issued {(pr.get('created_at','') or '')[:10]}{(' · Expected ' + pr['expected_date']) if pr.get('expected_date') else ''}
      </div>
    </div>
    <div style="text-align:right">
      <span class="badge">{pr.get('status','draft').upper()}</span>
      <button class="btn no-print" onclick="window.print()" style="margin-top:8px;display:block;margin-left:auto">Save as PDF</button>
    </div>
  </header>

  <div class="grid2">
    <div class="box">
      <h2>From (Buyer)</h2>
      {logo_html}
      <div class="name">{buyer['name']}</div>
      {buyer_lines}
    </div>
    <div class="box">
      <h2>To (Supplier)</h2>
      <div class="name">{pr.get('supplier_name','—')}</div>
      <div class="mono" style="font-size:11px;color:#475569">{pr.get('supplier_code','')}</div>
      {sup_lines}
    </div>
  </div>

  <h2>Line Items</h2>
  <table>
    <thead>
      <tr>
        <th style="width:36px;text-align:center">#</th>
        <th>Component</th>
        <th style="text-align:right;width:80px">Qty</th>
        <th style="text-align:right;width:80px">Rate (₹)</th>
        <th style="text-align:right;width:110px">Amount (₹)</th>
        <th style="width:160px">Notes</th>
      </tr>
    </thead>
    <tbody>{rows_html}</tbody>
  </table>

  <div class="totals">
    <table>
      <tr><td style="color:#475569">Subtotal</td><td class="mono" style="text-align:right">₹ {subtotal:,.2f}</td></tr>
      <tr><td style="color:#475569">GST ({gst_pct:g}%)</td><td class="mono" style="text-align:right">₹ {gst_amount:,.2f}</td></tr>
      <tr class="grand"><td>Grand Total</td><td class="mono" style="text-align:right">₹ {grand_total:,.2f}</td></tr>
    </table>
  </div>

  {notes_html}
  {terms_html}

  <div class="sig">
    <div class="line">Prepared by · {pr.get('created_by_name','')}</div>
    <div class="line">Supplier Acknowledgement (Sign & Stamp)</div>
  </div>

  <div class="footer">
    <div>Payment Terms: <strong>{supplier.get('payment_terms') or '—'}</strong>{(' · Lead Time: ' + str(supplier['lead_time_days']) + ' days') if supplier.get('lead_time_days') else ''}</div>
    <div class="mono">Generated by ProdFlow · {now_iso()[:19].replace('T',' ')} UTC</div>
  </div>
</body>
</html>"""
    return HTMLResponse(html)


# ============================================================
# COMPONENTS
# ============================================================
@api.get("/components")
async def list_components(_user: dict = Depends(auth_dependency)):
    return await list_docs(db.components, sort=[("code", 1)], limit=100000)


async def _sync_component_to_supplier(component_id: str, new_supplier_id: str, old_supplier_id: str = ""):
    """Keep the bi-directional link in sync.
    When a component's preferred_supplier_id changes:
      • Remove the component from the OLD supplier's components_supplied list (if any).
      • Add it to the NEW supplier's components_supplied list (if non-empty, idempotent via $addToSet).
    """
    new_supplier_id = (new_supplier_id or "").strip()
    old_supplier_id = (old_supplier_id or "").strip()
    if new_supplier_id == old_supplier_id:
        return
    if old_supplier_id:
        await db.suppliers.update_one(
            {"id": old_supplier_id},
            {"$pull": {"components_supplied": component_id}},
        )
    if new_supplier_id:
        await db.suppliers.update_one(
            {"id": new_supplier_id},
            {"$addToSet": {"components_supplied": component_id}},
        )


@api.post("/components")
async def create_component(payload: ComponentCreate, _user: dict = Depends(require_role("admin", "supervisor"))):
    if await db.components.find_one({"code": payload.code}):
        raise HTTPException(status_code=409, detail="Component code already exists")
    doc = {
        "id": new_id(),
        "code": payload.code.strip(),
        "name": payload.name.strip(),
        "description": payload.description or "",
        "category": payload.category or "Hardware",
        "subtype": payload.subtype or "",
        "material": payload.material or "",
        "weight_kg": float(payload.weight_kg or 0),
        "length_mm": float(payload.length_mm or 0),
        "width_mm": float(payload.width_mm or 0),
        "height_mm": float(payload.height_mm or 0),
        "attributes": payload.attributes or {},
        "safety_stock": float(payload.safety_stock or 0),
        "reorder_point": float(payload.reorder_point or 0),
        "reorder_qty": float(payload.reorder_qty or 0),
        "lead_time_days": int(payload.lead_time_days or 0),
        "preferred_supplier_id": payload.preferred_supplier_id or "",
        "primary_photo": None,
        "training_photos": [],
        "created_at": now_iso(),
    }
    await db.components.insert_one(doc)
    await _sync_component_to_supplier(doc["id"], doc["preferred_supplier_id"], "")
    return strip_id(doc)


@api.put("/components/{component_id}")
async def update_component(component_id: str, payload: ComponentCreate, _user=Depends(require_role("admin", "supervisor"))):
    prev = await db.components.find_one({"id": component_id}, {"_id": 0, "preferred_supplier_id": 1})
    if not prev:
        raise HTTPException(status_code=404, detail="Component not found")
    new_sup_id = payload.preferred_supplier_id or ""
    await db.components.update_one(
        {"id": component_id},
        {"$set": {
            "code": payload.code.strip(),
            "name": payload.name.strip(),
            "description": payload.description or "",
            "category": payload.category or "Hardware",
            "subtype": payload.subtype or "",
            "material": payload.material or "",
            "weight_kg": float(payload.weight_kg or 0),
            "length_mm": float(payload.length_mm or 0),
            "width_mm": float(payload.width_mm or 0),
            "height_mm": float(payload.height_mm or 0),
            "attributes": payload.attributes or {},
            "safety_stock": float(payload.safety_stock or 0),
            "reorder_point": float(payload.reorder_point or 0),
            "reorder_qty": float(payload.reorder_qty or 0),
            "lead_time_days": int(payload.lead_time_days or 0),
            "preferred_supplier_id": new_sup_id,
        }},
    )
    await _sync_component_to_supplier(component_id, new_sup_id, prev.get("preferred_supplier_id") or "")
    return strip_id(await db.components.find_one({"id": component_id}))


class ReorderPolicyPayload(BaseModel):
    safety_stock: Optional[float] = 0
    reorder_point: Optional[float] = 0
    reorder_qty: Optional[float] = 0
    lead_time_days: Optional[int] = 0
    preferred_supplier_id: Optional[str] = ""


@api.patch("/components/{component_id}/reorder-policy")
async def update_reorder_policy(
    component_id: str,
    payload: ReorderPolicyPayload,
    _user=Depends(require_role("admin", "supervisor")),
):
    """Lightweight policy-only update — used by the Reorder Planning page inline editor."""
    prev = await db.components.find_one({"id": component_id}, {"_id": 0, "preferred_supplier_id": 1})
    if not prev:
        raise HTTPException(status_code=404, detail="Component not found")
    new_sup_id = payload.preferred_supplier_id or ""
    await db.components.update_one(
        {"id": component_id},
        {"$set": {
            "safety_stock": float(payload.safety_stock or 0),
            "reorder_point": float(payload.reorder_point or 0),
            "reorder_qty": float(payload.reorder_qty or 0),
            "lead_time_days": int(payload.lead_time_days or 0),
            "preferred_supplier_id": new_sup_id,
        }},
    )
    await _sync_component_to_supplier(component_id, new_sup_id, prev.get("preferred_supplier_id") or "")
    return strip_id(await db.components.find_one({"id": component_id}))


# Component Subtype Registry
@api.get("/component-subtypes")
async def list_component_subtypes(_user=Depends(auth_dependency)):
    return await list_docs(db.component_subtypes, sort=[("category", 1), ("name", 1)], limit=10000)


@api.post("/component-subtypes")
async def create_component_subtype(payload: ComponentSubtypeCreate, _user=Depends(require_role("admin", "supervisor"))):
    name = payload.name.strip()
    if not name or not payload.category:
        raise HTTPException(status_code=400, detail="Category and name required")
    if payload.category not in COMPONENT_CATEGORIES:
        raise HTTPException(status_code=400, detail="Invalid category")
    existing = await db.component_subtypes.find_one({"category": payload.category, "name": name})
    if existing:
        raise HTTPException(status_code=409, detail="Subtype already exists for this category")
    doc = {
        "id": new_id(),
        "category": payload.category,
        "name": name,
        "fields": payload.fields or [],
        "created_at": now_iso(),
    }
    await db.component_subtypes.insert_one(doc)
    return strip_id(doc)


@api.put("/component-subtypes/{subtype_id}")
async def update_component_subtype(subtype_id: str, payload: ComponentSubtypeCreate, _user=Depends(require_role("admin", "supervisor"))):
    res = await db.component_subtypes.update_one(
        {"id": subtype_id},
        {"$set": {
            "category": payload.category,
            "name": payload.name.strip(),
            "fields": payload.fields or [],
        }},
    )
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="Subtype not found")
    return strip_id(await db.component_subtypes.find_one({"id": subtype_id}))


@api.delete("/component-subtypes/{subtype_id}")
async def delete_component_subtype(subtype_id: str, _user=Depends(require_role("admin"))):
    res = await db.component_subtypes.delete_one({"id": subtype_id})
    if res.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Subtype not found")
    return {"ok": True}


@api.delete("/components")
async def delete_all_components(_user=Depends(require_role("admin"))):
    res = await db.components.delete_many({})
    return {"deleted": res.deleted_count}


@api.delete("/components/{component_id}")
async def delete_component(component_id: str, _user=Depends(require_role("admin"))):
    await db.components.delete_one({"id": component_id})
    return {"ok": True}


# Map component.category → SKU BOM bucket field. Keeps logic identical to the
# template-apply path so the two flows stay consistent for the user.
_COMPONENT_CATEGORY_TO_SKU_FIELD = {
    "Hardware":  "bom",
    "Assembly":  "assembly_items",
    "Fasteners": "fasteners_items",
    "Packaging": "packaging_items",
}


class ComponentApplyPayload(BaseModel):
    sku_ids: list[str]
    qty_per_sku: float
    mode: str  # "merge" | "replace"


@api.post("/components/{component_id}/apply")
async def apply_component_to_skus(
    component_id: str,
    payload: ComponentApplyPayload,
    _user=Depends(require_role("admin", "supervisor")),
):
    """Apply a single component to many SKUs at once. Mirrors the BOM template
    apply endpoint but for a single component + qty_per_sku.

    Modes:
      • merge   — keep existing items; if the same component_id already exists
                  in the SKU's bucket, overwrite its qty; else append.
      • replace — wipe that bucket on the SKU and set it to a single line with
                  this component + qty (destructive).
    Carton gross weight is recomputed on each updated SKU.
    """
    if payload.mode not in {"merge", "replace"}:
        raise HTTPException(status_code=400, detail="mode must be 'merge' or 'replace'")
    if not payload.sku_ids:
        raise HTTPException(status_code=400, detail="sku_ids cannot be empty")
    if not payload.qty_per_sku or payload.qty_per_sku <= 0:
        raise HTTPException(status_code=400, detail="qty_per_sku must be > 0")

    comp = await db.components.find_one({"id": component_id}, {"_id": 0})
    if not comp:
        raise HTTPException(status_code=404, detail="Component not found")
    bucket = _COMPONENT_CATEGORY_TO_SKU_FIELD.get(comp.get("category"))
    if not bucket:
        raise HTTPException(status_code=400, detail=f"Component has unsupported category: {comp.get('category')}")

    new_line = {
        "component_id": comp["id"],
        "component_code": comp["code"],
        "component_name": comp["name"],
        "qty_per_sku": float(payload.qty_per_sku),
    }

    pkg_lookup = await _packaging_lookup(db)
    applied = 0
    not_found: list[str] = []
    for sku_id in payload.sku_ids:
        sku = await db.skus.find_one({"id": sku_id}, {"_id": 0})
        if not sku:
            not_found.append(sku_id)
            continue
        existing = sku.get(bucket) or []
        if payload.mode == "replace":
            new_bucket = [dict(new_line)]
        else:
            # MERGE: overwrite qty for matching component_id, else append
            by_id = {it.get("component_id"): dict(it) for it in existing if it.get("component_id")}
            by_id[new_line["component_id"]] = dict(new_line)
            new_bucket = list(by_id.values())
        merged_view = {**sku, bucket: new_bucket}
        merged_view["carton_gross_weight_kg"] = _compute_carton_gross_weight(merged_view, pkg_lookup)
        await db.skus.update_one(
            {"id": sku_id},
            {"$set": {bucket: new_bucket, "carton_gross_weight_kg": merged_view["carton_gross_weight_kg"]}},
        )
        applied += 1

    return {
        "applied": applied,
        "component_code": comp["code"],
        "component_name": comp["name"],
        "category": comp.get("category", ""),
        "bucket": bucket,
        "qty_per_sku": float(payload.qty_per_sku),
        "not_found": not_found,
    }


@api.get("/components/sample-template")
async def download_component_template(_user=Depends(auth_dependency)):
    data = build_component_sample_template()
    return StreamingResponse(
        io.BytesIO(data),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="component_master_template.xlsx"'},
    )


@api.post("/components/upload")
async def upload_component_excel(
    file: UploadFile = File(...),
    mode: str = Form("merge"),
    _user=Depends(require_role("admin", "supervisor")),
):
    if not (file.filename or "").lower().endswith((".xlsx", ".xls")):
        raise HTTPException(status_code=400, detail="Only .xlsx files supported")
    if mode not in {"merge", "replace"}:
        raise HTTPException(status_code=400, detail="mode must be 'merge' or 'replace'")
    content = await file.read()
    try:
        rows = parse_component_excel(content)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    if not rows:
        raise HTTPException(status_code=400, detail="No valid rows found in Excel")

    created, updated = 0, 0
    duplicates_in_file: list[str] = []
    skipped_missing_name: list[str] = []
    seen: set[str] = set()
    for r in rows:
        code = r["code"]
        if code in seen:
            duplicates_in_file.append(code)
            continue
        seen.add(code)

        existing = await db.components.find_one({"code": code})
        if existing:
            if mode == "replace":
                # REPLACE — file content fully overwrites; blank cells wipe existing values.
                # Attributes dict is REPLACED outright by the file's attributes.
                update_fields = {
                    "name": r.get("name") or existing.get("name") or "",  # never wipe name to empty
                    "category": r.get("category") or existing.get("category") or "Hardware",
                    "subtype": r.get("subtype") or "",
                    "description": r.get("description") or "",
                    "material": r.get("material") or "",
                    "weight_kg": r.get("weight_kg") or 0,
                    "length_mm": r.get("length_mm") or 0,
                    "width_mm": r.get("width_mm") or 0,
                    "height_mm": r.get("height_mm") or 0,
                    "attributes": r.get("attributes") or {},
                }
                await db.components.update_one({"id": existing["id"]}, {"$set": update_fields})
            else:
                # MERGE — only $set fields whose new value is non-empty (preserves existing values on blank cells)
                update_fields: dict = {}
                if r.get("name"):
                    update_fields["name"] = r["name"]
                if r.get("category"):
                    update_fields["category"] = r["category"]
                if r.get("subtype"):
                    update_fields["subtype"] = r["subtype"]
                if r.get("description"):
                    update_fields["description"] = r["description"]
                if r.get("material"):
                    update_fields["material"] = r["material"]
                if r.get("weight_kg"):
                    update_fields["weight_kg"] = r["weight_kg"]
                if r.get("length_mm"):
                    update_fields["length_mm"] = r["length_mm"]
                if r.get("width_mm"):
                    update_fields["width_mm"] = r["width_mm"]
                if r.get("height_mm"):
                    update_fields["height_mm"] = r["height_mm"]
                # Merge attributes dict — only overwrite individual keys present in the file
                new_attrs = r.get("attributes") or {}
                if new_attrs:
                    existing_attrs = existing.get("attributes") or {}
                    merged = {**existing_attrs, **new_attrs}
                    update_fields["attributes"] = merged
                if update_fields:
                    await db.components.update_one({"id": existing["id"]}, {"$set": update_fields})
            updated += 1
        else:
            # New component requires a name
            if not r.get("name"):
                skipped_missing_name.append(code)
                continue
            await db.components.insert_one({
                "id": new_id(),
                "code": code,
                "name": r["name"],
                "category": r.get("category") or "Hardware",
                "subtype": r.get("subtype") or "",
                "description": r.get("description") or "",
                "material": r.get("material") or "",
                "weight_kg": r.get("weight_kg") or 0,
                "length_mm": r.get("length_mm") or 0,
                "width_mm": r.get("width_mm") or 0,
                "height_mm": r.get("height_mm") or 0,
                "attributes": r.get("attributes") or {},
                "primary_photo": None,
                "training_photos": [],
                "created_at": now_iso(),
            })
            created += 1

    return {
        "created": created,
        "updated": updated,
        "mode": mode,
        "duplicates_in_file": duplicates_in_file,
        "skipped_missing_name": skipped_missing_name,
    }


@api.post("/components/{component_id}/photo")
async def upload_component_photo(
    component_id: str,
    file: UploadFile = File(...),
    is_primary: bool = Form(False),
    _user=Depends(require_role("admin", "supervisor")),
):
    comp = await db.components.find_one({"id": component_id})
    if not comp:
        raise HTTPException(status_code=404, detail="Component not found")
    ext = (file.filename or "img.jpg").rsplit(".", 1)[-1].lower() if "." in (file.filename or "") else "jpg"
    if ext not in {"jpg", "jpeg", "png", "webp"}:
        raise HTTPException(status_code=400, detail="Only JPG/PNG/WEBP allowed")
    path = f"{APP_NAME}/components/{component_id}/{uuid.uuid4()}.{ext}"
    data = await file.read()
    result = put_object(path, data, file.content_type or guess_mime(file.filename or ""))
    storage_path = result["path"]
    update = {"$push": {"training_photos": storage_path}}
    if is_primary or not comp.get("primary_photo"):
        update["$set"] = {"primary_photo": storage_path}
    await db.components.update_one({"id": component_id}, update)
    return {"path": storage_path}


# ============================================================
# SKUS
# ============================================================
@api.get("/skus")
async def list_skus(_user=Depends(auth_dependency)):
    skus = await list_docs(db.skus, sort=[("code", 1)], limit=100000)
    # Normalize legacy docs to always include new fields
    defaults = {
        "units_per_carton": 0,
        "assembly_items": [],
        "fasteners_items": [],
        "packaging_items": [],
        "production_category": "",
        "product_type": "",
        "assigned_unique_code": "",
        "factory_code": "",
        "net_weight_kg": 0,
        "actual_ctc": "",
        "threading": "",
        "product_unit": "Piece",
        "hm_bag_code": "",
        "ld_polybag_code": "",
        "bubble_bag_code": "",
        "inner_box_code": "",
        "inner_box_quantity": 0,
        "carton_code": "",
        "carton_net_weight_kg": 0,
        "carton_gross_weight_kg": 0,
    }
    for s in skus:
        for k, v in defaults.items():
            s.setdefault(k, v)
    # Recompute carton_gross_weight_kg from current packaging master weights
    pkg_lookup = await _packaging_lookup(db)
    for s in skus:
        s["carton_gross_weight_kg"] = _compute_carton_gross_weight(s, pkg_lookup)
    return skus


@api.post("/skus")
async def create_sku(payload: SKUCreate, _user=Depends(require_role("admin", "supervisor"))):
    if await db.skus.find_one({"code": payload.code}):
        raise HTTPException(status_code=409, detail="SKU code already exists")
    doc = _sku_doc_from_payload(payload)
    await _apply_client_to_sku_doc(doc, payload.client_id)
    doc["id"] = new_id()
    doc["created_at"] = now_iso()
    doc["carton_gross_weight_kg"] = _compute_carton_gross_weight(doc, await _packaging_lookup(db))
    await db.skus.insert_one(doc)
    return strip_id(doc)


@api.put("/skus/{sku_id}")
async def update_sku(sku_id: str, payload: SKUCreate, _user=Depends(require_role("admin", "supervisor"))):
    update_fields = _sku_doc_from_payload(payload)
    await _apply_client_to_sku_doc(update_fields, payload.client_id)
    update_fields["carton_gross_weight_kg"] = _compute_carton_gross_weight(update_fields, await _packaging_lookup(db))
    res = await db.skus.update_one({"id": sku_id}, {"$set": update_fields})
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="SKU not found")
    return strip_id(await db.skus.find_one({"id": sku_id}))


async def _apply_client_to_sku_doc(doc: dict, client_id: Optional[str]):
    """Resolve client_id → fills client_id/code/name on the SKU doc (clears them if client_id is empty)."""
    if client_id:
        cl = await db.clients.find_one({"id": client_id}, {"_id": 0})
        if not cl:
            raise HTTPException(status_code=400, detail="Client not found")
        doc["client_id"] = cl["id"]
        doc["client_code"] = cl.get("code") or ""
        doc["client_name"] = cl.get("name") or ""
    else:
        doc["client_id"] = None
        doc["client_code"] = ""
        doc["client_name"] = ""


def _sku_doc_from_payload(payload: SKUCreate) -> dict:
    """Build a Mongo-ready dict from an SKUCreate payload (used by create + update).

    Note: `carton_gross_weight_kg` is NOT taken from the payload — it is auto-computed elsewhere
    from net weight + packaging master weights × per-carton usage.
    """
    return {
        "code": payload.code.strip(),
        "name": payload.name.strip(),
        "collection": payload.collection or "",
        "size": payload.size or "",
        "finish": payload.finish or "",
        "production_category": payload.production_category or "",
        "product_type": payload.product_type or "",
        "units_per_carton": int(payload.units_per_carton or 0),
        # Extended specs
        "assigned_unique_code": (payload.assigned_unique_code or "").strip(),
        "factory_code": (payload.factory_code or "").strip(),
        "net_weight_kg": float(payload.net_weight_kg or 0),
        "actual_ctc": (payload.actual_ctc or "").strip(),
        "threading": (payload.threading or "").strip(),
        "product_unit": (payload.product_unit or "Piece").strip() or "Piece",
        # Primary packaging assignment
        "hm_bag_code": (payload.hm_bag_code or "").strip().upper(),
        "ld_polybag_code": (payload.ld_polybag_code or "").strip().upper(),
        "bubble_bag_code": (payload.bubble_bag_code or "").strip().upper(),
        "inner_box_code": (payload.inner_box_code or "").strip().upper(),
        "inner_box_quantity": int(payload.inner_box_quantity or 0),
        "carton_code": (payload.carton_code or "").strip().upper(),
        "carton_net_weight_kg": float(payload.carton_net_weight_kg or 0),
        # Lists
        "bom": [b.model_dump() for b in payload.bom],
        "assembly_items": [b.model_dump() for b in payload.assembly_items],
        "fasteners_items": [b.model_dump() for b in payload.fasteners_items],
        "packaging_items": [b.model_dump() for b in payload.packaging_items],
    }


def _compute_carton_gross_weight(sku: dict, pkg_by_code: dict) -> float:
    """Compute carton gross weight (kg) = product weight in carton + all packaging consumed for one carton.

    Inputs from SKU:
      • net_weight_kg          — per single piece
      • units_per_carton       — pieces per master carton
      • inner_box_quantity     — pieces per inner box
      • hm_bag_code, ld_polybag_code, inner_box_code, carton_code (codes → Packaging Master)
      • packaging_items        — additional packaging (each: packaging_code + qty_per_sku)

    Per-carton packaging usage:
      • HM Bag     → 1 per piece × units_per_carton
      • LD Polybag → 1 per piece × units_per_carton
      • Inner Box  → ceil(units_per_carton / inner_box_quantity)  (if inner_box_quantity > 0)
      • Master Carton → 1 (counts the empty carton's own weight)
      • additional packaging_items → qty_per_sku × units_per_carton
    """
    upc = int(sku.get("units_per_carton") or 0)
    net_per_piece = float(sku.get("net_weight_kg") or 0)
    inner_qty = int(sku.get("inner_box_quantity") or 0)

    if upc <= 0:
        return 0.0

    product_kg = upc * net_per_piece
    pkg_kg = 0.0

    def w(code: str) -> float:
        if not code:
            return 0.0
        p = pkg_by_code.get(code.upper())
        return float(p.get("weight_kg") or 0) if p else 0.0

    pkg_kg += w(sku.get("hm_bag_code")) * upc
    pkg_kg += w(sku.get("ld_polybag_code")) * upc
    pkg_kg += w(sku.get("bubble_bag_code")) * upc
    if inner_qty > 0:
        pkg_kg += w(sku.get("inner_box_code")) * math.ceil(upc / inner_qty)
    pkg_kg += w(sku.get("carton_code"))  # 1 master carton

    for item in (sku.get("packaging_items") or []):
        code = item.get("packaging_code", "")
        qty = float(item.get("qty_per_sku") or 0)
        pkg_kg += w(code) * qty * upc

    return round(product_kg + pkg_kg, 4)


async def _packaging_lookup(db) -> dict:
    """Return {code: component_doc} for fast weight lookup of packaging components."""
    out = {}
    async for c in db.components.find({"category": "Packaging"}, {"_id": 0, "code": 1, "weight_kg": 1}):
        out[c["code"]] = c
    return out


@api.delete("/skus")
async def delete_all_skus(_user=Depends(require_role("admin"))):
    res = await db.skus.delete_many({})
    return {"deleted": res.deleted_count}


@api.delete("/skus/{sku_id}")
async def delete_sku(sku_id: str, _user=Depends(require_role("admin"))):
    await db.skus.delete_one({"id": sku_id})
    return {"ok": True}


# ---- Bulk BOM editor ----------------------------------------------------
# Spreadsheet-style multi-SKU BOM edit. Frontend renders a pivot grid where
# rows = selected SKUs and columns = components used by any of those SKUs in
# the chosen category bucket. Cells are qty_per_sku.
#
# Edits payload semantics (per (sku_id, component_id) pair):
#   • qty_per_sku > 0  → upsert that line in the SKU's bucket
#   • qty_per_sku == 0 / null → remove that line from the SKU's bucket
# Lines not present in the edits payload are LEFT UNCHANGED (no implicit delete).

class BulkBomEdit(BaseModel):
    sku_id: str
    component_id: str
    qty_per_sku: float


class BulkBomEditPayload(BaseModel):
    category: str  # Hardware | Assembly | Fasteners | Packaging
    edits: list[BulkBomEdit]


@api.post("/skus/bulk-bom-edit")
async def bulk_bom_edit(
    payload: BulkBomEditPayload,
    _user=Depends(require_role("admin", "supervisor")),
):
    bucket = _COMPONENT_CATEGORY_TO_SKU_FIELD.get(payload.category)
    if not bucket:
        raise HTTPException(status_code=400, detail=f"Unsupported category: {payload.category}")
    if not payload.edits:
        return {"updated_skus": 0, "lines_upserted": 0, "lines_removed": 0}

    # Pre-fetch all component metadata we'll need
    cids = sorted({e.component_id for e in payload.edits})
    comps = await db.components.find({"id": {"$in": cids}}, {"_id": 0}).to_list(20000)
    comp_by_id = {c["id"]: c for c in comps}
    missing_components = [cid for cid in cids if cid not in comp_by_id]
    if missing_components:
        raise HTTPException(status_code=404, detail=f"Unknown components: {missing_components}")

    # Group edits by sku_id
    edits_by_sku: dict[str, list[BulkBomEdit]] = {}
    for e in payload.edits:
        edits_by_sku.setdefault(e.sku_id, []).append(e)

    pkg_lookup = await _packaging_lookup(db)
    updated_skus, upserted, removed = 0, 0, 0
    not_found_skus: list[str] = []

    for sku_id, edits in edits_by_sku.items():
        sku = await db.skus.find_one({"id": sku_id}, {"_id": 0})
        if not sku:
            not_found_skus.append(sku_id)
            continue
        current = sku.get(bucket) or []
        by_cid = {it.get("component_id"): dict(it) for it in current if it.get("component_id")}
        changed = False
        for e in edits:
            cid = e.component_id
            if e.qty_per_sku and e.qty_per_sku > 0:
                # Upsert
                new_line = {
                    "component_id": cid,
                    "component_code": comp_by_id[cid]["code"],
                    "component_name": comp_by_id[cid]["name"],
                    "qty_per_sku": float(e.qty_per_sku),
                }
                if by_cid.get(cid) != new_line:
                    by_cid[cid] = new_line
                    changed = True
                    upserted += 1
            elif cid in by_cid:
                del by_cid[cid]
                changed = True
                removed += 1
        if not changed:
            continue
        new_bucket = list(by_cid.values())
        merged_view = {**sku, bucket: new_bucket}
        merged_view["carton_gross_weight_kg"] = _compute_carton_gross_weight(merged_view, pkg_lookup)
        await db.skus.update_one(
            {"id": sku_id},
            {"$set": {bucket: new_bucket, "carton_gross_weight_kg": merged_view["carton_gross_weight_kg"]}},
        )
        updated_skus += 1

    return {
        "updated_skus": updated_skus,
        "lines_upserted": upserted,
        "lines_removed": removed,
        "not_found_skus": not_found_skus,
        "category": payload.category,
        "bucket": bucket,
    }


@api.get("/skus/sample-template")
async def download_sku_template(_user=Depends(auth_dependency)):
    data = build_sku_sample_template()
    return StreamingResponse(
        io.BytesIO(data),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="sku_master_template.xlsx"'},
    )


@api.post("/skus/upload")
async def upload_sku_excel(
    file: UploadFile = File(...),
    client_id: str = Form(""),
    mode: str = Form("merge"),
    _user=Depends(require_role("admin", "supervisor")),
):
    if not (file.filename or "").lower().endswith((".xlsx", ".xls")):
        raise HTTPException(status_code=400, detail="Only .xlsx files supported")
    if mode not in {"merge", "replace"}:
        raise HTTPException(status_code=400, detail="mode must be 'merge' or 'replace'")
    content = await file.read()
    try:
        grouped = parse_sku_excel(content)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    if not grouped:
        raise HTTPException(status_code=400, detail="No valid rows found in Excel")

    # Resolve client (optional)
    client_doc = None
    if client_id:
        client_doc = await db.clients.find_one({"id": client_id}, {"_id": 0})
        if not client_doc:
            raise HTTPException(status_code=400, detail="Client not found")

    # Build component lookup (used for all 4 BOM categories — packaging is now also in Components)
    code_to_comp = {}
    async for c in db.components.find({}, {"_id": 0}):
        code_to_comp[c["code"]] = c
    # Packaging weight lookup (Components filtered to category='Packaging')
    code_to_pack = {c["code"]: c for c in code_to_comp.values() if c.get("category") == "Packaging"}

    created, updated, missing_components, missing_packagings = 0, 0, [], []
    errors = []

    for sku_code, payload in grouped.items():
        # Hardware BOM
        file_bom = []
        for row in payload["bom_rows"]:
            comp = code_to_comp.get(row["component_code"])
            if not comp:
                missing_components.append(f"{sku_code} → {row['component_code']}")
                continue
            file_bom.append({
                "component_id": comp["id"],
                "component_code": comp["code"],
                "component_name": comp["name"],
                "qty_per_sku": row["qty_per_sku"],
            })
        # Assembly items
        file_assembly = []
        for row in payload.get("assembly_rows", []):
            comp = code_to_comp.get(row["component_code"])
            if not comp:
                missing_components.append(f"{sku_code} → {row['component_code']} (assembly)")
                continue
            file_assembly.append({
                "component_id": comp["id"],
                "component_code": comp["code"],
                "component_name": comp["name"],
                "qty_per_sku": row["qty_per_sku"],
            })
        # Fasteners items
        file_fasteners = []
        for row in payload.get("fasteners_rows", []):
            comp = code_to_comp.get(row["component_code"])
            if not comp:
                missing_components.append(f"{sku_code} → {row['component_code']} (fasteners)")
                continue
            file_fasteners.append({
                "component_id": comp["id"],
                "component_code": comp["code"],
                "component_name": comp["name"],
                "qty_per_sku": row["qty_per_sku"],
            })
        # Packaging items (now references Components with category=Packaging)
        file_packaging = []
        for row in payload.get("packaging_rows", []):
            comp = code_to_comp.get(row["packaging_code"])
            if not comp:
                missing_packagings.append(f"{sku_code} → {row['packaging_code']}")
                continue
            file_packaging.append({
                "component_id": comp["id"],
                "component_code": comp["code"],
                "component_name": comp["name"],
                "qty_per_sku": row["qty_per_sku"],
            })

        existing = await db.skus.find_one({"code": sku_code})
        # Extra spec fields. In MERGE mode only overwrite when value present in file.
        # In REPLACE mode always set (blank cells overwrite existing values too).
        extra_fields = {}
        STR_EXTRA_KEYS = [
            "assigned_unique_code", "factory_code", "actual_ctc", "threading",
            "product_unit", "hm_bag_code", "ld_polybag_code", "bubble_bag_code", "inner_box_code", "carton_code",
        ]
        FLOAT_EXTRA_KEYS = ["net_weight_kg", "carton_net_weight_kg"]
        for k in STR_EXTRA_KEYS:
            raw = payload.get(k)
            v = raw.strip() if isinstance(raw, str) else raw
            if v:
                extra_fields[k] = v
            elif mode == "replace":
                extra_fields[k] = ""
        for k in FLOAT_EXTRA_KEYS:
            raw = payload.get(k)
            if raw not in (None, "", 0, 0.0):
                try:
                    extra_fields[k] = float(raw)
                    continue
                except (TypeError, ValueError):
                    pass
            if mode == "replace":
                extra_fields[k] = 0
        if payload.get("inner_box_quantity"):
            try:
                extra_fields["inner_box_quantity"] = int(float(payload["inner_box_quantity"]))
            except (TypeError, ValueError):
                pass
        elif mode == "replace":
            extra_fields["inner_box_quantity"] = 0

        # Only error out if this is a BRAND-NEW SKU with no metadata AND no items
        if not existing and not file_bom and not file_assembly and not file_fasteners and not file_packaging and not payload.get("name"):
            errors.append(f"{sku_code}: new SKU has no name and no items — skipped")
            continue

        if existing:
            if mode == "replace":
                # REPLACE — file content is the new truth. Blanks overwrite. BOM lists fully replaced.
                update_fields = {
                    "name": payload["name"] or existing["name"],  # never wipe name to empty
                    "collection": payload["collection"] or "",
                    "size": payload["size"] or "",
                    "finish": payload["finish"] or "",
                    "production_category": payload.get("production_category") or "",
                    "product_type": payload.get("product_type") or "",
                    "units_per_carton": int(payload.get("units_per_carton") or 0),
                    "bom": file_bom,
                    "assembly_items": file_assembly,
                    "fasteners_items": file_fasteners,
                    "packaging_items": file_packaging,
                    **extra_fields,
                }
            else:
                # MERGE — only the sheets present in this file are merged; others kept untouched
                def merge_list(existing_list, new_list, id_key):
                    if not new_list:
                        return existing_list or []
                    file_ids = {b[id_key] for b in new_list}
                    merged = [b for b in (existing_list or []) if b.get(id_key) not in file_ids]
                    merged.extend(new_list)
                    return merged

                update_fields = {
                    "name": payload["name"] or existing["name"],
                    "collection": payload["collection"] or existing.get("collection", ""),
                    "size": payload["size"] or existing.get("size", ""),
                    "finish": payload["finish"] or existing.get("finish", ""),
                    "production_category": payload.get("production_category") or existing.get("production_category", ""),
                    "product_type": payload.get("product_type") or existing.get("product_type", ""),
                    "units_per_carton": int(payload.get("units_per_carton") or existing.get("units_per_carton", 0) or 0),
                    "bom": merge_list(existing.get("bom"), file_bom, "component_id"),
                    "assembly_items": merge_list(existing.get("assembly_items"), file_assembly, "component_id"),
                    "fasteners_items": merge_list(existing.get("fasteners_items"), file_fasteners, "component_id"),
                    "packaging_items": merge_list(existing.get("packaging_items"), file_packaging, "component_id"),
                    **extra_fields,
                }
            if client_doc:
                update_fields["client_id"] = client_doc["id"]
                update_fields["client_code"] = client_doc["code"]
                update_fields["client_name"] = client_doc["name"]
            # Recompute carton_gross_weight_kg from the new values
            merged_view = {**existing, **update_fields}
            update_fields["carton_gross_weight_kg"] = _compute_carton_gross_weight(merged_view, code_to_pack)
            await db.skus.update_one({"id": existing["id"]}, {"$set": update_fields})
            updated += 1
        else:
            new_doc = {
                "id": new_id(),
                "code": sku_code,
                "name": payload["name"],
                "collection": payload["collection"],
                "size": payload["size"],
                "finish": payload["finish"],
                "production_category": payload.get("production_category", ""),
                "product_type": payload.get("product_type", ""),
                "units_per_carton": int(payload.get("units_per_carton") or 0),
                "bom": file_bom,
                "assembly_items": file_assembly,
                "fasteners_items": file_fasteners,
                "packaging_items": file_packaging,
                "client_id": client_doc["id"] if client_doc else None,
                "client_code": client_doc["code"] if client_doc else "",
                "client_name": client_doc["name"] if client_doc else "",
                "created_at": now_iso(),
                **extra_fields,
            }
            new_doc["carton_gross_weight_kg"] = _compute_carton_gross_weight(new_doc, code_to_pack)
            await db.skus.insert_one(new_doc)
            created += 1

    return {
        "created": created,
        "updated": updated,
        "mode": mode,
        "missing_components": missing_components,
        "missing_packagings": missing_packagings,
        "errors": errors,
        "client": {"id": client_doc["id"], "code": client_doc["code"], "name": client_doc["name"]} if client_doc else None,
    }


# ============================================================
# BOM TEMPLATES
# A reusable set of BOM lines for ONE category that can be applied to many SKUs at once.
# ============================================================
_TEMPLATE_CATEGORY_TO_SKU_FIELD = {
    "Hardware":  "bom",
    "Assembly":  "assembly_items",
    "Fasteners": "fasteners_items",
    "Packaging": "packaging_items",
}


@api.get("/bom-templates")
async def list_bom_templates(_user=Depends(auth_dependency)):
    return await list_docs(db.bom_templates, sort=[("created_at", -1)], limit=10000)


@api.post("/bom-templates")
async def create_bom_template(payload: BOMTemplateCreate, _user=Depends(require_role("admin", "supervisor"))):
    if payload.category not in _TEMPLATE_CATEGORY_TO_SKU_FIELD:
        raise HTTPException(status_code=400, detail=f"Invalid category. Must be one of: {list(_TEMPLATE_CATEGORY_TO_SKU_FIELD)}")
    if await db.bom_templates.find_one({"name": payload.name.strip()}):
        raise HTTPException(status_code=409, detail="A template with this name already exists")
    doc = {
        "id": new_id(),
        "name": payload.name.strip(),
        "description": (payload.description or "").strip(),
        "category": payload.category,
        "items": [it.model_dump() for it in payload.items],
        "created_at": now_iso(),
    }
    await db.bom_templates.insert_one(doc)
    return strip_id(doc)


@api.put("/bom-templates/{template_id}")
async def update_bom_template(template_id: str, payload: BOMTemplateCreate, _user=Depends(require_role("admin", "supervisor"))):
    if payload.category not in _TEMPLATE_CATEGORY_TO_SKU_FIELD:
        raise HTTPException(status_code=400, detail="Invalid category")
    # Name uniqueness (excluding self)
    dup = await db.bom_templates.find_one({"name": payload.name.strip(), "id": {"$ne": template_id}})
    if dup:
        raise HTTPException(status_code=409, detail="Another template already uses this name")
    update_fields = {
        "name": payload.name.strip(),
        "description": (payload.description or "").strip(),
        "category": payload.category,
        "items": [it.model_dump() for it in payload.items],
    }
    res = await db.bom_templates.update_one({"id": template_id}, {"$set": update_fields})
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="Template not found")
    return strip_id(await db.bom_templates.find_one({"id": template_id}))


@api.delete("/bom-templates/{template_id}")
async def delete_bom_template(template_id: str, _user=Depends(require_role("admin"))):
    res = await db.bom_templates.delete_one({"id": template_id})
    if res.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Template not found")
    return {"ok": True}


@api.post("/bom-templates/{template_id}/apply")
async def apply_bom_template(
    template_id: str,
    payload: BOMTemplateApply,
    _user=Depends(require_role("admin", "supervisor")),
):
    """Apply a BOM template to one or more SKUs.

    Modes:
      • merge   — keep existing items, overwrite quantities for matching component_id,
                  add brand-new lines from the template.
      • replace — wipe that category's bucket on the SKU and set it to the template items.

    Carton gross weight is recomputed on each updated SKU.
    """
    if payload.mode not in {"merge", "replace"}:
        raise HTTPException(status_code=400, detail="mode must be 'merge' or 'replace'")
    if not payload.sku_ids:
        raise HTTPException(status_code=400, detail="sku_ids cannot be empty")

    tpl = await db.bom_templates.find_one({"id": template_id}, {"_id": 0})
    if not tpl:
        raise HTTPException(status_code=404, detail="Template not found")
    bucket = _TEMPLATE_CATEGORY_TO_SKU_FIELD.get(tpl.get("category"))
    if not bucket:
        raise HTTPException(status_code=500, detail=f"Template has invalid category: {tpl.get('category')}")

    tpl_items = tpl.get("items") or []
    # Validate the template's component IDs still exist (best-effort warning only)
    pkg_lookup = await _packaging_lookup(db)

    applied = 0
    not_found: list[str] = []
    skipped_no_items: list[str] = []
    for sku_id in payload.sku_ids:
        sku = await db.skus.find_one({"id": sku_id}, {"_id": 0})
        if not sku:
            not_found.append(sku_id)
            continue
        existing = sku.get(bucket) or []
        if payload.mode == "replace":
            new_bucket = [dict(it) for it in tpl_items]
        else:
            # MERGE: index by component_id, overwrite qty for matches, append new ones
            by_id = {it.get("component_id"): dict(it) for it in existing if it.get("component_id")}
            for ti in tpl_items:
                cid = ti.get("component_id")
                if not cid:
                    continue
                by_id[cid] = dict(ti)
            new_bucket = list(by_id.values())
        if not new_bucket and payload.mode == "merge":
            skipped_no_items.append(sku.get("code") or sku_id)
            continue
        merged_view = {**sku, bucket: new_bucket}
        merged_view["carton_gross_weight_kg"] = _compute_carton_gross_weight(merged_view, pkg_lookup)
        await db.skus.update_one(
            {"id": sku_id},
            {"$set": {bucket: new_bucket, "carton_gross_weight_kg": merged_view["carton_gross_weight_kg"]}},
        )
        applied += 1

    return {
        "applied": applied,
        "category": tpl["category"],
        "bucket": bucket,
        "template_items_count": len(tpl_items),
        "not_found": not_found,
        "skipped_no_items": skipped_no_items,
    }


# ============================================================
# POs
# ============================================================
@api.get("/pos")
async def list_pos(_user=Depends(auth_dependency)):
    return await list_docs(db.pos, sort=[("created_at", -1)], limit=100000)


@api.get("/pos/sample-template")
async def download_sample_template(_user=Depends(auth_dependency)):
    data = build_sample_template()
    return StreamingResponse(
        io.BytesIO(data),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="po_sample_template.xlsx"'},
    )


@api.post("/pos/upload")
async def upload_po_excel(
    file: UploadFile = File(...),
    client_name: str = Form(""),
    client_id: str = Form(""),
    delivery_date: str = Form(""),
    _user=Depends(require_role("admin", "supervisor")),
):
    if not (file.filename or "").lower().endswith((".xlsx", ".xls")):
        raise HTTPException(status_code=400, detail="Only .xlsx files supported")
    content = await file.read()
    try:
        rows = parse_po_excel(content)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    if not rows:
        raise HTTPException(status_code=400, detail="No valid rows found in Excel")

    # Resolve client from id (preferred) or name
    client_code = ""
    if client_id:
        cl = await db.clients.find_one({"id": client_id}, {"_id": 0})
        if cl:
            client_name = cl["name"]
            client_code = cl["code"]

    # Group by PO Number
    by_po: dict[str, list[dict]] = {}
    for r in rows:
        by_po.setdefault(r["po_number"], []).append(r)

    created_pos = []
    for po_number, items in by_po.items():
        # Skip if PO already exists
        if await db.pos.find_one({"po_number": po_number}):
            continue
        po_items = []
        for r in items:
            sku = await db.skus.find_one({"code": r["product_code"]}, {"_id": 0})
            po_items.append({
                "sku_id": sku["id"] if sku else None,
                "sku_code": r["product_code"],
                "sku_name": r["product_name"],
                "collection": r["collection"],
                "size": r["size"],
                "finish": r["finish"],
                "qty": r["qty"],
            })
        doc = {
            "id": new_id(),
            "po_number": po_number,
            "client_id": client_id or None,
            "client_code": client_code,
            "client_name": client_name or "",
            "items": po_items,
            "status": "draft",
            "delivery_date": delivery_date or None,
            "created_at": now_iso(),
        }
        await db.pos.insert_one(doc)
        created_pos.append(strip_id(doc))

    return {"created": len(created_pos), "pos": created_pos, "skipped": len(by_po) - len(created_pos)}


@api.get("/pos/{po_id}")
async def get_po(po_id: str, _user=Depends(auth_dependency)):
    po = await db.pos.find_one({"id": po_id}, {"_id": 0})
    if not po:
        raise HTTPException(status_code=404, detail="PO not found")
    return po


@api.delete("/pos/{po_id}")
async def delete_po(po_id: str, _user=Depends(require_role("admin"))):
    await db.pos.delete_one({"id": po_id})
    await db.production_entries.delete_many({"po_id": po_id})
    return {"ok": True}


# ---- PO lifecycle: draft → confirmed → in_progress → completed/cancelled ----
# A PO must be CONFIRMED to start counting toward MRP demand / reservations.
# Drafts are visible but ignored by the planning engine.

@api.post("/pos/{po_id}/confirm")
async def confirm_po(po_id: str, _user=Depends(require_role("admin", "supervisor"))):
    po = await db.pos.find_one({"id": po_id}, {"_id": 0})
    if not po:
        raise HTTPException(status_code=404, detail="PO not found")
    if po.get("status") not in ("draft", "open"):
        raise HTTPException(status_code=400, detail=f"Cannot confirm PO in status '{po.get('status')}'")
    await db.pos.update_one({"id": po_id}, {"$set": {"status": "confirmed", "confirmed_at": now_iso()}})
    return {"id": po_id, "status": "confirmed"}


@api.post("/pos/{po_id}/revert-to-draft")
async def revert_po(po_id: str, _user=Depends(require_role("admin", "supervisor"))):
    po = await db.pos.find_one({"id": po_id}, {"_id": 0})
    if not po:
        raise HTTPException(status_code=404, detail="PO not found")
    if po.get("status") not in ("confirmed",):
        raise HTTPException(status_code=400, detail="Only confirmed POs (without production yet) can be reverted")
    has_entries = await db.production_entries.find_one({"po_id": po_id, "voided_at": None})
    if has_entries:
        raise HTTPException(status_code=400, detail="Cannot revert: production has already started on this PO")
    await db.pos.update_one({"id": po_id}, {"$set": {"status": "draft"}, "$unset": {"confirmed_at": ""}})
    return {"id": po_id, "status": "draft"}


@api.get("/pos/{po_id}/status")
async def po_status(po_id: str, _user=Depends(auth_dependency)):
    """Detailed per-component, per-stage breakdown for the PO."""
    po = await db.pos.find_one({"id": po_id}, {"_id": 0})
    if not po:
        raise HTTPException(status_code=404, detail="PO not found")

    # Component category lookup
    id_to_category: dict[str, str] = {}
    async for c in db.components.find({}, {"_id": 0, "id": 1, "category": 1}):
        id_to_category[c["id"]] = c.get("category", "") or "Uncategorized"

    breakdown = []
    total_required = 0.0
    total_packed = 0.0

    # Each BOM bucket on the SKU is iterated; only the Hardware bucket flows through
    # production stages — Assembly / Fasteners / Packaging items are sourced ready-to-use
    # so they get a simple "requirement-only" breakdown with empty stage data.
    BOM_BUCKETS = [
        ("bom",              "Hardware"),
        ("assembly_items",   "Assembly"),
        ("fasteners_items",  "Fasteners"),
        ("packaging_items",  "Packaging"),
    ]

    # ---- HARDWARE: aggregate per-component (no per-SKU split) ----
    # Hardware production stages log entries per (po_id, component_id) — bulk, not per SKU.
    # We additionally pre-compute a finish_breakdown[] per component so the PO Detail page
    # can show the Finishing stage split by finish type (aligned with the Finishing entry page).
    hardware_agg: dict[str, dict] = {}
    for item in po["items"]:
        sku = await db.skus.find_one({"code": item["sku_code"]}, {"_id": 0})
        if not sku:
            continue
        sku_finish = (sku.get("finish") or "—").strip() or "—"
        for bom in sku.get("bom", []) or []:
            cid = bom["component_id"]
            required = bom["qty_per_sku"] * item["qty"]
            total_required += required
            if cid not in hardware_agg:
                hardware_agg[cid] = {
                    "component_id": cid,
                    "component_code": bom["component_code"],
                    "component_name": bom["component_name"],
                    "required": 0.0,
                    "sku_breakup": [],   # for traceability: which SKUs/qty contribute
                    "finish_map": {},    # finish -> {required, sku_codes_set}
                }
            hardware_agg[cid]["required"] += required
            hardware_agg[cid]["sku_breakup"].append({
                "sku_code": item["sku_code"],
                "sku_name": item["sku_name"],
                "sku_qty": item["qty"],
                "qty_per_sku": bom["qty_per_sku"],
                "required": required,
            })
            fm = hardware_agg[cid]["finish_map"].setdefault(sku_finish, {
                "finish": sku_finish, "required": 0.0, "sku_codes": set(),
            })
            fm["required"] += required
            fm["sku_codes"].add(item["sku_code"])

    for cid, agg in hardware_agg.items():
        entries = await db.production_entries.find({
            "po_id": po_id, "component_id": cid, "voided_at": None,
        }, {"_id": 0}).to_list(10000)
        stages_data = {}
        for stage in PRODUCTION_STAGES:
            stage_entries = [e for e in entries if e["stage"] == stage]
            stages_data[stage] = {
                "checked": sum(e["qty_checked"] for e in stage_entries),
                "accepted": sum(e["qty_accepted"] for e in stage_entries),
                "rejected": sum(e["qty_rejected"] for e in stage_entries),
                "rework": sum(e["qty_rework"] for e in stage_entries),
                "moved": sum(e["qty_moved_forward"] for e in stage_entries),
            }
        # Per-finish accepted/rejected from the Finishing stage only
        finishing_entries = [e for e in entries if e["stage"] == "finishing_check"]
        finish_breakdown = []
        for f, fm in agg["finish_map"].items():
            f_accepted = sum(e.get("qty_accepted", 0) for e in finishing_entries if (e.get("finish") or "—") == f)
            f_rejected = sum(e.get("qty_rejected", 0) for e in finishing_entries if (e.get("finish") or "—") == f)
            finish_breakdown.append({
                "finish": f,
                "required": fm["required"],
                "accepted": f_accepted,
                "rejected": f_rejected,
                "sku_codes": sorted(fm["sku_codes"]),
            })
        finish_breakdown.sort(key=lambda x: -x["required"])

        packed = stages_data["packing"]["accepted"]
        total_packed += packed
        breakdown.append({
            "sku_code": "*",  # bulk row, not tied to a single SKU
            "sku_name": "(bulk)",
            "sku_qty": 0,
            "component_id": cid,
            "component_code": agg["component_code"],
            "component_name": agg["component_name"],
            "component_category": id_to_category.get(cid) or "Hardware",
            "bom_bucket": "bom",
            "qty_per_sku": 0,
            "required": agg["required"],
            "stages": stages_data,
            "packed": packed,
            "sku_breakup": agg["sku_breakup"],
            "finish_breakdown": finish_breakdown,
        })

    # ---- Non-Hardware buckets: keep per-SKU rows (requirement-only) ----
    for item in po["items"]:
        sku = await db.skus.find_one({"code": item["sku_code"]}, {"_id": 0})
        if not sku:
            continue
        for bucket_key, fallback_category in BOM_BUCKETS:
            if bucket_key == "bom":
                continue  # already handled above
            for bom in sku.get(bucket_key, []) or []:
                required = bom["qty_per_sku"] * item["qty"]
                stages_data = {s: {"checked": 0, "accepted": 0, "rejected": 0, "rework": 0, "moved": 0} for s in PRODUCTION_STAGES}
                breakdown.append({
                    "sku_code": item["sku_code"],
                    "sku_name": item["sku_name"],
                    "sku_qty": item["qty"],
                    "component_id": bom["component_id"],
                    "component_code": bom["component_code"],
                    "component_name": bom["component_name"],
                    "component_category": id_to_category.get(bom["component_id"]) or fallback_category,
                    "bom_bucket": bucket_key,
                    "qty_per_sku": bom["qty_per_sku"],
                    "required": required,
                    "stages": stages_data,
                    "packed": 0,
                })

    # ---- Per-SKU progress (Assembly / Final Checking / Packing) ----
    # Same logic as the dedicated /wip/*-summary endpoints so PO Detail aligns
    # with the entry pages. Pools are global per (component, finish).
    finished_pool: dict[tuple, float] = {}
    finishing_pipeline = [
        {"$match": {"stage": "finishing_check", "voided_at": None, "handoff_status": {"$in": ["accepted", None]}}},
        {"$group": {"_id": {"cid": "$component_id", "finish": "$finish"}, "qty": {"$sum": "$qty_accepted"}}},
    ]
    async for doc in db.production_entries.aggregate(finishing_pipeline):
        cid = doc["_id"].get("cid")
        f = doc["_id"].get("finish") or "—"
        if cid:
            finished_pool[(cid, f)] = doc["qty"]

    consumed_pool: dict[tuple, float] = {}
    asm_entries_all = await db.production_entries.find({"stage": "assembly", "voided_at": None}, {"_id": 0}).to_list(100000)
    sku_cache: dict[str, dict] = {}
    for e in asm_entries_all:
        sid = e.get("sku_id")
        if not sid:
            continue
        sd = sku_cache.get(sid)
        if sd is None:
            sd = await db.skus.find_one({"id": sid}, {"_id": 0}) or {}
            sku_cache[sid] = sd
        sf = (sd.get("finish") or "—").strip() or "—"
        q = (e.get("qty_accepted", 0) or 0) + (e.get("qty_rejected", 0) or 0)  # OK + NG both consume
        for bom in sd.get("bom", []) or []:
            consumed_pool[(bom["component_id"], sf)] = consumed_pool.get((bom["component_id"], sf), 0) + q * bom["qty_per_sku"]

    def _avail(cid: str, finish: str) -> float:
        return max(0.0, finished_pool.get((cid, finish), 0) - consumed_pool.get((cid, finish), 0))

    # Per-this-PO cumulative entries by sku × stage
    my_entries = await db.production_entries.find(
        {"po_id": po_id, "sku_id": {"$ne": None}, "stage": {"$in": ["assembly", "final_checking", "packing"]}, "voided_at": None},
        {"_id": 0},
    ).to_list(100000)
    by_sku_stage: dict[tuple, dict] = {}
    for e in my_entries:
        k = (e.get("sku_id"), e["stage"])
        d = by_sku_stage.setdefault(k, {"ok": 0.0, "ng": 0.0})
        d["ok"] += e.get("qty_accepted", 0) or 0
        d["ng"] += e.get("qty_rejected", 0) or 0

    # Pre-load Packaging components keyed by id → subtype so we can pick the
    # Carton (and Dibbi) qty-per-box from each SKU's packaging_items BOM. Same
    # logic used in /wip/packing-summary — keep them in sync.
    _pkg_comps = await db.components.find({"category": "Packaging"}, {"_id": 0}).to_list(20000)
    _pkg_subtype_by_id = {c["id"]: (c.get("subtype") or "") for c in _pkg_comps}

    def _packaging_box_for_sku(sku_doc, target_subtype):
        for p in (sku_doc.get("packaging_items") or []):
            if _pkg_subtype_by_id.get(p.get("component_id")) == target_subtype:
                qps = p.get("qty_per_sku") or 0
                pieces = int(round(1 / qps)) if qps > 0 else 0
                return p.get("component_code") or "", pieces
        return "", 0

    sku_progress = []
    for item in po["items"]:
        sd = await db.skus.find_one({"code": item["sku_code"]}, {"_id": 0})
        if not sd:
            continue
        sf = (sd.get("finish") or "—").strip() or "—"
        sid = sd["id"]

        asm = by_sku_stage.get((sid, "assembly"), {"ok": 0.0, "ng": 0.0})
        fc = by_sku_stage.get((sid, "final_checking"), {"ok": 0.0, "ng": 0.0})
        pk = by_sku_stage.get((sid, "packing"), {"ok": 0.0, "ng": 0.0})

        max_now = None
        bom_avail = []
        for bom in sd.get("bom", []) or []:
            avail = _avail(bom["component_id"], sf)
            qps = bom["qty_per_sku"] or 1
            max_here = avail / qps if qps > 0 else 0
            bom_avail.append({"code": bom["component_code"], "max_from_this": max_here})
            if max_now is None or max_here < max_now:
                max_now = max_here
        max_now = int(max_now) if max_now is not None else 0
        remaining_qty = max(0, item["qty"] - asm["ok"])
        short_components = [b["code"] for b in bom_avail if b["max_from_this"] < remaining_qty]

        carton_code, carton_pieces = _packaging_box_for_sku(sd, "Carton")
        cartons_packed = (pk["ok"] / carton_pieces) if carton_pieces > 0 else 0

        sku_progress.append({
            "sku_id": sid,
            "sku_code": item["sku_code"],
            "sku_name": item["sku_name"],
            "finish": sf,
            "qty": item["qty"],
            "assembled_ok": asm["ok"],
            "assembled_ng": asm["ng"],
            "final_checked_ok": fc["ok"],
            "final_checked_ng": fc["ng"],
            "packed_ok": pk["ok"],
            "packed_ng": pk["ng"],
            "max_assemblable_now": max_now,
            "short_components": short_components,
            "carton_code": carton_code,
            "carton_pieces": carton_pieces,
            "cartons_packed": cartons_packed,
        })

    completion = (total_packed / total_required * 100) if total_required > 0 else 0
    return {
        "po": po,
        "breakdown": breakdown,
        "sku_progress": sku_progress,
        "total_required": total_required,
        "total_packed": total_packed,
        "completion_pct": round(completion, 2),
    }


# ============================================================
# AI RECOGNITION
# ============================================================
@api.post("/recognize")
async def recognize(
    file: UploadFile = File(...),
    po_id: Optional[str] = Form(None),
    _user=Depends(auth_dependency),
):
    data = await file.read()
    if len(data) == 0:
        raise HTTPException(status_code=400, detail="Empty file")

    mime = file.content_type or guess_mime(file.filename or "", "image/jpeg")
    if mime not in {"image/jpeg", "image/png", "image/webp"}:
        raise HTTPException(status_code=400, detail="Only JPEG/PNG/WEBP allowed")

    # Restrict catalog to components relevant to this PO if given
    components = await list_docs(db.components, sort=[("code", 1)])
    relevant = components
    if po_id:
        po = await db.pos.find_one({"id": po_id}, {"_id": 0})
        if po:
            allowed = set()
            for item in po["items"]:
                sku = await db.skus.find_one({"code": item["sku_code"]}, {"_id": 0})
                if sku:
                    for b in sku.get("bom", []):
                        allowed.add(b["component_id"])
            if allowed:
                relevant = [c for c in components if c["id"] in allowed]

    catalog = [{
        "code": c["code"],
        "name": c["name"],
        "description": c.get("description", ""),
        "category": c.get("category", ""),
    } for c in relevant]

    result = await recognize_component(data, catalog, mime_type=mime)

    # Enrich matches with full component data
    code_to_c = {c["code"]: c for c in relevant}
    enriched = []
    for m in result.get("matches", []):
        comp = code_to_c.get(m["component_code"])
        if not comp:
            continue
        enriched.append({
            "component_id": comp["id"],
            "component_code": comp["code"],
            "component_name": comp["name"],
            "category": comp.get("category", ""),
            "description": comp.get("description", ""),
            "confidence": m["confidence"],
            "reason": m.get("reason", ""),
        })

    # Upload the photo for audit
    photo_path = None
    try:
        ext = mime.split("/")[-1].replace("jpeg", "jpg")
        photo_path = f"{APP_NAME}/captures/{uuid.uuid4()}.{ext}"
        put_object(photo_path, data, mime)
    except Exception as e:
        logger.warning(f"Capture upload failed: {e}")
        photo_path = None

    return {
        "matches": enriched,
        "photo_path": photo_path,
        "top_confidence": enriched[0]["confidence"] if enriched else 0,
    }


# ============================================================
# PRODUCTION ENTRIES
# ============================================================
@api.get("/production-entries")
async def list_entries(
    po_id: Optional[str] = None,
    stage: Optional[str] = None,
    start: Optional[str] = None,   # YYYY-MM-DD (inclusive)
    end: Optional[str] = None,     # YYYY-MM-DD (inclusive)
    limit: int = 2000,
    _user=Depends(auth_dependency),
):
    q = {}
    if po_id:
        q["po_id"] = po_id
    if stage:
        q["stage"] = stage
    if start or end:
        cq: dict = {}
        if start:
            cq["$gte"] = f"{start}T00:00:00"
        if end:
            cq["$lte"] = f"{end}T23:59:59"
        q["created_at"] = cq
    return await list_docs(db.production_entries, q, sort=[("created_at", -1)], limit=limit)


@api.post("/production-entries")
async def create_entry(payload: ProductionEntryCreate, user: dict = Depends(auth_dependency)):
    if payload.stage not in PRODUCTION_STAGES:
        raise HTTPException(status_code=400, detail=f"Invalid stage. Allowed: {PRODUCTION_STAGES}")

    po = await db.pos.find_one({"id": payload.po_id}, {"_id": 0})
    if not po:
        raise HTTPException(status_code=404, detail="PO not found")
    sku_doc = None
    if payload.sku_id:
        sku_doc = await db.skus.find_one({"id": payload.sku_id}, {"_id": 0})
        if not sku_doc:
            raise HTTPException(status_code=404, detail="SKU not found")
    comp = None
    if payload.component_id:
        comp = await db.components.find_one({"id": payload.component_id}, {"_id": 0})
        if not comp:
            raise HTTPException(status_code=404, detail="Component not found")

    # Two-step handoff: entries that ship OK qty to the next stage start as
    # "pending_receipt" and must be explicitly accepted downstream. Entries
    # with zero OK qty (i.e., all-reject) have nothing to hand over, so we
    # skip the handoff step and mark them "accepted" at creation — this keeps
    # the next dept's Incoming queue focused on actionable items.
    ok_qty = float(payload.qty_accepted or 0)
    auto_accept = ok_qty <= 0
    doc = {
        "id": new_id(),
        "po_id": payload.po_id,
        "po_number": po["po_number"],
        "sku_id": payload.sku_id,
        "sku_code": sku_doc["code"] if sku_doc else None,
        "component_id": payload.component_id,
        "component_code": comp["code"] if comp else None,
        "component_name": comp["name"] if comp else None,
        "stage": payload.stage,
        "qty_checked": payload.qty_checked,
        "qty_accepted": payload.qty_accepted,
        "qty_rejected": payload.qty_rejected,
        "qty_rework": payload.qty_rework,
        "qty_moved_forward": payload.qty_moved_forward,
        "finish": payload.finish,
        "photo_path": payload.photo_path,
        "ai_suggestion": payload.ai_suggestion,
        "ai_confidence": payload.ai_confidence,
        "remarks": payload.remarks or "",
        "checker_id": user["id"],
        "checker_name": user["name"],
        "created_at": now_iso(),
        "voided_at": None,
        "voided_by": None,
        "voided_by_name": None,
        "void_reason": None,
        # Handoff tracking (see /production-entries/{id}/accept-handoff etc.)
        "handoff_status": "accepted" if auto_accept else "pending_receipt",
        "handoff_accepted_at": now_iso() if auto_accept else None,
        "handoff_accepted_by_id": user["id"] if auto_accept else None,
        "handoff_accepted_by_name": (user["name"] + " (auto: 0 OK)") if auto_accept else None,
        "handoff_rejected_at": None,
        "handoff_rejected_by_id": None,
        "handoff_rejected_by_name": None,
        "handoff_rejected_reason": None,
    }
    await db.production_entries.insert_one(doc)

    # auto-advance PO status when first production entry lands
    if po.get("status") in ("draft", "confirmed", "open"):
        await db.pos.update_one({"id": payload.po_id}, {"$set": {"status": "in_progress"}})

    return strip_id(doc)


class VoidEntryPayload(BaseModel):
    reason: str


@api.post("/production-entries/{entry_id}/void")
async def void_entry(
    entry_id: str,
    payload: VoidEntryPayload,
    user: dict = Depends(require_role("admin", "supervisor")),
):
    """Soft-void a production entry. Voided entries remain in the DB but are
    excluded from all store-math, summaries, and reports. Audit-friendly:
    voided_at, voided_by, void_reason are stamped on the entry."""
    reason = (payload.reason or "").strip()
    if not reason:
        raise HTTPException(status_code=400, detail="Reason is required to void an entry")
    entry = await db.production_entries.find_one({"id": entry_id}, {"_id": 0})
    if not entry:
        raise HTTPException(status_code=404, detail="Entry not found")
    if entry.get("voided_at"):
        raise HTTPException(status_code=400, detail="Entry is already voided")
    void_data = {
        "voided_at": now_iso(),
        "voided_by": user["id"],
        "voided_by_name": user["name"],
        "void_reason": reason,
    }
    await db.production_entries.update_one({"id": entry_id}, {"$set": void_data})
    entry.update(void_data)
    return strip_id(entry)


# ============================================================
# Two-step handoff between production stages
# ============================================================
class HandoffRejectPayload(BaseModel):
    reason: str


def _next_stage(stage: str) -> Optional[str]:
    try:
        idx = PRODUCTION_STAGES.index(stage)
        return PRODUCTION_STAGES[idx + 1] if idx + 1 < len(PRODUCTION_STAGES) else None
    except ValueError:
        return None


@api.get("/production-entries/incoming")
async def incoming_handoffs(
    stage: str,
    po_id: Optional[str] = None,
    _user=Depends(auth_dependency),
):
    """Return the queue of entries pending receipt at `stage`. These are
    entries produced by the previous stage that have not yet been accepted
    (or rejected) by the current stage.
    """
    if stage not in PRODUCTION_STAGES:
        raise HTTPException(status_code=400, detail="Invalid stage")
    prev_idx = PRODUCTION_STAGES.index(stage) - 1
    if prev_idx < 0:
        return []  # first stage has no upstream sender
    prev_stage = PRODUCTION_STAGES[prev_idx]
    q = {
        "stage": prev_stage,
        "handoff_status": "pending_receipt",
        "voided_at": None,
        "qty_accepted": {"$gt": 0},
    }
    if po_id:
        q["po_id"] = po_id
    docs = await db.production_entries.find(q, {"_id": 0}).sort("created_at", 1).to_list(2000)
    return docs


@api.get("/production-entries/incoming-counts")
async def incoming_counts(_user=Depends(auth_dependency)):
    """Return the pending-receipt count per receiving-stage (for sidebar badges)."""
    pipeline = [
        {"$match": {"handoff_status": "pending_receipt", "voided_at": None, "qty_accepted": {"$gt": 0}}},
        {"$group": {"_id": "$stage", "n": {"$sum": 1}}},
    ]
    by_producer = {d["_id"]: d["n"] async for d in db.production_entries.aggregate(pipeline)}
    # Map producer_stage → receiver_stage
    out = {}
    for i, s in enumerate(PRODUCTION_STAGES):
        if i == 0:
            continue
        out[s] = by_producer.get(PRODUCTION_STAGES[i - 1], 0)
    # Forging (first stage) is a special case — it CAN have its own entries
    # pending receipt at machining, but forging_check does not receive from
    # anyone. However rejections come back TO forging too — see rejected-counts.
    out[PRODUCTION_STAGES[0]] = 0
    return out


@api.get("/production-entries/rejected-counts")
async def rejected_counts(_user=Depends(auth_dependency)):
    """Return the count of unacknowledged rejections per SENDER stage.
    Used to draw a red "sent-back" badge on the sender's sidebar entry so the
    sending dept sees "next stage rejected N of your submissions, please
    resend correct qty".
    """
    pipeline = [
        {"$match": {
            "handoff_status": "rejected",
            "rejection_acknowledged_at": None,
        }},
        {"$group": {"_id": "$stage", "n": {"$sum": 1}}},
    ]
    return {d["_id"]: d["n"] async for d in db.production_entries.aggregate(pipeline)}


@api.get("/production-entries/rejected")
async def rejected_entries(
    stage: str,
    _user=Depends(auth_dependency),
):
    """Return unacknowledged rejected entries produced by `stage`. Shown on
    the sender's WIP page so they can act — usually create a fresh entry
    with the corrected qty.
    """
    if stage not in PRODUCTION_STAGES:
        raise HTTPException(status_code=400, detail="Invalid stage")
    docs = await db.production_entries.find({
        "stage": stage,
        "handoff_status": "rejected",
        "rejection_acknowledged_at": None,
    }, {"_id": 0}).sort("handoff_rejected_at", -1).to_list(500)
    return docs


@api.post("/production-entries/{entry_id}/acknowledge-rejection")
async def acknowledge_rejection(entry_id: str, user: dict = Depends(auth_dependency)):
    entry = await db.production_entries.find_one({"id": entry_id}, {"_id": 0})
    if not entry:
        raise HTTPException(status_code=404, detail="Entry not found")
    if entry.get("handoff_status") != "rejected":
        raise HTTPException(status_code=400, detail="Entry is not in rejected state")
    patch = {
        "rejection_acknowledged_at": now_iso(),
        "rejection_acknowledged_by_id": user["id"],
        "rejection_acknowledged_by_name": user["name"],
    }
    await db.production_entries.update_one({"id": entry_id}, {"$set": patch})
    entry.update(patch)
    return strip_id(entry)


@api.post("/production-entries/{entry_id}/accept-handoff")
async def accept_handoff(entry_id: str, user: dict = Depends(auth_dependency)):
    entry = await db.production_entries.find_one({"id": entry_id}, {"_id": 0})
    if not entry:
        raise HTTPException(status_code=404, detail="Entry not found")
    if entry.get("voided_at"):
        raise HTTPException(status_code=400, detail="Entry is voided")
    if entry.get("handoff_status") == "accepted":
        return strip_id(entry)
    if entry.get("handoff_status") == "rejected":
        raise HTTPException(status_code=400, detail="Entry was rejected — sender must resubmit")
    patch = {
        "handoff_status": "accepted",
        "handoff_accepted_at": now_iso(),
        "handoff_accepted_by_id": user["id"],
        "handoff_accepted_by_name": user["name"],
    }
    await db.production_entries.update_one({"id": entry_id}, {"$set": patch})
    entry.update(patch)
    return strip_id(entry)


@api.post("/production-entries/{entry_id}/reject-handoff")
async def reject_handoff(entry_id: str, payload: HandoffRejectPayload, user: dict = Depends(auth_dependency)):
    reason = (payload.reason or "").strip()
    if not reason:
        raise HTTPException(status_code=400, detail="Rejection reason is required")
    entry = await db.production_entries.find_one({"id": entry_id}, {"_id": 0})
    if not entry:
        raise HTTPException(status_code=404, detail="Entry not found")
    if entry.get("voided_at"):
        raise HTTPException(status_code=400, detail="Entry is already voided")
    if entry.get("handoff_status") == "accepted":
        raise HTTPException(status_code=400, detail="Entry already accepted — void it instead")
    now = now_iso()
    patch = {
        "handoff_status": "rejected",
        "handoff_rejected_at": now,
        "handoff_rejected_by_id": user["id"],
        "handoff_rejected_by_name": user["name"],
        "handoff_rejected_reason": reason,
        # Also soft-void so it drops out of buffer / summary math
        "voided_at": now,
        "voided_by": user["id"],
        "voided_by_name": user["name"],
        "void_reason": f"Rejected at handoff: {reason}",
    }
    await db.production_entries.update_one({"id": entry_id}, {"$set": patch})
    entry.update(patch)
    return strip_id(entry)


# ============================================================
# WIP STORE (component-level buffer between stages)
# ============================================================
# Stage flow for hardware: forging_check → machining_check → polishing_check → finishing_check
# After a stage's OK qty is recorded, it becomes "input" for the next stage. The store balance
# for a stage = sum(OK qty produced at PREV stage across all POs) − sum(OK qty consumed at THIS stage).
# This balance is *not* tied to any specific PO — it represents component-level WIP available
# for any current/future PO.
HARDWARE_FLOW = [
    "forging_check",
    "machining_check",
    "polishing_check",
    "finishing_check",
]


@api.get("/wip/store/{stage}")
async def wip_store(stage: str, _user=Depends(auth_dependency)):
    """
    Component-level WIP store *feeding* a given stage. Returns one row per component
    with `available` = global(OK at prev_stage) − global(OK at this_stage).

    Example: GET /api/wip/store/machining_check returns the Machining input store
    (i.e., forged-but-not-yet-machined balance) per component.
    """
    if stage not in HARDWARE_FLOW:
        raise HTTPException(status_code=400, detail=f"Stage must be one of {HARDWARE_FLOW}")
    idx = HARDWARE_FLOW.index(stage)
    if idx == 0:
        raise HTTPException(status_code=400, detail="No upstream store for the first hardware stage")
    prev_stage = HARDWARE_FLOW[idx - 1]

    # Aggregate per-component across all POs. The current stage consumes BOTH
    # OK and NG (rejected) pieces — rejected components were drawn from the
    # upstream pool and then scrapped, so they reduce the available store too.
    #
    # HANDOFF: only entries whose handoff has been accepted by the receiving
    # stage count toward the pool. Pending-receipt qty stays in a separate
    # "Incoming" strip and does NOT show as available.
    pipeline_prev = [
        {"$match": {"stage": prev_stage, "voided_at": None, "handoff_status": {"$in": ["accepted", None]}}},
        {"$group": {"_id": "$component_id", "qty": {"$sum": "$qty_accepted"}}},
    ]
    pipeline_curr = [
        {"$match": {"stage": stage, "voided_at": None}},
        {"$group": {"_id": "$component_id", "ok": {"$sum": "$qty_accepted"}, "ng": {"$sum": "$qty_rejected"}}},
    ]
    prev_map = {d["_id"]: d["qty"] async for d in db.production_entries.aggregate(pipeline_prev)}
    curr_map = {d["_id"]: {"ok": d["ok"], "ng": d["ng"]} async for d in db.production_entries.aggregate(pipeline_curr)}

    comp_ids = set(prev_map.keys()) | set(curr_map.keys())
    if not comp_ids:
        return []

    comps = await db.components.find({"id": {"$in": list(comp_ids)}}, {"_id": 0}).to_list(10000)
    comp_by_id = {c["id"]: c for c in comps}

    rows = []
    for cid in comp_ids:
        c = comp_by_id.get(cid)
        if not c:
            continue
        produced = prev_map.get(cid, 0)
        curr = curr_map.get(cid, {"ok": 0, "ng": 0})
        consumed = curr["ok"] + curr["ng"]
        rows.append({
            "component_id": cid,
            "component_code": c["code"],
            "component_name": c["name"],
            "category": c.get("category", ""),
            "subtype": c.get("subtype", ""),
            "produced_upstream": produced,
            "consumed_here": consumed,
            "available": max(0, produced - consumed),
        })
    rows.sort(key=lambda r: r["component_code"])
    return rows


@api.get("/wip/hardware-summary")
async def wip_hardware_summary(po_id: str, _user=Depends(auth_dependency)):
    """
    Per-component bulk summary for a PO's Hardware items. One row per component
    with required qty + cumulative qty entered at every hardware stage (no SKU split).
    Used by Forging / Machining / Polishing / Finishing entry pages.
    """
    po = await db.pos.find_one({"id": po_id}, {"_id": 0})
    if not po:
        raise HTTPException(status_code=404, detail="PO not found")

    # Compute requirements per component from this PO's SKUs
    required_by_cid: dict[str, dict] = {}
    for item in po["items"]:
        sku = await db.skus.find_one({"code": item["sku_code"]}, {"_id": 0})
        if not sku:
            continue
        for bom in sku.get("bom", []) or []:
            cid = bom["component_id"]
            req = bom["qty_per_sku"] * item["qty"]
            if cid not in required_by_cid:
                required_by_cid[cid] = {
                    "component_id": cid,
                    "component_code": bom["component_code"],
                    "component_name": bom["component_name"],
                    "required": 0.0,
                    "sku_breakup": [],
                }
            required_by_cid[cid]["required"] += req
            required_by_cid[cid]["sku_breakup"].append({
                "sku_code": item["sku_code"],
                "sku_name": item["sku_name"],
                "sku_qty": item["qty"],
                "qty_per_sku": bom["qty_per_sku"],
                "required": req,
            })

    if not required_by_cid:
        return {"po": po, "components": []}

    # Pull all entries for this PO + relevant components in one go
    cids = list(required_by_cid.keys())
    entries = await db.production_entries.find({
        "po_id": po_id, "component_id": {"$in": cids}, "voided_at": None,
    }, {"_id": 0}).to_list(100000)

    # Aggregate per (component_id, stage)
    agg: dict[tuple, dict] = {}
    for e in entries:
        k = (e["component_id"], e["stage"])
        if k not in agg:
            agg[k] = {"accepted": 0.0, "rejected": 0.0, "checked": 0.0}
        agg[k]["accepted"] += e.get("qty_accepted", 0)
        agg[k]["rejected"] += e.get("qty_rejected", 0)
        agg[k]["checked"] += e.get("qty_checked", 0)

    out = []
    for cid, info in required_by_cid.items():
        stages = {}
        for s in PRODUCTION_STAGES:
            a = agg.get((cid, s), {"accepted": 0, "rejected": 0, "checked": 0})
            stages[s] = a
        out.append({
            **info,
            "stages": stages,
        })
    out.sort(key=lambda r: r["component_code"])
    return {"po": po, "components": out}


@api.get("/wip/finishing-summary")
async def wip_finishing_summary(po_id: str, _user=Depends(auth_dependency)):
    """
    Finishing-stage summary for a PO. Each Hardware component on the PO is grouped
    by FINISH (derived from the SKUs that use it). One outer row per component, with
    inner sub-rows per (component × finish) pair giving required qty + cumulative
    OK/Reject already finished. Operator records entries per finish.
    """
    po = await db.pos.find_one({"id": po_id}, {"_id": 0})
    if not po:
        raise HTTPException(status_code=404, detail="PO not found")

    # Build (component_id, finish) -> {required, sku_breakup}
    by_cid: dict[str, dict] = {}
    for item in po["items"]:
        sku = await db.skus.find_one({"code": item["sku_code"]}, {"_id": 0})
        if not sku:
            continue
        finish = (sku.get("finish") or "—").strip() or "—"
        for bom in sku.get("bom", []) or []:
            cid = bom["component_id"]
            req = bom["qty_per_sku"] * item["qty"]
            if cid not in by_cid:
                by_cid[cid] = {
                    "component_id": cid,
                    "component_code": bom["component_code"],
                    "component_name": bom["component_name"],
                    "required": 0.0,
                    "finishes": {},  # finish -> {required, sku_breakup}
                }
            by_cid[cid]["required"] += req
            f = by_cid[cid]["finishes"].setdefault(finish, {
                "finish": finish,
                "required": 0.0,
                "sku_breakup": [],
            })
            f["required"] += req
            f["sku_breakup"].append({
                "sku_code": item["sku_code"],
                "sku_name": item["sku_name"],
                "sku_qty": item["qty"],
                "qty_per_sku": bom["qty_per_sku"],
                "required": req,
            })

    if not by_cid:
        return {"po": po, "components": []}

    # Pull all finishing-stage entries for this PO + relevant components
    cids = list(by_cid.keys())
    entries = await db.production_entries.find({
        "po_id": po_id, "component_id": {"$in": cids}, "stage": "finishing_check", "voided_at": None,
    }, {"_id": 0}).to_list(100000)

    # Aggregate per (component_id, finish)
    agg: dict[tuple, dict] = {}
    for e in entries:
        k = (e["component_id"], (e.get("finish") or "—"))
        if k not in agg:
            agg[k] = {"accepted": 0.0, "rejected": 0.0, "checked": 0.0}
        agg[k]["accepted"] += e.get("qty_accepted", 0)
        agg[k]["rejected"] += e.get("qty_rejected", 0)
        agg[k]["checked"] += e.get("qty_checked", 0)

    out = []
    for cid, info in by_cid.items():
        total_req = info["required"]
        finishes = []
        comp_accepted = 0.0
        comp_rejected = 0.0
        for finish, fi in info["finishes"].items():
            a = agg.get((cid, finish), {"accepted": 0, "rejected": 0})
            pct = (fi["required"] / total_req * 100) if total_req > 0 else 0
            finishes.append({
                "finish": finish,
                "required": fi["required"],
                "pct": round(pct, 1),
                "accepted": a["accepted"],
                "rejected": a["rejected"],
                "sku_breakup": fi["sku_breakup"],
            })
            comp_accepted += a["accepted"]
            comp_rejected += a["rejected"]
        finishes.sort(key=lambda x: -x["required"])
        out.append({
            "component_id": cid,
            "component_code": info["component_code"],
            "component_name": info["component_name"],
            "required": total_req,
            "accepted": comp_accepted,
            "rejected": comp_rejected,
            "finishes": finishes,
        })
    out.sort(key=lambda r: r["component_code"])
    return {"po": po, "components": out}


@api.get("/wip/assembly-summary")
async def wip_assembly_summary(po_id: str, _user=Depends(auth_dependency)):
    """
    Assembly-stage summary for a PO. One row per SKU. For each SKU we compute:
      - po_qty                        = qty required by this PO
      - assembled_ok / assembled_reject = cumulative entries already logged at assembly_check
      - per-component "available_in_finish" — the (component_id, sku.finish)-specific
        finished-but-not-yet-assembled pool, shared across ALL POs that need that
        same (component, finish)
      - max_assemblable_now            = min(available_in_finish / qty_per_sku) over the
        SKU's hardware BOM (the bottleneck — exactly the user's example: 1000 BASE vs
        800 ROD in ORB → max = 800 sets)

    Finishing pool per (component_id, finish):
        sum(qty_accepted)  WHERE  stage=finishing_check, component_id=X, finish=F   (across all POs)
      − sum(consumption)   WHERE  stage=assembly_check, sku uses (X, F)             (across all POs)
        consumption per assembly entry = qty_accepted_assembled × qty_per_sku
    """
    po = await db.pos.find_one({"id": po_id}, {"_id": 0})
    if not po:
        raise HTTPException(status_code=404, detail="PO not found")

    # ---- 1) Finished pool per (component_id, finish) across ALL POs ----
    finished_pool: dict[tuple, float] = {}
    finishing_pipeline = [
        {"$match": {"stage": "finishing_check", "voided_at": None, "handoff_status": {"$in": ["accepted", None]}}},
        {"$group": {
            "_id": {"cid": "$component_id", "finish": "$finish"},
            "qty": {"$sum": "$qty_accepted"},
        }},
    ]
    async for doc in db.production_entries.aggregate(finishing_pipeline):
        cid = doc["_id"].get("cid")
        finish = doc["_id"].get("finish") or "—"
        if cid:
            finished_pool[(cid, finish)] = doc["qty"]

    # ---- 2) Assembly consumption per (component_id, finish) across ALL POs ----
    # Both OK and NG assemblies physically consumed components from the finished
    # pool — defective sets used real pieces too — so both deduct.
    consumed_pool: dict[tuple, float] = {}
    asm_entries = await db.production_entries.find(
        {"stage": "assembly", "voided_at": None}, {"_id": 0}
    ).to_list(100000)
    sku_cache: dict[str, dict] = {}
    for e in asm_entries:
        sid = e.get("sku_id")
        if not sid:
            continue
        sku_doc = sku_cache.get(sid)
        if sku_doc is None:
            sku_doc = await db.skus.find_one({"id": sid}, {"_id": 0}) or {}
            sku_cache[sid] = sku_doc
        finish = (sku_doc.get("finish") or "—").strip() or "—"
        qty = (e.get("qty_accepted", 0) or 0) + (e.get("qty_rejected", 0) or 0)
        for bom in sku_doc.get("bom", []) or []:
            key = (bom["component_id"], finish)
            consumed_pool[key] = consumed_pool.get(key, 0) + qty * bom["qty_per_sku"]

    def available_in_finish(cid: str, finish: str) -> float:
        return max(0.0, finished_pool.get((cid, finish), 0) - consumed_pool.get((cid, finish), 0))

    # ---- 3) Per-SKU rows for this PO ----
    skus_out = []
    for item in po["items"]:
        sku_doc = await db.skus.find_one({"code": item["sku_code"]}, {"_id": 0})
        if not sku_doc:
            continue
        finish = (sku_doc.get("finish") or "—").strip() or "—"
        po_qty = item["qty"]

        # Cumulative assembly progress for THIS po+sku
        my_entries = [
            e for e in asm_entries
            if e.get("po_id") == po_id and e.get("sku_id") == sku_doc["id"]
        ]
        assembled_ok = sum(e.get("qty_accepted", 0) for e in my_entries)
        assembled_rejected = sum(e.get("qty_rejected", 0) for e in my_entries)

        bom_rows = []
        max_assemblable_now = None
        for bom in sku_doc.get("bom", []) or []:
            avail = available_in_finish(bom["component_id"], finish)
            qps = bom["qty_per_sku"] or 1
            max_here = avail / qps if qps > 0 else 0
            bom_rows.append({
                "component_id": bom["component_id"],
                "component_code": bom["component_code"],
                "component_name": bom["component_name"],
                "qty_per_sku": qps,
                "available_in_finish": avail,
                "max_from_this": max_here,
            })
            if max_assemblable_now is None or max_here < max_assemblable_now:
                max_assemblable_now = max_here

        # A component is a "shortage" if it cannot supply the qty still needed for this PO.
        remaining_qty = max(0, po_qty - assembled_ok)
        short_components = [
            b["component_code"] for b in bom_rows if b["max_from_this"] < remaining_qty
        ]

        skus_out.append({
            "sku_id": sku_doc["id"],
            "sku_code": sku_doc["code"],
            "sku_name": sku_doc["name"],
            "finish": finish,
            "po_qty": po_qty,
            "assembled_ok": assembled_ok,
            "assembled_rejected": assembled_rejected,
            "max_assemblable_now": int(max_assemblable_now) if max_assemblable_now is not None else 0,
            "short_components": short_components,
            "bom": bom_rows,
        })

    return {"po": po, "skus": skus_out}


@api.get("/wip/final-checking-summary")
async def wip_final_checking_summary(po_id: str, _user=Depends(auth_dependency)):
    """
    Final-checking summary for a PO. One row per SKU. Input pool per SKU
    (the "Final Checking Store") = total assembled across ALL POs − total
    final-checked across ALL POs. OK qty flows forward to Packing.
    """
    po = await db.pos.find_one({"id": po_id}, {"_id": 0})
    if not po:
        raise HTTPException(status_code=404, detail="PO not found")

    # Per-SKU global pool (assembled OK − final_checked OK − final_checked NG) across all POs.
    # NG at final checking also consumed assembled units so it must reduce the store too.
    assembled_pipeline = [
        {"$match": {"stage": "assembly", "voided_at": None, "handoff_status": {"$in": ["accepted", None]}}},
        {"$group": {"_id": "$sku_id", "qty": {"$sum": "$qty_accepted"}}},
    ]
    checked_pipeline = [
        {"$match": {"stage": "final_checking", "voided_at": None}},
        {"$group": {"_id": "$sku_id", "ok": {"$sum": "$qty_accepted"}, "ng": {"$sum": "$qty_rejected"}}},
    ]
    assembled_map = {d["_id"]: d["qty"] async for d in db.production_entries.aggregate(assembled_pipeline)}
    checked_map = {d["_id"]: (d["ok"] + d["ng"]) async for d in db.production_entries.aggregate(checked_pipeline)}

    # Per-this-PO cumulative entries
    my_entries = await db.production_entries.find(
        {"po_id": po_id, "stage": "final_checking", "voided_at": None}, {"_id": 0},
    ).to_list(100000)
    my_by_sku: dict[str, dict] = {}
    for e in my_entries:
        sid = e.get("sku_id")
        if not sid:
            continue
        d = my_by_sku.setdefault(sid, {"ok": 0.0, "rejected": 0.0})
        d["ok"] += e.get("qty_accepted", 0) or 0
        d["rejected"] += e.get("qty_rejected", 0) or 0

    skus_out = []
    for item in po["items"]:
        sku_doc = await db.skus.find_one({"code": item["sku_code"]}, {"_id": 0})
        if not sku_doc:
            continue
        sid = sku_doc["id"]
        produced = assembled_map.get(sid, 0)
        consumed = checked_map.get(sid, 0)
        available = max(0.0, produced - consumed)
        mine = my_by_sku.get(sid, {"ok": 0.0, "rejected": 0.0})
        skus_out.append({
            "sku_id": sid,
            "sku_code": sku_doc["code"],
            "sku_name": sku_doc["name"],
            "finish": (sku_doc.get("finish") or "—"),
            "po_qty": item["qty"],
            "checked_ok": mine["ok"],
            "checked_rejected": mine["rejected"],
            "available_from_assembly": available,
            "assembled_total": produced,
            "checked_total": consumed,
        })
    return {"po": po, "skus": skus_out}


@api.get("/wip/packing-summary")
async def wip_packing_summary(po_id: str, _user=Depends(auth_dependency)):
    """
    Packing summary for a PO. One row per SKU. Input pool per SKU
    (the "Packing Store") = total final-checked OK across ALL POs −
    total packed across ALL POs. Final stage in the flow.
    Also surfaces Dibbi / Carton info derived from the SKU's Packaging BOM
    items (where component.subtype = "Dibbi" or "Carton"). qty_per_sku on
    those BOM lines is "packaging units per SKU piece", so pieces per box =
    1 / qty_per_sku (e.g. qty_per_sku=0.01 → 100 pieces per carton).
    """
    po = await db.pos.find_one({"id": po_id}, {"_id": 0})
    if not po:
        raise HTTPException(status_code=404, detail="PO not found")

    # Pre-load Packaging components keyed by id → subtype/name, so we can pick the
    # Dibbi / Carton out of each SKU's packaging_items BOM AND surface the full
    # packaging BOM (with resolved names/subtypes) on the expandable row.
    pkg_comps = await db.components.find({"category": "Packaging"}, {"_id": 0}).to_list(20000)
    pkg_meta_by_id = {c["id"]: c for c in pkg_comps}
    pkg_subtype_by_id = {cid: (c.get("subtype") or "") for cid, c in pkg_meta_by_id.items()}

    def _packaging_box(sku_doc, target_subtype):
        """Return (code, pieces_per_box) for the first Packaging BOM line whose
        component has the requested subtype. pieces_per_box = 1 / qty_per_sku.
        """
        for p in (sku_doc.get("packaging_items") or []):
            if pkg_subtype_by_id.get(p.get("component_id")) == target_subtype:
                qps = p.get("qty_per_sku") or 0
                pieces = int(round(1 / qps)) if qps > 0 else 0
                return p.get("component_code") or "", pieces
        return "", 0

    checked_pipeline = [
        {"$match": {"stage": "final_checking", "voided_at": None, "handoff_status": {"$in": ["accepted", None]}}},
        {"$group": {"_id": "$sku_id", "qty": {"$sum": "$qty_accepted"}}},
    ]
    packed_pipeline = [
        {"$match": {"stage": "packing", "voided_at": None}},
        {"$group": {"_id": "$sku_id", "ok": {"$sum": "$qty_accepted"}, "ng": {"$sum": "$qty_rejected"}}},
    ]
    checked_map = {d["_id"]: d["qty"] async for d in db.production_entries.aggregate(checked_pipeline)}
    packed_map = {d["_id"]: (d["ok"] + d["ng"]) async for d in db.production_entries.aggregate(packed_pipeline)}

    my_entries = await db.production_entries.find(
        {"po_id": po_id, "stage": "packing", "voided_at": None}, {"_id": 0},
    ).to_list(100000)
    my_by_sku: dict[str, dict] = {}
    for e in my_entries:
        sid = e.get("sku_id")
        if not sid:
            continue
        d = my_by_sku.setdefault(sid, {"ok": 0.0, "rejected": 0.0})
        d["ok"] += e.get("qty_accepted", 0) or 0
        d["rejected"] += e.get("qty_rejected", 0) or 0

    skus_out = []
    for item in po["items"]:
        sku_doc = await db.skus.find_one({"code": item["sku_code"]}, {"_id": 0})
        if not sku_doc:
            continue
        sid = sku_doc["id"]
        produced = checked_map.get(sid, 0)
        consumed = packed_map.get(sid, 0)
        mine = my_by_sku.get(sid, {"ok": 0.0, "rejected": 0.0})
        dibbi_code, dibbi_qty   = _packaging_box(sku_doc, "Dibbi")
        carton_code, carton_qty = _packaging_box(sku_doc, "Carton")

        # Resolve the full packaging BOM for the expandable panel
        packaging_bom = []
        for p in (sku_doc.get("packaging_items") or []):
            cid = p.get("component_id")
            meta = pkg_meta_by_id.get(cid, {})
            qps = p.get("qty_per_sku") or 0
            pieces_per_pack = int(round(1 / qps)) if qps > 0 else 0
            packaging_bom.append({
                "component_id": cid,
                "component_code": p.get("component_code") or meta.get("code", ""),
                "component_name": p.get("component_name") or meta.get("name", ""),
                "subtype": pkg_subtype_by_id.get(cid, ""),
                "qty_per_sku": qps,
                "pieces_per_pack": pieces_per_pack,
            })

        skus_out.append({
            "sku_id": sid,
            "sku_code": sku_doc["code"],
            "sku_name": sku_doc["name"],
            "finish": (sku_doc.get("finish") or "—"),
            "po_qty": item["qty"],
            "packed_ok": mine["ok"],
            "packed_rejected": mine["rejected"],
            "available_from_final_check": max(0.0, produced - consumed),
            "checked_total": produced,
            "packed_total": consumed,
            # Packing spec — Dibbi/Carton derived from the Packaging BOM by component subtype,
            # with explicit SKU-master fields as fallback when no Packaging BOM entry exists.
            "inner_box_code":     dibbi_code  or (sku_doc.get("inner_box_code") or ""),
            "inner_box_quantity": dibbi_qty   or (sku_doc.get("inner_box_quantity") or 0),
            "carton_code":        carton_code or (sku_doc.get("carton_code") or ""),
            "units_per_carton":   carton_qty  or (sku_doc.get("units_per_carton") or 0),
            "packaging_bom":      packaging_bom,
        })
    return {"po": po, "skus": skus_out}


@api.get("/wip/component-life")
async def wip_component_life(po_id: Optional[str] = None, _user=Depends(auth_dependency)):
    """
    "Life of each Hardware component". Without `po_id`, aggregates across ALL POs.
    With `po_id`, scopes every stage to entries tagged to that PO (and lists every
    Hardware component required by the PO even if no entries exist yet).
    """
    # 1) Component-level stage totals (forging / machining / polishing / finishing) — OK + NG
    match_stage = {"stage": {"$in": ["forging_check", "machining_check", "polishing_check", "finishing_check"]}, "voided_at": None}
    if po_id:
        match_stage["po_id"] = po_id
    pipeline = [
        {"$match": match_stage},
        {"$group": {
            "_id": {"cid": "$component_id", "stage": "$stage"},
            "ok": {"$sum": "$qty_accepted"},
            "ng": {"$sum": "$qty_rejected"},
        }},
    ]
    stage_ok: dict[tuple, float] = {}
    stage_ng: dict[tuple, float] = {}
    async for doc in db.production_entries.aggregate(pipeline):
        cid = doc["_id"].get("cid")
        stg = doc["_id"].get("stage")
        if cid and stg:
            stage_ok[(cid, stg)] = doc["ok"]
            stage_ng[(cid, stg)] = doc["ng"]

    # 2) SKU-level stages → component consumption (both OK and NG count as consumed pieces)
    sku_filter: dict = {"sku_id": {"$ne": None}, "stage": {"$in": ["assembly", "final_checking", "packing"]}, "voided_at": None}
    if po_id:
        sku_filter["po_id"] = po_id
    sku_stage_entries = await db.production_entries.find(sku_filter, {"_id": 0}).to_list(200000)

    sku_cache: dict[str, dict] = {}
    sku_ok: dict[tuple, float] = {}   # (cid, stage) -> OK component qty
    sku_ng: dict[tuple, float] = {}   # (cid, stage) -> NG component qty
    for e in sku_stage_entries:
        sid = e.get("sku_id")
        if not sid:
            continue
        sd = sku_cache.get(sid)
        if sd is None:
            sd = await db.skus.find_one({"id": sid}, {"_id": 0}) or {}
            sku_cache[sid] = sd
        q_ok = e.get("qty_accepted", 0) or 0
        q_ng = e.get("qty_rejected", 0) or 0
        for bom in sd.get("bom", []) or []:
            key = (bom["component_id"], e["stage"])
            sku_ok[key] = sku_ok.get(key, 0) + q_ok * bom["qty_per_sku"]
            sku_ng[key] = sku_ng.get(key, 0) + q_ng * bom["qty_per_sku"]

    # 3) Component set (and PO Required when scoped)
    cids: set[str] = set()
    for (cid, _) in stage_ok:
        cids.add(cid)
    for (cid, _) in stage_ng:
        cids.add(cid)
    for (cid, _) in sku_ok:
        cids.add(cid)
    for (cid, _) in sku_ng:
        cids.add(cid)

    po_required_by_cid: dict[str, float] = {}
    if po_id:
        po = await db.pos.find_one({"id": po_id}, {"_id": 0})
        if not po:
            raise HTTPException(status_code=404, detail="PO not found")
        for item in po["items"]:
            sd = await db.skus.find_one({"code": item["sku_code"]}, {"_id": 0})
            if not sd:
                continue
            for bom in sd.get("bom", []) or []:
                cids.add(bom["component_id"])
                po_required_by_cid[bom["component_id"]] = po_required_by_cid.get(bom["component_id"], 0) + bom["qty_per_sku"] * item["qty"]

    if not cids:
        return []

    comps = await db.components.find({"id": {"$in": list(cids)}}, {"_id": 0}).to_list(20000)
    out = []
    for c in comps:
        cid = c["id"]
        forged_ok      = stage_ok.get((cid, "forging_check"), 0)
        forged_ng      = stage_ng.get((cid, "forging_check"), 0)
        machined_ok    = stage_ok.get((cid, "machining_check"), 0)
        machined_ng    = stage_ng.get((cid, "machining_check"), 0)
        polished_ok    = stage_ok.get((cid, "polishing_check"), 0)
        polished_ng    = stage_ng.get((cid, "polishing_check"), 0)
        finished_ok    = stage_ok.get((cid, "finishing_check"), 0)
        finished_ng    = stage_ng.get((cid, "finishing_check"), 0)
        assembled_ok   = sku_ok.get((cid, "assembly"), 0)
        assembled_ng   = sku_ng.get((cid, "assembly"), 0)
        fc_ok          = sku_ok.get((cid, "final_checking"), 0)
        fc_ng          = sku_ng.get((cid, "final_checking"), 0)
        packed_ok      = sku_ok.get((cid, "packing"), 0)
        packed_ng      = sku_ng.get((cid, "packing"), 0)
        # Store before stage S = upstream_OK − (S's OK + S's NG)
        out.append({
            "component_id": cid,
            "component_code": c["code"],
            "component_name": c["name"],
            "category": c.get("category", ""),
            "subtype": c.get("subtype", ""),
            "po_required": po_required_by_cid.get(cid, 0) if po_id else None,
            "forged": forged_ok,       "forged_ng": forged_ng,
            "machining_store":   max(0.0, forged_ok      - machined_ok    - machined_ng),
            "machined": machined_ok,   "machined_ng": machined_ng,
            "polishing_store":   max(0.0, machined_ok    - polished_ok    - polished_ng),
            "polished": polished_ok,   "polished_ng": polished_ng,
            "finishing_store":   max(0.0, polished_ok    - finished_ok    - finished_ng),
            "finished": finished_ok,   "finished_ng": finished_ng,
            "assembly_store":    max(0.0, finished_ok    - assembled_ok   - assembled_ng),
            "assembled": assembled_ok, "assembled_ng": assembled_ng,
            "final_check_store": max(0.0, assembled_ok   - fc_ok          - fc_ng),
            "final_checked": fc_ok,    "final_checked_ng": fc_ng,
            "packing_store":     max(0.0, fc_ok          - packed_ok      - packed_ng),
            "packed": packed_ok,       "packed_ng": packed_ng,
        })
    out.sort(key=lambda r: r["component_code"])
    return out


# ============================================================
# COMPONENT INVENTORY (per-client view with opening balances)
# ============================================================
# Polish Store on this page is *augmented*: it absorbs everything downstream of
# Polishing (finish / assembly / FC / packing stores) because in real life those
# pieces eventually re-enter Polishing when used in future POs.
#
# A per-(client, component) opening balance can be seeded for both Machining
# and Polishing stores (e.g. "I already have 500 pcs of ARK032-BASE in machine
# store before we started tracking"). Effective date is informational.

@api.post("/wip/component-inventory/opening")
async def upsert_inventory_opening(payload: dict, _user=Depends(auth_dependency)):
    """Upsert opening balance for (client_code, component_id)."""
    cc = (payload.get("client_code") or "").strip()
    cid = (payload.get("component_id") or "").strip()
    if not cc or not cid:
        raise HTTPException(status_code=400, detail="client_code and component_id required")
    doc = {
        "client_code": cc,
        "component_id": cid,
        "opening_machine": float(payload.get("opening_machine") or 0),
        "opening_polish":  float(payload.get("opening_polish")  or 0),
        "effective_date":  payload.get("effective_date") or now_iso()[:10],
        "updated_at":      now_iso(),
    }
    existing = await db.inventory_openings.find_one({"client_code": cc, "component_id": cid}, {"_id": 0})
    if existing:
        await db.inventory_openings.update_one(
            {"client_code": cc, "component_id": cid},
            {"$set": doc},
        )
        return {**existing, **doc}
    doc["id"] = new_id()
    doc["created_at"] = now_iso()
    await db.inventory_openings.insert_one(doc)
    doc.pop("_id", None)
    return doc


# ----- Append-only inventory adjustments (in-flight top-ups / corrections) -----
# Use these whenever inventory is added or removed at any time AFTER the opening
# balance is seeded — e.g. new lot arrives from a vendor, returns from a job
# come back into machine store, manual stock take correction, etc.
#
# Each adjustment is immutable. To reverse, post a new adjustment with the
# opposite sign and a reason. The full trail is queryable per component.

class InventoryAdjustmentPayload(BaseModel):
    client_code: str
    component_id: str
    store: str                              # "machine" | "polish"
    qty: float                              # +ve adds, -ve removes (adjustments only)
    type: Optional[str] = "adjustment"      # "receipt" (vendor) | "adjustment" (correction)
    reason: Optional[str] = ""              # required for adjustments
    vendor_name: Optional[str] = ""         # for receipts
    invoice_no: Optional[str] = ""          # for receipts
    effective_date: Optional[str] = None    # YYYY-MM-DD; defaults to today


@api.post("/wip/component-inventory/adjustment")
async def create_inventory_adjustment(
    payload: InventoryAdjustmentPayload,
    user: dict = Depends(require_role("admin", "supervisor")),
):
    cc = payload.client_code.strip()
    cid = payload.component_id.strip()
    store = payload.store.strip().lower()
    kind = (payload.type or "adjustment").strip().lower()
    if store not in ("machine", "polish", "main"):
        raise HTTPException(status_code=400, detail="store must be 'machine', 'polish', or 'main'")
    if kind not in ("receipt", "adjustment"):
        raise HTTPException(status_code=400, detail="type must be 'receipt' or 'adjustment'")
    if not cc or not cid:
        raise HTTPException(status_code=400, detail="client_code and component_id required")
    if payload.qty == 0:
        raise HTTPException(status_code=400, detail="qty cannot be zero")
    # Receipts are inward only; corrections can be ±
    if kind == "receipt" and payload.qty < 0:
        raise HTTPException(status_code=400, detail="Vendor receipts must have a positive qty")
    reason = (payload.reason or "").strip()
    if kind == "adjustment" and not reason:
        raise HTTPException(status_code=400, detail="Reason is required for adjustments")
    comp = await db.components.find_one({"id": cid}, {"_id": 0})
    if not comp:
        raise HTTPException(status_code=404, detail="Component not found")
    # For receipts, derive a tidy default reason if blank so the trail reads clean
    if kind == "receipt" and not reason:
        bits = []
        if payload.vendor_name:
            bits.append(f"from {payload.vendor_name.strip()}")
        if payload.invoice_no:
            bits.append(f"inv {payload.invoice_no.strip()}")
        reason = "Vendor receipt" + (" · " + " · ".join(bits) if bits else "")
    doc = {
        "id": new_id(),
        "client_code": cc,
        "component_id": cid,
        "component_code": comp.get("code", ""),
        "component_name": comp.get("name", ""),
        "store": store,
        "type": kind,
        "qty": float(payload.qty),
        "reason": reason,
        "vendor_name": (payload.vendor_name or "").strip(),
        "invoice_no": (payload.invoice_no or "").strip(),
        "effective_date": payload.effective_date or now_iso()[:10],
        "created_at": now_iso(),
        "created_by": user["id"],
        "created_by_name": user["name"],
    }
    await db.inventory_adjustments.insert_one(doc)
    return strip_id(doc)


@api.get("/wip/component-inventory/adjustments")
async def list_inventory_adjustments(
    client_code: str,
    component_id: Optional[str] = None,
    _user=Depends(auth_dependency),
):
    q: dict = {"client_code": client_code}
    if component_id:
        q["component_id"] = component_id
    return await list_docs(db.inventory_adjustments, q, sort=[("created_at", -1)], limit=2000)


# ============================================================
# STORES ISSUE — daily handover of non-HW components to floor
# ============================================================
ISSUE_PURPOSES = ["Production", "Sample", "Rework", "Damage", "Other"]


class StoresIssuePayload(BaseModel):
    component_id: str
    qty: float                          # positive; stored as negative adjustment
    issued_to: Optional[str] = ""       # person/department name receiving (optional now)
    purpose: Optional[str] = "Production"
    sku_code: Optional[str] = ""
    notes: Optional[str] = ""
    client_code: Optional[str] = "GLOBAL"  # storage scope (kept GLOBAL for non-HW)
    client_for_code: Optional[str] = ""    # which client this issue is FOR (display only)
    po_id: Optional[str] = ""
    po_number: Optional[str] = ""
    store: Optional[str] = "main"
    effective_date: Optional[str] = None


@api.post("/inventory/issue")
async def create_stores_issue(payload: StoresIssuePayload, user: dict = Depends(require_role("admin", "supervisor"))):
    cid = payload.component_id.strip()
    qty = float(payload.qty or 0)
    issued_to = (payload.issued_to or "").strip()
    purpose = (payload.purpose or "Production").strip() or "Production"
    if not cid:
        raise HTTPException(status_code=400, detail="component_id required")
    if qty <= 0:
        raise HTTPException(status_code=400, detail="qty must be > 0")
    if purpose not in ISSUE_PURPOSES:
        raise HTTPException(status_code=400, detail=f"purpose must be one of {ISSUE_PURPOSES}")
    comp = await db.components.find_one({"id": cid}, {"_id": 0})
    if not comp:
        raise HTTPException(status_code=404, detail="Component not found")
    store = (payload.store or "main").strip().lower() or "main"
    if store not in ("machine", "polish", "main"):
        store = "main"
    cc = (payload.client_code or "GLOBAL").strip() or "GLOBAL"
    sku_code = (payload.sku_code or "").strip()
    notes = (payload.notes or "").strip()
    client_for_code = (payload.client_for_code or "").strip()
    po_id = (payload.po_id or "").strip()
    po_number = (payload.po_number or "").strip()

    # Stores Issue tracking model (changed): every issue MUST be tagged to a
    # client + an active PO. Buffer / untracked issues are no longer allowed.
    if not po_id and not po_number:
        raise HTTPException(status_code=400, detail="po_id (or po_number) is required — every stores issue must be tagged to an active PO")
    # Resolve PO (prefer po_id, fall back to po_number)
    po_doc = None
    if po_id:
        po_doc = await db.pos.find_one({"id": po_id}, {"_id": 0})
    if not po_doc and po_number:
        po_doc = await db.pos.find_one({"po_number": po_number}, {"_id": 0})
    if not po_doc:
        raise HTTPException(status_code=404, detail="PO not found")
    if (po_doc.get("status") or "") not in ("confirmed", "in_progress"):
        raise HTTPException(status_code=400, detail=f"PO {po_doc.get('po_number') or ''} is {po_doc.get('status') or 'unknown'}; only active POs (confirmed / in_progress) accept stores issues")
    po_id = po_doc["id"]
    po_number = po_doc.get("po_number", "")
    # Auto-fill client_for_code from PO if not explicitly provided
    if not client_for_code:
        client_for_code = po_doc.get("client_code", "") or ""
    if not client_for_code:
        raise HTTPException(status_code=400, detail="client_for_code is required (PO has no client_code either)")

    # Resolve client_for_name for denormalised storage
    client_for_name = ""
    if client_for_code:
        cl = await db.clients.find_one({"code": client_for_code}, {"_id": 0})
        client_for_name = (cl or {}).get("name", "")
    if not client_for_name:
        client_for_name = po_doc.get("client_name", "") or ""

    reason_parts = [f"Issue · {purpose}"]
    if issued_to:
        reason_parts.append(f"to {issued_to}")
    if client_for_code:
        reason_parts.append(f"client {client_for_code}")
    if po_number:
        reason_parts.append(f"PO {po_number}")
    if sku_code:
        reason_parts.append(f"SKU {sku_code}")
    if notes:
        reason_parts.append(notes)
    reason = " · ".join(reason_parts)

    doc = {
        "id": new_id(),
        "client_code": cc,
        "component_id": cid,
        "component_code": comp.get("code", ""),
        "component_name": comp.get("name", ""),
        "store": store,
        "type": "issue",
        "qty": -qty,
        "reason": reason,
        "issued_to": issued_to,
        "purpose": purpose,
        "sku_code": sku_code,
        "notes": notes,
        "client_for_code": client_for_code,
        "client_for_name": client_for_name,
        "po_id": po_id,
        "po_number": po_number,
        "vendor_name": "",
        "invoice_no": "",
        "effective_date": payload.effective_date or now_iso()[:10],
        "created_at": now_iso(),
        "created_by": user["id"],
        "created_by_name": user["name"],
    }
    await db.inventory_adjustments.insert_one(doc)
    return strip_id(doc)


@api.get("/inventory/issue-register")
async def issue_register(
    start: Optional[str] = None,           # YYYY-MM-DD
    end: Optional[str] = None,             # inclusive
    component_id: Optional[str] = None,
    issued_to: Optional[str] = None,
    include_production: bool = False,
    _user=Depends(auth_dependency),
):
    """Daily register of manual stores issues.

    NOTE: Production-driven consumption (Assembly + Packing entries) used to
    be merged into this feed as informational "Prod" rows. As of the new
    consumption model (Stores Issue is the only event that deducts non-Hardware
    inventory), those rows are no longer surfaced by default — they would
    only confuse the audit trail. The query param `include_production` is
    kept for backwards-compat but defaults to OFF.
    """
    today = now_iso()[:10]
    start = (start or today)[:10]
    end = (end or start)[:10]
    start_iso = f"{start}T00:00:00"
    end_iso = f"{end}T23:59:59"

    # ---- Manual issues ----
    q: dict = {"type": "issue", "created_at": {"$gte": start_iso, "$lte": end_iso}}
    if component_id:
        q["component_id"] = component_id
    if issued_to:
        q["issued_to"] = {"$regex": issued_to, "$options": "i"}
    manual_docs = await db.inventory_adjustments.find(q, {"_id": 0}).sort("created_at", -1).to_list(20000)

    rows = []
    for d in manual_docs:
        rows.append({
            "kind": "manual",
            "at": d.get("created_at"),
            "effective_date": d.get("effective_date"),
            "component_id": d.get("component_id"),
            "component_code": d.get("component_code"),
            "component_name": d.get("component_name"),
            "qty": abs(float(d.get("qty") or 0)),
            "purpose": d.get("purpose", ""),
            "issued_to": d.get("issued_to", ""),
            "sku_code": d.get("sku_code", ""),
            "notes": d.get("notes", ""),
            "client_for_code": d.get("client_for_code", ""),
            "client_for_name": d.get("client_for_name", ""),
            "po_number": d.get("po_number", ""),
            "reference": d.get("po_number", "") or d.get("sku_code", ""),
            "by": d.get("created_by_name", ""),
        })

    # ---- Production-driven consumption (Assembly + Packing) ----
    if include_production:
        prod_q: dict = {
            "stage": {"$in": ["assembly", "packing"]},
            "voided_at": None,
            "sku_id": {"$ne": None},
            "created_at": {"$gte": start_iso, "$lte": end_iso},
        }
        prod = await db.production_entries.find(prod_q, {"_id": 0}).sort("created_at", -1).to_list(20000)
        sku_ids = list({e["sku_id"] for e in prod})
        skus = await db.skus.find({"id": {"$in": sku_ids}}, {"_id": 0}).to_list(20000)
        sku_by_id = {s["id"]: s for s in skus}
        for e in prod:
            sd = sku_by_id.get(e["sku_id"]) or {}
            sku_code = sd.get("code", "")
            total_qty = (e.get("qty_accepted", 0) or 0) + (e.get("qty_rejected", 0) or 0)
            if total_qty <= 0:
                continue
            buckets = ("assembly_items", "fasteners_items") if e["stage"] == "assembly" else ("packaging_items",)
            for bk in buckets:
                for bom in (sd.get(bk) or []):
                    cid = bom.get("component_id")
                    if not cid:
                        continue
                    if component_id and cid != component_id:
                        continue
                    consumed = total_qty * (bom.get("qty_per_sku") or 0)
                    if consumed <= 0:
                        continue
                    rows.append({
                        "kind": "production",
                        "at": e.get("created_at"),
                        "effective_date": (e.get("created_at") or "")[:10],
                        "component_id": cid,
                        "component_code": bom.get("component_code", ""),
                        "component_name": bom.get("component_name", ""),
                        "qty": round(consumed, 2),
                        "purpose": "Production" if e["stage"] == "assembly" else "Packing",
                        "issued_to": f"{e['stage'].title()} floor",
                        "sku_code": sku_code,
                        "notes": "",
                        "reference": e.get("po_number", ""),
                        "by": e.get("checker_name", ""),
                    })

    rows.sort(key=lambda r: r.get("at", ""), reverse=True)

    # Aggregates
    total_qty = sum(r["qty"] for r in rows)
    by_component: dict[str, dict] = {}
    by_person: dict[str, dict] = {}
    for r in rows:
        bc = by_component.setdefault(r["component_id"], {
            "component_code": r["component_code"],
            "component_name": r["component_name"],
            "qty": 0,
        })
        bc["qty"] += r["qty"]
        bp = by_person.setdefault(r["issued_to"] or "—", {"issued_to": r["issued_to"] or "—", "qty": 0, "count": 0})
        bp["qty"] += r["qty"]
        bp["count"] += 1

    return {
        "rows": rows,
        "start": start,
        "end": end,
        "totals": {
            "rows": len(rows),
            "qty": round(total_qty, 2),
            "manual": sum(1 for r in rows if r["kind"] == "manual"),
            "production": sum(1 for r in rows if r["kind"] == "production"),
        },
        "by_component": sorted(
            [{"component_id": cid, **v, "qty": round(v["qty"], 2)} for cid, v in by_component.items()],
            key=lambda x: -x["qty"]
        )[:50],
        "by_person": sorted(by_person.values(), key=lambda x: -x["qty"])[:50],
    }


# ============================================================
# PO Coverage tracker — required vs issued, per (Client × PO × Component)
# ============================================================
async def _compute_po_coverage(po_ids: List[str]) -> List[dict]:
    """For each PO id in po_ids, compute required (from SKU non-HW BOM × po_qty)
    and issued (Σ stores-issue qty against that PO+component). Returns one
    row per (po_id, component_id) where required > 0 OR issued > 0.
    """
    if not po_ids:
        return []
    pos = await db.pos.find({"id": {"$in": po_ids}}, {"_id": 0}).to_list(5000)
    if not pos:
        return []
    sku_ids = list({sl["sku_id"] for po in pos for sl in (po.get("items") or []) if sl.get("sku_id")})
    skus = await db.skus.find({"id": {"$in": sku_ids}}, {"_id": 0}).to_list(20000)
    sku_by_id = {s["id"]: s for s in skus}

    # Collect all component_ids in scope (BOM + any issued ones)
    bom_cids = set()
    for s in skus:
        for bk in ("assembly_items", "fasteners_items", "packaging_items"):
            for bom in (s.get(bk) or []):
                if bom.get("component_id"):
                    bom_cids.add(bom["component_id"])
    issued_cids = set()
    async for d in db.inventory_adjustments.aggregate([
        {"$match": {"type": "issue", "po_id": {"$in": po_ids}}},
        {"$group": {"_id": "$component_id"}},
    ]):
        if d["_id"]:
            issued_cids.add(d["_id"])
    all_cids = list(bom_cids | issued_cids)
    comps_meta = await db.components.find({"id": {"$in": all_cids}}, {"_id": 0, "id": 1, "code": 1, "name": 1, "category": 1}).to_list(20000) if all_cids else []
    comp_meta_by_id = {c["id"]: c for c in comps_meta}

    # Collect required: per (po_id, component_id) → {required, category, code, name, sku_breakup[]}
    coverage: dict[tuple, dict] = {}
    for po in pos:
        po_id = po["id"]
        po_number = po.get("po_number", "")
        client_code = po.get("client_code", "")
        client_name = po.get("client_name", "")
        for sl in (po.get("items") or []):
            sd = sku_by_id.get(sl.get("sku_id"))
            if not sd:
                continue
            po_qty = float(sl.get("qty") or 0)
            for bucket_key in ("assembly_items", "fasteners_items", "packaging_items"):
                for bom in (sd.get(bucket_key) or []):
                    cid = bom.get("component_id")
                    if not cid:
                        continue
                    req = po_qty * float(bom.get("qty_per_sku") or 0)
                    key = (po_id, cid)
                    if key not in coverage:
                        meta = comp_meta_by_id.get(cid, {})
                        coverage[key] = {
                            "po_id": po_id,
                            "po_number": po_number,
                            "client_code": client_code,
                            "client_name": client_name,
                            "component_id": cid,
                            "component_code": bom.get("component_code") or meta.get("code", ""),
                            "component_name": bom.get("component_name") or meta.get("name", ""),
                            "category": meta.get("category", ""),
                            "required": 0.0,
                            "issued": 0.0,
                            "sku_breakup": [],
                        }
                    coverage[key]["required"] += req
                    coverage[key]["sku_breakup"].append({
                        "sku_code": sd.get("code", ""),
                        "sku_name": sd.get("name", ""),
                        "po_qty": po_qty,
                        "qty_per_sku": bom.get("qty_per_sku") or 0,
                        "required": req,
                    })

    # Collect issued: per (po_id, component_id) → Σ |qty| of type='issue'
    async for d in db.inventory_adjustments.aggregate([
        {"$match": {"type": "issue", "po_id": {"$in": po_ids}}},
        {"$group": {"_id": {"po_id": "$po_id", "cid": "$component_id"}, "qty": {"$sum": "$qty"}, "n": {"$sum": 1}}},
    ]):
        po_id = d["_id"].get("po_id")
        cid = d["_id"].get("cid")
        if not po_id or not cid:
            continue
        issued = abs(float(d.get("qty") or 0))
        key = (po_id, cid)
        if key not in coverage:
            # Issue exists for a component NOT in the BOM (manual / wrong issue).
            meta = comp_meta_by_id.get(cid, {})
            po = next((p for p in pos if p["id"] == po_id), {})
            coverage[key] = {
                "po_id": po_id,
                "po_number": po.get("po_number", ""),
                "client_code": po.get("client_code", ""),
                "client_name": po.get("client_name", ""),
                "component_id": cid,
                "component_code": meta.get("code", ""),
                "component_name": meta.get("name", ""),
                "category": meta.get("category", ""),
                "required": 0.0,
                "issued": 0.0,
                "sku_breakup": [],
                "off_bom": True,
            }
        coverage[key]["issued"] += issued
        coverage[key]["issue_event_count"] = d.get("n", 0)

    # Finalise + sort
    rows = []
    for r in coverage.values():
        r["required"] = round(r["required"], 2)
        r["issued"] = round(r["issued"], 2)
        r["net"] = round(r["required"] - r["issued"], 2)
        r["coverage_pct"] = round((r["issued"] / r["required"]) * 100, 1) if r["required"] > 0 else (100.0 if r["issued"] > 0 else 0.0)
        if r["required"] == 0 and r["issued"] > 0:
            r["status"] = "off_bom"
        elif r["issued"] >= r["required"] - 1e-6:
            r["status"] = "covered" if abs(r["issued"] - r["required"]) < 1e-6 else "over"
        elif r["issued"] <= 0:
            r["status"] = "pending"
        else:
            r["status"] = "short"
        rows.append(r)
    rows.sort(key=lambda x: (x.get("po_number", ""), x.get("category", ""), x.get("component_code", "")))
    return rows


@api.get("/po/{po_id}/coverage")
async def po_coverage(po_id: str, _user=Depends(auth_dependency)):
    """Per-PO breakdown: required vs issued for every non-HW component in the PO BOM."""
    rows = await _compute_po_coverage([po_id])
    totals = {
        "required": round(sum(r["required"] for r in rows), 2),
        "issued": round(sum(r["issued"] for r in rows), 2),
        "covered_lines": sum(1 for r in rows if r["status"] in ("covered", "over")),
        "short_lines": sum(1 for r in rows if r["status"] == "short"),
        "pending_lines": sum(1 for r in rows if r["status"] == "pending"),
        "off_bom_lines": sum(1 for r in rows if r["status"] == "off_bom"),
    }
    return {"rows": rows, "totals": totals}


@api.get("/inventory/coverage")
async def coverage_global(_user=Depends(auth_dependency)):
    """All active POs × all their non-HW components — required vs issued."""
    active_pos = await db.pos.find(
        {"status": {"$in": ["confirmed", "in_progress"]}},
        {"_id": 0, "id": 1},
    ).to_list(10000)
    po_ids = [p["id"] for p in active_pos]
    rows = await _compute_po_coverage(po_ids)
    return {"rows": rows, "po_count": len(po_ids)}


@api.get("/inventory/issue-register/print", response_class=HTMLResponse)
async def issue_register_print(
    start: Optional[str] = None,
    end: Optional[str] = None,
):
    """Printable HTML daily issue register (open in new tab → Save as PDF)."""
    data = await issue_register(start=start, end=end, _user={"role": "admin"})  # internal call
    company = await _load_company_settings()
    rows_html = ""
    if not data["rows"]:
        rows_html = '<tr><td colspan="8" style="text-align:center;padding:24px;color:#94a3b8">No issues recorded in this window.</td></tr>'
    else:
        for r in data["rows"]:
            ts = _fmt_ist(r.get("at") or "")
            kind_badge = (
                '<span style="display:inline-block;padding:1px 6px;font-size:9px;text-transform:uppercase;letter-spacing:0.14em;background:#dbeafe;color:#1e40af">Manual</span>'
                if r["kind"] == "manual"
                else '<span style="display:inline-block;padding:1px 6px;font-size:9px;text-transform:uppercase;letter-spacing:0.14em;background:#dcfce7;color:#166534">Prod</span>'
            )
            ref = r.get("reference") or (r.get("sku_code") or "")
            rows_html += f"""
            <tr>
              <td>{ts}</td>
              <td>{kind_badge}</td>
              <td><div class="mono" style="font-weight:700">{r.get('component_code','')}</div><div style="font-size:11px;color:#475569">{r.get('component_name','')}</div></td>
              <td style="text-align:right" class="mono">{r['qty']:g}</td>
              <td>{r.get('purpose','')}</td>
              <td>{r.get('issued_to','')}</td>
              <td class="mono" style="font-size:11px">{ref or '—'}</td>
              <td style="font-size:11px;color:#475569">{r.get('by','')}</td>
            </tr>"""

    bycomp_html = ""
    for r in data["by_component"][:20]:
        bycomp_html += f'<tr><td><div class="mono" style="font-weight:700">{r["component_code"]}</div><div style="font-size:11px;color:#475569">{r["component_name"]}</div></td><td class="mono" style="text-align:right">{r["qty"]:g}</td></tr>'

    title = f"Daily Issue Register · {data['start']}" if data["start"] == data["end"] else f"Issue Register · {data['start']} → {data['end']}"
    html = f"""<!DOCTYPE html>
<html><head><meta charset="utf-8"/><title>{title}</title>
<style>
* {{box-sizing:border-box;}} body {{font-family:ui-sans-serif,system-ui,-apple-system,Arial,sans-serif;color:#0f172a;margin:24px;}}
.mono {{font-family:ui-monospace,"SF Mono",Consolas,monospace;}}
header {{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0f172a;padding-bottom:12px;margin-bottom:20px;}}
h1 {{font-size:22px;margin:0;letter-spacing:-0.02em;}}
.meta {{font-size:10px;color:#64748b;text-transform:uppercase;letter-spacing:0.16em;}}
h2 {{font-size:11px;text-transform:uppercase;letter-spacing:0.18em;color:#334155;margin:22px 0 8px;font-weight:700;}}
.stats {{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:18px;}}
.stat {{border:1px solid #e2e8f0;padding:10px 12px;}}
.stat .l {{font-size:10px;color:#64748b;text-transform:uppercase;letter-spacing:0.14em;}}
.stat .v {{font-size:22px;font-weight:700;font-family:ui-monospace,Consolas,monospace;}}
table {{width:100%;border-collapse:collapse;font-size:12px;}}
th,td {{border-bottom:1px solid #e2e8f0;padding:7px 8px;text-align:left;vertical-align:top;}}
th {{font-size:10px;text-transform:uppercase;letter-spacing:0.14em;color:#475569;background:#f8fafc;}}
tbody tr:nth-child(even) td {{background:#fafbfc;}}
.btn {{background:#0f172a;color:#fff;padding:8px 14px;font-size:11px;letter-spacing:0.12em;text-transform:uppercase;border:none;cursor:pointer;}}
.signs {{margin-top:36px;display:grid;grid-template-columns:1fr 1fr;gap:24px;}}
.signs .line {{border-top:1px solid #0f172a;padding-top:6px;font-size:11px;color:#475569;text-transform:uppercase;letter-spacing:0.12em;}}
@media print {{ .no-print {{display:none;}} body {{margin:12mm;}} }}
</style></head><body>
<header>
  <div><div class="meta">{company.get('company_name','ProdFlow Factory Ops')} · Stores</div><h1>{title}</h1></div>
  <div style="text-align:right"><button class="btn no-print" onclick="window.print()">Save as PDF</button></div>
</header>
<div class="stats">
  <div class="stat"><div class="l">Total Rows</div><div class="v">{data['totals']['rows']}</div></div>
  <div class="stat"><div class="l">Total Pieces Issued</div><div class="v">{int(data['totals']['qty']):,}</div></div>
  <div class="stat"><div class="l">Manual Issues</div><div class="v">{data['totals']['manual']}</div></div>
  <div class="stat"><div class="l">Production-driven</div><div class="v">{data['totals']['production']}</div></div>
</div>
<h2>Detail Log</h2>
<table><thead><tr><th>When (IST)</th><th>Type</th><th>Component</th><th style="text-align:right">Qty</th><th>Purpose</th><th>Issued To</th><th>Reference</th><th>Recorded By</th></tr></thead><tbody>{rows_html}</tbody></table>
<h2>Totals by Component (Top 20)</h2>
<table><thead><tr><th>Component</th><th style="text-align:right">Pieces</th></tr></thead><tbody>{bycomp_html or '<tr><td colspan=2 style="text-align:center;color:#94a3b8;padding:14px">—</td></tr>'}</tbody></table>
<div class="signs"><div class="line">Issued by · Stores</div><div class="line">Received by · Floor In-charge</div></div>
<p style="margin-top:24px;font-size:10px;color:#94a3b8" class="mono">Generated {_fmt_ist(now_iso())} IST · ProdFlow Stores</p>
</body></html>"""
    return HTMLResponse(html)


@api.get("/wip/component-inventory/movements")
async def component_inventory_movements(
    client_code: str,
    component_id: str,
    days: int = 7,
    _user=Depends(auth_dependency),
):
    """Inventory movement summary for a single (client, component) — both stores.
    Returns today + last N days of incoming and outgoing pieces, broken down by
    source (vendor receipts, production inflow, production outflow, adjustments).

    Movement math (per store, in this app's model):
      MACHINE STORE
        in  = vendor receipts + positive adjustments + Forging OK
        out = Machining OK + Machining NG  + abs(negative adjustments)
      POLISH STORE
        in  = vendor receipts + positive adjustments + Machining OK + downstream returns
              (return pool = Finishing OK + Assembly + Final-checking + Packing leftovers)
        out = Polishing OK + Polishing NG + abs(negative adjustments)
    """
    today = now_iso()[:10]
    # Period range: last N days inclusive (today − (days−1) … today)
    try:
        end_dt = datetime.fromisoformat(today)
    except ValueError:
        end_dt = datetime.now(timezone.utc)
    start_dt = end_dt - timedelta(days=max(0, days - 1))
    start_iso = start_dt.strftime("%Y-%m-%d")

    def _in_period(date_str: str) -> bool:
        if not date_str:
            return False
        return start_iso <= date_str[:10] <= today

    # ----- Production entries for this component within the window -----
    entries = await db.production_entries.find(
        {"component_id": component_id, "voided_at": None},
        {"_id": 0},
    ).to_list(50000)

    def _sum(stg, field, todayonly=False):
        out = 0.0
        for e in entries:
            if e.get("stage") != stg:
                continue
            d = (e.get("created_at") or "")[:10]
            if todayonly and d != today:
                continue
            if not todayonly and not _in_period(d):
                continue
            out += (e.get(field) or 0)
        return out

    # Downstream returns (re-polishable pool) need component-via-SKU rollup.
    # Approximate by counting Finishing OK as the "return" because finished pieces
    # are physically present in the polish-store pool. (Detailed asm/fc/pack
    # cohorts are already part of live polish_store; for the movement panel we
    # surface only the Finishing inflow which is the dominant component.)
    fin_in_today = _sum("finishing_check", "qty_accepted", todayonly=True)
    fin_in_period = _sum("finishing_check", "qty_accepted")

    # ----- Adjustments for this (client, component) -----
    adjs = await db.inventory_adjustments.find(
        {"client_code": client_code, "component_id": component_id},
        {"_id": 0},
    ).to_list(10000)

    def _adj(store, kind, sign, todayonly=False):
        # sign: "+" only positive, "-" only negative, "*" both
        total = 0.0
        for a in adjs:
            if a.get("store") != store:
                continue
            if kind != "*" and (a.get("type") or "adjustment") != kind:
                continue
            d = (a.get("effective_date") or "")[:10]
            if todayonly and d != today:
                continue
            if not todayonly and not _in_period(d):
                continue
            q = float(a.get("qty") or 0)
            if sign == "+" and q < 0:
                continue
            if sign == "-" and q > 0:
                continue
            total += q
        return total

    def _store_block(store):
        if store == "machine":
            in_today = {
                "vendor":   _adj(store, "receipt", "+", todayonly=True),
                "from_forging": _sum("forging_check", "qty_accepted", todayonly=True),
                "adjustments":  _adj(store, "adjustment", "+", todayonly=True),
            }
            out_today = {
                "machined": _sum("machining_check", "qty_accepted", todayonly=True)
                          + _sum("machining_check", "qty_rejected", todayonly=True),
                "adjustments": abs(_adj(store, "adjustment", "-", todayonly=True)),
            }
            in_period = {
                "vendor":   _adj(store, "receipt", "+"),
                "from_forging": _sum("forging_check", "qty_accepted"),
                "adjustments":  _adj(store, "adjustment", "+"),
            }
            out_period = {
                "machined": _sum("machining_check", "qty_accepted")
                          + _sum("machining_check", "qty_rejected"),
                "adjustments": abs(_adj(store, "adjustment", "-")),
            }
        else:  # polish
            in_today = {
                "vendor":   _adj(store, "receipt", "+", todayonly=True),
                "from_machining": _sum("machining_check", "qty_accepted", todayonly=True),
                "returns":  fin_in_today,
                "adjustments":  _adj(store, "adjustment", "+", todayonly=True),
            }
            out_today = {
                "polished": _sum("polishing_check", "qty_accepted", todayonly=True)
                          + _sum("polishing_check", "qty_rejected", todayonly=True),
                "adjustments": abs(_adj(store, "adjustment", "-", todayonly=True)),
            }
            in_period = {
                "vendor":   _adj(store, "receipt", "+"),
                "from_machining": _sum("machining_check", "qty_accepted"),
                "returns":  fin_in_period,
                "adjustments":  _adj(store, "adjustment", "+"),
            }
            out_period = {
                "polished": _sum("polishing_check", "qty_accepted")
                          + _sum("polishing_check", "qty_rejected"),
                "adjustments": abs(_adj(store, "adjustment", "-")),
            }
        in_today["total"]   = sum(in_today.values())
        out_today["total"]  = sum(out_today.values())
        in_period["total"]  = sum(in_period.values())
        out_period["total"] = sum(out_period.values())
        return {"in_today": in_today, "out_today": out_today, "in_period": in_period, "out_period": out_period}

    return {
        "component_id": component_id,
        "date_today": today,
        "period_start": start_iso,
        "period_end": today,
        "days": days,
        "machine": _store_block("machine"),
        "polish":  _store_block("polish"),
    }


@api.get("/wip/component-inventory")
async def component_inventory(client_code: str, _user=Depends(auth_dependency)):
    """Component-level live machine/polish store for every Hardware component used by
    this client's SKUs. Polish store displayed = polish_opening + raw_polish_store
    + finish_store + assembly_store + final_check_store + packing_store."""
    # 1) Collect Hardware component_ids used by this client's SKUs
    client_pos = await db.pos.find({"client_code": client_code}, {"_id": 0}).to_list(10000)
    sku_codes = sorted({it["sku_code"] for p in client_pos for it in (p.get("items") or [])})
    if not sku_codes:
        return []
    skus = await db.skus.find({"code": {"$in": sku_codes}}, {"_id": 0}).to_list(10000)
    cids: set[str] = set()
    for s in skus:
        for bom in s.get("bom", []) or []:
            cids.add(bom["component_id"])
    if not cids:
        return []

    # 2) Component-level stage totals (OK + NG) globally
    pipeline = [
        {"$match": {"stage": {"$in": ["forging_check", "machining_check", "polishing_check", "finishing_check"]}, "voided_at": None}},
        {"$group": {"_id": {"cid": "$component_id", "stage": "$stage"},
                    "ok": {"$sum": "$qty_accepted"},
                    "ng": {"$sum": "$qty_rejected"}}},
    ]
    stage_ok: dict[tuple, float] = {}
    stage_ng: dict[tuple, float] = {}
    async for d in db.production_entries.aggregate(pipeline):
        cid = d["_id"].get("cid")
        stg = d["_id"].get("stage")
        if cid and stg:
            stage_ok[(cid, stg)] = d["ok"]
            stage_ng[(cid, stg)] = d["ng"]

    # 3) SKU-level stage consumption rolled back to component level (OK + NG both consume)
    sku_entries = await db.production_entries.find(
        {"sku_id": {"$ne": None}, "stage": {"$in": ["assembly", "final_checking", "packing"]}, "voided_at": None},
        {"_id": 0},
    ).to_list(200000)
    sku_cache: dict[str, dict] = {}
    sku_consume: dict[tuple, float] = {}
    for e in sku_entries:
        sid = e.get("sku_id")
        if not sid:
            continue
        sd = sku_cache.get(sid)
        if sd is None:
            sd = await db.skus.find_one({"id": sid}, {"_id": 0}) or {}
            sku_cache[sid] = sd
        q = (e.get("qty_accepted", 0) or 0) + (e.get("qty_rejected", 0) or 0)
        for bom in sd.get("bom", []) or []:
            sku_consume[(bom["component_id"], e["stage"])] = sku_consume.get((bom["component_id"], e["stage"]), 0) + q * bom["qty_per_sku"]

    # 4) Opening balances for this client
    openings = await db.inventory_openings.find({"client_code": client_code}, {"_id": 0}).to_list(20000)
    openings_by_cid = {o["component_id"]: o for o in openings}

    # 4b) Append-only adjustments (machine + polish) — summed per (component, store)
    adj_pipeline = [
        {"$match": {"client_code": client_code}},
        {"$group": {"_id": {"cid": "$component_id", "store": "$store"}, "qty": {"$sum": "$qty"}}},
    ]
    adj_machine: dict[str, float] = {}
    adj_polish: dict[str, float] = {}
    async for d in db.inventory_adjustments.aggregate(adj_pipeline):
        cid = d["_id"].get("cid")
        store = d["_id"].get("store")
        if not cid:
            continue
        if store == "machine":
            adj_machine[cid] = d["qty"]
        elif store == "polish":
            adj_polish[cid] = d["qty"]

    # 5) Component metadata
    comps = await db.components.find({"id": {"$in": list(cids)}}, {"_id": 0}).to_list(20000)

    out = []
    for c in comps:
        cid = c["id"]
        forged    = stage_ok.get((cid, "forging_check"), 0)
        machined  = stage_ok.get((cid, "machining_check"), 0)
        machined_ng = stage_ng.get((cid, "machining_check"), 0)
        polished  = stage_ok.get((cid, "polishing_check"), 0)
        polished_ng = stage_ng.get((cid, "polishing_check"), 0)
        finished  = stage_ok.get((cid, "finishing_check"), 0)
        finished_ng = stage_ng.get((cid, "finishing_check"), 0)
        assembled = sku_consume.get((cid, "assembly"), 0)
        fc_used   = sku_consume.get((cid, "final_checking"), 0)
        packed    = sku_consume.get((cid, "packing"), 0)

        raw_machine_store = max(0.0, forged   - machined  - machined_ng)
        raw_polish_store  = max(0.0, machined - polished  - polished_ng)
        finish_store      = max(0.0, polished - finished  - finished_ng)
        assembly_store    = max(0.0, finished - assembled)
        fc_store          = max(0.0, assembled - fc_used)
        pack_store        = max(0.0, fc_used   - packed)
        downstream_pool   = finish_store + assembly_store + fc_store + pack_store

        o = openings_by_cid.get(cid, {})
        opening_machine = o.get("opening_machine", 0) or 0
        opening_polish  = o.get("opening_polish",  0) or 0
        adj_m = adj_machine.get(cid, 0) or 0
        adj_p = adj_polish.get(cid, 0) or 0
        out.append({
            "component_id": cid,
            "component_code": c["code"],
            "component_name": c["name"],
            "subtype": c.get("subtype", ""),
            "opening_machine": opening_machine,
            "opening_polish":  opening_polish,
            "adjustments_machine": adj_m,
            "adjustments_polish":  adj_p,
            "effective_date":  o.get("effective_date") or "",
            "machine_store":   max(0.0, opening_machine + adj_m + raw_machine_store),
            "polish_store":    max(0.0, opening_polish + adj_p + raw_polish_store + downstream_pool),
            # Breakdown for the tooltip / expand
            "raw_machine_store": raw_machine_store,
            "raw_polish_store":  raw_polish_store,
            "finish_store":      finish_store,
            "assembly_store":    assembly_store,
            "final_check_store": fc_store,
            "packing_store":     pack_store,
        })
    out.sort(key=lambda r: r["component_code"])
    return out


# ============================================================
# MRP — Material Requirements Planning
# ============================================================

# ---- Global (non-HW) component inventory --------------------------------
# Assembly / Fasteners / Packaging components share ONE global pool across
# clients (commodity items — screws, boxes, labels…). This endpoint gives the
# Component Inventory · Global page a per-component live balance:
#   on_hand = opening_seed + sum(adjustments where client_code="GLOBAL")
#           − consumed (assembly_items+fasteners_items at "assembly" stage;
#                       packaging_items at "packing" stage)

@api.get("/inventory/global-components")
async def inventory_global_components(_user=Depends(auth_dependency)):
    NON_HW = {"Assembly", "Fasteners", "Packaging"}
    comps = await db.components.find({"category": {"$in": list(NON_HW)}}, {"_id": 0}).sort([("category", 1), ("code", 1)]).to_list(20000)
    if not comps:
        return []

    # Opening seeds & adjustments — keyed by GLOBAL client_code
    openings = await db.inventory_openings.find({"client_code": "GLOBAL"}, {"_id": 0}).to_list(20000)
    opening_by_cid = {o["component_id"]: (o.get("opening_machine") or 0) + (o.get("opening_polish") or 0) for o in openings}
    open_dates = {o["component_id"]: o.get("effective_date") or "" for o in openings}

    adj_pipeline = [
        {"$match": {"client_code": "GLOBAL"}},
        {"$group": {"_id": "$component_id", "qty": {"$sum": "$qty"}}},
    ]
    adj_by_cid: dict[str, float] = {}
    async for d in db.inventory_adjustments.aggregate(adj_pipeline):
        adj_by_cid[d["_id"]] = d.get("qty", 0) or 0

    # Consumption from production entries (assembly + packing stages)
    sku_pipeline = [
        {"$match": {"sku_id": {"$ne": None}, "stage": {"$in": ["assembly", "packing"]}, "voided_at": None}},
        {"$group": {"_id": {"sid": "$sku_id", "stage": "$stage"}, "qty": {"$sum": {"$add": ["$qty_accepted", "$qty_rejected"]}}}},
    ]
    sku_totals = [d async for d in db.production_entries.aggregate(sku_pipeline)]
    sku_ids = list({d["_id"]["sid"] for d in sku_totals})
    skus_cached = await db.skus.find({"id": {"$in": sku_ids}}, {"_id": 0}).to_list(10000)
    sku_by_id = {s["id"]: s for s in skus_cached}
    consumed_by_cid: dict[str, float] = {}
    for d in sku_totals:
        sid = d["_id"]["sid"]
        stg = d["_id"]["stage"]
        sd = sku_by_id.get(sid)
        if not sd:
            continue
        q = d.get("qty", 0) or 0
        if stg == "assembly":
            for bucket_key in ("assembly_items", "fasteners_items"):
                for bom in (sd.get(bucket_key) or []):
                    consumed_by_cid[bom["component_id"]] = consumed_by_cid.get(bom["component_id"], 0) + q * bom["qty_per_sku"]
        elif stg == "packing":
            for bom in (sd.get("packaging_items") or []):
                consumed_by_cid[bom["component_id"]] = consumed_by_cid.get(bom["component_id"], 0) + q * bom["qty_per_sku"]

    # ---- Reservation: demand across confirmed + in_progress POs ----
    # For each non-HW component, reserved qty = sum across all active PO line items
    # of (remaining_skus × qty_per_sku) where remaining_skus = po_qty − already_packed.
    active_pos = await db.pos.find(
        {"status": {"$in": ["confirmed", "in_progress"]}}, {"_id": 0},
    ).to_list(10000)
    reserved_by_cid: dict[str, float] = {}
    reserved_pos_by_cid: dict[str, list] = {}
    if active_pos:
        # Already-packed per (po_id, sku_id) to net out completed pieces
        packed_pipeline = [
            {"$match": {"stage": "packing", "voided_at": None}},
            {"$group": {"_id": {"po": "$po_id", "sku": "$sku_id"}, "qty": {"$sum": "$qty_accepted"}}},
        ]
        packed_map: dict[tuple, float] = {}
        async for d in db.production_entries.aggregate(packed_pipeline):
            packed_map[(d["_id"].get("po"), d["_id"].get("sku"))] = d["qty"]

        po_sku_codes = sorted({it["sku_code"] for p in active_pos for it in (p.get("items") or [])})
        po_skus = await db.skus.find({"code": {"$in": po_sku_codes}}, {"_id": 0}).to_list(10000)
        po_sku_by_code = {s["code"]: s for s in po_skus}

        for po in active_pos:
            for item in (po.get("items") or []):
                sku = po_sku_by_code.get(item["sku_code"])
                if not sku:
                    continue
                packed = packed_map.get((po["id"], sku["id"]), 0) or 0
                remaining_skus = max(0.0, float(item["qty"]) - packed)
                if remaining_skus == 0:
                    continue
                for bucket_key in ("assembly_items", "fasteners_items", "packaging_items"):
                    for bom in (sku.get(bucket_key) or []):
                        cid = bom.get("component_id")
                        qpu = bom.get("qty_per_sku") or 0
                        if not cid or not qpu:
                            continue
                        reserved_qty = remaining_skus * qpu
                        reserved_by_cid[cid] = reserved_by_cid.get(cid, 0) + reserved_qty
                        reserved_pos_by_cid.setdefault(cid, []).append({
                            "po_number": po["po_number"],
                            "sku_code": item["sku_code"],
                            "qty": reserved_qty,
                        })

    rows = []
    for c in comps:
        cid = c["id"]
        op = opening_by_cid.get(cid, 0)
        ad = adj_by_cid.get(cid, 0)
        co = consumed_by_cid.get(cid, 0)
        on_hand = max(0.0, op + ad - co)
        reserved = reserved_by_cid.get(cid, 0) or 0
        available = on_hand - reserved  # can be negative — signals overcommit
        rows.append({
            "component_id": cid,
            "component_code": c["code"],
            "component_name": c["name"],
            "category": c.get("category", ""),
            "subtype": c.get("subtype", ""),
            "opening": op,
            "adjustments": ad,
            "consumed": co,
            "on_hand": on_hand,
            "reserved": reserved,
            "available": available,
            "reserved_pos": reserved_pos_by_cid.get(cid, []),
            "effective_date": open_dates.get(cid, ""),
        })
    return rows


@api.get("/mrp/shortages")
async def mrp_shortages(_user=Depends(auth_dependency)):
    # Only POs that have been EXPLICITLY confirmed (or already in production)
    # count toward MRP demand. Drafts are deliberately ignored so the planning
    # team has a clear go/no-go gate.
    active_pos = await db.pos.find(
        {"status": {"$in": ["confirmed", "in_progress"]}},
        {"_id": 0},
    ).to_list(10000)

    if not active_pos:
        return {"rows": [], "po_count": 0}

    # Cache SKU docs to avoid N×M lookups
    sku_codes = sorted({it["sku_code"] for p in active_pos for it in (p.get("items") or [])})
    skus = await db.skus.find({"code": {"$in": sku_codes}}, {"_id": 0}).to_list(10000)
    sku_by_code = {s["code"]: s for s in skus}

    # Already-packed per (po_id, sku_id) — used to compute remaining demand
    packed_pipeline = [
        {"$match": {"stage": "packing", "voided_at": None}},
        {"$group": {"_id": {"po": "$po_id", "sku": "$sku_id"}, "qty": {"$sum": "$qty_accepted"}}},
    ]
    packed_map: dict[tuple, float] = {}
    async for d in db.production_entries.aggregate(packed_pipeline):
        packed_map[(d["_id"].get("po"), d["_id"].get("sku"))] = d["qty"]

    BUCKETS = [
        # Hardware bucket intentionally excluded — Hardware components have their
        # own dedicated WIP + per-client store tracking on the Component Inventory
        # page, so they were noisy here. MRP shortages focuses on purchased items
        # (Assembly / Fasteners / Packaging) where there's no WIP flow.
        ("assembly_items",  "Assembly"),
        ("fasteners_items", "Fasteners"),
        ("packaging_items", "Packaging"),
    ]

    # 2) Aggregate demand per (component_id, scope_key)
    #    scope_key = client_code for Hardware, "GLOBAL" otherwise
    demand: dict[tuple, dict] = {}
    for po in active_pos:
        client_code = po.get("client_code") or ""
        delivery_date = po.get("delivery_date") or ""
        for item in (po.get("items") or []):
            sku = sku_by_code.get(item["sku_code"])
            if not sku:
                continue
            already_packed = packed_map.get((po["id"], sku["id"]), 0) or 0
            remaining_skus = max(0.0, float(item["qty"]) - already_packed)
            if remaining_skus == 0:
                continue
            for bucket_key, _cat in BUCKETS:
                for bom in (sku.get(bucket_key) or []):
                    cid = bom["component_id"]
                    qpu = bom.get("qty_per_sku") or 0
                    if not cid or not qpu:
                        continue
                    add = qpu * remaining_skus
                    scope = client_code if bucket_key == "bom" else "GLOBAL"
                    key = (cid, scope)
                    d = demand.setdefault(key, {"remaining_demand": 0.0, "affected_pos": []})
                    d["remaining_demand"] += add
                    d["affected_pos"].append({
                        "po_id": po["id"],
                        "po_number": po["po_number"],
                        "client_code": client_code,
                        "sku_code": item["sku_code"],
                        "remaining_skus": remaining_skus,
                        "qty_needed": add,
                        "delivery_date": delivery_date,
                    })

    if not demand:
        return {"rows": [], "po_count": len(active_pos)}

    # 3) Compute on-hand per (component_id, scope_key)
    # ---- HARDWARE (per-client) ----
    # Reuse the same store math the inventory page uses: machine + polish.
    # Pre-fetch all production-entry stage aggregates ONCE, then look up.
    pipeline_hw = [
        {"$match": {"stage": {"$in": ["forging_check", "machining_check", "polishing_check", "finishing_check"]}, "voided_at": None}},
        {"$group": {"_id": {"cid": "$component_id", "stage": "$stage"}, "ok": {"$sum": "$qty_accepted"}, "ng": {"$sum": "$qty_rejected"}}},
    ]
    stage_ok: dict[tuple, float] = {}
    stage_ng: dict[tuple, float] = {}
    async for d in db.production_entries.aggregate(pipeline_hw):
        cid = d["_id"].get("cid")
        stg = d["_id"].get("stage")
        if cid and stg:
            stage_ok[(cid, stg)] = d["ok"]
            stage_ng[(cid, stg)] = d["ng"]

    sku_pipeline = [
        {"$match": {"sku_id": {"$ne": None}, "stage": {"$in": ["assembly", "final_checking", "packing"]}, "voided_at": None}},
        {"$group": {"_id": {"sid": "$sku_id", "stage": "$stage"}, "ok": {"$sum": "$qty_accepted"}, "ng": {"$sum": "$qty_rejected"}}},
    ]
    sku_consume: dict[tuple, float] = {}
    sku_stage_totals: list[dict] = []
    async for d in db.production_entries.aggregate(sku_pipeline):
        sku_stage_totals.append(d)
    sku_doc_by_id = {s["id"]: s for s in skus}
    for d in sku_stage_totals:
        sid = d["_id"].get("sid")
        stg = d["_id"].get("stage")
        if not sid or stg not in ("assembly", "final_checking", "packing"):
            continue
        sd = sku_doc_by_id.get(sid)
        if not sd:
            continue
        qty = (d.get("ok", 0) or 0) + (d.get("ng", 0) or 0)
        for bom in sd.get("bom", []) or []:
            sku_consume[(bom["component_id"], stg)] = sku_consume.get((bom["component_id"], stg), 0) + qty * bom["qty_per_sku"]

    # Openings + adjustments (per client_code for HW; for non-HW we still index by component)
    openings = await db.inventory_openings.find({}, {"_id": 0}).to_list(50000)
    openings_by_key: dict[tuple, dict] = {(o["client_code"], o["component_id"]): o for o in openings}

    adj_pipeline = [
        {"$group": {"_id": {"cc": "$client_code", "cid": "$component_id", "store": "$store"}, "qty": {"$sum": "$qty"}}},
    ]
    adj_machine_by_key: dict[tuple, float] = {}
    adj_polish_by_key: dict[tuple, float] = {}
    adj_main_by_key: dict[tuple, float] = {}
    async for d in db.inventory_adjustments.aggregate(adj_pipeline):
        cc = d["_id"].get("cc")
        cid = d["_id"].get("cid")
        store = d["_id"].get("store")
        if not cc or not cid:
            continue
        if store == "machine":
            adj_machine_by_key[(cc, cid)] = d["qty"]
        elif store == "polish":
            adj_polish_by_key[(cc, cid)] = d["qty"]
        elif store == "main":
            adj_main_by_key[(cc, cid)] = d["qty"]

    # ---- NON-HARDWARE (GLOBAL) ----
    # New consumption model: production entries at Assembly/Packing NO LONGER
    # consume non-Hardware inventory. Consumption happens exclusively via
    # Stores Issue events (negative-qty inventory_adjustments of type='issue').
    # Those are already aggregated into adj_*_by_key above, so on_hand for
    # non-HW becomes simply: opening + adjustments.
    consumed_nonhw: dict[str, float] = {}  # kept empty for backward-compat in row payload

    # Component metadata
    cids = sorted({cid for (cid, _) in demand.keys()})
    comps = await db.components.find({"id": {"$in": cids}}, {"_id": 0}).to_list(20000)
    comp_by_id = {c["id"]: c for c in comps}

    # Supplier lookup (for default-supplier enrichment on each row)
    sup_ids = list({(c.get("preferred_supplier_id") or "") for c in comps if c.get("preferred_supplier_id")})
    sup_docs = await db.suppliers.find({"id": {"$in": sup_ids}}, {"_id": 0}).to_list(5000) if sup_ids else []
    sup_by_id = {s["id"]: s for s in sup_docs}

    # On-order: Σ remaining qty across draft + sent + partial SPOs, per component_id.
    # Prevents duplicate ordering — surfaced as a column on the Shortages table and as
    # a warning in the Bulk Create SPO dialog so the user can see what's already on the way.
    on_order_qty_by_cid: dict[str, float] = {}
    on_order_pos_by_cid: dict[str, list] = {}
    open_prs = await db.purchase_requisitions.find(
        {"status": {"$in": ["draft", "sent", "partial"]}}, {"_id": 0}
    ).to_list(10000)
    for pr in open_prs:
        sup_name = pr.get("supplier_name") or ""
        pr_no = pr.get("pr_number") or ""
        pr_id = pr.get("id") or ""
        pr_status = pr.get("status") or "draft"
        for li in (pr.get("lines") or []):
            line_cid = li.get("component_id")
            if not line_cid:
                continue
            remaining = max(0.0, float(li.get("qty") or 0) - float(li.get("received_qty") or 0))
            if remaining <= 0:
                continue
            on_order_qty_by_cid[line_cid] = on_order_qty_by_cid.get(line_cid, 0.0) + remaining
            on_order_pos_by_cid.setdefault(line_cid, []).append({
                "pr_id": pr_id,
                "pr_number": pr_no,
                "supplier_name": sup_name,
                "status": pr_status,
                "qty": round(remaining, 2),
            })

    rows = []
    for (cid, scope), d in demand.items():
        comp = comp_by_id.get(cid)
        if not comp:
            continue

        if scope != "GLOBAL":
            # Hardware: live inventory for this (client, component) = machine_store + polish_store
            client_code = scope
            forged   = stage_ok.get((cid, "forging_check"), 0)
            machined = stage_ok.get((cid, "machining_check"), 0)
            machined_ng = stage_ng.get((cid, "machining_check"), 0)
            polished = stage_ok.get((cid, "polishing_check"), 0)
            polished_ng = stage_ng.get((cid, "polishing_check"), 0)
            finished = stage_ok.get((cid, "finishing_check"), 0)
            finished_ng = stage_ng.get((cid, "finishing_check"), 0)
            assembled = sku_consume.get((cid, "assembly"), 0)
            fc_used   = sku_consume.get((cid, "final_checking"), 0)
            packed    = sku_consume.get((cid, "packing"), 0)
            raw_machine = max(0.0, forged - machined - machined_ng)
            raw_polish  = max(0.0, machined - polished - polished_ng)
            finish_st   = max(0.0, polished - finished - finished_ng)
            asm_st      = max(0.0, finished - assembled)
            fc_st       = max(0.0, assembled - fc_used)
            pack_st     = max(0.0, fc_used - packed)
            o = openings_by_key.get((client_code, cid), {})
            opn_m = o.get("opening_machine", 0) or 0
            opn_p = o.get("opening_polish", 0) or 0
            adj_m = adj_machine_by_key.get((client_code, cid), 0) or 0
            adj_p = adj_polish_by_key.get((client_code, cid), 0) or 0
            machine_store = max(0.0, opn_m + adj_m + raw_machine)
            polish_store  = max(0.0, opn_p + adj_p + raw_polish + finish_st + asm_st + fc_st + pack_st)
            on_hand = machine_store + polish_store
            on_hand_detail = {"machine_store": machine_store, "polish_store": polish_store}
        else:
            # Non-HW: opening + adjustments from the GLOBAL-sentinel inventory rows
            opn_global = openings_by_key.get(("GLOBAL", cid), {})
            opn_total = (opn_global.get("opening_machine") or 0) + (opn_global.get("opening_polish") or 0)
            # All non-HW adjustments are stored with client_code="GLOBAL"; collect every store bucket
            adj_total = sum(
                q for (cc, kcid), q in (
                    list(adj_machine_by_key.items())
                    + list(adj_polish_by_key.items())
                    + list(adj_main_by_key.items())
                ) if cc == "GLOBAL" and kcid == cid
            )
            consumed = consumed_nonhw.get(cid, 0) or 0
            on_hand = max(0.0, opn_total + adj_total - consumed)
            on_hand_detail = {"opening_seeded": opn_total, "adjustments": adj_total, "consumed": consumed}

        shortage = max(0.0, d["remaining_demand"] - on_hand)
        earliest = min((a["delivery_date"] for a in d["affected_pos"] if a["delivery_date"]), default="")
        sup_id = comp.get("preferred_supplier_id") or ""
        sup = sup_by_id.get(sup_id) if sup_id else None
        on_order_qty = on_order_qty_by_cid.get(cid, 0.0)
        rows.append({
            "component_id": cid,
            "component_code": comp["code"],
            "component_name": comp["name"],
            "category": comp.get("category", ""),
            "subtype": comp.get("subtype", ""),
            "scope": scope,
            "required": round(d["remaining_demand"], 2),
            "on_hand": round(on_hand, 2),
            "on_hand_detail": on_hand_detail,
            "shortage": round(shortage, 2),
            "ok": shortage <= 0,
            "earliest_required_by": earliest,
            "preferred_supplier_id": sup_id,
            "preferred_supplier_code": (sup or {}).get("code", ""),
            "preferred_supplier_name": (sup or {}).get("name", ""),
            "on_order_qty": round(on_order_qty, 2),
            "on_order_pos": on_order_pos_by_cid.get(cid, []),
            "affected_pos": sorted(d["affected_pos"], key=lambda x: x.get("delivery_date") or "zzzz"),
        })

    # Critical first (largest shortage), then by category, then code
    rows.sort(key=lambda r: (-r["shortage"], r["category"] or "", r["component_code"]))
    return {"rows": rows, "po_count": len(active_pos)}


# ============================================================
# MRP Phase 3 — Reorder Planning (forecasting + on-order + suggestions)
# ============================================================
@api.get("/mrp/reorder-planning")
async def mrp_reorder_planning(
    lookback_days: int = 30,
    _user=Depends(auth_dependency),
):
    """
    For every non-Hardware component, compute:
      • avg_daily_use over last `lookback_days` (from production_entries, voided excluded)
      • on_hand (global pool — opening + GLOBAL adjustments − consumption)
      • on_order (Σ remaining qty across sent + partial SPO lines)
      • days_cover (on_hand ÷ avg_daily_use)
      • stockout_date (today + days_cover) — None when avg=0
      • recommended_qty (when needs_reorder):
            max(reorder_qty, ceil(avg_daily_use × lead_time_days) + safety_stock − on_hand − on_order)
      • needs_reorder = (on_hand + on_order) ≤ reorder_point  (requires reorder_point > 0)
    Hardware components are intentionally excluded — they're WIP-tracked, not procured.
    """
    from collections import defaultdict
    from datetime import timedelta as _td

    lookback_days = max(1, min(int(lookback_days or 30), 365))
    cutoff = (datetime.now(timezone.utc) - _td(days=lookback_days)).date().isoformat()

    NON_HW = {"Assembly", "Fasteners", "Packaging", "Tools & Consumables"}
    comps = await db.components.find({"category": {"$in": list(NON_HW)}}, {"_id": 0}).to_list(20000)
    if not comps:
        return {"rows": [], "lookback_days": lookback_days}

    cid_set = {c["id"] for c in comps}

    # ---- Consumption (new model): driven exclusively by Stores Issue events.
    # Production entries (Assembly / Packing) no longer consume non-Hardware
    # inventory; consumption is logged when stores issues a component against
    # a specific PO. inventory_adjustments(type='issue') store qty as NEGATIVE
    # numbers, so abs(sum) is the lookback-window consumption per component.
    consumed_total: dict[str, float] = defaultdict(float)
    async for d in db.inventory_adjustments.aggregate([
        {"$match": {
            "type": "issue",
            "component_id": {"$in": list(cid_set)},
            "created_at": {"$gte": f"{cutoff}T00:00:00"},
        }},
        {"$group": {"_id": "$component_id", "qty": {"$sum": "$qty"}}},
    ]):
        consumed_total[d["_id"]] += abs(d.get("qty", 0) or 0)

    # ---- On-hand: opening (GLOBAL) + GLOBAL adjustments − consumption (all-time) ----
    openings = await db.inventory_openings.find({"client_code": "GLOBAL"}, {"_id": 0}).to_list(20000)
    opening_by_cid = {o["component_id"]: (o.get("opening_machine") or 0) + (o.get("opening_polish") or 0) for o in openings}
    adj_by_cid: dict[str, float] = defaultdict(float)
    async for d in db.inventory_adjustments.aggregate([
        {"$match": {"client_code": "GLOBAL"}},
        {"$group": {"_id": "$component_id", "qty": {"$sum": "$qty"}}},
    ]):
        adj_by_cid[d["_id"]] = d.get("qty", 0) or 0

    # All-time consumption — same model: sum of issue events (no time window).
    consumed_all_time: dict[str, float] = defaultdict(float)
    async for d in db.inventory_adjustments.aggregate([
        {"$match": {"type": "issue", "component_id": {"$in": list(cid_set)}}},
        {"$group": {"_id": "$component_id", "qty": {"$sum": "$qty"}}},
    ]):
        consumed_all_time[d["_id"]] += abs(d.get("qty", 0) or 0)

    # ---- On-order: Σ remaining qty across draft + sent + partial SPOs ----
    on_order_by_cid: dict[str, float] = defaultdict(float)
    on_order_pos_by_cid: dict[str, list] = defaultdict(list)
    open_prs = await db.purchase_requisitions.find(
        {"status": {"$in": ["draft", "sent", "partial"]}}, {"_id": 0}
    ).to_list(5000)
    for pr in open_prs:
        for li in (pr.get("lines") or []):
            cid = li.get("component_id")
            if cid not in cid_set:
                continue
            remaining = max(0.0, float(li.get("qty") or 0) - float(li.get("received_qty") or 0))
            if remaining <= 0:
                continue
            on_order_by_cid[cid] += remaining
            on_order_pos_by_cid[cid].append({
                "pr_id": pr.get("id"),
                "pr_number": pr.get("pr_number"),
                "supplier_name": pr.get("supplier_name"),
                "status": pr.get("status"),
                "qty": round(remaining, 2),
            })

    # ---- Suppliers cache (for preferred_supplier display + lead-time fallback) ----
    sup_ids = list({(c.get("preferred_supplier_id") or "") for c in comps if c.get("preferred_supplier_id")})
    suppliers = await db.suppliers.find({"id": {"$in": sup_ids}}, {"_id": 0}).to_list(2000) if sup_ids else []
    sup_by_id = {s["id"]: s for s in suppliers}

    rows = []
    for c in comps:
        cid = c["id"]
        opening = opening_by_cid.get(cid, 0) or 0
        adj = adj_by_cid.get(cid, 0) or 0
        consumed = consumed_all_time.get(cid, 0) or 0
        on_hand = max(0.0, opening + adj - consumed)
        on_order = on_order_by_cid.get(cid, 0) or 0
        used_in_window = consumed_total.get(cid, 0) or 0
        avg_daily = used_in_window / lookback_days if lookback_days else 0
        days_cover = (on_hand / avg_daily) if avg_daily > 0 else None
        stockout_date = None
        if days_cover is not None and days_cover < 365:
            stockout_date = (datetime.now(timezone.utc) + _td(days=int(days_cover))).date().isoformat()

        safety = float(c.get("safety_stock") or 0)
        rop = float(c.get("reorder_point") or 0)
        rqty = float(c.get("reorder_qty") or 0)
        comp_lt = int(c.get("lead_time_days") or 0)
        sup = sup_by_id.get(c.get("preferred_supplier_id") or "")
        eff_lead = comp_lt if comp_lt > 0 else int((sup or {}).get("lead_time_days") or 0)

        needs_reorder = rop > 0 and (on_hand + on_order) <= rop
        recommended_qty = 0.0
        if needs_reorder:
            lead_consumption = math.ceil(avg_daily * eff_lead) if (avg_daily > 0 and eff_lead > 0) else 0
            target = lead_consumption + safety - on_hand - on_order
            recommended_qty = max(rqty, target) if target > 0 else rqty

        rows.append({
            "component_id": cid,
            "component_code": c["code"],
            "component_name": c["name"],
            "category": c.get("category", ""),
            "subtype": c.get("subtype", ""),
            "on_hand": round(on_hand, 2),
            "on_order": round(on_order, 2),
            "avg_daily_use": round(avg_daily, 3),
            "used_in_window": round(used_in_window, 2),
            "days_cover": round(days_cover, 1) if days_cover is not None else None,
            "stockout_date": stockout_date,
            "safety_stock": safety,
            "reorder_point": rop,
            "reorder_qty": rqty,
            "lead_time_days": comp_lt,
            "effective_lead_time_days": eff_lead,
            "preferred_supplier_id": c.get("preferred_supplier_id") or "",
            "preferred_supplier_code": (sup or {}).get("code", ""),
            "preferred_supplier_name": (sup or {}).get("name", ""),
            "needs_reorder": needs_reorder,
            "recommended_qty": round(recommended_qty, 2),
            "on_order_breakup": on_order_pos_by_cid.get(cid, []),
        })

    # Sort: needs_reorder first (and within that, lowest days_cover first), then alpha
    def _sort_key(r):
        return (
            0 if r["needs_reorder"] else 1,
            r["days_cover"] if r["days_cover"] is not None else 9999,
            r["category"] or "",
            r["component_code"],
        )
    rows.sort(key=_sort_key)
    return {"rows": rows, "lookback_days": lookback_days}


# ============================================================
# WIP REPORTS (printable HTML → user saves as PDF via browser)
# ============================================================
IST = timezone(timedelta(hours=5, minutes=30))


def _fmt_ist(iso_str: str) -> str:
    """Convert a stored UTC ISO timestamp to IST 'YYYY-MM-DD HH:MM' for reports.
    Returns the original string truncated to 16 chars if parsing fails."""
    if not iso_str:
        return ""
    try:
        dt = datetime.fromisoformat(iso_str)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(IST).strftime("%Y-%m-%d %H:%M")
    except (ValueError, TypeError):
        return iso_str.replace("T", " ")[:16]


@api.get("/wip/report", response_class=HTMLResponse)
async def wip_report(
    stage: str,
    start: Optional[str] = None,  # ISO date YYYY-MM-DD
    end: Optional[str] = None,    # ISO date YYYY-MM-DD (inclusive)
    po_id: Optional[str] = None,
):
    """
    Printable HTML report of all production entries for a stage between two dates.
    Designed to be opened in a new tab and saved as PDF via the browser's print dialog.
    """
    if stage not in STAGE_LABELS:
        raise HTTPException(status_code=400, detail=f"Stage must be one of {list(STAGE_LABELS)}")
    today = now_iso()[:10]
    start = start or today
    end = end or start

    q: dict = {"stage": stage, "voided_at": None}
    if po_id:
        q["po_id"] = po_id
    # date_iso/created_at start with YYYY-MM-DD…; use ISO string range
    q["created_at"] = {"$gte": f"{start}T00:00:00", "$lte": f"{end}T23:59:59"}

    entries = await db.production_entries.find(q, {"_id": 0}).sort("created_at", 1).to_list(100000)

    # Roll-ups
    total_ok = sum((e.get("qty_accepted") or 0) for e in entries)
    total_ng = sum((e.get("qty_rejected") or 0) for e in entries)
    by_po: dict[str, dict] = {}
    for e in entries:
        b = by_po.setdefault(e.get("po_number") or "—", {"ok": 0.0, "ng": 0.0, "count": 0})
        b["ok"] += (e.get("qty_accepted") or 0)
        b["ng"] += (e.get("qty_rejected") or 0)
        b["count"] += 1

    rows_html = ""
    if not entries:
        rows_html = '<tr><td colspan="8" style="text-align:center;padding:24px;color:#94a3b8">No entries recorded in this window.</td></tr>'
    else:
        for e in entries:
            ts = _fmt_ist(e.get("created_at") or "")
            sku_or_comp = e.get("component_code") or e.get("sku_code") or "—"
            extra = ""
            if e.get("finish"):
                extra = f' · <span style="color:#9333ea">{e["finish"]}</span>'
            ok = e.get("qty_accepted") or 0
            ng = e.get("qty_rejected") or 0
            rows_html += f"""
            <tr>
              <td>{ts}</td>
              <td>{e.get('po_number','—')}</td>
              <td><strong>{sku_or_comp}</strong>{extra}</td>
              <td>{e.get('sku_code') or '—' if e.get('component_code') else ''}</td>
              <td style="text-align:right"><strong style="color:#047857">{int(ok) if ok==int(ok) else ok:,}</strong></td>
              <td style="text-align:right;color:#b91c1c">{int(ng) if ng==int(ng) else ng:,}</td>
              <td style="text-align:right">{int(e.get('qty_moved_forward',0) or 0):,}</td>
              <td>{e.get('remarks') or ''}</td>
            </tr>"""

    po_rows_html = ""
    for pn, b in sorted(by_po.items()):
        po_rows_html += f"""
            <tr>
              <td>{pn}</td>
              <td style="text-align:right">{b['count']}</td>
              <td style="text-align:right;color:#047857"><strong>{int(b['ok']):,}</strong></td>
              <td style="text-align:right;color:#b91c1c">{int(b['ng']):,}</td>
            </tr>"""

    title = f"{STAGE_LABELS[stage]} · Production Report"
    date_label = f"{start}" if start == end else f"{start} → {end}"

    html = f"""<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>{title} · {date_label}</title>
<style>
  * {{ box-sizing: border-box; }}
  body {{ font-family: ui-sans-serif, system-ui, -apple-system, Arial, sans-serif; color: #0f172a; margin: 24px; }}
  .mono {{ font-family: ui-monospace, "SF Mono", Consolas, monospace; }}
  header {{ display:flex; justify-content:space-between; align-items:flex-start; border-bottom:2px solid #0f172a; padding-bottom:12px; margin-bottom:20px; }}
  h1 {{ font-size: 22px; margin: 0; letter-spacing: -0.02em; }}
  .meta {{ font-size: 11px; color:#64748b; text-transform:uppercase; letter-spacing:0.16em; }}
  .right {{ text-align:right; font-size:12px; color:#475569; }}
  .stats {{ display:grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 18px; }}
  .stat {{ border:1px solid #e2e8f0; padding: 10px 12px; }}
  .stat .l {{ font-size: 10px; color:#64748b; text-transform:uppercase; letter-spacing:0.14em; }}
  .stat .v {{ font-size: 22px; font-weight: 700; font-family: ui-monospace, "SF Mono", Consolas, monospace; }}
  h2 {{ font-size: 13px; text-transform:uppercase; letter-spacing:0.16em; color:#334155; margin: 22px 0 8px; }}
  table {{ width:100%; border-collapse: collapse; font-size: 12px; }}
  th, td {{ border-bottom: 1px solid #e2e8f0; padding: 7px 8px; text-align:left; vertical-align: top; }}
  th {{ font-size: 10px; text-transform:uppercase; letter-spacing:0.12em; color:#475569; background:#f8fafc; }}
  tbody tr:nth-child(even) td {{ background: #fafbfc; }}
  .btn {{ background:#0f172a; color:#fff; padding: 8px 14px; font-size: 11px; letter-spacing:0.12em; text-transform:uppercase; border:none; cursor:pointer; }}
  @media print {{ .no-print {{ display:none; }} body {{ margin: 12mm; }} }}
</style>
</head>
<body>
  <header>
    <div>
      <div class="meta">ProdFlow · Production WIP Report</div>
      <h1>{STAGE_LABELS[stage]}</h1>
    </div>
    <div class="right">
      <div class="meta">Window</div>
      <div><strong class="mono">{date_label}</strong></div>
      <button class="btn no-print" onclick="window.print()" style="margin-top:6px">Save as PDF</button>
    </div>
  </header>

  <div class="stats">
    <div class="stat"><div class="l">Total Entries</div><div class="v">{len(entries):,}</div></div>
    <div class="stat"><div class="l">Total OK</div><div class="v" style="color:#047857">{int(total_ok):,}</div></div>
    <div class="stat"><div class="l">Total Rejected</div><div class="v" style="color:#b91c1c">{int(total_ng):,}</div></div>
    <div class="stat"><div class="l">POs Covered</div><div class="v">{len(by_po):,}</div></div>
  </div>

  <h2>By PO</h2>
  <table>
    <thead><tr><th>PO Number</th><th style="text-align:right">Entries</th><th style="text-align:right">OK</th><th style="text-align:right">Rejected</th></tr></thead>
    <tbody>{po_rows_html or '<tr><td colspan=4 style="text-align:center;padding:14px;color:#94a3b8">—</td></tr>'}</tbody>
  </table>

  <h2>Entry Log</h2>
  <table>
    <thead>
      <tr>
        <th>When (IST)</th>
        <th>PO</th>
        <th>Component / SKU</th>
        <th>SKU</th>
        <th style="text-align:right">OK</th>
        <th style="text-align:right">Rej</th>
        <th style="text-align:right">Moved Fwd</th>
        <th>Remarks</th>
      </tr>
    </thead>
    <tbody>{rows_html}</tbody>
  </table>

  <p style="margin-top:24px;font-size:10px;color:#94a3b8" class="mono">
    Generated {_fmt_ist(now_iso())} IST · ProdFlow Factory Ops
  </p>
</body>
</html>"""
    return HTMLResponse(html)


# ============================================================
# DASHBOARD
# ============================================================
@api.get("/dashboard/overview")
async def dashboard_overview(_user=Depends(auth_dependency)):
    """KPIs across all POs + stages."""
    pos = await list_docs(db.pos)
    entries = await list_docs(db.production_entries, limit=100000)

    total_pos = len(pos)
    open_pos = sum(1 for p in pos if p.get("status") == "open")
    in_progress = sum(1 for p in pos if p.get("status") == "in_progress")
    completed = sum(1 for p in pos if p.get("status") == "completed")

    total_checked = sum(e["qty_checked"] for e in entries)
    total_accepted = sum(e["qty_accepted"] for e in entries)
    total_rejected = sum(e["qty_rejected"] for e in entries)
    total_rework = sum(e["qty_rework"] for e in entries)

    # stage breakdown
    stage_breakdown = []
    for stage in PRODUCTION_STAGES:
        stage_entries = [e for e in entries if e["stage"] == stage]
        stage_breakdown.append({
            "stage": stage,
            "label": STAGE_LABELS[stage],
            "checked": sum(e["qty_checked"] for e in stage_entries),
            "accepted": sum(e["qty_accepted"] for e in stage_entries),
            "rejected": sum(e["qty_rejected"] for e in stage_entries),
            "rework": sum(e["qty_rework"] for e in stage_entries),
            "moved": sum(e["qty_moved_forward"] for e in stage_entries),
        })

    # bottleneck: stage with lowest accepted (excluding zero stages where nothing moved in)
    nonzero = [s for s in stage_breakdown if s["checked"] > 0]
    bottleneck = min(nonzero, key=lambda s: s["accepted"]) if nonzero else None

    # daily output (last 7 days, count of accepted)
    from collections import defaultdict
    by_day = defaultdict(float)
    for e in entries:
        day = e["created_at"][:10] if isinstance(e["created_at"], str) else ""
        by_day[day] += e["qty_accepted"]
    daily = sorted([{"date": k, "accepted": v} for k, v in by_day.items() if k], key=lambda x: x["date"])[-7:]

    # checker-wise
    by_checker = defaultdict(lambda: {"checked": 0, "accepted": 0, "rejected": 0, "entries": 0})
    for e in entries:
        cname = e.get("checker_name", "Unknown")
        by_checker[cname]["checked"] += e["qty_checked"]
        by_checker[cname]["accepted"] += e["qty_accepted"]
        by_checker[cname]["rejected"] += e["qty_rejected"]
        by_checker[cname]["entries"] += 1
    checker_stats = [{"checker": k, **v} for k, v in by_checker.items()]

    return {
        "kpis": {
            "total_pos": total_pos,
            "open_pos": open_pos,
            "in_progress": in_progress,
            "completed": completed,
            "total_checked": total_checked,
            "total_accepted": total_accepted,
            "total_rejected": total_rejected,
            "total_rework": total_rework,
            "acceptance_rate": round(total_accepted / total_checked * 100, 1) if total_checked > 0 else 0,
        },
        "stage_breakdown": stage_breakdown,
        "bottleneck": bottleneck,
        "daily_output": daily,
        "checker_stats": checker_stats[:10],
        "stages": [{"key": s, "label": STAGE_LABELS[s]} for s in PRODUCTION_STAGES],
    }


# ============================================================
# FILES (storage proxy)
# ============================================================
@api.get("/files/{path:path}")
async def serve_file(path: str, request: Request, auth: str = Query(None)):
    # Allow auth via query param OR header (for <img> tags)
    if not (request.cookies.get("access_token") or auth or request.headers.get("Authorization")):
        raise HTTPException(status_code=401, detail="Not authenticated")
    try:
        data, ctype = get_object(path)
    except Exception as e:
        raise HTTPException(status_code=404, detail=f"File not found: {e}")
    return Response(content=data, media_type=ctype)


# ============================================================
# ============================================================
# DASHBOARD — Shortfall Alerts ("Urgent Attention Needed")
# ============================================================
# One alert per (Active PO × Hardware component) whose cumulative rejections
# have permanently reduced the max achievable OK pieces below what this PO
# requires across all finishes. Each card shows the component's life at every
# hardware stage AND a per-finish breakdown so the owner sees where the pool
# got eaten. Allocation of the surviving pool between competing finishes is
# pro-rata by finish demand, so shortfalls in one finish don't hide behind
# spare capacity claimed by another.
@api.get("/dashboard/shortfall-alerts")
async def dashboard_shortfall_alerts(_user=Depends(auth_dependency)):
    active_pos = await db.pos.find(
        {"status": {"$in": ["confirmed", "in_progress"]}}, {"_id": 0},
    ).to_list(10000)
    if not active_pos:
        return {"alerts": []}

    sku_codes = list({item["sku_code"] for po in active_pos for item in (po.get("items") or [])})
    skus = await db.skus.find({"code": {"$in": sku_codes}}, {"_id": 0}).to_list(20000)
    sku_by_code = {s["code"]: s for s in skus}

    # ---- 1) Per-component hardware totals (pre-finish stages) ----
    hw_pipeline = [
        {"$match": {"stage": {"$in": ["forging_check", "machining_check", "polishing_check"]}, "voided_at": None}},
        {"$group": {"_id": {"cid": "$component_id", "stage": "$stage"},
                    "ok": {"$sum": "$qty_accepted"}, "ng": {"$sum": "$qty_rejected"}}},
    ]
    hw_ok: dict[tuple, float] = {}
    hw_ng: dict[tuple, float] = {}
    async for d in db.production_entries.aggregate(hw_pipeline):
        cid = d["_id"].get("cid"); stg = d["_id"].get("stage")
        if cid and stg:
            hw_ok[(cid, stg)] = d.get("ok", 0) or 0
            hw_ng[(cid, stg)] = d.get("ng", 0) or 0

    # ---- 2) Finishing totals per (cid, finish) ----
    fin_pipeline = [
        {"$match": {"stage": "finishing_check", "voided_at": None}},
        {"$group": {"_id": {"cid": "$component_id", "finish": "$finish"},
                    "ok": {"$sum": "$qty_accepted"}, "ng": {"$sum": "$qty_rejected"}}},
    ]
    fin_ok: dict[tuple, float] = {}
    fin_ng: dict[tuple, float] = {}
    async for d in db.production_entries.aggregate(fin_pipeline):
        cid = d["_id"].get("cid"); f = (d["_id"].get("finish") or "—")
        if cid:
            fin_ok[(cid, f)] = d.get("ok", 0) or 0
            fin_ng[(cid, f)] = d.get("ng", 0) or 0

    # ---- 3) Packed OK per (po_id, sku_id) ----
    packed_pipe = [
        {"$match": {"stage": "packing", "voided_at": None}},
        {"$group": {"_id": {"po": "$po_id", "sku": "$sku_id"}, "ok": {"$sum": "$qty_accepted"}}},
    ]
    packed_map: dict[tuple, float] = {}
    async for d in db.production_entries.aggregate(packed_pipe):
        packed_map[(d["_id"].get("po"), d["_id"].get("sku"))] = d.get("ok", 0) or 0

    # ---- 4) Per-PO demand per (cid, finish) + list of SKUs driving it ----
    po_cf_demand: dict[tuple, dict] = {}  # (po_id, cid, finish) -> {pieces, skus[]}
    for po in active_pos:
        for item in (po.get("items") or []):
            sku = sku_by_code.get(item["sku_code"])
            if not sku:
                continue
            finish = (sku.get("finish") or "—").strip() or "—"
            already_packed = packed_map.get((po["id"], sku["id"]), 0) or 0
            remaining_sets = max(0.0, float(item["qty"]) - already_packed)
            if remaining_sets <= 0:
                continue
            for bom in (sku.get("bom") or []):
                cid = bom.get("component_id"); qps = bom.get("qty_per_sku") or 0
                if not cid or qps <= 0:
                    continue
                key = (po["id"], cid, finish)
                d = po_cf_demand.setdefault(key, {"pieces_required": 0.0, "skus": []})
                pieces = remaining_sets * qps
                d["pieces_required"] += pieces
                d["skus"].append({
                    "sku_code": item["sku_code"], "sku_name": item["sku_name"],
                    "sku_qty": float(item["qty"]), "already_packed": already_packed,
                    "qty_per_sku": qps, "pieces_required": pieces,
                })

    # ---- 5) Cross-PO demand per (cid, finish) ----
    demand_by_cf: dict[tuple, float] = {}
    for (_po, cid, finish), d in po_cf_demand.items():
        demand_by_cf[(cid, finish)] = demand_by_cf.get((cid, finish), 0) + d["pieces_required"]

    # ---- 6) Per-cid total demand & finish-share of surviving upstream pool ----
    demand_by_cid: dict[str, float] = {}
    finishes_by_cid: dict[str, set] = {}
    for (cid, finish), pieces in demand_by_cf.items():
        demand_by_cid[cid] = demand_by_cid.get(cid, 0) + pieces
        finishes_by_cid.setdefault(cid, set()).add(finish)

    # For each cid: how many pieces are actually alive & recoverable?
    def alive_pool(cid: str) -> float:
        forge_ok = hw_ok.get((cid, "forging_check"), 0)
        mach_ng = hw_ng.get((cid, "machining_check"), 0)
        pol_ng = hw_ng.get((cid, "polishing_check"), 0)
        fin_ng_total = sum(v for (c, _f), v in fin_ng.items() if c == cid)
        return max(0.0, forge_ok - mach_ng - pol_ng - fin_ng_total)

    def committed_ok_pieces_in_other_finishes(cid: str, finish: str) -> float:
        # OK-finished pieces already in other finishes' pools; NOT available to this finish.
        return sum(v for (c, f), v in fin_ok.items() if c == cid and f != finish)

    # Allocate available_in_F = fin_ok[F] + (upstream_unfinished * demand[F]/total_demand[cid])
    # where upstream_unfinished = alive_pool - sum(fin_ok across finishes)
    def available_for_cf(cid: str, finish: str) -> float:
        total_alive = alive_pool(cid)
        total_committed_ok = sum(v for (c, _f), v in fin_ok.items() if c == cid)
        upstream_unfinished = max(0.0, total_alive - total_committed_ok)
        total_demand_cid = demand_by_cid.get(cid, 0)
        if total_demand_cid <= 0:
            return 0.0
        my_finish_demand = demand_by_cf.get((cid, finish), 0)
        share = upstream_unfinished * (my_finish_demand / total_demand_cid)
        return fin_ok.get((cid, finish), 0) + share

    # ---- 7) Cache clients + components metadata ----
    clients = await db.clients.find({}, {"_id": 0}).to_list(2000)
    client_name_by_code = {c["code"]: c.get("name", "") for c in clients}
    all_cids = list({cid for (_po, cid, _f) in po_cf_demand.keys()})
    comps = await db.components.find({"id": {"$in": all_cids}}, {"_id": 0}).to_list(20000) if all_cids else []
    comp_by_id = {c["id"]: c for c in comps}
    po_by_id = {p["id"]: p for p in active_pos}

    # ---- 8) Build alerts per (PO, cid) aggregating all finishes ----
    # Bucket PO demand by (po, cid)
    by_po_cid: dict[tuple, list] = {}
    for (po_id, cid, finish), d in po_cf_demand.items():
        by_po_cid.setdefault((po_id, cid), []).append((finish, d))

    alerts = []
    for (po_id, cid), rows in by_po_cid.items():
        # Total component pieces required by this PO
        total_required = sum(r[1]["pieces_required"] for r in rows)
        if total_required <= 0:
            continue

        # Per-finish breakdown for this PO/cid
        finish_breakdown = []
        po_max_pieces = 0.0
        all_skus: list = []
        any_finish_rejections = False

        # Also compute the "hypothetical no-rejection" total for the filter guard
        forge_ok_c = hw_ok.get((cid, "forging_check"), 0)
        hyp_alive_all_finishes = forge_ok_c  # no NG anywhere in hypothetical world

        for finish, d in sorted(rows, key=lambda x: -x[1]["pieces_required"]):
            req = d["pieces_required"]
            avail_pieces = available_for_cf(cid, finish)
            # PO's share within this finish (across competing POs on the same finish)
            total_finish_demand = demand_by_cf.get((cid, finish), 0)
            if total_finish_demand > 0:
                po_share = min(req, avail_pieces * (req / total_finish_demand))
            else:
                po_share = 0.0
            po_share = int(po_share)
            short = max(0, int(req) - po_share)
            po_max_pieces += po_share
            all_skus.extend(d["skus"])

            f_ng = int(fin_ng.get((cid, finish), 0))
            if f_ng > 0:
                any_finish_rejections = True

            finish_breakdown.append({
                "finish": finish,
                "required_pieces": int(req),
                "available_pieces": po_share,
                "shortfall_pieces": short,
                "finish_ok": int(fin_ok.get((cid, finish), 0)),
                "finish_ng": f_ng,
                "sku_codes": [s["sku_code"] for s in d["skus"]],
            })

        total_max = int(po_max_pieces)
        total_short = int(total_required) - total_max
        if total_short <= 0:
            continue

        # Rejection-caused guard: any NG in the pipeline for this component?
        mach_ng = hw_ng.get((cid, "machining_check"), 0)
        pol_ng = hw_ng.get((cid, "polishing_check"), 0)
        forge_ng = hw_ng.get((cid, "forging_check"), 0)
        fin_ng_total = sum(v for (c, _f), v in fin_ng.items() if c == cid)
        total_rejections = int(mach_ng + pol_ng + forge_ng + fin_ng_total)
        if total_rejections <= 0:
            continue

        # Hypothetical (zero-rejection) — would we have been able to meet this PO's demand
        # given only supply-vs-demand math? If not, shortfall is not rejection-driven.
        # In a zero-rejection world, alive_pool = forge_ok. Committed OK pool = 0 in hypothetical
        # (since even OK pieces don't lock out other finishes when we're testing "would rejection have helped").
        # This PO's share of hypothetical supply:
        total_demand_cid = demand_by_cid.get(cid, 0)
        if total_demand_cid > 0:
            hyp_share = min(total_required, hyp_alive_all_finishes * (total_required / total_demand_cid))
        else:
            hyp_share = total_required
        if hyp_share < total_required:
            continue  # Not-enough-forged case — belongs elsewhere.

        # Component life at hardware stages (before finish is assigned)
        life_hw = [
            {"stage": "forging_check", "label": STAGE_LABELS.get("forging_check", "Forging"),
             "ok": int(forge_ok_c), "ng": int(forge_ng)},
            {"stage": "machining_check", "label": STAGE_LABELS.get("machining_check", "Machining"),
             "ok": int(hw_ok.get((cid, "machining_check"), 0)), "ng": int(mach_ng)},
            {"stage": "polishing_check", "label": STAGE_LABELS.get("polishing_check", "Polishing"),
             "ok": int(hw_ok.get((cid, "polishing_check"), 0)), "ng": int(pol_ng)},
        ]

        # Finishing totals (across all finishes for this component)
        fin_ok_total_c = int(sum(v for (c, _f), v in fin_ok.items() if c == cid))
        fin_ng_total_c = int(fin_ng_total)

        # Stages where rejections happened, in order
        rejected_stages = []
        if int(forge_ng) > 0:
            rejected_stages.append({"stage": "forging_check", "label": STAGE_LABELS.get("forging_check", "Forging"), "ng": int(forge_ng)})
        if int(mach_ng) > 0:
            rejected_stages.append({"stage": "machining_check", "label": STAGE_LABELS.get("machining_check", "Machining"), "ng": int(mach_ng)})
        if int(pol_ng) > 0:
            rejected_stages.append({"stage": "polishing_check", "label": STAGE_LABELS.get("polishing_check", "Polishing"), "ng": int(pol_ng)})
        if fin_ng_total_c > 0:
            rejected_stages.append({"stage": "finishing_check", "label": STAGE_LABELS.get("finishing_check", "Finishing"), "ng": fin_ng_total_c})

        po = po_by_id.get(po_id, {})
        comp = comp_by_id.get(cid, {})
        alerts.append({
            "po_id": po_id,
            "po_number": po.get("po_number", ""),
            "client_code": po.get("client_code", ""),
            "client_name": client_name_by_code.get(po.get("client_code", ""), po.get("client_name", "")),
            "delivery_date": po.get("delivery_date"),
            "component_id": cid,
            "component_code": comp.get("code", ""),
            "component_name": comp.get("name", ""),
            "required_pieces": int(total_required),
            "max_achievable_pieces": total_max,
            "shortfall_pieces": total_short,
            "total_rejected_pieces": total_rejections,
            "forge_ok": int(forge_ok_c),
            "machining_ok": int(hw_ok.get((cid, "machining_check"), 0)),
            "polishing_ok": int(hw_ok.get((cid, "polishing_check"), 0)),
            "finishing_ok": fin_ok_total_c,
            "finishing_ng": fin_ng_total_c,
            "rejected_stages": rejected_stages,
            "life_hw_stages": life_hw,
            "finish_breakdown": finish_breakdown,
            "affected_skus": all_skus,
        })

    alerts.sort(key=lambda a: (-a["shortfall_pieces"], a["po_number"], a["component_code"]))
    return {"alerts": alerts}


# ============================================================
# META
# ============================================================
@api.get("/")
async def root():
    return {"message": "ProdFlow API", "stages": [{"key": s, "label": STAGE_LABELS[s]} for s in PRODUCTION_STAGES]}


@api.get("/stages")
async def get_stages(_user=Depends(auth_dependency)):
    return [{"key": s, "label": STAGE_LABELS[s]} for s in PRODUCTION_STAGES]


# Mount router and middleware
app.include_router(api)

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=os.environ.get("CORS_ORIGINS", "*").split(","),
    allow_methods=["*"],
    allow_headers=["*"],
)
