import { useEffect, useState, Fragment } from "react";
import { useParams, Link } from "react-router-dom";
import api from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Input } from "@/components/ui/input";
import { ArrowLeft, Camera, AlertTriangle, Search, ChevronDown, ChevronRight, CheckCircle2, Undo2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { COMPONENT_CATEGORIES, BOM_CATEGORIES } from "@/lib/constants";

const STAGES = [
  { key: "forging_check", label: "Forging / Casting" },
  { key: "machining_check", label: "Machining" },
  { key: "polishing_check", label: "Polishing" },
  { key: "finishing_check", label: "Finishing" },
  { key: "assembly", label: "Assembly" },
  { key: "final_checking", label: "Final Checking" },
  { key: "packing", label: "Packing" },
];

// Bulk stages (aggregated across SKUs by component)
const BULK_STAGES = ["forging_check", "machining_check", "polishing_check"];

const CATEGORY_ACCENTS = {
  "Hardware":  { bar: "bg-[#0052CC]",     chip: "bg-[#0052CC]/10 text-[#0052CC] border-[#0052CC]/30" },
  "Assembly":  { bar: "bg-emerald-600",   chip: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  "Fasteners": { bar: "bg-amber-600",     chip: "bg-amber-50 text-amber-800 border-amber-200" },
  "Packaging": { bar: "bg-blue-600",      chip: "bg-blue-50 text-blue-800 border-blue-200" },
  // Back-compat for any legacy category names that may still appear in older data
  "Hardware Items": { bar: "bg-[#0052CC]", chip: "bg-[#0052CC]/10 text-[#0052CC] border-[#0052CC]/30" },
  "Assembly Items": { bar: "bg-emerald-600", chip: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  "Packing Items":  { bar: "bg-amber-600", chip: "bg-amber-50 text-amber-800 border-amber-200" },
};

// Category labels (shown next to "Requirement" in the section header)
const CATEGORY_LABELS = {
  "Hardware":  "Hardware Requirement",
  "Assembly":  "Assembly Item Requirement",
  "Fasteners": "Fastener Requirement",
  "Packaging": "Packaging Requirement",
};

function emptyStage() { return { accepted: 0, rejected: 0 }; }

/**
 * Group breakdown rows by component, and within each component
 * sub-group Finishing stage by finish type. For Hardware rows the backend
 * now returns a pre-computed `finish_breakdown[]` (since hardware entries are
 * bulk-per-component, not per-SKU). For non-hardware rows we fall back to the
 * SKU's finish attribute.
 */
function groupByComponent(rows, skuFinish) {
  const map = new Map();
  for (const r of rows) {
    const key = r.component_id;
    if (!map.has(key)) {
      const agg = {};
      for (const s of BULK_STAGES) agg[s] = emptyStage();
      map.set(key, {
        component_id: r.component_id,
        component_code: r.component_code,
        component_name: r.component_name,
        component_category: r.component_category,
        total_required: 0,
        bulk: agg,
        finishGroups: {}, // finish -> { required, accepted, rejected, sku_codes }
      });
    }
    const g = map.get(key);
    g.total_required += r.required;
    for (const s of BULK_STAGES) {
      g.bulk[s].accepted += r.stages[s].accepted;
      g.bulk[s].rejected += r.stages[s].rejected;
    }
    if (Array.isArray(r.finish_breakdown) && r.finish_breakdown.length > 0) {
      // Hardware path — backend already split Finishing stage by finish
      for (const fb of r.finish_breakdown) {
        const finish = fb.finish || "—";
        if (!g.finishGroups[finish]) {
          g.finishGroups[finish] = { finish, required: 0, accepted: 0, rejected: 0, sku_codes: [] };
        }
        const fg = g.finishGroups[finish];
        fg.required += fb.required || 0;
        fg.accepted += fb.accepted || 0;
        fg.rejected += fb.rejected || 0;
        for (const sc of (fb.sku_codes || [])) {
          if (!fg.sku_codes.includes(sc)) fg.sku_codes.push(sc);
        }
      }
    } else {
      // Non-hardware fallback (per-SKU rows)
      const finish = skuFinish[r.sku_code] || "—";
      if (!g.finishGroups[finish]) {
        g.finishGroups[finish] = { finish, required: 0, accepted: 0, rejected: 0, sku_codes: [] };
      }
      const fg = g.finishGroups[finish];
      fg.required += r.required;
      fg.accepted += r.stages.finishing_check.accepted;
      fg.rejected += r.stages.finishing_check.rejected;
      if (!fg.sku_codes.includes(r.sku_code)) fg.sku_codes.push(r.sku_code);
    }
  }
  return Array.from(map.values());
}

/**
 * Per-SKU Assembly + Final-Checking + Packing progress, sourced directly from the
 * backend `sku_progress[]` payload — same data the dedicated entry pages use
 * (Assembly / Final Checking / Packing summary endpoints).
 *
 * Fallback to per-SKU breakdown rows is no longer needed because hardware entries
 * are bulk-per-component (sku_code="*") in the breakdown.
 */
function perSkuProgress(skuProgress, poItems) {
  const byCode = new Map((skuProgress || []).map((s) => [s.sku_code, s]));
  return poItems.map((it) => {
    const sp = byCode.get(it.sku_code);
    if (!sp) {
      return {
        ...it, assembled: 0, finalChecked: 0, packed: 0,
        assemblyNG: 0, finalCheckNG: 0, packingNG: 0,
        readyToAssemble: 0, starved: false, capped: false, bottleneck: null,
        remaining: it.qty, hasActivity: false, noBom: true,
      };
    }
    const assembled = sp.assembled_ok || 0;
    const finalChecked = sp.final_checked_ok || 0;
    const packed = sp.packed_ok || 0;
    const remaining = Math.max(0, it.qty - assembled);
    // `max_assemblable_now` is the live ceiling computed by the backend
    // (min of available_in_finish / qty_per_sku across all BOM components).
    const maxNow = sp.max_assemblable_now || 0;
    const readyToAssemble = Math.max(0, maxNow);
    const hasActivity = assembled + finalChecked + packed + (sp.assembled_ng||0) + (sp.final_checked_ng||0) + (sp.packed_ng||0) > 0;
    const shortCodes = sp.short_components || [];
    const starved = remaining > 0 && readyToAssemble === 0;
    const capped = !starved && remaining > 0 && readyToAssemble < remaining;
    const bottleneck = shortCodes.length > 0
      ? { code: shortCodes.join(", "), ready: maxNow }
      : null;
    return {
      ...it,
      assembled, finalChecked, packed,
      assemblyNG: sp.assembled_ng || 0,
      finalCheckNG: sp.final_checked_ng || 0,
      packingNG: sp.packed_ng || 0,
      cartonCode: sp.carton_code || "",
      cartonPieces: sp.carton_pieces || 0,
      cartonsPacked: sp.cartons_packed || 0,
      readyToAssemble, starved, capped, bottleneck, remaining, hasActivity, noBom: false,
    };
  });
}

export default function PODetail() {
  const { poId } = useParams();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [entries, setEntries] = useState([]);
  const [coverage, setCoverage] = useState({ rows: [], totals: null });
  const [tableVisibility, setTableVisibility] = useState({
    Hardware: true,
    Assembly: true,
    Fasteners: true,
    Packaging: true,
  });
  const toggleTable = (cat) =>
    setTableVisibility((prev) => ({ ...prev, [cat]: !prev[cat] }));

  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const refreshStatus = async () => {
    try {
      const { data } = await api.get(`/pos/${poId}/status`);
      setData(data);
    } catch (e) { /* swallow */ }
  };
  const confirmPO = async () => {
    setLifecycleBusy(true);
    try {
      await api.post(`/pos/${poId}/confirm`);
      toast.success("PO confirmed · now counted toward MRP demand");
      await refreshStatus();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Confirm failed");
    } finally { setLifecycleBusy(false); }
  };
  const revertPO = async () => {
    setLifecycleBusy(true);
    try {
      await api.post(`/pos/${poId}/revert-to-draft`);
      toast.success("PO reverted to draft · no longer reserves inventory");
      await refreshStatus();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Revert failed");
    } finally { setLifecycleBusy(false); }
  };

  useEffect(() => {
    (async () => {
      try {
        const [s, e, c] = await Promise.all([
          api.get(`/pos/${poId}/status`),
          api.get(`/production-entries`, { params: { po_id: poId, limit: 50 } }),
          api.get(`/po/${poId}/coverage`),
        ]);
        setData(s.data);
        setEntries(e.data);
        setCoverage(c.data || { rows: [], totals: null });
      } finally {
        setLoading(false);
      }
    })();
  }, [poId]);

  if (loading) return <div className="p-10 text-slate-500 mono text-xs">Loading…</div>;
  if (!data) return null;

  const { po, breakdown, sku_progress, total_required, total_packed, completion_pct } = data;

  // Carton roll-ups across SKUs — required = ceil(qty/box), packed = floor(packed_ok/box).
  // SKUs without a Carton-subtype line in their Packaging BOM are skipped (they can't be cartoned).
  const cartonTotals = (sku_progress || []).reduce((acc, s) => {
    const pcs = s.carton_pieces || 0;
    if (pcs > 0) {
      acc.required += Math.ceil((s.qty || 0) / pcs);
      acc.packed   += Math.floor((s.packed_ok || 0) / pcs);
    }
    return acc;
  }, { required: 0, packed: 0 });

  return (
    <div data-testid="po-detail-page">
      <div className="px-6 lg:px-10 py-6 border-b border-slate-200 bg-white">
        <Link to="/pos" className="mono text-xs uppercase tracking-widest text-slate-500 hover:text-[#0052CC] flex items-center gap-1">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to POs
        </Link>
        <div className="flex items-end justify-between mt-3 flex-wrap gap-4">
          <div>
            <div className="mono text-[10px] uppercase tracking-[0.3em] text-slate-500">
              Client · {po.client_code ? `${po.client_code} — ${po.client_name}` : (po.client_name || "—")} · Delivery {po.delivery_date || "—"}
            </div>
            <div className="flex items-center gap-3 mt-1 flex-wrap">
              <h1 className="display text-3xl lg:text-4xl font-black tracking-tighter text-slate-900">
                {po.po_number}
              </h1>
              <PoStatusBadge status={po.status} />
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {po.status === "draft" && (
              <Button onClick={confirmPO} disabled={lifecycleBusy}
                className="rounded-none bg-emerald-600 hover:bg-emerald-700 h-11" data-testid="po-confirm-btn">
                {lifecycleBusy ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <CheckCircle2 className="h-4 w-4 mr-2" />}
                Confirm PO
              </Button>
            )}
            {po.status === "confirmed" && (
              <Button onClick={revertPO} disabled={lifecycleBusy} variant="outline"
                className="rounded-none h-11" data-testid="po-revert-btn">
                {lifecycleBusy ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Undo2 className="h-4 w-4 mr-2" />}
                Revert to Draft
              </Button>
            )}
            <Link to={`/scanner?po=${poId}`}>
              <Button className="rounded-none bg-slate-900 hover:bg-slate-800 h-11" data-testid="po-open-scanner">
                <Camera className="h-4 w-4 mr-2" /> Check on Scanner
              </Button>
            </Link>
          </div>
        </div>
      </div>

      <div className="p-6 lg:p-10 space-y-8">
        {/* Completion */}
        <Card className="rounded-none border-slate-200 p-6">
          <div className="flex items-center justify-between mb-3">
            <div>
              <div className="mono text-[10px] uppercase tracking-[0.3em] text-slate-500">PO Completion</div>
              <div className="display text-5xl font-black tabular-nums tracking-tighter mt-1 text-slate-900">
                {completion_pct}<span className="text-2xl text-slate-400">%</span>
              </div>
            </div>
            <div className="text-right mono text-xs text-slate-600 space-y-0.5">
              <div><span className="text-slate-500">Packed:</span> <span className="tabular-nums font-bold text-emerald-700">{total_packed.toLocaleString()}</span> <span className="text-slate-400">/ {total_required.toLocaleString()} pcs</span></div>
              <div>
                <span className="text-slate-500">Cartons:</span>{" "}
                <span className="tabular-nums font-bold text-indigo-700" data-testid="po-cartons-packed">{cartonTotals.packed.toLocaleString()}</span>
                <span className="text-slate-400"> / {cartonTotals.required.toLocaleString()} total</span>
              </div>
            </div>
          </div>
          <Progress value={completion_pct} className="h-3 rounded-none" />
        </Card>

        {/* PO items */}
        <Card className="rounded-none border-slate-200 overflow-hidden">
          <div className="p-4 border-b border-slate-200 bg-slate-50">
            <div className="mono text-[10px] uppercase tracking-[0.3em] text-slate-500">Order Items</div>
          </div>
          <table className="w-full text-sm">
            <thead className="bg-white border-b border-slate-200">
              <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                <th className="px-4 py-2">SKU Code</th>
                <th className="px-4 py-2">Name</th>
                <th className="px-4 py-2">Collection</th>
                <th className="px-4 py-2">Size</th>
                <th className="px-4 py-2">Finish</th>
                <th className="px-4 py-2 text-right">Qty</th>
              </tr>
            </thead>
            <tbody>
              {po.items.map((it, i) => (
                <tr key={i} className="border-b border-slate-100">
                  <td className="px-4 py-2 mono font-bold text-slate-800">{it.sku_code}</td>
                  <td className="px-4 py-2 text-slate-700">{it.sku_name}</td>
                  <td className="px-4 py-2 mono text-xs">{it.collection || "—"}</td>
                  <td className="px-4 py-2 mono text-xs">{it.size || "—"}</td>
                  <td className="px-4 py-2 mono text-xs">{it.finish || "—"}</td>
                  <td className="px-4 py-2 text-right mono tabular-nums font-bold">{it.qty}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>

        {/* Stage-by-Stage Breakdown: 2-column layout
            LEFT = Order Items (Assembly + Packing per SKU)
            RIGHT = Component breakdown (Forging → Finishing, Finishing split by finish) */}
        <div>
          <div className="mono text-[10px] uppercase tracking-[0.3em] text-slate-500">Production WIP</div>
          <h2 className="display text-xl font-bold mt-1 mb-4 text-slate-900">Stage-by-Stage Breakdown</h2>

          {breakdown.length === 0 ? (
            <Card className="rounded-none border-slate-200 p-6 text-center text-sm text-slate-500">
              No BOM mapped for these SKUs. Add components and BOM in SKU master.
            </Card>
          ) : (() => {
            // --- Build helpers ---
            const skuFinish = {};
            for (const it of po.items) skuFinish[it.sku_code] = it.finish || "—";
            const skuRows = perSkuProgress(sku_progress, po.items);

            return (
              <div className="space-y-6">
                {/* ============ Order Items — Assembly & Packing (full width) ============ */}
                <SkuProgressCard skuRows={skuRows} />

                {/* ============ Expand / collapse toggle bar for the 4 component tables ============ */}
                <div className="flex flex-wrap items-center gap-2 px-4 py-3 bg-slate-50 border border-slate-200" data-testid="table-visibility-toggles">
                  <span className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mr-2">Tables:</span>
                  {BOM_CATEGORIES.map((cat) => {
                    const expanded = tableVisibility[cat] !== false;
                    const accent = CATEGORY_ACCENTS[cat] || { chip: "bg-slate-100 text-slate-700 border-slate-300" };
                    return (
                      <button
                        key={cat}
                        data-testid={`toggle-${cat.toLowerCase()}`}
                        onClick={() => toggleTable(cat)}
                        className={`mono text-[11px] uppercase tracking-widest px-3 py-1.5 border flex items-center gap-1.5 transition-colors ${
                          expanded
                            ? accent.chip + " font-bold"
                            : "bg-white border-slate-200 text-slate-500 hover:bg-slate-50"
                        }`}
                        title={expanded ? "Click to collapse" : "Click to expand"}
                      >
                        {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                        {cat}
                      </button>
                    );
                  })}
                  <div className="flex-1" />
                  <button
                    data-testid="toggle-expand-all"
                    onClick={() => setTableVisibility({ Hardware: true, Assembly: true, Fasteners: true, Packaging: true })}
                    className="mono text-[10px] uppercase tracking-widest px-2 py-1 text-slate-500 hover:text-slate-900"
                  >
                    Expand all
                  </button>
                  <button
                    data-testid="toggle-collapse-all"
                    onClick={() => setTableVisibility({ Hardware: false, Assembly: false, Fasteners: false, Packaging: false })}
                    className="mono text-[10px] uppercase tracking-widest px-2 py-1 text-slate-500 hover:text-slate-900"
                  >
                    Collapse all
                  </button>
                </div>

                {/* ============ Component Coverage panel (Required vs Issued from Stores) ============ */}
                {coverage.rows && coverage.rows.length > 0 && (
                  <div className="border border-slate-200 bg-white" data-testid="po-coverage-panel">
                    <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between flex-wrap gap-2">
                      <div className="mono text-[10px] uppercase tracking-widest text-slate-600 font-bold">
                        Component Issue Coverage
                        <span className="ml-2 normal-case tracking-normal text-slate-500">
                          {coverage.totals?.covered_lines || 0} covered · {coverage.totals?.short_lines || 0} short · {coverage.totals?.pending_lines || 0} pending
                          {coverage.totals?.off_bom_lines ? ` · ${coverage.totals.off_bom_lines} off-bom` : ""}
                        </span>
                      </div>
                      <div className="mono text-[10px] uppercase tracking-widest text-slate-700 font-bold tabular-nums">
                        ₹ — &nbsp;{Math.round(coverage.totals?.required || 0).toLocaleString()} required &middot; {Math.round(coverage.totals?.issued || 0).toLocaleString()} issued
                      </div>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200">
                          <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                            <th className="px-3 py-2">Component</th>
                            <th className="px-3 py-2">Cat</th>
                            <th className="px-3 py-2 text-right">Required</th>
                            <th className="px-3 py-2 text-right">Issued</th>
                            <th className="px-3 py-2 text-right">Net</th>
                            <th className="px-3 py-2 text-right">Cov%</th>
                            <th className="px-3 py-2">Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {coverage.rows.map((r) => {
                            const net = (r.required || 0) - (r.issued || 0);
                            const cls = {
                              pending: "bg-slate-100 text-slate-700 border-slate-300",
                              short:   "bg-red-100 text-red-800 border-red-300 font-bold",
                              covered: "bg-emerald-100 text-emerald-800 border-emerald-300 font-bold",
                              over:    "bg-amber-100 text-amber-900 border-amber-300 font-bold",
                              off_bom: "bg-violet-100 text-violet-800 border-violet-300",
                            }[r.status] || "bg-slate-100 text-slate-700 border-slate-300";
                            return (
                              <tr key={r.component_id} className="border-b border-slate-100" data-testid={`po-cov-row-${r.component_code}`}>
                                <td className="px-3 py-1.5">
                                  <div className="mono font-bold text-slate-900">{r.component_code}</div>
                                  <div className="text-[11px] text-slate-600">{r.component_name}</div>
                                </td>
                                <td className="px-3 py-1.5 mono text-[10px] uppercase tracking-widest text-slate-600">{r.category || "—"}</td>
                                <td className="px-3 py-1.5 text-right mono tabular-nums font-bold">{Math.round(r.required || 0).toLocaleString()}</td>
                                <td className="px-3 py-1.5 text-right mono tabular-nums">{Math.round(r.issued || 0).toLocaleString()}</td>
                                <td className={`px-3 py-1.5 text-right mono tabular-nums font-bold ${net > 0 ? "text-red-700" : net < 0 ? "text-amber-700" : "text-emerald-700"}`}>{net > 0 ? net.toLocaleString() : net < 0 ? `+${Math.abs(net).toLocaleString()}` : "0"}</td>
                                <td className="px-3 py-1.5 text-right mono tabular-nums">{r.coverage_pct}%</td>
                                <td className="px-3 py-1.5">
                                  <span className={`mono text-[9px] uppercase tracking-widest px-1.5 py-0.5 border ${cls}`}>
                                    {r.status === "off_bom" ? "off bom" : r.status}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* ============ Component breakdowns, in order: Hardware → Assembly → Fasteners → Packaging ============ */}
                {[...BOM_CATEGORIES, "Uncategorized"].map((category) => {
                  const rows = breakdown.filter((b) => (b.component_category || "Uncategorized") === category);
                  if (rows.length === 0) return null;
                  // Headers ALWAYS render; the table body collapses based on tableVisibility
                  const canCollapse = BOM_CATEGORIES.includes(category);
                  const expanded = !canCollapse || tableVisibility[category] !== false;
                  const isHardware = category === "Hardware" || category === "Hardware Items";
                  const groups = groupByComponent(rows, skuFinish);
                  const catReq = rows.reduce((a, b) => a + b.required, 0);
                  const finishedAccepted = rows.reduce((a, b) => a + b.stages.finishing_check.accepted, 0);
                  const finishPct = catReq > 0 ? (finishedAccepted / catReq) * 100 : 0;
                  const accent = CATEGORY_ACCENTS[category] || { bar: "bg-slate-500", chip: "bg-slate-100 text-slate-700 border-slate-300" };
                  const headerLabel = CATEGORY_LABELS[category] || `${category} Requirement`;
                  return (
                    <Card key={category} className="rounded-none border-slate-200 overflow-hidden" data-testid={`breakdown-${category.replace(/\s+/g, "-").toLowerCase()}`}>
                      <button
                        type="button"
                        onClick={() => canCollapse && toggleTable(category)}
                        data-testid={`toggle-header-${category.toLowerCase()}`}
                        disabled={!canCollapse}
                        className={`w-full px-4 py-3 ${expanded ? "border-b border-slate-200" : ""} bg-slate-50 flex items-center justify-between flex-wrap gap-3 text-left ${canCollapse ? "hover:bg-slate-100 cursor-pointer" : ""}`}
                      >
                        <div className="flex items-center gap-3">
                          {canCollapse && (
                            expanded
                              ? <ChevronDown className="h-4 w-4 text-slate-500 shrink-0" />
                              : <ChevronRight className="h-4 w-4 text-slate-500 shrink-0" />
                          )}
                          <span className={`mono text-[10px] uppercase tracking-[0.2em] px-2 py-1 border ${accent.chip}`}>
                            {category}
                          </span>
                          <span className="display text-base font-bold text-slate-900">{headerLabel}</span>
                          <span className="mono text-[11px] text-slate-500">
                            {groups.length} component{groups.length !== 1 ? "s" : ""}
                          </span>
                        </div>
                        <div className="flex items-center gap-3">
                          <div className="mono text-[11px] text-slate-600">
                            <span className="text-slate-400">Req:</span>{" "}
                            <span className="tabular-nums font-bold text-slate-900">{catReq.toLocaleString()}</span>
                          </div>
                          {isHardware && (
                            <>
                              <div className="mono text-[11px] text-slate-600">
                                <span className="text-slate-400">Finished:</span>{" "}
                                <span className="tabular-nums font-bold text-emerald-700">{finishedAccepted.toLocaleString()}</span>
                              </div>
                              <div className="flex items-center gap-2">
                                <div className="w-24 h-1.5 bg-slate-200 overflow-hidden">
                                  <div className={`h-full ${accent.bar}`} style={{ width: `${Math.min(100, finishPct)}%` }} />
                                </div>
                                <span className="mono text-[11px] font-bold tabular-nums text-slate-700 w-12 text-right">
                                  {finishPct.toFixed(1)}%
                                </span>
                              </div>
                            </>
                          )}
                        </div>
                      </button>

                      {expanded && (
                        isHardware ? (
                          <>
                            <div className="px-4 py-2 bg-slate-50 border-b border-slate-200">
                              <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">
                                Forging → Polishing rolled up by Component · Finishing split by Finish type
                              </div>
                            </div>
                            <HardwareBreakdownTable groups={groups} />
                          </>
                        ) : (
                          <SimpleRequirementTable rows={rows} />
                        )
                      )}
                    </Card>
                  );
                })}
              </div>
            );
          })()}
        </div>
      </div>
    </div>
  );
}

// ----------------- Helper components -----------------

function SkuSearchBar({ value, onChange, placeholder, testid }) {
  return (
    <div className="relative w-72">
      <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
      <Input
        data-testid={testid}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="rounded-none pl-8 h-8 text-xs"
      />
    </div>
  );
}

function SkuProgressCard({ skuRows }) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const filtered = q
    ? skuRows.filter((s) =>
        [s.sku_code, s.sku_name, s.finish].some((v) => (v || "").toString().toLowerCase().includes(q))
      )
    : skuRows;
  return (
    <Card className="rounded-none border-slate-200 overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <div className="flex items-center gap-2">
              <span className="mono text-[10px] uppercase tracking-[0.2em] px-2 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200">
                SKU Level
              </span>
              <span className="display text-base font-bold text-slate-900">Order Items — Assembly &amp; Packing</span>
              <span className="mono text-[11px] text-slate-500">{skuRows.length} SKU{skuRows.length === 1 ? "" : "s"}</span>
            </div>
            <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mt-1">
              Tracked per SKU once finish is applied
            </div>
          </div>
          <SkuSearchBar
            testid="sku-progress-search"
            value={query}
            onChange={setQuery}
            placeholder="Search SKU code, name, finish…"
          />
        </div>
        {q && (
          <div className="mono text-[10px] text-slate-500 mt-2">
            Showing <span className="font-bold text-slate-900">{filtered.length}</span> of {skuRows.length} SKUs
          </div>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-white border-b border-slate-200">
            <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
              <th className="px-3 py-3">SKU / Status</th>
              <th className="px-3 py-3">Finish</th>
              <th className="px-3 py-3 text-right">Qty</th>
              <th className="px-3 py-3 text-center border-l border-slate-200" colSpan={2}>Assembly</th>
              <th className="px-3 py-3 text-center border-l border-slate-200" colSpan={2}>Final Checking</th>
              <th className="px-3 py-3 text-center border-l border-slate-200" colSpan={2}>Packing</th>
              <th className="px-3 py-3 text-center border-l border-slate-200">Cartons</th>
            </tr>
            <tr className="text-left mono text-[9px] uppercase tracking-widest text-slate-400 border-b border-slate-200">
              <th className="px-3 pb-2"></th>
              <th className="px-3 pb-2"></th>
              <th className="px-3 pb-2"></th>
              <th className="px-2 pb-2 text-right border-l border-slate-200 text-emerald-600">Done</th>
              <th className="px-2 pb-2 text-right text-red-600">NG</th>
              <th className="px-2 pb-2 text-right border-l border-slate-200 text-emerald-600">Done</th>
              <th className="px-2 pb-2 text-right text-red-600">NG</th>
              <th className="px-2 pb-2 text-right border-l border-slate-200 text-emerald-600">Done</th>
              <th className="px-2 pb-2 text-right text-red-600">NG</th>
              <th className="px-2 pb-2 text-right border-l border-slate-200 text-indigo-700">Packed</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={10} className="px-3 py-8 text-center text-sm text-slate-400 mono">No SKUs match &quot;{query}&quot;</td>
              </tr>
            ) : filtered.map((s, i) => {
              const aPct = s.qty > 0 ? Math.min(100, (s.assembled / s.qty) * 100) : 0;
              const fcPct = s.qty > 0 ? Math.min(100, ((s.finalChecked || 0) / s.qty) * 100) : 0;
              const pPct = s.qty > 0 ? Math.min(100, (s.packed / s.qty) * 100) : 0;
              const fullyAssembled = s.assembled >= s.qty;
              const rowBg = i % 2 ? "bg-slate-50/40" : "";
              return (
                <tr key={i} className={`border-b border-slate-100 ${rowBg}`} data-testid={`sku-row-${s.sku_code}`}>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <div className="mono font-bold text-slate-800">{s.sku_code}</div>
                      {!fullyAssembled && s.readyToAssemble > 0 && (
                        <span className="mono text-[9px] uppercase tracking-widest px-1.5 py-0.5 bg-emerald-600 text-white font-bold">+{s.readyToAssemble} READY</span>
                      )}
                      {!fullyAssembled && s.readyToAssemble === 0 && !s.hasActivity && (
                        <span className="mono text-[9px] uppercase tracking-widest px-1.5 py-0.5 bg-slate-200 text-slate-600 font-bold">PENDING</span>
                      )}
                      {fullyAssembled && (
                        <span className="mono text-[9px] uppercase tracking-widest px-1.5 py-0.5 bg-slate-700 text-white font-bold">DONE</span>
                      )}
                    </div>
                    <div className="text-[10px] text-slate-500">{s.sku_name}</div>
                  </td>
                  <td className="px-3 py-2 mono text-[11px] text-slate-700">{s.finish || "—"}</td>
                  <td className="px-3 py-2 text-right mono tabular-nums font-bold">{s.qty}</td>
                  <td className="px-2 py-2 text-right mono tabular-nums text-emerald-700 border-l border-slate-200">
                    <div className="font-bold">{s.assembled}</div>
                    <div className="h-1 bg-slate-200 mt-1 overflow-hidden">
                      <div className="h-full bg-emerald-500" style={{ width: `${aPct}%` }} />
                    </div>
                  </td>
                  <td className="px-2 py-2 text-right mono tabular-nums text-red-700">{s.assemblyNG || "·"}</td>
                  <td className="px-2 py-2 text-right mono tabular-nums text-emerald-700 border-l border-slate-200">
                    <div className="font-bold">{s.finalChecked || 0}</div>
                    <div className="h-1 bg-slate-200 mt-1 overflow-hidden">
                      <div className="h-full bg-emerald-500" style={{ width: `${fcPct}%` }} />
                    </div>
                  </td>
                  <td className="px-2 py-2 text-right mono tabular-nums text-red-700">{s.finalCheckNG || "·"}</td>
                  <td className="px-2 py-2 text-right mono tabular-nums text-emerald-700 border-l border-slate-200">
                    <div className="font-bold">{s.packed}</div>
                    <div className="h-1 bg-slate-200 mt-1 overflow-hidden">
                      <div className="h-full bg-emerald-600" style={{ width: `${pPct}%` }} />
                    </div>
                  </td>
                  <td className="px-2 py-2 text-right mono tabular-nums text-red-700">{s.packingNG || "·"}</td>
                  <td className="px-2 py-2 text-right mono tabular-nums border-l border-slate-200">
                    {s.cartonPieces > 0 ? (
                      <>
                        <div className="font-bold text-indigo-700 text-sm">{Math.floor(s.cartonsPacked).toLocaleString()}</div>
                        <div className="mono text-[9px] uppercase tracking-widest text-slate-400">
                          {s.cartonCode || "carton"} · {s.cartonPieces}/box
                        </div>
                      </>
                    ) : (
                      <div className="mono text-[10px] text-slate-300">no carton in BOM</div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function HardwareBreakdownTable({ groups }) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  // Filter groups whose component or any of its finish sub-rows reference a matching SKU code
  const filtered = q
    ? groups.filter((g) => {
        if ((g.component_code || "").toLowerCase().includes(q)) return true;
        if ((g.component_name || "").toLowerCase().includes(q)) return true;
        const finishList = Object.values(g.finishGroups || {});
        return finishList.some((f) => (f.sku_codes || []).some((sc) => (sc || "").toLowerCase().includes(q)));
      })
    : groups;
  return (
    <>
      <div className="px-4 py-2 border-b border-slate-200 flex items-center justify-between gap-3 bg-white">
        <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">
          {q ? <>Showing <span className="font-bold text-slate-900">{filtered.length}</span> of {groups.length} components</> : `${groups.length} components`}
        </div>
        <SkuSearchBar
          testid="hardware-sku-search"
          value={query}
          onChange={setQuery}
          placeholder="Search by SKU code or component…"
        />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-white border-b border-slate-200">
            <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
              <th className="px-3 py-3">Component / Finish</th>
              <th className="px-3 py-3 text-right">Req.</th>
              {BULK_STAGES.map((s) => (
                <th key={s} className="px-3 py-3 text-center border-l border-slate-200" colSpan={2}>
                  {STAGES.find((x) => x.key === s).label}
                </th>
              ))}
              <th className="px-3 py-3 text-center border-l-2 border-slate-300" colSpan={2}>Finishing</th>
            </tr>
            <tr className="text-left mono text-[9px] uppercase tracking-widest text-slate-400 border-b border-slate-200">
              <th className="px-3 pb-2"></th>
              <th className="px-3 pb-2"></th>
              {BULK_STAGES.flatMap((s) => [
                <th key={`${s}-ok`} className="px-2 pb-2 text-right border-l border-slate-200 text-emerald-600">OK</th>,
                <th key={`${s}-nok`} className="px-2 pb-2 text-right text-red-600">NG</th>,
              ])}
              <th className="px-2 pb-2 text-right border-l-2 border-slate-300 text-emerald-600">OK</th>
              <th className="px-2 pb-2 text-right text-red-600">NG</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={2 + BULK_STAGES.length * 2 + 2} className="px-3 py-8 text-center text-sm text-slate-400 mono">
                  No components match &quot;{query}&quot;
                </td>
              </tr>
            ) : filtered.map((g, gi) => {
              const finishList = Object.values(g.finishGroups);
              const multiFinish = finishList.length > 1;
              const finishingAgg = finishList.reduce((acc, f) => ({
                accepted: acc.accepted + f.accepted, rejected: acc.rejected + f.rejected,
              }), { accepted: 0, rejected: 0 });
              const singleFinishLabel = !multiFinish && finishList[0] ? finishList[0].finish : "";
              return (
                <Fragment key={`grp-${gi}`}>
                  <tr className="bg-slate-100/60 border-t-2 border-slate-300">
                    <td className="px-3 py-2.5">
                      <div className="mono font-bold text-slate-900">{g.component_code}</div>
                      <div className="text-[11px] text-slate-600">{g.component_name}</div>
                      <div className="mono text-[9px] uppercase tracking-widest text-slate-400 mt-0.5 flex items-center gap-1.5 flex-wrap">
                        <span>Bulk</span>
                        <span className="text-slate-300">·</span>
                        {multiFinish ? (
                          <span className="text-amber-700 font-bold">{finishList.length} finishes</span>
                        ) : (
                          <span className="px-1.5 py-0.5 bg-amber-50 border border-amber-200 text-amber-800 font-bold normal-case tracking-normal">
                            {singleFinishLabel}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right mono tabular-nums font-bold text-slate-900">{g.total_required.toLocaleString()}</td>
                    {BULK_STAGES.flatMap((s) => [
                      <td key={`${gi}-${s}-ok`} className="px-2 py-2.5 text-right mono tabular-nums text-emerald-700 font-bold border-l border-slate-200">
                        {g.bulk[s].accepted || "·"}
                      </td>,
                      <td key={`${gi}-${s}-nok`} className="px-2 py-2.5 text-right mono tabular-nums text-red-700 font-bold">
                        {g.bulk[s].rejected || "·"}
                      </td>,
                    ])}
                    {multiFinish ? (
                      <td className="px-2 py-2.5 text-right mono text-slate-400 border-l-2 border-slate-300" colSpan={2}>
                        <span className="text-[10px] mono uppercase tracking-widest">split ↓</span>
                      </td>
                    ) : (
                      <>
                        <td className="px-2 py-2.5 text-right mono tabular-nums text-emerald-700 font-bold border-l-2 border-slate-300">
                          {finishingAgg.accepted || "·"}
                        </td>
                        <td className="px-2 py-2.5 text-right mono tabular-nums text-red-700 font-bold">
                          {finishingAgg.rejected || "·"}
                        </td>
                      </>
                    )}
                  </tr>

                  {multiFinish && finishList.map((f, fi) => (
                    <tr key={`grp-${gi}-finish-${fi}`} className="border-b border-slate-100">
                      <td className="px-3 py-2 pl-8">
                        <div className="flex items-center gap-2">
                          <span className="text-slate-300">↳</span>
                          <div>
                            <div className="mono font-bold text-slate-700">{f.finish}</div>
                            <div className="text-[10px] text-slate-500 mono">{f.sku_codes.join(" · ")}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right mono tabular-nums text-slate-600">{f.required.toLocaleString()}</td>
                      {BULK_STAGES.flatMap((s) => [
                        <td key={`f-${gi}-${fi}-${s}-ok`} className="px-2 py-2 text-right mono text-slate-300 border-l border-slate-200">·</td>,
                        <td key={`f-${gi}-${fi}-${s}-nok`} className="px-2 py-2 text-right mono text-slate-300">·</td>,
                      ])}
                      <td className="px-2 py-2 text-right mono tabular-nums text-emerald-700 border-l-2 border-slate-300">
                        {f.accepted || "·"}
                      </td>
                      <td className="px-2 py-2 text-right mono tabular-nums text-red-700">
                        {f.rejected || "·"}
                      </td>
                    </tr>
                  ))}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function SimpleRequirementTable({ rows }) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const filteredRows = q
    ? rows.filter((r) =>
        [r.sku_code, r.sku_name, r.component_code, r.component_name].some(
          (v) => (v || "").toString().toLowerCase().includes(q)
        )
      )
    : rows;

  // Group rows by component_id and aggregate qty_per_sku across SKUs
  const grouped = {};
  filteredRows.forEach((r) => {
    const key = r.component_id;
    if (!grouped[key]) {
      grouped[key] = {
        component_id: r.component_id,
        component_code: r.component_code,
        component_name: r.component_name,
        total_required: 0,
        per_sku: [],
      };
    }
    grouped[key].total_required += r.required;
    grouped[key].per_sku.push({
      sku_code: r.sku_code,
      sku_name: r.sku_name,
      sku_qty: r.sku_qty,
      qty_per_sku: r.qty_per_sku,
      required: r.required,
    });
  });
  const groups = Object.values(grouped).sort((a, b) => b.total_required - a.total_required);
  const totalGroupsBeforeFilter = new Set(rows.map((r) => r.component_id)).size;
  return (
    <>
      <div className="px-4 py-2 border-b border-slate-200 flex items-center justify-between gap-3 bg-white">
        <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">
          {q
            ? <>Showing <span className="font-bold text-slate-900">{groups.length}</span> of {totalGroupsBeforeFilter} components</>
            : `${groups.length} components`}
        </div>
        <SkuSearchBar
          testid="simple-req-sku-search"
          value={query}
          onChange={setQuery}
          placeholder="Search by SKU code or component…"
        />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-white border-b border-slate-200">
            <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
              <th className="px-3 py-3">Component / SKU breakdown</th>
              <th className="px-3 py-3 text-right">Qty / SKU</th>
              <th className="px-3 py-3 text-right">SKU Qty</th>
              <th className="px-3 py-3 text-right">Required</th>
            </tr>
          </thead>
          <tbody>
            {groups.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-3 py-8 text-center text-sm text-slate-400 mono">
                  No components match &quot;{query}&quot;
                </td>
              </tr>
            ) : groups.map((g, gi) => (
              <Fragment key={`simple-grp-${gi}`}>
                <tr className="bg-slate-100/60 border-t-2 border-slate-300">
                  <td className="px-3 py-2.5">
                    <div className="mono font-bold text-slate-900">{g.component_code}</div>
                    <div className="text-[11px] text-slate-600">{g.component_name}</div>
                    <div className="mono text-[9px] uppercase tracking-widest text-slate-400 mt-0.5">
                      used in {g.per_sku.length} SKU{g.per_sku.length === 1 ? "" : "s"}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-right mono text-slate-400">·</td>
                  <td className="px-3 py-2.5 text-right mono text-slate-400">·</td>
                  <td className="px-3 py-2.5 text-right mono tabular-nums font-bold text-slate-900">{g.total_required.toLocaleString()}</td>
                </tr>
                {g.per_sku.map((s, si) => (
                  <tr key={`simple-grp-${gi}-${si}`} className="border-b border-slate-100">
                    <td className="px-3 py-2 pl-8">
                      <div className="flex items-center gap-2">
                        <span className="text-slate-300">↳</span>
                        <div>
                          <div className="mono font-bold text-slate-700">{s.sku_code}</div>
                          <div className="text-[10px] text-slate-500">{s.sku_name}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right mono tabular-nums text-slate-600">{s.qty_per_sku}</td>
                    <td className="px-3 py-2 text-right mono tabular-nums text-slate-600">{s.sku_qty.toLocaleString()}</td>
                    <td className="px-3 py-2 text-right mono tabular-nums text-slate-700">{s.required.toLocaleString()}</td>
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function PoStatusBadge({ status }) {
  const meta = ({
    draft:       { label: "Draft",       cls: "bg-slate-200 text-slate-800" },
    confirmed:   { label: "Confirmed",   cls: "bg-emerald-100 text-emerald-800 border border-emerald-300" },
    in_progress: { label: "In Progress", cls: "bg-blue-100 text-blue-800 border border-blue-300" },
    completed:   { label: "Completed",   cls: "bg-violet-100 text-violet-800 border border-violet-300" },
    cancelled:   { label: "Cancelled",   cls: "bg-red-100 text-red-800 border border-red-300" },
  })[status] || { label: status || "—", cls: "bg-slate-100 text-slate-700" };
  return (
    <span className={`mono text-[10px] uppercase tracking-widest px-2 py-1 font-bold ${meta.cls}`}
      data-testid={`po-status-${status}`}>
      {meta.label}
    </span>
  );
}

