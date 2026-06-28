import { useEffect, useMemo, useState } from "react";
import api from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { AlertTriangle, Search, Loader2, ChevronDown, ChevronRight, Boxes, CheckCircle2, FileText } from "lucide-react";
import { toast } from "sonner";
import CreatePRDialog from "@/components/CreatePRDialog";
import BulkCreateSPODialog from "@/components/BulkCreateSPODialog";

/**
 * MRP — Shortages Dashboard (Phase 1c).
 *
 * Answers the question: "Can we fulfill every active customer PO from
 * current inventory?" For each component used by any open / in-progress PO,
 * we compute Required (across all active POs, net of already-packed units)
 * vs On Hand (live stock — Machine + Polish for Hardware, opening + adjustments
 * minus consumption for non-HW) and surface a shortage row with the affected
 * POs and earliest required-by date.
 *
 *  Critical = shortage > 0 (red). Comfortable = on-hand ≥ required (green).
 */
export default function MRPShortages() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [filterMode, setFilterMode] = useState("shortages"); // "shortages" | "all"
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [subtypeFilter, setSubtypeFilter] = useState("all");
  const [selected, setSelected] = useState(new Set()); // keys: `${component_id}|${scope}`
  const [prefillLines, setPrefillLines] = useState([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkLines, setBulkLines] = useState([]);

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await api.get("/mrp/shortages");
      setData(data);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to load shortages");
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  const allRows = data?.rows || [];

  const categories = useMemo(() => {
    // Always include Tools & Consumables so users see the bucket even
    // before adding any T&C component (their demand is burn-rate-driven).
    const set = new Set([
      ...allRows.map((r) => r.category).filter(Boolean),
      "Tools & Consumables",
    ]);
    return ["all", ...Array.from(set).sort()];
  }, [allRows]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allRows.filter((r) => {
      if (filterMode === "shortages" && r.shortage <= 0) return false;
      if (categoryFilter !== "all" && r.category !== categoryFilter) return false;
      if (subtypeFilter !== "all") {
        const s = (r.subtype || "").trim();
        if (subtypeFilter === "(no subtype)" ? s !== "" : s !== subtypeFilter) return false;
      }
      if (q) {
        const hay = `${r.component_code} ${r.component_name} ${r.scope} ${r.subtype || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allRows, query, filterMode, categoryFilter, subtypeFilter]);

  // Subtype chips: only when a specific category is picked. Always include an
  // "All" entry and a "(no subtype)" bucket for unsubtyped components.
  const subtypeOptions = useMemo(() => {
    if (categoryFilter === "all") return [];
    const inCat = allRows.filter((r) => r.category === categoryFilter);
    const present = [...new Set(inCat.map((r) => (r.subtype || "").trim()))];
    const named = present.filter(Boolean).sort();
    const hasBlank = present.includes("");
    return ["all", ...named, ...(hasBlank ? ["(no subtype)"] : [])];
  }, [allRows, categoryFilter]);

  // Reset subtype filter when category changes
  useEffect(() => { setSubtypeFilter("all"); }, [categoryFilter]);

  const totals = useMemo(() => {
    const shortCount = allRows.filter((r) => r.shortage > 0).length;
    const okCount = allRows.length - shortCount;
    const totalShort = allRows.reduce((s, r) => s + (r.shortage || 0), 0);
    return { shortCount, okCount, totalShort };
  }, [allRows]);

  return (
    <div className="p-6 lg:p-10 space-y-6" data-testid="mrp-shortages-page">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="flex items-start gap-3">
          <div className="h-10 w-10 flex items-center justify-center bg-amber-50 border border-amber-300 text-amber-700">
            <AlertTriangle className="h-5 w-5" strokeWidth={2} />
          </div>
          <div>
            <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">MRP · Material Requirements Planning</div>
            <h1 className="display font-bold tracking-tight text-2xl text-slate-900">Shortages Dashboard</h1>
            <div className="mono text-[11px] text-slate-500 mt-1">
              Required across all active POs minus current on-hand stock. Hardware scoped per client; Assembly · Fasteners · Packaging shared global pool.
            </div>
          </div>
        </div>
        <Button onClick={load} disabled={loading} variant="outline" className="rounded-none" data-testid="mrp-refresh">
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Refresh"}
        </Button>
      </div>

      {/* Selection bar */}
      {selected.size > 0 && (
        <div className="bg-blue-600 text-white px-4 py-2.5 flex items-center justify-between flex-wrap gap-3 -mx-6 lg:-mx-10 px-6 lg:px-10" data-testid="mrp-selection-bar">
          <div className="mono text-[11px] uppercase tracking-widest">
            {selected.size} component{selected.size === 1 ? "" : "s"} selected
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => setSelected(new Set())} className="mono text-[10px] uppercase tracking-widest px-3 py-1.5 border border-white/30 hover:bg-white/10" data-testid="mrp-selection-clear">Clear</button>
            <button
              onClick={() => {
                const rowsByKey = new Map(allRows.map((r) => [`${r.component_id}|${r.scope}`, r]));
                const lines = [...selected]
                  .map((k) => rowsByKey.get(k))
                  .filter(Boolean)
                  .map((r) => ({
                    component_id: r.component_id,
                    qty: Math.max(0, Math.ceil((r.shortage || r.required) - (r.on_order_qty || 0))),
                    scope: r.scope,
                    component_code: r.component_code,
                    component_name: r.component_name,
                    category: r.category,
                    subtype: r.subtype,
                    preferred_supplier_id: r.preferred_supplier_id || "",
                    preferred_supplier_code: r.preferred_supplier_code || "",
                    preferred_supplier_name: r.preferred_supplier_name || "",
                    on_order_qty: r.on_order_qty || 0,
                    on_order_pos: r.on_order_pos || [],
                    original_required_qty: Math.ceil(r.shortage || r.required),
                  }));
                setBulkLines(lines);
                setBulkOpen(true);
              }}
              className="mono text-[10px] uppercase tracking-widest px-3 py-1.5 bg-white text-blue-700 font-bold hover:bg-blue-50"
              data-testid="mrp-create-pr-btn"
            >
              <FileText className="h-3.5 w-3.5 inline mr-1" /> Create SPO
            </button>
          </div>
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <KpiCard label="Active POs" value={data?.po_count ?? "—"} accent="text-slate-900" icon={Boxes} />
        <KpiCard label="Components Short" value={totals.shortCount} accent="text-red-700" icon={AlertTriangle} testid="mrp-kpi-short" />
        <KpiCard label="Components OK" value={totals.okCount} accent="text-emerald-700" icon={CheckCircle2} testid="mrp-kpi-ok" />
        <KpiCard label="Total Short Pieces" value={Math.round(totals.totalShort).toLocaleString()} accent="text-red-700" icon={AlertTriangle} testid="mrp-kpi-total-short" />
      </div>

      <Card className="rounded-none border-slate-200">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex border border-slate-300 bg-white">
              <button onClick={() => setFilterMode("shortages")}
                className={`px-3 py-1.5 mono text-[10px] uppercase tracking-widest ${filterMode === "shortages" ? "bg-amber-100 text-amber-900 font-bold" : "text-slate-600 hover:bg-slate-50"}`}
                data-testid="mrp-filter-shortages">Shortages only</button>
              <button onClick={() => setFilterMode("all")}
                className={`px-3 py-1.5 mono text-[10px] uppercase tracking-widest border-l border-slate-300 ${filterMode === "all" ? "bg-slate-900 text-white font-bold" : "text-slate-600 hover:bg-slate-50"}`}
                data-testid="mrp-filter-all">All components</button>
            </div>
            <div className="flex border border-slate-300 bg-white">
              {categories.map((c) => (
                <button key={c} onClick={() => setCategoryFilter(c)}
                  className={`px-3 py-1.5 mono text-[10px] uppercase tracking-widest ${categoryFilter === c ? "bg-slate-900 text-white font-bold" : "text-slate-600 hover:bg-slate-50"} ${c !== "all" ? "border-l border-slate-300" : ""}`}
                  data-testid={`mrp-cat-${c}`}>
                  {c === "all" ? "All categories" : c}
                </button>
              ))}
            </div>
          </div>
          <div className="relative w-72">
            <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <Input data-testid="mrp-search" placeholder="Search code, name, subtype…" value={query} onChange={(e) => setQuery(e.target.value)} className="rounded-none pl-8 h-9 text-sm" />
          </div>
        </div>

        {/* Subtype chip row — only when a specific category is picked */}
        {subtypeOptions.length > 0 && (
          <div className="px-4 py-2.5 border-b border-slate-200 bg-white flex items-center gap-2 flex-wrap" data-testid="mrp-subtype-bar">
            <span className="mono text-[10px] uppercase tracking-widest text-slate-500 mr-1">{categoryFilter} subtypes:</span>
            {subtypeOptions.map((s) => (
              <button key={s} onClick={() => setSubtypeFilter(s)} data-testid={`mrp-subtype-${s}`}
                className={`px-2.5 py-1 mono text-[10px] uppercase tracking-widest border ${
                  subtypeFilter === s
                    ? "bg-blue-600 text-white border-blue-600"
                    : s === "(no subtype)"
                      ? "border-dashed border-slate-300 bg-slate-50 text-slate-500 hover:border-slate-500"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                }`}>
                {s === "all" ? "All" : s}
              </button>
            ))}
          </div>
        )}

        {loading ? (
          <div className="p-10 flex items-center justify-center text-slate-400 mono text-xs">
            <Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading…
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-400 mono">
            {filterMode === "shortages" ? "🎉 No shortages — every component covered by current stock." : "No components match the filters."}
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
                      data-testid="mrp-select-all"
                      checked={filtered.length > 0 && filtered.every((r) => selected.has(`${r.component_id}|${r.scope}`))}
                      onChange={(e) => {
                        const next = new Set(selected);
                        if (e.target.checked) {
                          filtered.forEach((r) => next.add(`${r.component_id}|${r.scope}`));
                        } else {
                          filtered.forEach((r) => next.delete(`${r.component_id}|${r.scope}`));
                        }
                        setSelected(next);
                      }}
                    />
                  </th>
                  <th className="px-3 py-3 min-w-[320px]">Component</th>
                  <th className="px-3 py-3">Category</th>
                  <th className="px-3 py-3">Scope</th>
                  <th className="px-3 py-3 text-right">Required</th>
                  <th className="px-3 py-3 text-right">On Hand</th>
                  <th className="px-3 py-3 text-right">Shortage</th>
                  <th className="px-3 py-3 text-right border-l border-slate-200" title="Qty already on open Supplier POs (draft / sent / partial)">On Order</th>
                  <th className="px-3 py-3">Need By</th>
                  <th className="px-3 py-3 max-w-[280px]">Affected POs</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => (
                  <ShortageRow
                    key={`${r.component_id}|${r.scope}`}
                    r={r}
                    isSelected={selected.has(`${r.component_id}|${r.scope}`)}
                    onToggleSelect={() => {
                      const k = `${r.component_id}|${r.scope}`;
                      const next = new Set(selected);
                      if (next.has(k)) next.delete(k); else next.add(k);
                      setSelected(next);
                    }}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <CreatePRDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        prefillLines={prefillLines}
        onCreated={() => { setSelected(new Set()); load(); }}
      />

      <BulkCreateSPODialog
        open={bulkOpen}
        onOpenChange={setBulkOpen}
        prefillLines={bulkLines}
        onCreated={() => { setSelected(new Set()); setBulkLines([]); load(); }}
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

function ShortageRow({ r, isSelected, onToggleSelect }) {
  const [open, setOpen] = useState(false);
  const [onOrderOpen, setOnOrderOpen] = useState(false);
  const isShort = r.shortage > 0;
  const isBurn = r.demand_basis === "burn_rate";

  // Group affected POs by client_code for the right-side chip cell
  const posByClient = (r.affected_pos || []).reduce((acc, p) => {
    const k = p.client_code || "—";
    if (!acc[k]) acc[k] = new Set();
    acc[k].add(p.po_number);
    return acc;
  }, {});
  const clientGroups = Object.entries(posByClient)
    .map(([cc, set]) => ({ client_code: cc, po_numbers: [...set] }))
    .sort((a, b) => a.client_code.localeCompare(b.client_code));

  return (
    <>
      <tr className={`border-b border-slate-100 ${isShort ? "hover:bg-red-50/40" : "hover:bg-emerald-50/40"} ${isSelected ? "bg-blue-50" : ""}`} data-testid={`mrp-row-${r.component_code}`}>
        <td className="px-3 py-2.5 align-top">
          <button onClick={() => setOpen((v) => !v)} className="text-slate-400 hover:text-slate-700" data-testid={`mrp-expand-${r.component_code}`}>
            {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
        </td>
        <td className="px-3 py-2.5 align-top">
          <input
            type="checkbox"
            checked={isSelected}
            onChange={onToggleSelect}
            data-testid={`mrp-select-${r.component_code}`}
          />
        </td>
        <td className="px-3 py-2.5 min-w-[320px]">
          <div className="mono font-bold text-slate-900 text-sm">{r.component_code}</div>
          <div className="text-[12px] text-slate-700 leading-snug">{r.component_name}</div>
          {r.subtype && <div className="mono text-[9px] uppercase tracking-widest text-slate-400 mt-0.5">{r.subtype}</div>}
        </td>
        <td className="px-3 py-2.5 mono text-[11px] text-slate-700">{r.category || "—"}</td>
        <td className="px-3 py-2.5">
          <span className={`mono text-[10px] uppercase tracking-widest px-1.5 py-0.5 font-bold ${r.scope === "GLOBAL" ? "bg-slate-200 text-slate-700" : "bg-blue-100 text-blue-800"}`}>
            {r.scope === "GLOBAL" ? "Global" : r.scope}
          </span>
        </td>
        <td className="px-3 py-2.5 text-right mono tabular-nums font-bold text-slate-900">
          {Math.round(r.required).toLocaleString()}
          {isBurn && (
            <div className="mono text-[9px] uppercase tracking-widest text-violet-600 font-normal" title="Demand projected from monthly burn rate (Stores Issue history) over lead-time + 30 days">
              burn × {((r.on_hand_detail?.forward_window_days || 30))}d
            </div>
          )}
        </td>
        <td className="px-3 py-2.5 text-right mono tabular-nums">
          {isShort ? <span className="text-amber-700">{Math.round(r.on_hand).toLocaleString()}</span>
                   : <span className="text-emerald-700">{Math.round(r.on_hand).toLocaleString()}</span>}
        </td>
        <td className="px-3 py-2.5 text-right mono tabular-nums">
          {isShort
            ? <span className="font-bold text-red-700 text-base">{Math.round(r.shortage).toLocaleString()}</span>
            : <span className="text-emerald-700 mono text-xs uppercase tracking-widest">covered</span>}
        </td>
        <td className="px-3 py-2.5 text-right mono tabular-nums border-l border-slate-200" data-testid={`mrp-on-order-${r.component_code}`}>
          {r.on_order_qty > 0 ? (
            <button
              type="button"
              onClick={() => setOnOrderOpen((v) => !v)}
              className="font-bold text-orange-700 hover:underline cursor-pointer"
            >
              {Math.round(r.on_order_qty).toLocaleString()}
              <span className="ml-1 mono text-[9px] uppercase tracking-widest text-orange-600 bg-orange-50 border border-orange-200 px-1 py-0.5 align-middle">
                {(r.on_order_pos || []).length} SPO{(r.on_order_pos || []).length === 1 ? "" : "s"}
              </span>
            </button>
          ) : (
            <span className="text-slate-300">—</span>
          )}
        </td>
        <td className="px-3 py-2.5 mono text-[11px] tabular-nums text-slate-700">{isBurn ? <span className="text-slate-400">n/a</span> : (r.earliest_required_by || "—")}</td>
        <td className="px-3 py-2.5 max-w-[320px]">
          {isBurn ? (
            <div className="flex flex-wrap items-center gap-1.5" data-testid={`mrp-burn-row-${r.component_code}`}>
              <span className="mono text-[9px] uppercase tracking-widest px-1.5 py-0.5 bg-violet-100 text-violet-800 font-bold border border-violet-200">Burn Rate</span>
              <span className="mono text-[11px] tabular-nums font-bold text-slate-900">{Math.round(r.monthly_burn || 0).toLocaleString()} / mo</span>
              <span className="mono text-[10px] text-slate-500">(last {r.on_hand_detail?.lookback_days || 90}d)</span>
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              {clientGroups.slice(0, 4).map((g) => (
                <div key={g.client_code} className="flex items-center gap-1.5 flex-wrap" data-testid={`mrp-affected-client-${r.component_code}-${g.client_code}`}>
                  <span className="mono text-[9px] uppercase tracking-widest px-1 py-0.5 bg-blue-100 text-blue-800 font-bold border border-blue-200">{g.client_code}</span>
                  {g.po_numbers.slice(0, 3).map((pn) => (
                    <span key={pn} className="mono text-[10px] uppercase tracking-widest px-1.5 py-0.5 bg-slate-100 text-slate-700 border border-slate-200">{pn}</span>
                  ))}
                  {g.po_numbers.length > 3 && (
                    <span className="mono text-[10px] text-slate-500">+{g.po_numbers.length - 3}</span>
                  )}
                </div>
              ))}
              {clientGroups.length > 4 && (
                <span className="mono text-[10px] text-slate-500">+{clientGroups.length - 4} more clients</span>
              )}
            </div>
          )}
        </td>
      </tr>
      {onOrderOpen && (
        <tr className="border-b border-orange-100 bg-orange-50/30" data-testid={`mrp-on-order-detail-${r.component_code}`}>
          <td></td>
          <td></td>
          <td colSpan={9} className="px-3 py-3">
            <div className="border border-orange-200 bg-orange-50 p-3">
              <div className="mono text-[10px] uppercase tracking-widest text-orange-700 font-bold mb-1.5 flex items-center gap-1.5">
                <span className="inline-block w-2 h-2 bg-orange-500" /> Already on order ({Math.round(r.on_order_qty).toLocaleString()} pcs)
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-orange-700 mono text-[10px] uppercase tracking-widest border-b border-orange-200">
                    <th className="py-1 pr-3">SPO</th>
                    <th className="py-1 pr-3">Supplier</th>
                    <th className="py-1 pr-3">Status</th>
                    <th className="py-1 pr-3 text-right">Remaining qty</th>
                  </tr>
                </thead>
                <tbody>
                  {(r.on_order_pos || []).map((p, i) => (
                    <tr key={i} className="border-b border-orange-100">
                      <td className="py-1 pr-3 mono font-bold text-orange-900">{p.pr_number || "—"}</td>
                      <td className="py-1 pr-3 mono text-slate-700">{p.supplier_name || "—"}</td>
                      <td className="py-1 pr-3 mono text-[10px] uppercase tracking-widest text-slate-600">{p.status || ""}</td>
                      <td className="py-1 pr-3 text-right mono tabular-nums font-bold">{Math.round(p.qty).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </td>
        </tr>
      )}
      {open && (
        <tr className="border-b border-slate-100 bg-slate-50/50">
          <td></td>
          <td></td>
          <td colSpan={9} className="px-3 py-3">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div>
                <div className="mono text-[10px] uppercase tracking-widest text-slate-500 mb-2">On-hand breakdown</div>
                <table className="text-xs">
                  <tbody>
                    {Object.entries(r.on_hand_detail || {}).map(([k, v]) => (
                      <tr key={k}><td className="py-1 pr-4 text-slate-500 mono">{k.replace(/_/g, " ")}</td><td className="py-1 mono tabular-nums font-bold">{Math.round(v).toLocaleString()}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div>
                <div className="mono text-[10px] uppercase tracking-widest text-slate-500 mb-2">Affected PO line items ({r.affected_pos.length})</div>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-500 mono text-[10px] uppercase tracking-widest border-b border-slate-200">
                      <th className="py-1 pr-3">PO</th>
                      <th className="py-1 pr-3">Client</th>
                      <th className="py-1 pr-3">SKU</th>
                      <th className="py-1 pr-3 text-right">Remaining SKUs</th>
                      <th className="py-1 pr-3 text-right">Component qty</th>
                      <th className="py-1">Delivery</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.affected_pos.map((a, i) => (
                      <tr key={i} className="border-b border-slate-100">
                        <td className="py-1 pr-3 mono font-bold text-slate-900">{a.po_number}</td>
                        <td className="py-1 pr-3 mono text-slate-700">{a.client_code}</td>
                        <td className="py-1 pr-3 mono text-slate-700">{a.sku_code}</td>
                        <td className="py-1 pr-3 text-right mono tabular-nums">{Math.round(a.remaining_skus).toLocaleString()}</td>
                        <td className="py-1 pr-3 text-right mono tabular-nums font-bold">{Math.round(a.qty_needed).toLocaleString()}</td>
                        <td className="py-1 mono text-[11px] tabular-nums text-slate-700">{a.delivery_date || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
