# ProdFlow — Factory Production Tracking App

## Original Problem Statement
Build a full-stack production tracking app for a factory. After receiving a Purchase Order, the user uploads a production Excel sheet with SKU/product details and quantities. The app reads the Excel, breaks each SKU into required backend components via a master BOM/component database. At every production stage (forging, machining, polishing, finishing, assembly, packing), checkers (who do not know product/component codes) take a photo of the component. AI image recognition suggests the component with a confidence score. If confidence is low, top 3–5 candidates are shown. Checker confirms or changes, then enters quantities (OK, rejected, rework, moved forward). The app updates WIP automatically, moves accepted qty to next department, keeps rejected/rework separate, and records full audit trail. Admin manages SKU/Component/BOM master, PO master, user roles (admin/supervisor/manager/checker), training photos. Dashboards show PO-wise / SKU-wise / department-wise status, bottlenecks, daily output, checker performance, packing balance and PO completion %.

## Architecture & Stack
- Backend: FastAPI + MongoDB (motor) + JWT auth (bcrypt) + Emergent object storage + Gemini 3 Flash vision (gemini-3-flash-preview via emergentintegrations)
- Frontend: React 19 + Tailwind + shadcn/ui + recharts + react-router 7 + sonner
- Auth: HttpOnly JWT cookie + Bearer fallback; role-based access (admin/supervisor/manager/checker)
- File Storage: Emergent object storage for component training photos & captured scanner images

## User Personas
- Admin: full CRUD on all masters + user management
- Supervisor: PO upload, master data CRUD, all check entries
- Manager: read-only dashboards & reports
- Checker (factory floor): mobile scanner only, photo + qty entry

## Core Requirements (Static)
- 6 production stages: forging_check → machining_check → polishing_check → finishing_check → final_check (assembly) → packing
- AI recognition with top 5 matches + confidence; manual override
- WIP auto-tracking from production entries
- Excel upload format: PO Number | Collection Name | Product Code | Product Name | Size | Finish | PO Qty

## What's Been Implemented (2026-02-26 — v1 MVP)
- JWT auth + 4 seeded users (admin/supervisor/checker/manager)
- 10 sample components, 3 SKUs with BOM, 1 demo PO seeded on startup
- Backend endpoints: /api/auth/{login,logout,me}, /api/users, /api/components (CRUD + photo upload), /api/skus (CRUD with BOM), /api/pos (list + Excel upload + sample template + detail status), /api/recognize (Gemini vision), /api/production-entries (CRUD with auto checker info), /api/dashboard/overview, /api/files/{path}
- Frontend pages: Login (with demo accounts), Dashboard (KPIs + Stage Throughput chart + bottleneck + 7-day trend + checker stats), POs (list + Excel upload modal + sample template download), PODetail (completion %, per-component per-stage matrix, audit trail), SKUs (CRUD + BOM editor), Components (gallery + training photo upload), Users (admin), Scanner (mobile dark mode: setup → capture → AI identify → confirm → qty pad → submit)
- Role-aware routing: checker lands on /scanner, others on Dashboard
- Sample Excel template downloadable from POs page

## v2 Updates (2026-06-26)
- Master Data layout with collapsible sidebar groups
- Clients master, Finish master full CRUD
- SKU Master: search, sort, bulk delete, Excel template + bulk MERGE upload (preserves existing BOM lines)
- Removed 1000-doc limit on master list endpoints
- Added `production_category` and `product_type` fields to SKU
- Reordered SKU table columns (Prod. Category 2nd, Product Type 3rd)
- **NEW Packaging Master** page with extra fields (type, size, material, weight, dimensions) + CRUD + Excel template/upload
- **SKU split into 3 sections**: Hardware BOM, Assembly Items (links Components), Packaging Items (links Packaging Master)
- **Units per Carton** field on SKU
- SKU Excel template is now multi-sheet (SKU Master + Assembly Items + Packaging Items + Instructions). Bulk upload merges each section independently.
- SKU list shows new columns: Pcs/Carton, Items (H·A·P) breakdown
- Sidebar: new "Packaging" nav under Master Data
- Legacy SKU normalization: list_skus always returns units_per_carton/assembly_items/packaging_items defaults

