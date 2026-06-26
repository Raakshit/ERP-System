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

## Backlog (P1/P2)
- P1: Per-row Excel upload validation errors surfaced to UI; JWT verification on /api/files query-param auth
- P1: Component-wise WIP rollup endpoint (currently derived in PO status)
- P1: PDF/CSV export of PO status & daily report
- P2: Split server.py into routers (auth, components, skus, pos, recognize, entries, dashboard, files)
- P2: Split Scanner.jsx into step components
- P2: MongoDB aggregation for dashboard (instead of in-memory)
- P2: Email/Slack alerts on bottleneck or rejection spike
- P2: Multi-photo training UI for components with thumbnail gallery
- P2: Audit-trail filter by date/checker/stage on Dashboard

## Next Tasks
- Surface row-level Excel validation errors
- Add PDF export for PO completion report
- Add aggregation pipeline for dashboard performance
