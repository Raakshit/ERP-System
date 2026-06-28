"""Pydantic models and MongoDB helpers."""
from datetime import datetime, timezone
from typing import Annotated, Any, List, Optional
from pydantic import BaseModel, BeforeValidator, ConfigDict, Field
from bson import ObjectId
import uuid


def _to_str(v: Any) -> str:
    if isinstance(v, ObjectId):
        return str(v)
    return str(v) if v is not None else v


PyObjectId = Annotated[str, BeforeValidator(_to_str)]


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def new_id() -> str:
    return str(uuid.uuid4())


# ---------------- USER ----------------
class UserBase(BaseModel):
    email: str
    name: str
    role: str  # admin | supervisor | manager | checker


class UserCreate(UserBase):
    password: str


class UserPublic(UserBase):
    model_config = ConfigDict(extra="ignore")
    id: str
    created_at: str


COMPONENT_CATEGORIES = ["Hardware", "Assembly", "Fasteners", "Packaging", "Tools & Consumables"]


# ---------------- COMPONENT ----------------
class ComponentBase(BaseModel):
    code: str
    name: str
    description: Optional[str] = ""
    category: Optional[str] = "Hardware"        # Hardware | Assembly | Fasteners | Packaging
    subtype: Optional[str] = ""                 # e.g. "Washer", "Wood Screw", "HM Bag"
    # Common dimensional / weight fields (mainly Hardware but reusable)
    material: Optional[str] = ""
    weight_kg: Optional[float] = 0
    length_mm: Optional[float] = 0
    width_mm: Optional[float] = 0
    height_mm: Optional[float] = 0
    # Free-form subtype-specific fields (used for Assembly/Fasteners/Packaging)
    attributes: dict = Field(default_factory=dict)
    # ── MRP Phase 3 — Reorder policy (per-component, mainly non-HW) ──
    safety_stock: Optional[float] = 0          # minimum buffer to always keep on hand
    reorder_point: Optional[float] = 0         # when (on_hand + on_order) ≤ this → suggest reorder
    reorder_qty: Optional[float] = 0           # default lot size to order
    lead_time_days: Optional[int] = 0          # override; falls back to preferred supplier
    preferred_supplier_id: Optional[str] = ""  # default supplier for SPO pre-fill


class ComponentCreate(ComponentBase):
    pass


class Component(ComponentBase):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(default_factory=new_id)
    primary_photo: Optional[str] = None
    training_photos: List[str] = Field(default_factory=list)
    created_at: str = Field(default_factory=now_iso)


# ---------------- COMPONENT SUBTYPE (registry) ----------------
class ComponentSubtypeBase(BaseModel):
    category: str        # Assembly | Fasteners | Packaging (Hardware uses no subtype)
    name: str            # e.g. "Washer"
    fields: List[dict] = Field(default_factory=list)
    # fields[*] = {"key":"size","label":"Size","type":"text"|"number"}


class ComponentSubtypeCreate(ComponentSubtypeBase):
    pass


class ComponentSubtype(ComponentSubtypeBase):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(default_factory=new_id)
    created_at: str = Field(default_factory=now_iso)


# ---------------- PACKAGING (master) ----------------
class PackagingBase(BaseModel):
    code: str
    name: str
    type: Optional[str] = ""  # HM Bag | LD Polybag | Inner Box | Carton | Other
    size: Optional[str] = ""
    material: Optional[str] = ""
    weight_kg: Optional[float] = 0
    dimensions: Optional[str] = ""  # e.g. "10x15x5 cm"
    description: Optional[str] = ""


class PackagingCreate(PackagingBase):
    pass


class Packaging(PackagingBase):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(default_factory=new_id)
    created_at: str = Field(default_factory=now_iso)


# ---------------- SKU ----------------
class BOMItem(BaseModel):
    component_id: str
    component_code: str
    component_name: str
    qty_per_sku: float


class SKUBase(BaseModel):
    code: str
    name: str
    collection: Optional[str] = ""
    size: Optional[str] = ""
    finish: Optional[str] = ""
    production_category: Optional[str] = ""
    product_type: Optional[str] = ""
    units_per_carton: Optional[int] = 0  # alias: Carton Quantity
    # ─── Extended fields ───
    assigned_unique_code: Optional[str] = ""   # internal / customer-assigned unique reference
    factory_code: Optional[str] = ""           # factory part number (different from SKU code)
    net_weight_kg: Optional[float] = 0         # weight per single piece (kg)
    actual_ctc: Optional[str] = ""             # center-to-center, e.g. "96mm"
    threading: Optional[str] = ""              # thread spec, e.g. "M6 / M8 / BSP"
    product_unit: Optional[str] = "Piece"      # Piece | Pair | Set
    # ─── Primary packaging assignment (references Packaging Master by code) ───
    hm_bag_code: Optional[str] = ""
    ld_polybag_code: Optional[str] = ""
    bubble_bag_code: Optional[str] = ""
    inner_box_code: Optional[str] = ""
    inner_box_quantity: Optional[int] = 0      # pieces per inner box
    carton_code: Optional[str] = ""
    carton_net_weight_kg: Optional[float] = 0  # kg
    carton_gross_weight_kg: Optional[float] = 0  # kg