## v3 Updates (2026-06-26)
- **Component Master Excel restructured into 4 tabs**: Hardware / Assembly / Fasteners / Packaging. Each row's category is derived from sheet name; subtype is required for the last 3 categories. Extra (non-core) columns are stored as free-form `attributes` on the component. Merge upload preserves blanks. `/api/components/sample-template` and `/api/components/upload` updated to handle: subtype, material, weight_kg, length/width/height_mm, attributes.
- **SKU edit form cleaned up**: hid 9 orphaned fields (Threading, HM Bag Code, LD Polybag Code, Bubble Bag Code, Inner Box Code, Inner Box Quantity, Carton Code, Units per Carton, Carton Net Weight). They are now driven exclusively via the SKU Excel BOM tabs. Carton Gross Weight is still auto-computed server-side.
- **SKU form now matches the SKU Master Excel Attributes template** — fields: Code, Name, Client, Assigned Unique Code, Factory Code, Production Category, Product Type, Product Unit, Collection, Size, Finish, Net Weight (kg), Actual CTC. Removed all 4 BOM ItemsSections from the form — BOM lines are now exclusively driven by the Excel BOM tabs (pass-through preserved on edit).
- **SKU list table mirrors the SKU Attributes template** — columns: Client (first) · SKU Code · SKU Name · Unique Code · Factory Code · Prod. Category · Product Type · Unit · Collection · Size · Finish · Net Wt (kg) · CTC + Actions.
- **Client field on SKU**: `SKUCreate.client_id` accepted by `/api/skus` POST + PUT; backend resolves it into `client_code` / `client_name` automatically.
- **Component "New / Edit" form matches the Component Excel template** — Code · Name · Description · Material · Weight (kg) · Length / Width / Height (mm) are now shown for ALL categories (Hardware, Assembly, Fasteners, Packaging). Subtype-specific extra attributes are still rendered below the standard fields for non-Hardware categories.
- **36 default Component subtypes** auto-seeded on startup with comprehensive, domain-relevant attribute schemas (no duplicates of the standard form fields):
  - **Assembly (10)**: Washer · Spring · Circlip · Grub Screw · Brass Pin · Dowel Pin · O-Ring · Bush · Magnet · Bearing
  - **Fasteners (13)**: Wood Screw · Machine Screw · Self-Tapping Screw · Hex Bolt · Allen Bolt · Carriage Bolt · Anchor Bolt · Hex Nut · Lock Nut · Rivet · Threaded Insert · (legacy Bolt/Nut preserved)
  - **Packaging (13)**: HM Bag · LD Polybag · Bubble Bag · Bubble Wrap · Dibbi · Inner Box · Carton · Tape · Label · Foam Insert · Strapping · Shrink Wrap · Silica Gel
  - Idempotent seed: inserts new ones, upgrades only those that have never been user-customised, and strips any field key colliding with the standard form fields (`material`, `weight_kg`, `length_mm`, `width_mm`, `height_mm`).
