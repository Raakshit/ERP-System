import { useEffect, useMemo, useState } from "react";
import api from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  TrendingDown, Loader2, ChevronDown, ChevronRight, Search,
  AlertTriangle, CheckCircle2, Settings2, FileText, Boxes, Clock,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import CreatePRDialog from "@/components/CreatePRDialog";
import BulkCreateSPODialog from "@/components/BulkCreateSPODialog";

/**
 * MRP Phase 3 — Reorder Planning Dashboard
 * Surfaces per-component: avg daily use, on hand, on order, days cover,
 * reorder point, safety stock, recommended order qty + 1-click "Create SPO".
 */
export default function ReorderPlanning() {
  const { user } = useAuth();
  const canEdit = ["admin", "supervisor"].includes(user?.role);

  const [data, setData] = useState(null);
  const [suppliers, setSuppliers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [lookback, setLookback] = useState(30);
  const [query, setQuery] = useState("");
  const [filterMode, setFilterMode] = useState("reorder"); // "reorder" | "all"
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [expanded, setExpanded] = useState(null);

  // policy editor state
  const [editing, setEditing] = useState(null);
  const [policyForm, setPolicyForm] = useState({});

  // Create SPO from row
  const [createOpen, setCreateOpen] = useState(false);
  const [prefillLines, setPrefillLines] = useState([]);
  const [prefillSupplier, setPrefillSupplier] = useState("");

  // Bulk multi-supplier SPO dialog
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkLines, setBulkLines] = useState([]);

  // Multi-select state
  const [selected, setSelected] = useState(new Set());

  const load = async () => {
    setLoading(true);
    try {
      const [r, s] = await Promise.all([
        api.get(`/mrp/reorder-planning?lookback_days=${lookback}`),
        api.get("/suppliers"),
      ]);
      setData(r.data);
      setSuppliers(s.data);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to load reorder data");
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [lookback]);

  const allRows = data?.rows || [];
  const categories = useMemo(() => {
    // Always surface the full non-Hardware category set so empty buckets
    // (e.g. Tools & Consumables before the first item is added) still show
    // their chip — gives users a clue the bucket exists.
    const set = new Set([
      ...allRows.map((r) => r.category).filter(Boolean),
      "Assembly", "Fasteners", "Packaging", "Tools & Consumables",
    ]);
    return ["all", ...Array.from(set).sort()];
  }, [allRows]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allRows.filter((r) => {
      if (filterMode === "reorder" && !r.needs_reorder) return false;
      if (categoryFilter !== "all" && r.category !== categoryFilter) return false;
      if (q) {
        const hay = `${r.component_code} ${r.component_name} ${r.subtype || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allRows, query, filterMode, categoryFilter]);

  const totals = useMemo(() => {
    const needReorder = allRows.filter((r) => r.needs_reorder).length;
    const noPolicy = allRows.filter((r) => (r.reorder_point || 0) === 0).length;
    const totalRecommended = allRows.reduce((s, r) => s + (r.recommended_qty || 0), 0);
    return { needReorder, noPolicy, totalRecommended };
  }, [allRows]);

  const startEdit = (r) => {
    setEditing(r);
    setPolicyForm({
      safety_stock: r.safety_stock || 0,
      reorder_point: r.reorder_point || 0,
      reorder_qty: r.reorder_qty || 0,
      lead_time_days: r.lead_time_days || 0,
      preferred_supplier_id: r.preferred_supplier_id || "",
    });
  };

  const savePolicy = async () => {
    try {
      await api.patch(`/components/${editing.component_id}/reorder-policy`, {
        ...policyForm,
        safety_stock: Number(policyForm.safety_stock) || 0,
        reorder_point: Number(policyForm.reorder_point) || 0,
        reorder_qty: Number(policyForm.reorder_qty) || 0,
        lead_time_days: Number(policyForm.lead_time_days) || 0,
      });
      toast.success("Reorder policy saved");
      setEditing(null);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Save failed");
    }
  };

  const createSPOFromRow = (r) => {
    if (!r.recommended_qty) {
      toast.info("No recommended qty for this row.");
      return;
    }
    setPrefillLines([{ component_id: r.component_id, qty: r.recommended_qty, scope: "GLOBAL" }]);
    setPrefillSupplier(r.preferred_supplier_id || "");
    setCreateOpen(true);
  };

  const bulkCreateSPO = () => {
    const rowsByCid = new Map(allRows.map((r) => [r.component_id, r]));
    const picks = [...selected].map((cid) => rowsByCid.get(cid)).filter(Boolean);
    if (picks.length === 0) { toast.error("No rows selected"); return; }
    const lines = picks
      .map((r) => ({
        component_id: r.component_id,
        qty: Math.max(0, Math.ceil((r.recommended_qty || r.reorder_qty || 0) - (r.on_order || 0))),
        scope: "GLOBAL",
        component_code: r.component_code,
        component_name: r.component_name,
        category: r.category,
        subtype: r.subtype,
        preferred_supplier_id: r.preferred_supplier_id || "",
        preferred_supplier_code: r.preferred_supplier_code || "",
        preferred_supplier_name: r.preferred_supplier_name || "",
        on_order_qty: r.on_order || 0,
        on_order_pos: r.on_order_breakup || [],
        original_required_qty: Math.ceil(r.recommended_qty || r.reorder_qty || 0),
      }))
      .filter((l) => l.qty > 0 || (l.on_order_qty > 0));  // keep zero-qty lines if user wants to override
    if (lines.length === 0) { toast.error("Selected rows have no qty to order"); return; }
    setBulkLines(lines);
    setBulkOpen(true);
  };

  return (
    <div className="p-6 lg:p-10 space-y-6" data-testid="reorder-planning-page">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="flex items-start gap-3">
          <div className="h-10 w-10 flex items-center justify-center bg-indigo-50 border border-indigo-300 text-indigo-700">
            <TrendingDown className="h-5 w-5" strokeWidth={2} />
          </div>
          <div>
            <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">MRP · Phase 3</div>
            <h1 className="display font-bold tracking-tight text-2xl text-slate-900">Reorder Planning</h1>
            <div className="mono text-[11px] text-slate-500 mt-1">
              Avg consumption (last {lookback} d) · On Hand · On Order · Days Cover · Recommended SPO qty.
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 border border-slate-300 bg-white px-2 h-9">
            <Clock className="h-3.5 w-3.5 text-slate-400" />
            <label className="mono text-[10px] uppercase tracking-widest text-slate-500">Lookback</label>
            <select
              value={lookback}
              onChange={(e) => setLookback(Number(e.target.value))}
              className="text-xs mono bg-white border-0 outline-none focus:ring-0 cursor-pointer"
              data-testid="reorder-lookback"
            >
              {[7, 14, 30, 60, 90, 180].map((d) => <option key={d} value={d}>{d} days</option>)}
            </select>
          </div>
          <Button onClick={load} disabled={loading} variant="outline" className="rounded-none" data-testid="reorder-refresh">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Refresh"}
          </Button>
        </div>
      </div>

      {/* Selection bar */}
      {selected.size > 0 && (
        <div className="bg-blue-600 text-white px-4 py-2.5 flex items-center justify-between flex-wrap gap-3" data-testid="reorder-selection-bar">
          <div className="mono text-[11px] uppercase tracking-widest">
            {selected.size} component{selected.size === 1 ? "" : "s"} selected
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => setSelected(new Set())} className="mono text-[10px] uppercase tracking-widest px-3 py-1.5 border border-white/30 hover:bg-white/10" data-testid="reorder-selection-clear">Clear</button>
            <button
              onClick={bulkCreateSPO}
              className="mono text-[10px] uppercase tracking-widest px-3 py-1.5 bg-white text-blue-700 font-bold hover:bg-blue-50"
              data-testid="reorder-bulk-create-spo"
            >
              <FileText className="h-3.5 w-3.5 inline mr-1" /> Create SPO
            </button>
          </div>
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <KpiCard label="Tracked Components" value={allRows.length} accent="text-slate-900" icon={Boxes} />
        <KpiCard label="Need Reorder" value={totals.needReorder} accent="text-red-700" icon={AlertTriangle} testid="reorder-kpi-need" />
        <KpiCard label="Missing Policy" value={totals.noPolicy} accent="text-amber-700" icon={Settings2} testid="reorder-kpi-nopolicy" />
        <KpiCard label="Recommended Order Qty" value={Math.round(totals.totalRecommended).toLocaleString()} accent="text-indigo-700" icon={FileText} testid="reorder-kpi-recqty" />
      </div>

      <Card className="rounded-none border-slate-200">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex border border-slate-300 bg-white">
              <button onClick={() => setFilterMode("reorder")}
                className={`px-3 py-1.5 mono text-[10px] uppercase tracking-widest ${filterMode === "reorder" ? "bg-red-100 text-red-900 font-bold" : "text-slate-600 hover:bg-slate-50"}`}
                data-testid="reorder-filter-reorder">Need reorder</button>
              <button onClick={() => setFilterMode("all")}
                className={`px-3 py-1.5 mono text-[10px] uppercase tracking-widest border-l border-slate-300 ${filterMode === "all" ? "bg-slate-900 text-white font-bold" : "text-slate-600 hover:bg-slate-50"}`}
                data-testid="reorder-filter-all">All</button>
            </div>
            <div className="flex border border-slate-300 bg-white">
              {categories.map((c) => (
                <button key={c} onClick={() => setCategoryFilter(c)}
                  className={`px-3 py-1.5 mono text-[10px] uppercase tracking-widest ${categoryFilter === c ? "bg-slate-900 text-white font-bold" : "text-slate-600 hover:bg-slate-50"} ${c !== "all" ? "border-l border-slate-300" : ""}`}
                  data-testid={`reorder-cat-${c}`}>
                  {c === "all" ? "All categories" : c}
                </button>
              ))}
            </div>
          </div>
          <div className="relative w-72">
            <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <Input data-testid="reorder-search" placeholder="Search code, name, subtype…" value={query} onChange={(e) => setQuery(e.target.value)} className="rounded-none pl-8 h-9 text-sm" />
          </div>
        </div>

        {loading ? (
          <div className="p-10 flex items-center justify-center text-slate-400 mono text-xs">
            <Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading…
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-400 mono">
            {filterMode === "reorder"
              ? "🎉 No components currently below reorder point."
              : "No components match the filters."}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-white border-b border-slate-200">
                <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                  <th className="px-3 py-3 w-8"></th>
                  <th className="px-3 py-3 w-8">
                    <input
                      type="checkbox"
                      data-testid="reorder-select-all"
                      checked={filtered.length > 0 && filtered.every((r) => selected.has(r.component_id))}
                      onChange={(e) => {
                        const next = new Set(selected);
                        if (e.target.checked) {
                          filtered.forEach((r) => next.add(r.component_id));
                        } else {
                          filtered.forEach((r) => next.delete(r.component_id));
                        }
                        setSelected(next);
                      }}
                    />
                  </th>
                  <th className="px-3 py-3 min-w-[280px]">Component</th>
                  <th className="px-3 py-3 text-right">Avg / Month</th>
                  <th className="px-3 py-3 text-right">On Hand</th>
                  <th className="px-3 py-3 text-right">On Order</th>
                  <th className="px-3 py-3 text-right">Days Cover</th>
                  <th className="px-3 py-3 text-right">ROP</th>
                  <th className="px-3 py-3 text-right">Safety</th>
                  <th className="px-3 py-3 text-right">Lead (d)</th>
                  <th className="px-3 py-3 text-right border-l border-slate-200">Recommend</th>
                  <th className="px-3 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => (
                  <ReorderRow
                    key={r.component_id}
                    r={r}
                    open={expanded === r.component_id}
                    onToggle={() => setExpanded(expanded === r.component_id ? null : r.component_id)}
                    canEdit={canEdit}
                    onEdit={() => startEdit(r)}
                    onCreateSPO={() => createSPOFromRow(r)}
                    isSelected={selected.has(r.component_id)}
                    onToggleSelect={() => {
                      const next = new Set(selected);
                      if (next.has(r.component_id)) next.delete(r.component_id); else next.add(r.component_id);
                      setSelected(next);
                    }}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Policy editor */}
      <Dialog open={!!editing} onOpenChange={(v) => !v && setEditing(null)}>
        <DialogContent className="rounded-none max-w-lg" data-testid="reorder-policy-dialog">
          <DialogHeader>
            <DialogTitle className="display font-bold tracking-tight">
              Reorder Policy
              {editing && <div className="mono text-[10px] uppercase tracking-widest text-slate-500 mt-1">{editing.component_code} · {editing.component_name}</div>}
            </DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Safety Stock</Label>
              <Input data-testid="policy-safety" type="number" min="0" step="any" value={policyForm.safety_stock || 0} onChange={(e) => setPolicyForm({ ...policyForm, safety_stock: e.target.value })} className="mt-1 rounded-none mono" />
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Reorder Point</Label>
              <Input data-testid="policy-rop" type="number" min="0" step="any" value={policyForm.reorder_point || 0} onChange={(e) => setPolicyForm({ ...policyForm, reorder_point: e.target.value })} className="mt-1 rounded-none mono" />
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Reorder Qty</Label>
              <Input data-testid="policy-rqty" type="number" min="0" step="any" value={policyForm.reorder_qty || 0} onChange={(e) => setPolicyForm({ ...policyForm, reorder_qty: e.target.value })} className="mt-1 rounded-none mono" />
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Lead Time (d)</Label>
              <Input data-testid="policy-lead" type="number" min="0" step="1" value={policyForm.lead_time_days || 0} onChange={(e) => setPolicyForm({ ...policyForm, lead_time_days: e.target.value })} className="mt-1 rounded-none mono" placeholder="0 = use supplier's" />
            </div>
            <div className="col-span-2">
              <Label className="mono text-[10px] uppercase tracking-widest">Preferred Supplier</Label>
              <select
                value={policyForm.preferred_supplier_id || ""}
                onChange={(e) => setPolicyForm({ ...policyForm, preferred_supplier_id: e.target.value })}
                className="mt-1 w-full h-10 border border-slate-300 px-2 text-sm bg-white rounded-none"
                data-testid="policy-supplier"
              >
                <option value="">— none —</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>{s.code} · {s.name}{s.lead_time_days ? ` (LT ${s.lead_time_days} d)` : ""}</option>
                ))}
              </select>
            </div>
          </div>
          <DialogFooter>
            <Button onClick={savePolicy} className="rounded-none bg-[#0052CC] hover:bg-[#0043A6] w-full h-11" data-testid="policy-save">
              Save Policy
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CreatePRDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        prefillLines={prefillLines}
        prefillSupplierId={prefillSupplier}
        onCreated={() => { setPrefillLines([]); setPrefillSupplier(""); setSelected(new Set()); load(); }}
      />

      <BulkCreateSPODialog
        open={bulkOpen}
        onOpenChange={setBulkOpen}
        prefillLines={bulkLines}
        onCreated={() => { setBulkLines([]); setSelected(new Set()); load(); }}
      />
    </div>
  );
}

function KpiCard({ label, value, accent, icon: Icon, testid }) {
  return (
    <Card className="rounded-none border-slate-200 p-4" data-testid={testid}>
      <div className="flex items-start justify-between">
        <div>
          <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">{label}</div>
          <div className={`display text-3xl font-black tracking-tighter tabular-nums mt-1 ${accent}`}>{value}</div>
        </div>
        <Icon className="h-5 w-5 text-slate-300" />
      </div>
    </Card>
  );
}

function ReorderRow({ r, open, onToggle, canEdit, onEdit, onCreateSPO, isSelected, onToggleSelect }) {
  const noPolicy = (r.reorder_point || 0) === 0;
  const coverColor = r.days_cover === null ? "text-slate-400"
    : r.days_cover < r.effective_lead_time_days ? "text-red-700 font-bold"
    : r.days_cover < r.effective_lead_time_days * 2 ? "text-amber-700 font-bold"
    : "text-emerald-700";

  return (
    <>
      <tr className={`border-b border-slate-100 ${r.needs_reorder ? "bg-red-50/30 hover:bg-red-50/60" : "hover:bg-slate-50"} ${isSelected ? "bg-blue-50" : ""}`} data-testid={`reorder-row-${r.component_code}`}>
        <td className="px-3 py-2.5 align-top">
          <button onClick={onToggle} className="text-slate-400 hover:text-slate-700" data-testid={`reorder-expand-${r.component_code}`}>
            {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
        </td>
        <td className="px-3 py-2.5 align-top">
          <input
            type="checkbox"
            checked={isSelected}
            onChange={onToggleSelect}
            data-testid={`reorder-select-${r.component_code}`}
          />
        </td>
        <td className="px-3 py-2.5 min-w-[280px]">
          <div className="mono font-bold text-slate-900 text-sm">{r.component_code}</div>
          <div className="text-[12px] text-slate-700 leading-snug">{r.component_name}</div>
          <div className="mono text-[9px] uppercase tracking-widest text-slate-400 mt-0.5">{r.category}{r.subtype ? ` · ${r.subtype}` : ""}</div>
        </td>
        <td className="px-3 py-2.5 text-right mono tabular-nums text-slate-700">{r.avg_daily_use > 0 ? (r.avg_daily_use * 30).toFixed(0) : "—"}</td>
        <td className="px-3 py-2.5 text-right mono tabular-nums font-bold text-slate-900">{Math.round(r.on_hand).toLocaleString()}</td>
        <td className="px-3 py-2.5 text-right mono tabular-nums text-blue-700">{r.on_order > 0 ? Math.round(r.on_order).toLocaleString() : "—"}</td>
        <td className={`px-3 py-2.5 text-right mono tabular-nums ${coverColor}`}>
          {r.days_cover === null ? "—" : (r.days_cover >= 365 ? "365+" : `${r.days_cover} d`)}
        </td>
        <td className="px-3 py-2.5 text-right mono tabular-nums text-slate-700">{r.reorder_point || "—"}</td>
        <td className="px-3 py-2.5 text-right mono tabular-nums text-slate-700">{r.safety_stock || "—"}</td>
        <td className="px-3 py-2.5 text-right mono tabular-nums text-slate-700">{r.effective_lead_time_days || "—"}</td>
        <td className="px-3 py-2.5 text-right mono tabular-nums border-l border-slate-200">
          {r.needs_reorder ? (
            <span className="font-bold text-red-700 text-base">{Math.round(r.recommended_qty).toLocaleString()}</span>
          ) : noPolicy ? (
            <span className="mono text-[10px] uppercase tracking-widest text-amber-700">no policy</span>
          ) : (
            <span className="mono text-[10px] uppercase tracking-widest text-emerald-700 inline-flex items-center gap-1"><CheckCircle2 className="h-3 w-3" />ok</span>
          )}
        </td>
        <td className="px-3 py-2.5 text-right">
          {canEdit && (
            <div className="flex justify-end gap-1">
              {r.needs_reorder && (
                <button onClick={onCreateSPO} title="Create SPO" className="p-1.5 text-blue-700 hover:text-blue-900" data-testid={`reorder-create-spo-${r.component_code}`}>
                  <FileText className="h-4 w-4" />
                </button>
              )}
              <button onClick={onEdit} title="Edit policy" className="p-1.5 text-slate-500 hover:text-[#0052CC]" data-testid={`reorder-edit-${r.component_code}`}>
                <Settings2 className="h-4 w-4" />
              </button>
            </div>
          )}
        </td>
      </tr>
      {open && (
        <tr className="border-b border-slate-100 bg-slate-50/50">
          <td></td>
          <td></td>
          <td colSpan={10} className="px-3 py-3">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
              <div>
                <div className="mono text-[10px] uppercase tracking-widest text-slate-500 mb-2">Consumption</div>
                <div className="space-y-1 text-slate-700">
                  <div>Used in last <strong>{r.used_in_window}</strong> pcs in window</div>
                  <div>Avg/month: <strong className="mono tabular-nums">{(r.avg_daily_use * 30).toFixed(1)}</strong></div>
                  <div>Days cover: <strong className="mono tabular-nums">{r.days_cover === null ? "—" : r.days_cover}</strong></div>
                  {r.stockout_date && <div>Projected stock-out: <strong className="text-red-700 mono tabular-nums">{r.stockout_date}</strong></div>}
                </div>
              </div>
              <div>
                <div className="mono text-[10px] uppercase tracking-widest text-slate-500 mb-2">Policy</div>
                <div className="space-y-1 text-slate-700">
                  <div>Safety stock: <strong className="mono tabular-nums">{r.safety_stock || "—"}</strong></div>
                  <div>Reorder point: <strong className="mono tabular-nums">{r.reorder_point || "—"}</strong></div>
                  <div>Reorder qty: <strong className="mono tabular-nums">{r.reorder_qty || "—"}</strong></div>
                  <div>Lead time: <strong className="mono tabular-nums">{r.effective_lead_time_days || "—"}d</strong>{r.lead_time_days === 0 && r.effective_lead_time_days > 0 && <span className="text-slate-400"> (from supplier)</span>}</div>
                  <div>Preferred supplier: <strong>{r.preferred_supplier_name || "—"}</strong></div>
                </div>
              </div>
              <div>
                <div className="mono text-[10px] uppercase tracking-widest text-slate-500 mb-2">Open SPOs ({(r.on_order_breakup || []).length})</div>
                {(r.on_order_breakup || []).length === 0 ? (
                  <div className="text-slate-400 mono text-[11px]">No open SPOs for this component.</div>
                ) : (
                  <div className="space-y-1">
                    {r.on_order_breakup.map((o, i) => (
                      <div key={i} className="flex items-center justify-between">
                        <span className="mono font-bold text-slate-900">{o.pr_number}</span>
                        <span className="text-slate-600 truncate mx-2 text-[11px]">{o.supplier_name}</span>
                        <span className="mono tabular-nums text-blue-700">+{Math.round(o.qty).toLocaleString()}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
