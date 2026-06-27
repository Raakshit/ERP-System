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

const CATEGORIES = ["Assembly", "Fasteners", "Packaging"];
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

  const load = async () => {
    setLoading(true);
    try {
      const [c, r, cl, p, s] = await Promise.all([
        api.get("/components"),
        api.get(`/inventory/issue-register?start=${range.start}&end=${range.end}&include_production=true`),
        api.get("/clients"),
        api.get("/pos"),
        api.get("/suppliers"),
      ]);
      setComponents(c.data.filter((x) => x.category !== "Hardware"));
      setData(r.data);
      setClients(cl.data);
      setPos(p.data);
      setSuppliers(s.data);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to load");
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [range.start, range.end]);

  const submit = async () => {
    if (!form.component_id) { toast.error("Pick a component"); return; }
    if (!Number(form.qty) || Number(form.qty) <= 0) { toast.error("Enter a qty > 0"); return; }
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

  // POs filtered by selected client (or all if no client picked)
  const filteredPos = useMemo(() => {
    let pool = pos;
    if (form.client_for_code) {
      pool = pos.filter((p) => p.client_code === form.client_for_code);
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
                  >
                    {c}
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

          {/* Row 2 — Client / PO / Qty / Issued To / Notes / Submit */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-2">
              <Label className="mono text-[10px] uppercase tracking-widest">Issued For Client</Label>
              <select
                value={form.client_for_code}
                onChange={(e) => setForm({ ...form, client_for_code: e.target.value, po_id: "", po_number: "" })}
                className="mt-1 w-full h-10 border border-slate-300 px-2 text-sm bg-white rounded-none mono"
                data-testid="issue-client"
              >
                <option value="">— optional —</option>
                {clients.map((cl) => (
                  <option key={cl.id} value={cl.code}>{cl.code} · {cl.name}</option>
                ))}
              </select>
            </div>
            <div className="md:col-span-2">
              <Label className="mono text-[10px] uppercase tracking-widest">
                PO Number <span className="text-slate-400 normal-case tracking-normal">· {filteredPos.length}</span>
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
                className="mt-1 w-full h-10 border border-slate-300 px-2 text-sm bg-white rounded-none mono"
                data-testid="issue-po"
              >
                <option value="">— optional —</option>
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
            >All cats</button>
            {CATEGORIES.map((c) => (
              <button
                key={c}
                onClick={() => { setFilterCategory(c); setFilterSubtype(""); }}
                className={`px-3 h-8 mono text-[10px] uppercase tracking-widest border-l border-slate-300 ${filterCategory === c ? "bg-slate-900 text-white font-bold" : "bg-white text-slate-600 hover:bg-slate-50"}`}
                data-testid={`filter-cat-${c}`}
              >{c}</button>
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

      {/* Component picker */}
    </div>
  );
}