- **BOM Templates (new master page)**: create reusable, single-category BOM templates (Hardware / Assembly / Fasteners / Packaging) with component lines + per-SKU quantities. Apply one template to many SKUs in one action — choose **Merge** (additive, overwrites qty for matching component_id) or **Replace** (wipes the SKU's bucket and sets template lines). Apply dialog includes a multi-SKU picker with search + Client filter + "Select all visible". Carton gross weight auto-recomputes on each affected SKU.
  - Backend: `bom_templates` collection · `BOMTemplate` model · CRUD + `POST /api/bom-templates/{id}/apply`.
  - Sidebar: new "BOM Templates" nav under Master Data.
- **Subtype filter chips on Component Master**: when a specific category is selected (e.g. Packaging), a second filter row appears showing every subtype as a chip (Dibbi · Carton · HM Bag · LD Polybag · …) with live counts. Includes a "No subtype" chip when applicable. Subtypes are pulled from the canonical master list and any extras seen on existing items. Each component card now also shows a subtype badge beside the category.

## Backlog (P1/P2)
- P1: AI Image Recognition Checker flow (Gemini 3 Flash vision + Emergent Object Storage) — checkers upload mobile photos, AI suggests component with confidence (CORE REQUIREMENT still unbuilt)
- P1: Per-row Excel upload validation errors surfaced to UI; JWT verification on /api/files query-param auth
- P1: Component-wise WIP rollup endpoint (currently derived in PO status)
- P1: PDF/CSV export of PO status & daily report
- P2: Split server.py into routers (auth, components, skus, pos, recognize, entries, dashboard, files)
- P2: Split Scanner.jsx into step components
- P2: MongoDB aggregation for dashboard (instead of in-memory)
- P2: Email/Slack alerts on bottleneck or rejection spike
- P2: Multi-photo training UI for components with thumbnail gallery
- P2: Audit-trail filter by date/checker/stage on Dashboard
- P2: Restore Packing Items WIP view + Audit Trail on PO Detail (currently hidden)
- P2: Add merge-mode logic to Component Master Excel upload
- P2: Replace confirm() with shadcn AlertDialog across master pages
- P2: Add aria-describedby/DialogDescription to all dialogs for a11y

## v4 Updates (2026-06-27) — WIP Forging & Machining (bulk-component model)
- **Production-entry data model relaxed**: `sku_id` is now `Optional` on `ProductionEntryCreate` / `ProductionEntry`. Hardware-stage entries are logged at the **component level** (bulk, not per-SKU split). Assembly/Final-Checking/Packing entries can still carry a `sku_id` for traceability.
- **New endpoint `GET /api/wip/hardware-summary?po_id=…`** — returns one row per unique Hardware component in a PO with cumulative qty at each production stage + per-SKU breakup (for traceability). Replaces the old per-SKU breakdown for hardware stages.
- **New endpoint `GET /api/wip/store/{stage}`** — returns the component-level WIP store *feeding* a hardware stage, computed as `sum(OK at prev_stage across all POs) − sum(OK at this_stage across all POs)`. Drives the "Machining Store / Polishing Store / Finishing Store" buffers — these balances are NOT tied to any specific PO and can be drawn against future POs.
- **PO status endpoint `GET /api/pos/{po_id}/status` updated**: Hardware bucket now emits **one row per component** (not per SKU) — `sku_code="*"`, `sku_name="(bulk)"` — and includes a `sku_breakup[]` field for drill-down. Non-Hardware buckets remain per-SKU requirement-only rows.
- **`WIPForging` page (new, replaces placeholder)** — 3-step flow: Client → PO → Hardware-component bulk table. Operator enters OK qty + Reject qty per component; OK flows to Machining. Each row has an expand chevron showing the SKU-breakup for that component.
- **`WIPMachining` page (new, replaces placeholder)** — same flow but column set is component / PO Required / **Machining Store** (forged − machined) / Machined (this PO) / Rejected / Sent to Polishing / inputs. Submit is blocked when OK qty > store balance; over-production relative to PO is allowed (surplus auto-rolls into the Polishing store).
- **Architecture note**: This implements the user's "store between stages" model: e.g., Forge 2000 → Machine 1500 → leaves 500 in Machining Store, no longer tied to the originating PO. Verified via curl test on the seeded PO 6092166 / ARK032-BASE.

## Next Tasks
- Replicate the same bulk + store-balance flow for Polishing, Finishing (HARDWARE_FLOW already wired on backend; just need 2 new frontend pages mirroring Machining)
- Assembly / Final-Checking / Packing pages — switch to per-SKU bulk entry (different model from hardware stages)
- AI Image Recognition Checker flow (Gemini 3 Flash vision)

## v5 Updates (2026-06-27) — Audit-friendly entry corrections
- **Soft-void model on `production_entries`**: added `voided_at`, `voided_by`, `voided_by_name`, `void_reason` fields to `ProductionEntry`. New entries default all four to None.
- **New endpoint `POST /api/production-entries/{id}/void`** (supervisor/admin only) — body `{reason: required}` — stamps the void fields. Re-voiding is rejected.
- **All store-math + summary + report queries now filter `voided_at: None`** (MongoDB matches both null and missing). Affected endpoints: `/wip/store/{stage}`, `/wip/hardware-summary`, `/wip/finishing-summary`, `/wip/assembly-summary`, `/wip/final-checking-summary`, `/wip/packing-summary`, `/wip/component-life`, `/wip/client-component-inventory`, `/wip/report`, and `/pos/{id}/status`. Voided entries are excluded from totals but remain queryable via `/api/production-entries`.
- **New shared component `RecentEntriesDrawer.jsx`** — collapsible "Recent Entries · Last 30" panel at the bottom of every WIP page (Forging → Packing). Lists newest entries with timestamp, checker, component/SKU, finish, OK, NG. Supervisors/admins see a per-row "Void" button that opens a confirm dialog with a **mandatory reason** field. Voided rows render greyed-out + strikethrough with the void reason and who voided it, keeping the audit trail visible in-place.
- **E2E verified via curl**: create 500 OK forging → upstream pool goes 2000→2500 → void with reason → pool returns to 2000 → entry still appears in list marked voided. Empty reason and double-void both rejected.

## v6 Updates (2026-06-27) — MRP Phase 2 (Suppliers & Purchase Requisitions)
- **New `suppliers` collection + CRUD**: `/api/suppliers` (GET/POST/PUT/DELETE). Fields: code, name, contact_person, email, phone, address, gst_number, lead_time_days, payment_terms, components_supplied[] (list of component_id), notes. Suppliers are GLOBAL (not per-client). Delete is blocked when supplier has any PR. Roles: admin/supervisor create+edit; only admin delete.
- **New `purchase_requisitions` collection + lifecycle**: `/api/purchase-requisitions` GET/POST/PUT, plus `/send`, `/receive`, `/close`, DELETE.
  - Statuses: `draft → sent → partial → received | closed`.
  - Auto PR number: `PR-YYYY-####` via atomic per-year counter in `counters` collection.
  - Multi-line: one PR can carry many components from one supplier; each line has component_id/code/name, category, subtype, scope, store, qty, rate, amount, received_qty, notes.
  - Subtotal auto-computed on create/update.
  - Partial receipts supported: `POST /receive` body `{lines:[{line_id, qty_received, store?, client_code?}], invoice_no?}` adds to each line's `received_qty` and auto-creates one `inventory_adjustments` doc per receipt line (type=`receipt`, client_code defaults to `GLOBAL`, store defaults to `main`). Receipt that exceeds remaining qty → 400. Status transitions partial → received automatically when all lines fully received.
  - Edit (PUT) only allowed on `draft`. Delete only allowed on `draft`. Close blocked on `draft` (delete instead).
- **Frontend pages**:
  - `/mrp/suppliers` (Suppliers.jsx): list + new/edit dialog with component multi-select picker (search, chips, all non-Hardware components).
  - `/mrp/purchase-requisitions` (PurchaseRequisitions.jsx): list with status filter chips (counts), search, per-row Send/Receive/Close/Delete buttons, expandable details. Receive dialog supports partial qty per line + invoice no.
  - New shared `CreatePRDialog.jsx`: used by "New PR" button on PR page AND by MRP Shortages "Create PR" multi-select. Supports prefill from shortages selection.
  - MRP Shortages dashboard: added row checkboxes + "Select All visible" + blue selection bar with "Create PR" button that opens CreatePRDialog with shortage-derived prefill (qty = ceil(shortage)).
- **Sidebar**: two new entries under "MRP · Planning": Suppliers, Purchase Requisitions.
- **Backend regression**: pytest /app/backend/tests/test_suppliers_and_prs.py — **17/17 passing** (CRUD, role-gating, partial/full receipt, inventory_adjustments creation, edit-after-send blocked, close-draft blocked, supplier-delete-with-PR blocked).
- **E2E browser verified**: admin selects 11 components on shortages dashboard → Create PR → picks supplier → Save → toast "PR PR-2026-0015 created" → PR list shows new draft with 11 lines.

## Next Tasks
- P0: AI Image Recognition Checker flow (Gemini 3 Flash vision via integration_playbook_expert_v2).
- P1: MRP Phase 3 — Forecasting & Reorder Logic (Min/Max/Safety stock, days of inventory remaining).
- P1: MRP Phase 4 — Alerts & Live Inventory Dashboard (Below min stock alerts, raw material valuation, turnover).
- P2: MRP Phase 5 — Batch/Lot Traceability.
- P2: Restore Packing Items WIP view + PO Audit Trail.
- P2: Shipping forecast panel on PO Detail (carton weights).
- P2: Subtype reordering (drag-drop) in Component Master.
- P2: Refactor `server.py` into routers/skus.py, /inventory.py, /wip.py, /mrp.py (now ~4400 lines).

## v6.1 Updates (2026-06-27) — PR Printable / PDF View
- **New endpoint `GET /api/purchase-requisitions/{id}/print?gst_pct=18`** — returns a vendor-friendly HTML doc with: header (PR#, status, issued/expected dates, Save-as-PDF button), Buyer/Supplier address blocks (buyer info from env: `BUYER_NAME` / `BUYER_ADDRESS` / `BUYER_GST` / `BUYER_EMAIL` / `BUYER_PHONE`; supplier from `suppliers` doc), Line Items table (#, component code/name/cat·subtype, qty, rate, amount, notes), totals block (Subtotal, GST, Grand Total), Notes box, dual signature lines (Prepared by · Supplier Acknowledgement), and footer (payment terms · lead time · UTC stamp). No auth required (matches `/api/wip/report` pattern). Print-CSS hides the "Save as PDF" button.
- **PR list "Printer" action** (`pr-print-{PR#}`) on every PR — fetches the HTML via `fetch` with Bearer token, opens as a blob URL in a new tab so the user can use the browser's "Save as PDF" or print/email directly.

## v6.2 Updates (2026-06-27) — Company Settings (PR letterhead)
- **New `settings` collection** (single doc `id="company"`) + endpoints:
  - `GET /api/settings/company` — returns current company info; falls back to env (`BUYER_NAME`/`BUYER_ADDRESS`/`BUYER_GST`/`BUYER_EMAIL`/`BUYER_PHONE`) if unset.
  - `PUT /api/settings/company` (admin only) — updates company_name, address, gst_number, email, phone, website, terms_and_conditions, default_gst_pct, (logo_path retained).
  - `POST /api/settings/company/logo` (admin only) — multipart file upload (PNG/JPG/WEBP/SVG) → Emergent object storage → updates settings.logo_path.
- **Print template (`/api/purchase-requisitions/{id}/print`) now pulls from settings**:
  - Buyer block shows configured company name, address, GSTIN, email, phone, website.
  - Logo embedded as **inline base64 data URL** (works inside blob-URL print tab — no auth race).
  - `default_gst_pct` from settings auto-applied unless `?gst_pct=` overrides.
  - New **Terms & Conditions** block appears between Notes and Signature lines when configured.
- **New `/settings` admin page** (Settings.jsx):
  - Identity card: Company Name, Address, GSTIN, Default GST %, Email, Phone, Website.
  - Logo card with preview pane + Upload/Replace/Remove controls.
  - Terms & Conditions multi-line editor.
  - Read-only banner for non-admin roles.
- **Sidebar**: added "Company Settings" under Admin (admin-only).

## v7 Updates (2026-06-27) — MRP Phase 3 (Forecasting & Reorder Planning)
- **New reorder-policy fields on `Component`**: `safety_stock`, `reorder_point`, `reorder_qty`, `lead_time_days`, `preferred_supplier_id`. Persisted via existing create/update + new lightweight `PATCH /api/components/{id}/reorder-policy` endpoint (admin/supervisor) for inline edits.
- **New endpoint `GET /api/mrp/reorder-planning?lookback_days=30`** — for every non-Hardware component computes:
  - `avg_daily_use` (from production_entries in window, voided excluded)
  - `on_hand` (GLOBAL opening + adjustments − all-time consumption)
  - `on_order` (Σ remaining qty across `sent` + `partial` SPO lines, plus a per-component breakup of which SPOs)
  - `days_cover` = on_hand ÷ avg_daily_use
  - `stockout_date` (today + days_cover, capped at 365)
  - `effective_lead_time_days` = component override OR preferred-supplier lead time
  - `needs_reorder` = (on_hand + on_order) ≤ reorder_point (only when ROP > 0)
  - `recommended_qty` = max(reorder_qty, ceil(avg_daily × lead) + safety − on_hand − on_order) — Phase 3 default formula
  - Rows sorted: needs-reorder first, then ascending days_cover.
- **New `/mrp/reorder-planning` page** (ReorderPlanning.jsx):
  - 4 KPIs (Tracked · Need Reorder · Missing Policy · Total Recommended Qty)
  - Need-Reorder / All toggle · Category chips · Search
  - Lookback selector (7/14/30/60/90/180 d)
  - Per-row days-cover color-coding (red if < lead time, amber if < 2× lead time, green otherwise)
  - Expandable per-row drilldown: Consumption (used, avg/day, days cover, stock-out date), Policy (safety, ROP, lot, lead, preferred supplier), Open SPOs list
  - 1-click "Create SPO" button per row → opens existing CreatePRDialog pre-filled with recommended qty + preferred supplier
  - Inline Policy editor dialog (safety, ROP, lot qty, lead-time override, preferred supplier dropdown)
- **CreatePRDialog**: now accepts `prefillSupplierId` prop for pre-selecting supplier from a context (Phase 3 reorder action).
- **Sidebar**: new "Reorder Planning" entry under MRP · Planning.
- **Verified E2E via screenshot**: configured CTN 101 with ROP=500, Safety=100, Lot=1000, Lead=7d → row appeared at top, flagged red, with 1,000 recommended qty.

## v8 Updates (2026-06-27) — Stores Issue Register (Daily Operations)
- **Extended `inventory_adjustments`** with new type `"issue"` + fields: `issued_to`, `purpose`, `sku_code`, `notes`. Manual issues are stored as **negative qty** so all existing on-hand math (Global Inventory, MRP Shortages, Reorder Planning) automatically reflects drained stock.
- **New `POST /api/inventory/issue`** (admin/supervisor) — body `{component_id, qty (positive), issued_to, purpose, sku_code?, notes?, effective_date?}`. Purpose enum: Production · Sample · Rework · Damage · Other. Persists with descriptive reason, audit fields, and a negative-qty adjustment row.
- **New `GET /api/inventory/issue-register?start=&end=&include_production=&component_id=&issued_to=`** — combined register that merges:
  - **Manual issues** (`type=issue`) — exact handover records
  - **Production-driven consumption** — derived from Assembly + Packing entries (voided excluded) × BOM qty_per_sku
  - Returns ordered rows + totals (rows / qty / manual / production split) + top components rollup + by-person/dept rollup.
- **New `GET /api/inventory/issue-register/print`** — vendor/stores-friendly printable HTML (Save as PDF) with company letterhead from settings, detail log, type badges (Manual / Prod), totals KPIs, top-20 components rollup, and signature lines (Stores · Floor In-charge).
- **New `/stores/issue` page** (StoresIssue.jsx, in Production WIP sidebar):
  - Top: 1-row "Record new issue" form (Component picker with search dialog, qty, issued_to, purpose dropdown, date, optional SKU, notes, Issue button)
  - Middle: window filter (start/end date) + Include-production toggle + filter-by-person
  - 4 KPIs (Total Issues, Total Pieces, Manual, Production-driven)
  - Combined detail log with type badges (Manual blue / Prod green), negative qty in red, full audit columns
  - Two side-by-side rollups: Top Components Issued + By Person/Dept
  - "Print / PDF" button → register HTML in new tab
- **Verified E2E**: created an issue (Carton 101 × 25 to Assembly Line 1 for ARK032-BASE) → toast → row visible in register with negative qty + rollups updated.

## v9 Updates (2026-06-28) — GRN Layer on Supplier Purchase Orders
- **New `grns` collection** with auto-numbered `GRN-YYYY-####` (atomic counter `grn_seq_{year}`).
- **New shared helper `_build_grn()`**: validates against parent SPOs, mutates SPO line received_qty, generates inventory_adjustments stamped with `grn_id` + `grn_number`, auto-flips SPO status sent→partial→received.
- **Endpoints**:
  - `POST /api/grns` — multi-SPO GRN entry (all SPOs must share supplier). Body: `{challan_no, invoice_no, received_date, notes, lines:[{pr_id, line_id, qty_received}]}`. Returns full GRN doc with line breakdown.
  - `GET /api/grns?supplier_id=&pr_id=&start=&end=` — list with filters
  - `GET /api/grns/{id}` — single GRN
  - `GET /api/grns/{id}/print` — vendor-style printable HTML (uses company settings for letterhead)
  - `GET /api/purchase-requisitions/{id}/grns` — all GRNs against an SPO
  - `POST /api/purchase-requisitions/{id}/receive` — legacy single-SPO receive, now creates a GRN internally + supports new `challan_no` field
- **Frontend `/mrp/purchase-requisitions` redesign**:
  - New top-level **"New GRN"** button (emerald) — opens `NewGRNDialog` (multi-SPO). Pick supplier → sees all OPEN SPOs (sent+partial) with all unfulfilled lines → enter qty on any/all → submit creates one GRN.
  - New **"Recent GRNs"** toggle button on top — opens an inline panel showing last 50 GRNs across all SPOs with Supplier · SPO(s) · Challan · Invoice · Lines · Qty · Print.
  - **Each SPO row's expanded view now has a Receipts · GRNs sub-table** — lists every challan for that SPO with date/challan#/invoice/lines/qty/received-by + Print link per GRN.
  - **Per-SPO Receive dialog** updated with new **Challan / DC No.** field alongside existing Invoice No.
  - Each GRN printable via `printGrn()` helper opening base64-safe HTML in a new tab.
- **Verified E2E via screenshots + curl**: SPO-2026-0001 (300 + 200 ordered) → SPO sent → GRN-2026-0001 (150+100 with CHN-101) → SPO becomes PARTIAL (250/500) → GRN-2026-0002 (100+50 with CHN-102) → both GRNs visible in row's GRN sub-table AND in Recent GRNs panel.

## v10 Updates (2026-06-28) — Default Supplier on Component Master + SPO Auto-Select
- **Component Master UI** (`/components`): New "Default Supplier" dropdown in the Create/Edit Component dialog (Step 3 of the wizard). Binds to existing `preferred_supplier_id` field on the component model. Loads suppliers in parallel with components & subtypes.
- **CreatePRDialog** (used by both Shortages & Reorder Planning):
  - When all selected lines share the same `preferred_supplier_id`, that supplier is auto-selected in the dialog dropdown the moment components finish loading.
  - A green `★ Default` badge appears next to the supplier field (data-testid `create-pr-supplier-auto-badge`) with a border highlight, and the field label changes to "Supplier (default — change to override)" so the user knows it can still be changed.
  - Manually changing the dropdown clears the badge.
  - Works for: (a) Reorder Planning single-row Create SPO (existing `prefillSupplierId` path), (b) Reorder Planning bulk Create SPO, (c) Shortages bulk Create SPO (new auto-detect useEffect).
- **Backend** untouched — `preferred_supplier_id` was already supported in `ComponentCreate` model (Phase 3).
- **Verified E2E**: testing agent confirmed pytest 2/2 PASS for component CRUD round-trip + frontend flows for Component Master Create/Edit and Reorder Planning SPO auto-select with badge.

## v11 Updates (2026-06-28) — Supplier Master Components-Supplied Filters
- **Supplier Edit/Create dialog** (`/mrp/suppliers` → edit pencil): the "Components Supplied" picker now has filter chips:
  - **Category** row: `All · Assembly · Fasteners · Packaging` with live counts.
  - **Subtype** row appears below when a specific category is selected — populated from actual subtypes present in that category (e.g., "Brass Pin", "Grub Screw") + a `(no subtype)` bucket if any exist.
  - All filters compose with the existing text search; selected-component chips above the list remain unaffected.
- Pure UI change, zero backend impact. data-testids: `supplier-cat-filter-{cat}`, `supplier-sub-filter-{sub}`.
- Smoke-tested via screenshot: chips render, counts correct (All 38 / Assembly 3 / Fasteners 15 / Packaging 20), subtype chips appear conditionally.

## v12 Updates (2026-06-28) — Bulk Create SPO from Shortages (Multi-Supplier Segregation)
- **Backend**: `/api/mrp/shortages` now enriches every row with `preferred_supplier_id`, `preferred_supplier_code`, `preferred_supplier_name` via suppliers lookup map (server.py ~L4935).
- **New component**: `/app/frontend/src/components/BulkCreateSPODialog.jsx` — when multiple shortage rows are selected and the user clicks "Create SPO", lines are auto-segregated by each component's default supplier and shown as **one card per supplier** with:
  - Pre-selected supplier dropdown with `★ Default applied` green badge.
  - Per-group override (changing the supplier removes the badge).
  - Per-group expected date, notes, line table with editable qty + rate.
  - An amber **Unassigned** group for components without a default supplier — user must pick one or uncheck the group to skip.
  - "Create N SPOs" button creates one SPO per included group in a single click (sequential POST loop, error-tolerant per group).
- **MRPShortages.jsx**: "Create SPO" button (data-testid `mrp-create-pr-btn`) now opens `BulkCreateSPODialog` instead of the single `CreatePRDialog`. The legacy CreatePRDialog remains wired in PurchaseRequisitions (manual New SPO) and Reorder Planning.
- **Verified E2E** by testing agent iteration 6: pytest 3/3 PASS · Playwright 6/6 features (multi-supplier groups, override, badge toggling, unassigned skip, bulk POST → 2 SPOs created in one click) PASS.

## v13 Updates (2026-06-28) — Bi-Directional Supplier ↔ Component Default Sync
- **Root cause fix**: Previously `supplier.components_supplied[]` (set via Supplier Master) and `component.preferred_supplier_id` (set via Component Master) were two independent fields, causing components assigned via the Supplier picker to still appear "Unassigned" in the bulk SPO dialog.
- **Backend now keeps them in sync**:
  - `POST /api/suppliers` — every component in `components_supplied` gets `preferred_supplier_id = new supplier`.
  - `PUT /api/suppliers/{id}` — diff old vs new lists: **added** components get the new default (overwrites previous), **removed** components have their default cleared only if it currently points at this supplier (won't stomp on another supplier's assignment).
  - `DELETE /api/suppliers/{id}` — clears `preferred_supplier_id` on every component that pointed at it.
  - `POST /api/components`, `PUT /api/components/{id}`, `PATCH /api/components/{id}/reorder-policy` — when a component's `preferred_supplier_id` changes, the **old** supplier's `components_supplied` has it removed via `$pull`, and the **new** supplier has it added via `$addToSet` (idempotent). Helper `_sync_component_to_supplier()`.
- **One-time backfill** ran against existing data: 33 components had their `preferred_supplier_id` set from the user's existing supplier assignments (KH-001 / KH-002 / KH-003).
- **Verified via curl**: assigning a component to Dyker (KH-001) auto-shrinks Ganesh (KH-002) by 1 and grows Dyker by 1; restoring reverses it cleanly.
- **Bulk SPO dialog now segregates correctly**: 11 shortage lines → 3 supplier groups (Dyker / Ganesh / Anant) with green `★ Default applied` badges on each.

## v14 Updates (2026-06-28) — Bulk SPO Dialog Rolled Out to Reorder Planning + UX Polish
- **Reorder Planning bulk path** now uses the same `BulkCreateSPODialog` as Shortages. Selecting multiple reorder rows and clicking "Create SPO" auto-groups them by `preferred_supplier_id` and creates one SPO per supplier in a single click. Single-row "Create SPO" actions still use the original `CreatePRDialog` (lighter, no override needed).
- **Override UX polish** in `BulkCreateSPODialog`:
  - Group header now shows the **currently chosen** supplier (post-override), not the original default. Header label switches from "Default supplier for these components" (gray + emerald `★ Default` chip) to **"OVERRIDDEN — was default supplier for these components"** in violet styling when the supplier dropdown is changed.
  - A subtle `(was KH-XXX)` suffix and a one-click `↺ Reset to default (KH-XXX)` link appear in violet under the dropdown for any overridden group.
  - "★ Default applied" badge is hidden whenever the supplier differs from the original default.
  - Dropdown label changed from confusing "Supplier (default — change to override)" to clearer **"Change supplier for this SPO"**.

## v15 Updates (2026-06-28) — Duplicate-SPO Prevention (On-Order Visibility + Dialog Warning)
- **Backend**: `/api/mrp/shortages` now enriches each row with `on_order_qty` and `on_order_pos[]` (open SPOs in status `draft|sent|partial`, line.qty − line.received_qty). `/api/mrp/reorder-planning` updated to include `draft` status too (was sent+partial only) for consistency.
- **Shortages page**: New **"On Order"** column with orange `5,310 · 2 SPOs` badges and a tooltip listing SPO numbers/suppliers/qtys. Expanded row now shows a dedicated **"Already on order"** orange panel with full breakdown (SPO #, supplier, status, qty).
- **Bulk Create SPO dialog**: For every line that already has open SPOs, displays an amber warning row directly under the line: `⚠ ALREADY ON ORDER: 5,310 PCS (SPO-2026-0007 · Dyker · 3,000 · …) — qty auto-reduced from 2,310; edit above to override.` The pre-filled qty is auto-set to `max(0, required − on_order_qty)` so already-covered lines start at zero. Same warning works for the Reorder Planning bulk path.
- Net effect: user cannot accidentally double-order the same component — they see it on the table, in the expanded panel, and as a per-line warning inside the SPO creation dialog.

## v17 Updates (2026-02-27) — Dashboard Reset + Urgent Attention Widget
- **User request**: Clear all previous dashboard widgets and rebuild it iteratively. First widget: shortfall alerts.
- **New endpoint** `GET /api/dashboard/shortfall-alerts` (server.py end): For every active PO × SKU × hardware BOM component in the SKU's finish, computes the *max achievable OK sets* given permanent rejections upstream (machining/polishing/finishing NG). Fires an alert only when:
  1. `max_achievable < required_qty` for at least one bottleneck component.
  2. Rejections actually happened for that component (`total_rejections > 0`).
  3. **Rejection-caused**: In a hypothetical zero-rejection world the SKU *would* have been fulfillable (filters out "not-enough-started" cases which don't belong here).
- **Ceiling math** per (component, finish F): `forge_ok − machining_ng − polishing_ng − other_finish_committed − finishing_ng_in_F`. Then pro-rata allocation across competing POs by demand share.
- **Frontend**: `Dashboard.jsx` fully rewritten. Old KPIs, charts, checker stats REMOVED. New sections:
  - "Urgent Attention Needed" (heading requested by user) — grid of alert cards per (PO, SKU).
  - Each card shows: client code, PO number + client name, delivery date, SKU code+name+finish, Required / Packed OK / Max Achievable / Shortfall numbers, bottleneck component code+name + stage where heaviest rejection happened + rejected qty, and an "Open PO Detail" CTA that routes to `/pos/{po_id}`.
  - Empty state: green "All Clear" card if no alerts.
  - Placeholder note at bottom: "Additional dashboard sections will appear here as you define them" — signals to the user that more widgets are coming.
- **Verified end-to-end** with a curl-driven scenario: PO needs 200 sets → forge 200 OK + polish 60 NG for BASE component → alert fires with `max=140, shortfall=60 (30%)`, bottleneck at Polishing, rejected 60 pcs. Confirmed 100%-shortfall/no-production SKUs are correctly *excluded*.

## v16 Updates (2026-02-27) — WIP Handoff Inventory Leak FIXED
- **Bug**: When a department created an OK production entry, the receiving dept could immediately record OK entries against those pieces *without first accepting the handoff*, breaking physical accountability.
- **Root cause**: Multiple `$match` stages across the WIP aggregation pipelines counted `handoff_status: pending_receipt` entries toward the *next* dept's available buffer.
- **Fix** (server.py): Every upstream "produced pool" pipeline now filters `"handoff_status": {"$in": ["accepted", None]}`. Confirmed at:
  - `wip_store` (all 4 hardware stages, line 3549)
  - `wip_assembly_summary` finished pool (line 3780)
  - `wip_final_checking_summary` assembled pool (line 3887)
  - `wip_packing_summary` checked pool (line 3967)
  - `/pos/{id}/detail` finished_pool (line 3022)
- Consumption-side aggregations intentionally include *all* current-stage entries — production physically consumes upstream stock the moment it happens, regardless of downstream handoff.
- **Verified E2E via curl script**: forging → machining → polishing → finishing → assembly → final_checking → packing. At every hop, the receiving dept's `available` = 0 until they accept, then = accepted qty. Confirmed for both component-level (wip_store) and SKU-level (assembly/FC/packing summaries).

## Next Tasks
- P0: AI Image Recognition Checker flow (Gemini 3 Flash vision via integration_playbook_expert_v2).
- P1: MRP Phase 4 — Alerts & Live Inventory Dashboard.
- P2: MRP Phase 5 — Batch/Lot Traceability.
- P2: Restore Packing Items WIP view + Audit Trail on PO Detail page.
- P2: Shipping forecast panel using carton weights.
- Refactor: split `/app/backend/server.py` (>5800 lines) into route modules.