class SKUCreate(SKUBase):
    client_id: Optional[str] = None
    bom: List[BOMItem] = Field(default_factory=list)
    assembly_items: List[BOMItem] = Field(default_factory=list)
    fasteners_items: List[BOMItem] = Field(default_factory=list)
    packaging_items: List[BOMItem] = Field(default_factory=list)


class SKU(SKUBase):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(default_factory=new_id)
    client_id: Optional[str] = None
    client_code: Optional[str] = ""
    client_name: Optional[str] = ""
    bom: List[BOMItem] = Field(default_factory=list)
    assembly_items: List[BOMItem] = Field(default_factory=list)
    fasteners_items: List[BOMItem] = Field(default_factory=list)
    packaging_items: List[BOMItem] = Field(default_factory=list)
    created_at: str = Field(default_factory=now_iso)


# ---------------- BOM TEMPLATE ----------------
# A reusable set of BOM lines for ONE category (Hardware | Assembly | Fasteners | Packaging)
# that can be applied to many SKUs at once.
class BOMTemplateBase(BaseModel):
    name: str
    description: Optional[str] = ""
    category: str  # Hardware | Assembly | Fasteners | Packaging
    items: List[BOMItem] = Field(default_factory=list)


class BOMTemplateCreate(BOMTemplateBase):
    pass


class BOMTemplate(BOMTemplateBase):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(default_factory=new_id)
    created_at: str = Field(default_factory=now_iso)


class BOMTemplateApply(BaseModel):
    sku_ids: List[str]
    mode: str = "merge"  # merge | replace


# ---------------- PO ----------------
class POItem(BaseModel):
    sku_id: Optional[str] = None
    sku_code: str
    sku_name: str
    collection: Optional[str] = ""
    size: Optional[str] = ""
    finish: Optional[str] = ""
    qty: float


class PO(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(default_factory=new_id)
    po_number: str
    client_name: Optional[str] = ""
    items: List[POItem] = Field(default_factory=list)
    status: str = "open"  # open | in_progress | completed
    delivery_date: Optional[str] = None
    created_at: str = Field(default_factory=now_iso)


# ---------------- PRODUCTION ENTRY ----------------
PRODUCTION_STAGES = [
    "forging_check",
    "machining_check",
    "polishing_check",
    "finishing_check",
    "assembly",
    "final_checking",
    "packing",
]

STAGE_LABELS = {
    "forging_check": "Forging / Casting",
    "machining_check": "Machining",
    "polishing_check": "Polishing",
    "finishing_check": "Finishing",
    "assembly": "Assembly",
    "packing": "Packing",
    "final_checking": "Final Checking",
}


class ProductionEntryCreate(BaseModel):
    po_id: str
    sku_id: Optional[str] = None  # Optional for bulk hardware-stage entries (logged per component, not per SKU)
    component_id: Optional[str] = None  # Optional at SKU-level stages (assembly/final-checking/packing)
    stage: str
    qty_checked: float
    qty_accepted: float
    qty_rejected: float = 0
    qty_rework: float = 0
    qty_moved_forward: float
    finish: Optional[str] = None  # set at finishing_check onwards (Brushed Satin Brass, etc.)
    photo_path: Optional[str] = None
    ai_suggestion: Optional[str] = None
    ai_confidence: Optional[float] = None
    remarks: Optional[str] = ""


class ProductionEntry(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(default_factory=new_id)
    po_id: str
    po_number: str
    sku_id: Optional[str] = None
    sku_code: Optional[str] = None
    component_id: Optional[str] = None
    component_code: Optional[str] = None
    component_name: Optional[str] = None
    stage: str
    qty_checked: float
    qty_accepted: float
    qty_rejected: float
    qty_rework: float
    qty_moved_forward: float
    finish: Optional[str] = None
    photo_path: Optional[str] = None
    ai_suggestion: Optional[str] = None
    ai_confidence: Optional[float] = None
    remarks: Optional[str] = ""
    checker_id: str
    checker_name: str
    created_at: str = Field(default_factory=now_iso)
    voided_at: Optional[str] = None
    voided_by: Optional[str] = None
    voided_by_name: Optional[str] = None
    void_reason: Optional[str] = None
