// Shared frontend constants
export const COMPONENT_CATEGORIES = [
  "Hardware",
  "Assembly",
  "Fasteners",
  "Packaging",
  "Tools & Consumables",
];

// Categories that participate in BOMs (Hardware lives on SKU BOM,
// Assembly/Fasteners/Packaging in non-Hardware buckets). Tools & Consumables
// are floor consumables and are NEVER added to SKU BOMs.
export const BOM_CATEGORIES = [
  "Hardware",
  "Assembly",
  "Fasteners",
  "Packaging",
];

// Categories shown in Stores Issue / Suppliers / MRP planning (non-Hardware,
// reorderable items including Tools & Consumables).
export const NON_HARDWARE_CATEGORIES = [
  "Assembly",
  "Fasteners",
  "Packaging",
  "Tools & Consumables",
];
