"""Seed sample components, SKUs, and one demo PO for first-run demo."""
import logging
from datetime import datetime, timezone

from auth import hash_password
from models import now_iso

logger = logging.getLogger(__name__)


SAMPLE_COMPONENTS = [
    {"code": "CMP-BLT-M12", "name": "Steel Bolt M12", "category": "Fasteners",
     "description": "Stainless steel hex bolt, M12 thread, 50mm length"},
    {"code": "CMP-NUT-M12", "name": "Hex Nut M12", "category": "Fasteners",
     "description": "Stainless steel hex nut matching M12 bolt"},
    {"code": "CMP-WSR-12", "name": "Washer 12mm", "category": "Fasteners",
     "description": "Flat washer, 12mm inner diameter"},
    {"code": "CMP-KNB-AB", "name": "Antique Brass Knob", "category": "Hardware",
     "description": "Round brass knob, antique finish, 35mm diameter"},
    {"code": "CMP-PLT-DH", "name": "Door Handle Plate", "category": "Hardware",
     "description": "Rectangular door handle backplate, 150x40mm"},
    {"code": "CMP-ROD-08", "name": "Steel Rod 8mm", "category": "Raw Material",
     "description": "Cold drawn steel rod, 8mm diameter, 200mm length"},
    {"code": "CMP-SPR-S1", "name": "Compression Spring", "category": "Hardware",
     "description": "Small steel compression spring, 20mm length"},
    {"code": "CMP-LVR-CP", "name": "Cabinet Pull Lever", "category": "Hardware",
     "description": "Brass cabinet pull lever, 100mm length, antique finish"},
    {"code": "CMP-SCR-PH", "name": "Phillips Screw 4x20", "category": "Fasteners",
     "description": "Phillips head wood screw, 4x20mm, brass plated"},
    {"code": "CMP-FRG-BLK", "name": "Forging Blank", "category": "Raw Material",
     "description": "Raw brass forging blank for handles, ~250g"},
]


SAMPLE_SKUS = [
    {
        "code": "HER-DH-101", "name": "Heritage Door Handle", "collection": "Heritage",
        "size": '6"', "finish": "Antique Brass",
        "bom_codes": [
            ("CMP-PLT-DH", 1),
            ("CMP-LVR-CP", 2),
            ("CMP-BLT-M12", 4),
            ("CMP-NUT-M12", 4),
            ("CMP-WSR-12", 8),
            ("CMP-FRG-BLK", 1),
        ],
    },
    {
        "code": "HER-CP-204", "name": "Heritage Cabinet Pull", "collection": "Heritage",
        "size": '4"', "finish": "Antique Brass",
        "bom_codes": [
            ("CMP-LVR-CP", 1),
            ("CMP-SCR-PH", 2),
            ("CMP-KNB-AB", 1),
        ],
    },
    {
        "code": "MOD-KNB-301", "name": "Modern Round Knob", "collection": "Modern",
        "size": "35mm", "finish": "Polished Brass",
        "bom_codes": [
            ("CMP-KNB-AB", 1),
            ("CMP-ROD-08", 1),
            ("CMP-SPR-S1", 1),
            ("CMP-SCR-PH", 2),
        ],
    },
]


SAMPLE_PO = {
    "po_number": "PO-2025-DEMO",
    "client_code": "HHC",
    "client_name": "Heritage Hardware Co.",
    "delivery_date": "2025-04-30",
    "items": [
        {"sku_code": "HER-DH-101", "qty": 100},
        {"sku_code": "HER-CP-204", "qty": 200},
        {"sku_code": "MOD-KNB-301", "qty": 150},
    ],
}


SAMPLE_CLIENTS = [
    {"code": "HHC", "name": "Heritage Hardware Co.", "contact_person": "John Patel",
     "email": "orders@heritagehw.com", "phone": "+1 555 0142",
     "address": "120 Industrial Park, Newark NJ"},
    {"code": "MFL", "name": "Modern Fittings Ltd.", "contact_person": "Sara Khan",
     "email": "purchase@modernfittings.co", "phone": "+1 555 0177",
     "address": "Building C, Long Island NY"},
    {"code": "BRG", "name": "Brass Republic Global", "contact_person": "Ali Rahman",
     "email": "po@brassrepublic.com", "phone": "+91 22 5550 9988",
     "address": "Mumbai 400 023, India"},
]


