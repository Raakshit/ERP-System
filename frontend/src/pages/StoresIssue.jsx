import { useEffect, useMemo, useState } from "react";
import api from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  PackageMinus, Loader2, FileDown,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";

const CATEGORIES = ["Assembly", "Fasteners", "Packaging", "Tools & Consumables"];
const CATEGORY_LABELS = {
  "Assembly": "Assembly",
  "Fasteners": "Fasteners",
  "Packaging": "Packaging",
  "Tools & Consumables": "Tools",
};
const todayISO = () => new Date().toISOString().slice(0, 10);

/**
 * Stores Issue — daily handover register.
 *  • Top: quick issue form (cat → subtype → component → qty/issued_to/purpose).
 *  • Bottom: combined log (manual issues + production-driven consumption) for the
 *    selected date range, with totals, by-component + by-person rollups.
 *  • Print button → opens the printable register HTML for save-as-PDF.
 */
export default function StoresIssue() {
  const { user } = useAuth();
  const canIssue = ["admin", "supervisor"].includes(user?.role);
  const [components, setComponents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(null);

  // form
  const [form, setForm] = useState({
    category: "", subtype: "", component_id: "",
    qty: "", issued_to: "",
    client_for_code: "", po_id: "", po_number: "",
    notes: "",
  });
  const [saving, setSaving] = useState(false);
  const [compQuery, setCompQuery] = useState("");
  const [compOpen, setCompOpen] = useState(false);

  // dropdown sources
  const [clients, setClients] = useState([]);
  const [pos, setPos] = useState([]);
  const [suppliers, setSuppliers] = useState([]);

  // register filters
  const [range, setRange] = useState({ start: todayISO(), end: todayISO() });
  const [filterClient, setFilterClient] = useState("");
  const [filterPO, setFilterPO] = useState("");
  const [filterCategory, setFilterCategory] = useState("");
  const [filterSubtype, setFilterSubtype] = useState("");
  const [filterSupplier, setFilterSupplier] = useState("");

  // Factory-wide requirement lookup for the chosen component (powers the
  // green/red "Total Factory Requirement" panel that appears under the
  // Component picker once one is selected). Pulled from /api/mrp/shortages
  // which already aggregates required across all open POs + on-hand + on-order.
  const [shortagesMap, setShortagesMap] = useState({});

  const load = async () => {
    setLoading(true);
    try {
      const [c, r, cl, p, s, sh] = await Promise.all([
        api.get("/components"),
        api.get(`/inventory/issue-register?start=${range.start}&end=${range.end}&include_production=true`),
        api.get("/clients"),
        api.get("/pos"),
        api.get("/suppliers"),
        api.get("/mrp/shortages"),
      ]);
      setComponents(c.data.filter((x) => x.category !== "Hardware"));
      setData(r.data);
      setClients(cl.data);
      setPos(p.data);
      setSuppliers(s.data);
      // Build map: component_id → row (for non-Hardware all rows are GLOBAL).
      const m = {};
      (sh.data.rows || []).forEach((row) => {
        if (row.scope === "GLOBAL") m[row.component_id] = row;
      });
      setShortagesMap(m);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to load");
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [range.start, range.end]);

  const submit = async () => {
    if (!form.component_id) { toast.error("Pick a component"); return; }
    if (!Number(form.qty) || Number(form.qty) <= 0) { toast.error("Enter a qty > 0"); return; }
    if (!form.client_for_code) { toast.error("Client is required for every issue"); return; }
    if (!form.po_id) { toast.error("PO Number is required for every issue"); return; }
    setSaving(true);
    try {
      await api.post("/inventory/issue", {
        component_id: form.component_id,
        qty: Number(form.qty),
        issued_to: form.issued_to,
        client_for_code: form.client_for_code,
        po_id: form.po_id,
        po_number: form.po_number,
        notes: form.notes,
      });
      toast.success("Issue recorded · stock drained from Global pool");
      setForm({
        category: "", subtype: "", component_id: "",
        qty: "", issued_to: form.issued_to,
        client_for_code: form.client_for_code, po_id: "", po_number: "",
        notes: "",
      });
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed");
    } finally { setSaving(false); }
  };

  // Subtypes available within the chosen category (derived from current components)
  const subtypes = useMemo(() => {
    if (!form.category) return ["(all)"];
    const set = new Set(
      components
        .filter((c) => c.category === form.category)
        .map((c) => (c.subtype || "").trim())
    );
    const present = Array.from(set);
    const named = present.filter(Boolean).sort();
    return ["(all)", ...named, ...(present.includes("") ? ["(no subtype)"] : [])];
  }, [components, form.category]);

  // Components matching (optional) category + subtype filter + typed query
  const filteredComponents = useMemo(() => {
    const q = compQuery.trim().toLowerCase();
    return components.filter((c) => {
      if (form.category && c.category !== form.category) return false;
      if (form.subtype && form.subtype !== "(all)") {
        const s = (c.subtype || "").trim();
        if (form.subtype === "(no subtype)" ? s !== "" : s !== form.subtype) return false;
      }
      if (q) {
        const hay = `${c.code} ${c.name} ${c.subtype || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }).sort((a, b) => a.code.localeCompare(b.code));
  }, [components, form.category, form.subtype, compQuery]);

  const selectedComp = components.find((c) => c.id === form.component_id);

  // POs filtered to ACTIVE (confirmed / in_progress) and the selected client
  const filteredPos = useMemo(() => {
    let pool = pos.filter((p) => ["confirmed", "in_progress"].includes(p.status));
    if (form.client_for_code) {
      pool = pool.filter((p) => p.client_code === form.client_for_code);
    }
    return pool.slice().sort((a, b) => (b.po_number || "").localeCompare(a.po_number || ""));
  }, [pos, form.client_for_code]);

  const filteredRows = useMemo(() => {
    if (!data?.rows) return [];
    const compById = {};
    components.forEach((c) => { compById[c.id] = c; });
    return data.rows.filter((r) => {
      if (filterClient && r.client_for_code !== filterClient) return false;
      if (filterPO) {
        const want = filterPO.toLowerCase();
        if (!(r.po_number || "").toLowerCase().includes(want)) return false;
      }
      if (filterCategory || filterSubtype || filterSupplier) {
        const c = compById[r.component_id];
        if (!c) return false;
        if (filterCategory && c.category !== filterCategory) return false;
        if (filterSubtype && filterSubtype !== "(all)") {
          const s = (c.subtype || "").trim();
          if (filterSubtype === "(no subtype)" ? s !== "" : s !== filterSubtype) return false;
        }
        if (filterSupplier && (c.preferred_supplier_id || "") !== filterSupplier) return false;
      }
      return true;
    });
  }, [data, components, filterClient, filterPO, filterCategory, filterSubtype, filterSupplier]);

  // Subtypes available within the filter category
  const filterSubtypes = useMemo(() => {
    if (!filterCategory) return ["(all)"];
    const set = new Set(
      components
        .filter((c) => c.category === filterCategory)
        .map((c) => (c.subtype || "").trim())
    );
    const present = Array.from(set);
    const named = present.filter(Boolean).sort();
    return ["(all)", ...named, ...(present.includes("") ? ["(no subtype)"] : [])];
  }, [components, filterCategory]);

  const [activeTab, setActiveTab] = useState("register"); // 'register' | 'coverage'
  const [coverageRows, setCoverageRows] = useState([]);
  const [coverageLoading, setCoverageLoading] = useState(false);

  const loadCoverage = async () => {
    setCoverageLoading(true);
    try {
      const { data } = await api.get("/inventory/coverage");
      setCoverageRows(data.rows || []);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to load coverage");
    } finally { setCoverageLoading(false); }
  };

  useEffect(() => { if (activeTab === "coverage") loadCoverage(); }, [activeTab]);

  const openPrint = async () => {
    try {
      const base = api.defaults.baseURL || "";
      const url = `${base}/inventory/issue-register/print?start=${range.start}&end=${range.end}`;
      const res = await fetch(url, { credentials: "include" });
      const html = await res.text();
      const blob = new Blob([html], { type: "text/html" });
      window.open(URL.createObjectURL(blob), "_blank", "noopener,noreferrer");
    } catch (e) {
      toast.error("Failed to open print view");
    }
  };

  return (
    <div className="p-6 lg:p-10 space-y-6" data-testid="stores-issue-page">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="flex items-start gap-3">
          <div className="h-10 w-10 flex items-center justify-center bg-orange-50 border border-orange-300 text-orange-700">
            <PackageMinus className="h-5 w-5" strokeWidth={2} />
          </div>
          <div>
            <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Stores · Daily Operations</div>
            <h1 className="display font-bold tracking-tight text-2xl text-slate-900">Stores Issue Register</h1>
            <div className="mono text-[11px] text-slate-500 mt-1">
              Record material handovers to the floor · audit-friendly register · combines manual issues with SKU-driven consumption.
            </div>
          </div>
        </div>
      </div>

      {/* Tab toggle */}
      <div className="flex border border-slate-200 bg-white" data-testid="stores-tabs">
        <button
          onClick={() => setActiveTab("register")}
          className={`px-5 py-2.5 mono text-[11px] uppercase tracking-widest font-bold transition-colors ${activeTab === "register" ? "bg-slate-900 text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}
          data-testid="tab-register"
        >Issue Register</button>
        <button
          onClick={() => setActiveTab("coverage")}
          className={`px-5 py-2.5 mono text-[11px] uppercase tracking-widest font-bold border-l border-slate-200 transition-colors ${activeTab === "coverage" ? "bg-slate-900 text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}
          data-testid="tab-coverage"
        >PO Coverage</button>
      </div>

      {activeTab === "coverage" ? (
        <PoCoverageView rows={coverageRows} loading={coverageLoading} onReload={loadCoverage} />
      ) : (
        <></>
      )}
      {activeTab !== "register" ? null : (<>
      {/* Issue form */}
      {canIssue && (
        <Card className="rounded-none border-slate-200 p-5" data-testid="issue-form">
          <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-4">── Record new issue</div>

          {/* Row 1 — Category / Subtype / Component */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end mb-3">
            <div className="md:col-span-4">
              <Label className="mono text-[10px] uppercase tracking-widest">Category *</Label>
              <div className="mt-1 flex border border-slate-300">
                {CATEGORIES.map((c) => (
                  <button
                    key={c}
                    onClick={() => { setForm({ ...form, category: c, subtype: "", component_id: "" }); setCompQuery(""); }}
                    className={`flex-1 px-2 h-10 mono text-[10px] uppercase tracking-widest whitespace-nowrap ${
                      form.category === c ? "bg-slate-900 text-white font-bold" : "bg-white text-slate-600 hover:bg-slate-50"
                    } ${c !== CATEGORIES[0] ? "border-l border-slate-300" : ""}`}
                    data-testid={`issue-cat-${c}`}
                    title={c}
                  >
                    {CATEGORY_LABELS[c] || c}
                  </button>
                ))}
              </div>
            </div>
            <div className="md:col-span-3">
              <Label className="mono text-[10px] uppercase tracking-widest">Subtype</Label>
              <select
                value={form.subtype || "(all)"}
                onChange={(e) => { setForm({ ...form, subtype: e.target.value, component_id: "" }); setCompQuery(""); }}
                className="mt-1 w-full h-10 border border-slate-300 px-2 text-sm bg-white rounded-none mono"
                data-testid="issue-subtype"
              >
                {subtypes.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div className="md:col-span-5">
              <Label className="mono text-[10px] uppercase tracking-widest">
                Component * <span className="text-slate-400 normal-case tracking-normal">· {filteredComponents.length} available</span>
              </Label>
              <div className="relative mt-1">
                <Input
                  data-testid="issue-component"
                  className="rounded-none mono h-10 pr-9"
                  placeholder="Start typing code or name…"
                  value={selectedComp && !compOpen ? `${selectedComp.code} · ${selectedComp.name}` : compQuery}
                  onChange={(e) => {
                    setCompQuery(e.target.value);
                    setCompOpen(true);
                    if (form.component_id) setForm({ ...form, component_id: "", category: "", subtype: "" });
                  }}
                  onFocus={() => { setCompOpen(true); if (selectedComp) setCompQuery(""); }}
                  onBlur={() => setTimeout(() => setCompOpen(false), 150)}
                />
                {(selectedComp || compQuery) && (
                  <button
                    type="button"
                    onClick={() => { setForm({ ...form, component_id: "", category: "", subtype: "" }); setCompQuery(""); setCompOpen(true); }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-red-600"
                    data-testid="issue-component-clear"
                    title="Clear"
                  >
                    ✕
                  </button>
                )}
                {compOpen && (
                  <div className="absolute z-30 top-full left-0 right-0 mt-1 max-h-72 overflow-y-auto bg-white border border-slate-300 shadow-lg">
                    {filteredComponents.length === 0 ? (
                      <div className="p-3 mono text-[11px] text-slate-400 text-center">No matches.</div>
                    ) : (
                      filteredComponents.slice(0, 100).map((c) => (
                        <button
                          type="button"
                          key={c.id}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            setForm({
                              ...form,
                              component_id: c.id,
                              category: c.category || "",
                              subtype: c.subtype || "",
                            });
                            setCompQuery("");
                            setCompOpen(false);
                          }}
                          className="w-full text-left px-3 py-2 border-b border-slate-100 hover:bg-blue-50 flex items-center gap-3"
                          data-testid={`issue-component-opt-${c.code}`}
                        >
                          <div className="flex-1 min-w-0">
                            <div className="mono text-xs font-bold text-slate-900 truncate">{c.code}</div>
                            <div className="text-[11px] text-slate-700 truncate">{c.name}</div>
                          </div>
                          {c.subtype && (
                            <span className="mono text-[9px] uppercase tracking-widest text-slate-500">{c.subtype}</span>
                          )}
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Factory-wide requirement panel — appears under the component picker */}
          {form.component_id && (() => {
            const sh = shortagesMap[form.component_id];
            const enteredQty = Number(form.qty) || 0;
            if (!sh) {
              return (
                <div className="mb-3 border border-slate-200 bg-slate-50 px-3 py-2 mono text-[11px] text-slate-500" data-testid="factory-req-none">
                  No outstanding PO demand for this component right now — issue is for buffer/stock.
                </div>
              );
            }
            const required = Math.round(sh.required || 0);
            const onHand = Math.round(sh.on_hand || 0);
            const onOrder = Math.round(sh.on_order_qty || 0);
            const shortage = Math.round(sh.shortage || 0);
            const covered = shortage <= 0;
            const exceedsShortage = !covered && enteredQty > 0 && enteredQty > shortage;
            return (
              <div
                className={`mb-3 border ${covered ? "border-emerald-300 bg-emerald-50" : "border-amber-300 bg-amber-50"}`}
                data-testid="factory-req-panel"
              >
                <div className="px-3 py-2 flex items-center justify-between gap-3 flex-wrap">
                  <div className="mono text-[10px] uppercase tracking-widest font-bold text-slate-700 flex items-center gap-2">
                    <span className={`inline-block w-2 h-2 ${covered ? "bg-emerald-500" : "bg-amber-500"}`} />
                    Total factory requirement for <span className="text-slate-900">{selectedComp?.code}</span>
                  </div>
                  <div className="mono text-[10px] uppercase tracking-widest text-slate-500">
                    across {(sh.affected_pos || []).length} PO line{(sh.affected_pos || []).length === 1 ? "" : "s"}
                  </div>
                </div>
                <div className="grid grid-cols-4 border-t border-slate-200 divide-x divide-slate-200">
                  <div className="px-3 py-2">
                    <div className="mono text-[9px] uppercase tracking-widest text-slate-500">Required</div>
                    <div className="display text-xl font-black tabular-nums text-slate-900">{required.toLocaleString()}</div>
                  </div>
                  <div className="px-3 py-2">
                    <div className="mono text-[9px] uppercase tracking-widest text-slate-500">On Hand</div>
                    <div className={`display text-xl font-black tabular-nums ${onHand >= required ? "text-emerald-700" : "text-amber-700"}`}>{onHand.toLocaleString()}</div>
                  </div>
                  <div className="px-3 py-2">
                    <div className="mono text-[9px] uppercase tracking-widest text-slate-500">On Order</div>
                    <div className={`display text-xl font-black tabular-nums ${onOrder > 0 ? "text-orange-700" : "text-slate-400"}`}>
                      {onOrder > 0 ? onOrder.toLocaleString() : "—"}
                    </div>
                  </div>
                  <div className="px-3 py-2">
                    <div className="mono text-[9px] uppercase tracking-widest text-slate-500">Net Shortage</div>
                    <div className={`display text-xl font-black tabular-nums ${covered ? "text-emerald-700" : "text-red-700"}`}>
                      {covered ? "covered" : shortage.toLocaleString()}
                    </div>
                  </div>
                </div>
                {/* Affected POs (client-wise) */}
                {(sh.affected_pos || []).length > 0 && (() => {
                  const byClient = sh.affected_pos.reduce((acc, p) => {
                    const k = p.client_code || "—";
                    if (!acc[k]) acc[k] = [];
                    acc[k].push(p);
                    return acc;
                  }, {});
                  return (
                    <div className="px-3 py-2 border-t border-slate-200 bg-white flex flex-wrap items-center gap-3 text-[11px]">
                      <span className="mono text-[9px] uppercase tracking-widest text-slate-500">Outstanding POs:</span>
                      {Object.entries(byClient).map(([cc, lines]) => {
                        const total = lines.reduce((s, l) => s + Math.round(l.qty_needed || 0), 0);
                        return (
                          <div key={cc} className="flex items-center gap-1.5">
                            <span className="mono text-[9px] uppercase tracking-widest px-1 py-0.5 bg-blue-100 text-blue-800 font-bold border border-blue-200">{cc}</span>
                            <span className="mono text-[11px] tabular-nums font-bold text-slate-900">{total.toLocaleString()} pcs</span>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
                {exceedsShortage && (
                  <div className="px-3 py-1.5 border-t border-amber-300 bg-amber-100 mono text-[10px] uppercase tracking-widest font-bold text-amber-900" data-testid="factory-req-warning">
                    ⚠ Issuing {enteredQty.toLocaleString()} pcs — exceeds net shortage of {shortage.toLocaleString()} by {(enteredQty - shortage).toLocaleString()}. Confirm before proceeding.
                  </div>
                )}
              </div>
            );
          })()}

          {/* Row 2 — Client / PO / Qty / Issued To / Notes / Submit */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-2">
              <Label className="mono text-[10px] uppercase tracking-widest">Issued For Client *</Label>
              <select
                value={form.client_for_code}
                onChange={(e) => setForm({ ...form, client_for_code: e.target.value, po_id: "", po_number: "" })}
                className={`mt-1 w-full h-10 border px-2 text-sm bg-white rounded-none mono ${form.client_for_code ? "border-slate-300" : "border-amber-400"}`}
                data-testid="issue-client"
              >
                <option value="">— required —</option>
                {clients.map((cl) => (
                  <option key={cl.id} value={cl.code}>{cl.code} · {cl.name}</option>
                ))}
              </select>
            </div>
            <div className="md:col-span-2">
              <Label className="mono text-[10px] uppercase tracking-widest">
                PO Number * <span className="text-slate-400 normal-case tracking-normal">· {filteredPos.length} active</span>
              </Label>
              <select
                value={form.po_id}
                onChange={(e) => {
                  const id = e.target.value;
                  const po = pos.find((p) => p.id === id);
                  setForm({
                    ...form,
                    po_id: id,
                    po_number: po?.po_number || "",
                    client_for_code: po?.client_code || form.client_for_code,
                  });
                }}
                className={`mt-1 w-full h-10 border px-2 text-sm bg-white rounded-none mono ${form.po_id ? "border-slate-300" : "border-amber-400"}`}
                data-testid="issue-po"
              >
                <option value="">— required —</option>
                {filteredPos.map((p) => (
                  <option key={p.id} value={p.id}>{p.po_number}{p.client_code && !form.client_for_code ? ` · ${p.client_code}` : ""}</option>
                ))}
              </select>
            </div>
            <div className="md:col-span-1">
              <Label className="mono text-[10px] uppercase tracking-widest">Qty *</Label>
              <Input type="number" min="0" step="any" value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} className="mt-1 rounded-none mono" placeholder="0" data-testid="issue-qty" />
            </div>
            <div className="md:col-span-2">
              <Label className="mono text-[10px] uppercase tracking-widest">Issued To</Label>
              <Input value={form.issued_to} onChange={(e) => setForm({ ...form, issued_to: e.target.value })} className="mt-1 rounded-none" placeholder="Person / dept" data-testid="issue-to" />
            </div>
            <div className="md:col-span-3">
              <Label className="mono text-[10px] uppercase tracking-widest">Notes</Label>
              <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="mt-1 rounded-none" placeholder="optional" data-testid="issue-notes" />
            </div>
            <div className="md:col-span-2">
              <Button onClick={submit} disabled={saving} className="w-full rounded-none bg-[#0052CC] hover:bg-[#0043A6] h-10" data-testid="issue-submit">
                {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <PackageMinus className="h-4 w-4 mr-2" />}
                Issue
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* Filters */}
      <Card className="rounded-none border-slate-200">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="mono text-[10px] uppercase tracking-widest text-slate-500">Window</span>
            <Input type="date" value={range.start} onChange={(e) => setRange({ ...range, start: e.target.value })} className="rounded-none h-8 mono text-xs w-36" data-testid="register-start" />
            <span className="mono text-slate-400">→</span>
            <Input type="date" value={range.end} onChange={(e) => setRange({ ...range, end: e.target.value })} className="rounded-none h-8 mono text-xs w-36" data-testid="register-end" />
          </div>
          <Button onClick={openPrint} variant="outline" size="sm" className="rounded-none h-8" data-testid="issue-print">
            <FileDown className="h-4 w-4 mr-2" /> Export PDF
          </Button>
        </div>

        {/* Secondary filter bar */}
        <div className="px-4 py-3 border-b border-slate-200 bg-white flex items-center gap-3 flex-wrap">
          <span className="mono text-[10px] uppercase tracking-widest text-slate-500">Filter by</span>
          <select
            value={filterClient}
            onChange={(e) => { setFilterClient(e.target.value); setFilterPO(""); }}
            className="h-8 border border-slate-300 px-2 text-xs bg-white rounded-none mono"
            data-testid="filter-client"
          >
            <option value="">All clients</option>
            {clients.map((cl) => <option key={cl.id} value={cl.code}>{cl.code} · {cl.name}</option>)}
          </select>
          <select
            value={filterPO}
            onChange={(e) => setFilterPO(e.target.value)}
            className="h-8 border border-slate-300 px-2 text-xs bg-white rounded-none mono"
            data-testid="filter-po"
          >
            <option value="">All POs</option>
            {(filterClient ? pos.filter((p) => p.client_code === filterClient) : pos)
              .slice().sort((a, b) => (b.po_number || "").localeCompare(a.po_number || ""))
              .map((p) => <option key={p.id} value={p.po_number}>{p.po_number}</option>)}
          </select>
          <select
            value={filterSupplier}
            onChange={(e) => setFilterSupplier(e.target.value)}
            className="h-8 border border-slate-300 px-2 text-xs bg-white rounded-none mono"
            data-testid="filter-supplier"
          >
            <option value="">All suppliers</option>
            {suppliers.slice().sort((a, b) => (a.code || "").localeCompare(b.code || "")).map((s) => (
              <option key={s.id} value={s.id}>{s.code} · {s.name}</option>
            ))}
          </select>
          <div className="flex border border-slate-300">
            <button
              onClick={() => { setFilterCategory(""); setFilterSubtype(""); }}
              className={`px-3 h-8 mono text-[10px] uppercase tracking-widest ${filterCategory === "" ? "bg-slate-900 text-white font-bold" : "bg-white text-slate-600 hover:bg-slate-50"}`}
              data-testid="filter-cat-all"
            >All categories</button>
            {CATEGORIES.map((c) => (
              <button
                key={c}
                onClick={() => { setFilterCategory(c); setFilterSubtype(""); }}
                className={`px-3 h-8 mono text-[10px] uppercase tracking-widest whitespace-nowrap border-l border-slate-300 ${filterCategory === c ? "bg-slate-900 text-white font-bold" : "bg-white text-slate-600 hover:bg-slate-50"}`}
                data-testid={`filter-cat-${c}`}
                title={c}
              >{CATEGORY_LABELS[c] || c}</button>
            ))}
          </div>
          {filterCategory && (
            <select
              value={filterSubtype || "(all)"}
              onChange={(e) => setFilterSubtype(e.target.value === "(all)" ? "" : e.target.value)}
              className="h-8 border border-slate-300 px-2 text-xs bg-white rounded-none mono"
              data-testid="filter-subtype"
            >
              {filterSubtypes.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          )}
          {(filterClient || filterPO || filterCategory || filterSubtype || filterSupplier) && (
            <button
              onClick={() => { setFilterClient(""); setFilterPO(""); setFilterCategory(""); setFilterSubtype(""); setFilterSupplier(""); }}
              className="mono text-[10px] uppercase tracking-widest text-slate-500 hover:text-red-600 ml-auto"
              data-testid="filter-clear"
            >✕ Clear filters</button>
          )}
        </div>

        {/* Combined log */}
        {loading ? (
          <div className="p-10 flex items-center justify-center text-slate-400 mono text-xs">
            <Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading…
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-400 mono">
            No issues in this window.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-white border-b border-slate-200">
                <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                  <th className="px-3 py-3">When</th>
                  <th className="px-3 py-3">Type</th>
                  <th className="px-3 py-3 min-w-[280px]">Component</th>
                  <th className="px-3 py-3 text-right">Qty</th>
                  <th className="px-3 py-3">Client</th>
                  <th className="px-3 py-3">PO #</th>
                  <th className="px-3 py-3">Issued To</th>
                  <th className="px-3 py-3">By</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((r, i) => (
                  <tr key={i} className="border-b border-slate-100 hover:bg-slate-50/60" data-testid={`issue-row-${r.component_code}`}>
                    <td className="px-3 py-2.5 mono text-[11px] tabular-nums text-slate-600">{(r.at || "").slice(0, 16).replace("T", " ")}</td>
                    <td className="px-3 py-2.5">
                      <span className={`mono text-[10px] uppercase tracking-widest px-1.5 py-0.5 font-bold ${r.kind === "manual" ? "bg-blue-100 text-blue-800" : "bg-emerald-100 text-emerald-800"}`}>
                        {r.kind === "manual" ? "Manual" : "Prod"}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="mono font-bold text-slate-900 text-sm">{r.component_code}</div>
                      <div className="text-[12px] text-slate-700 leading-snug">{r.component_name}</div>
                      {r.notes && <div className="text-[11px] text-slate-500 italic">{r.notes}</div>}
                    </td>
                    <td className="px-3 py-2.5 text-right mono tabular-nums font-bold text-red-700">−{r.qty}</td>
                    <td className="px-3 py-2.5 mono text-[11px] text-slate-700">{r.client_for_code || "—"}</td>
                    <td className="px-3 py-2.5 mono text-[11px] font-bold text-slate-900">{r.po_number || r.reference || "—"}</td>
                    <td className="px-3 py-2.5 text-slate-800">{r.issued_to || "—"}</td>
                    <td className="px-3 py-2.5 text-[11px] text-slate-500">{r.by}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      </>)}

      {/* Component picker */}
    </div>
  );
}

// ============================================================
// PO Coverage view — Required vs Issued per (Client × PO × Component)
// ============================================================
function PoCoverageView({ rows, loading, onReload }) {
  const [filterClient, setFilterClient] = useState("");
  const [filterPO, setFilterPO] = useState("");
  const [filterStatus, setFilterStatus] = useState("all"); // all | pending | short | covered | over | off_bom
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (filterClient && r.client_code !== filterClient) return false;
      if (filterPO && r.po_number !== filterPO) return false;
      if (filterStatus !== "all" && r.status !== filterStatus) return false;
      if (q && !`${r.component_code} ${r.component_name} ${r.po_number} ${r.client_code}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [rows, query, filterClient, filterPO, filterStatus]);

  const clients = useMemo(() => [...new Set(rows.map((r) => r.client_code).filter(Boolean))].sort(), [rows]);
  const allPos = useMemo(() => [...new Set(rows.map((r) => r.po_number).filter(Boolean))].sort(), [rows]);

  const totals = useMemo(() => ({
    lines: filtered.length,
    required: filtered.reduce((s, r) => s + (r.required || 0), 0),
    issued: filtered.reduce((s, r) => s + (r.issued || 0), 0),
    pending: filtered.filter((r) => r.status === "pending").length,
    short: filtered.filter((r) => r.status === "short").length,
    covered: filtered.filter((r) => r.status === "covered" || r.status === "over").length,
    off_bom: filtered.filter((r) => r.status === "off_bom").length,
  }), [filtered]);

  const STATUS_STYLE = {
    pending: "bg-slate-100 text-slate-700 border-slate-300",
    short:   "bg-red-100 text-red-800 border-red-300 font-bold",
    covered: "bg-emerald-100 text-emerald-800 border-emerald-300 font-bold",
    over:    "bg-amber-100 text-amber-900 border-amber-300 font-bold",
    off_bom: "bg-violet-100 text-violet-800 border-violet-300",
  };

  if (loading) return <Card className="rounded-none p-12 text-center mono text-sm text-slate-500"><Loader2 className="h-5 w-5 animate-spin inline mr-2" />Loading coverage…</Card>;

  return (
    <Card className="rounded-none border-slate-200 p-5" data-testid="po-coverage-view">
      <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
        <div>
          <div className="mono text-[10px] uppercase tracking-widest text-slate-500">PO Coverage Tracker</div>
          <div className="mono text-[11px] text-slate-700 mt-0.5">{totals.lines} component-line{totals.lines === 1 ? "" : "s"} · required {Math.round(totals.required).toLocaleString()} · issued {Math.round(totals.issued).toLocaleString()}</div>
        </div>
        <div className="flex gap-1.5">
          <span className="mono text-[10px] uppercase tracking-widest px-2 py-1 bg-slate-100 text-slate-700 border border-slate-300">{totals.pending} pending</span>
          <span className="mono text-[10px] uppercase tracking-widest px-2 py-1 bg-red-100 text-red-800 border border-red-300 font-bold">{totals.short} short</span>
          <span className="mono text-[10px] uppercase tracking-widest px-2 py-1 bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold">{totals.covered} covered</span>
          <span className="mono text-[10px] uppercase tracking-widest px-2 py-1 bg-violet-100 text-violet-800 border border-violet-300">{totals.off_bom} off-bom</span>
        </div>
      </div>

      <div className="flex items-center gap-2 flex-wrap mb-3">
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="search component / PO / client…" className="rounded-none h-8 w-72 text-xs" data-testid="coverage-search" />
        <select value={filterClient} onChange={(e) => setFilterClient(e.target.value)} className="h-8 border border-slate-300 px-2 text-xs bg-white rounded-none mono" data-testid="coverage-client">
          <option value="">All clients</option>
          {clients.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select value={filterPO} onChange={(e) => setFilterPO(e.target.value)} className="h-8 border border-slate-300 px-2 text-xs bg-white rounded-none mono" data-testid="coverage-po">
          <option value="">All POs</option>
          {allPos.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        <div className="flex border border-slate-300">
          {["all", "pending", "short", "covered", "off_bom"].map((s, i) => (
            <button
              key={s}
              onClick={() => setFilterStatus(s)}
              className={`px-2.5 h-8 mono text-[10px] uppercase tracking-widest ${i > 0 ? "border-l border-slate-300" : ""} ${filterStatus === s ? "bg-slate-900 text-white font-bold" : "bg-white text-slate-600 hover:bg-slate-50"}`}
              data-testid={`coverage-filter-${s}`}
            >{s}</button>
          ))}
        </div>
        <Button onClick={onReload} className="rounded-none h-8 bg-slate-900 hover:bg-slate-800 ml-auto mono text-[10px] uppercase tracking-widest" data-testid="coverage-refresh">Refresh</Button>
      </div>

      <div className="overflow-x-auto border border-slate-200">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-300">
            <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
              <th className="px-3 py-3">Client</th>
              <th className="px-3 py-3">PO</th>
              <th className="px-3 py-3">Component</th>
              <th className="px-3 py-3">Cat</th>
              <th className="px-3 py-3 text-right">Required</th>
              <th className="px-3 py-3 text-right">Issued</th>
              <th className="px-3 py-3 text-right">Net</th>
              <th className="px-3 py-3 text-right">Cov%</th>
              <th className="px-3 py-3">Status</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => {
              const net = (r.required || 0) - (r.issued || 0);
              return (
                <tr key={`${r.po_id}|${r.component_id}`} className="border-b border-slate-100 hover:bg-slate-50/60" data-testid={`coverage-row-${r.po_number}-${r.component_code}`}>
                  <td className="px-3 py-2.5 mono text-[11px] font-bold text-slate-900">{r.client_code || "—"}</td>
                  <td className="px-3 py-2.5 mono text-[11px] font-bold text-slate-900">{r.po_number || "—"}</td>
                  <td className="px-3 py-2.5">
                    <div className="mono font-bold text-slate-900">{r.component_code}</div>
                    <div className="text-[11px] text-slate-600">{r.component_name}</div>
                  </td>
                  <td className="px-3 py-2.5 mono text-[10px] uppercase tracking-widest text-slate-600">{r.category || "—"}</td>
                  <td className="px-3 py-2.5 text-right mono tabular-nums font-bold text-slate-900">{Math.round(r.required || 0).toLocaleString()}</td>
                  <td className="px-3 py-2.5 text-right mono tabular-nums">{Math.round(r.issued || 0).toLocaleString()}</td>
                  <td className={`px-3 py-2.5 text-right mono tabular-nums font-bold ${net > 0 ? "text-red-700" : net < 0 ? "text-amber-700" : "text-emerald-700"}`}>{net > 0 ? net.toLocaleString() : net < 0 ? `+${Math.abs(net).toLocaleString()}` : "0"}</td>
                  <td className="px-3 py-2.5 text-right mono tabular-nums">{r.coverage_pct}%</td>
                  <td className="px-3 py-2.5">
                    <span className={`mono text-[9px] uppercase tracking-widest px-1.5 py-0.5 border ${STATUS_STYLE[r.status] || STATUS_STYLE.pending}`}>
                      {r.status === "off_bom" ? "off bom" : r.status}
                    </span>
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr><td colSpan={9} className="px-3 py-8 text-center mono text-xs text-slate-500">No rows match filters.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