async def seed_admin_user(db):
    """Create admin + a few demo users if they don't exist."""
    import os
    admin_email = os.environ.get("ADMIN_EMAIL", "admin@prodflow.com")
    admin_password = os.environ.get("ADMIN_PASSWORD", "admin123")

    users = [
        {"email": admin_email, "password": admin_password, "name": "Admin", "role": "admin"},
        {"email": "supervisor@prodflow.com", "password": "super123", "name": "Sam Supervisor", "role": "supervisor"},
        {"email": "checker@prodflow.com", "password": "check123", "name": "Carla Checker", "role": "checker"},
        {"email": "manager@prodflow.com", "password": "mgr123", "name": "Mike Manager", "role": "manager"},
    ]
    for u in users:
        existing = await db.users.find_one({"email": u["email"]})
        if not existing:
            from models import new_id
            await db.users.insert_one({
                "id": new_id(),
                "email": u["email"],
                "name": u["name"],
                "role": u["role"],
                "password_hash": hash_password(u["password"]),
                "created_at": now_iso(),
            })
            logger.info(f"Seeded user: {u['email']} ({u['role']})")


async def seed_demo_data(db):
    """Seed components, SKUs, and PO for first-run demo."""
    from models import new_id

    # components
    if await db.components.count_documents({}) == 0:
        for c in SAMPLE_COMPONENTS:
            await db.components.insert_one({
                "id": new_id(),
                "code": c["code"],
                "name": c["name"],
                "description": c["description"],
                "category": c["category"],
                "primary_photo": None,
                "training_photos": [],
                "created_at": now_iso(),
            })
        logger.info(f"Seeded {len(SAMPLE_COMPONENTS)} components")

    code_to_comp = {}
    async for c in db.components.find({}, {"_id": 0}):
        code_to_comp[c["code"]] = c

    # skus
    if await db.skus.count_documents({}) == 0:
        for s in SAMPLE_SKUS:
            bom = []
            for code, qty in s["bom_codes"]:
                comp = code_to_comp.get(code)
                if not comp:
                    continue
                bom.append({
                    "component_id": comp["id"],
                    "component_code": comp["code"],
                    "component_name": comp["name"],
                    "qty_per_sku": qty,
                })
            await db.skus.insert_one({
                "id": new_id(),
                "code": s["code"],
                "name": s["name"],
                "collection": s["collection"],
                "size": s["size"],
                "finish": s["finish"],
                "bom": bom,
                "created_at": now_iso(),
            })
        logger.info(f"Seeded {len(SAMPLE_SKUS)} SKUs")

    code_to_sku = {}
    async for s in db.skus.find({}, {"_id": 0}):
        code_to_sku[s["code"]] = s

    # clients
    if await db.clients.count_documents({}) == 0:
        for cl in SAMPLE_CLIENTS:
            await db.clients.insert_one({
                "id": new_id(),
                "code": cl["code"],
                "name": cl["name"],
                "contact_person": cl.get("contact_person", ""),
                "email": cl.get("email", ""),
                "phone": cl.get("phone", ""),
                "address": cl.get("address", ""),
                "notes": "",
                "created_at": now_iso(),
            })
        logger.info(f"Seeded {len(SAMPLE_CLIENTS)} clients")

    code_to_client = {}
    async for c in db.clients.find({}, {"_id": 0}):
        code_to_client[c["code"]] = c

    # demo PO
    if await db.pos.count_documents({}) == 0:
        items = []
        for it in SAMPLE_PO["items"]:
            sku = code_to_sku.get(it["sku_code"])
            if not sku:
                continue
            items.append({
                "sku_id": sku["id"],
                "sku_code": sku["code"],
                "sku_name": sku["name"],
                "collection": sku.get("collection", ""),
                "size": sku.get("size", ""),
                "finish": sku.get("finish", ""),
                "qty": it["qty"],
            })
        cl = code_to_client.get(SAMPLE_PO.get("client_code", ""))
        await db.pos.insert_one({
            "id": new_id(),
            "po_number": SAMPLE_PO["po_number"],
            "client_id": cl["id"] if cl else None,
            "client_code": SAMPLE_PO.get("client_code", ""),
            "client_name": SAMPLE_PO["client_name"],
            "items": items,
            "status": "open",
            "delivery_date": SAMPLE_PO["delivery_date"],
            "created_at": now_iso(),
        })
        logger.info("Seeded demo PO")
