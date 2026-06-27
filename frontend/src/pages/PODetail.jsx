import { useEffect, useState, Fragment } from "react";
import { useParams, Link } from "react-router-dom";
import api from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Input } from "@/components/ui/input";
import { ArrowLeft, Camera, AlertTriangle, Search, ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { COMPONENT_CATEGORIES } from "@/lib/constants";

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
 * Per-SKU Assembly + Packing progress + starvation analysis.
 * - `assembled` / `packed`: how many complete SKU sets have been processed
 * - `readyToAssemble`: how many SKU sets could still be assembled with currently
 *   finished components (i.e. floor(finishing_accepted / qty_per_sku), minus what's
 *   already assembled, taken as MIN across all BOM components)
 * - `starved`: SKU has unfinished qty but ZERO additional sets can be built right
 *   now — at least one component (the `bottleneck`) is missing finished stock.
 */
function perSkuProgress(breakdown, poItems) {
  return poItems.map((it) => {
    const rows = breakdown.filter((b) => b.sku_code === it.sku_code);
    if (rows.length === 0) {
      return {
        ...it, assembled: 0, finalChecked: 0, packed: 0,
        assemblyNG: 0, finalCheckNG: 0, packingNG: 0,
        readyToAssemble: 0, starved: false, bottleneck: null, noBom: true,
      };
    }
    let assembled = Infinity, finalChecked = Infinity, packed = Infinity, readyMin = Infinity;
    let assemblyNG = 0, finalCheckNG = 0, packingNG = 0;
    let bottleneck = null;
    let bottleneckReady = Infinity; // smallest ready value found
    let hasActivity = false;
    for (const r of rows) {
      const qps = r.qty_per_sku || 1;
      const a = Math.floor(r.stages.assembly.accepted / qps);
      const fc = Math.floor((r.stages.final_checking?.accepted || 0) / qps);
      const p = Math.floor(r.stages.packing.accepted / qps);
      const ready = Math.floor(r.stages.finishing_check.accepted / qps);
      assembled = Math.min(assembled, a);
      finalChecked = Math.min(finalChecked, fc);
      packed = Math.min(packed, p);
      readyMin = Math.min(readyMin, ready);
      assemblyNG += r.stages.assembly.rejected;
      finalCheckNG += r.stages.final_checking?.rejected || 0;
      packingNG += r.stages.packing.rejected;
      for (const stage of Object.keys(r.stages)) {
        if (r.stages[stage].accepted > 0 || r.stages[stage].rejected > 0) hasActivity = true;
      }
      // Track the component with the lowest assemblable capacity (the cap)
      if (ready < bottleneckReady) {
        bottleneckReady = ready;
        bottleneck = {
          code: r.component_code,
          name: r.component_name,
          ready,
          accepted: r.stages.finishing_check.accepted,
          qty_per_sku: qps,
          required: r.required,
        };
      }
    }
    if (assembled === Infinity) assembled = 0;
    if (finalChecked === Infinity) finalChecked = 0;
    if (packed === Infinity) packed = 0;
    if (readyMin === Infinity) readyMin = 0;
    const readyToAssemble = Math.max(0, readyMin - assembled);
    const remaining = Math.max(0, it.qty - assembled);
    const starved = remaining > 0 && readyToAssemble === 0 && hasActivity;
    // Capped = ready capacity exists but can't reach full SKU qty because of bottleneck
    const capped = !starved && readyToAssemble > 0 && (readyMin + assembled) < it.qty;
    return {
      ...it, assembled, finalChecked, packed, assemblyNG, finalCheckNG, packingNG,
      readyToAssemble, starved, capped, bottleneck, remaining, hasActivity, noBom: false,
    };
  });
}

export default function PODetail() {
  const { poId } = useParams();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [entries, setEntries] = useState([]);
  const [tableVisibility, setTableVisibility] = useState({
    Hardware: true,
    Assembly: true,
    Fasteners: true,
    Packaging: true,
  });
  const toggleTable = (cat) =>
    setTableVisibility((prev) => ({ ...prev, [cat]: !prev[cat] }));

  useEffect(() => {
    (async () => {
      try {
        const [s, e] = await Promise.all([
          api.get(`/pos/${poId}/status`),
          api.get(`/production-entries`, { params: { po_id: poId, limit: 50 } }),
        ]);
        setData(s.data);
        setEntries(e.data);
      } finally {
        setLoading(false);
      }
    })();
  }, [poId]);

  if (loading) return <div className="p-10 text-slate-500 mono text-xs">Loading…</div>;
  if (!data) return null;

  const { po, breakdown, total_required, total_packed, completion_pct } = data;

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
            <h1 className="display text-3xl lg:text-4xl font-black tracking-tighter text-slate-900 mt-1">
              {po.po_number}
            </h1>
          </div>
          <Link to={`/scanner?po=${poId}`}>
            <Button className="rounded-none bg-slate-900 hover:bg-slate-800 h-11" data-testid="po-open-scanner">
              <Camera className="h-4 w-4 mr-2" /> Check on Scanner
            </Button>
          </Link>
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
            <div className="text-right mono text-xs text-slate-600">
              <div><span className="text-slate-500">Packed:</span> <span className="tabular-nums font-bold text-emerald-700">{total_packed.toLocaleString()}</span></div>
              <div><span className="text-slate-500">Required:</span> <span className="tabular-nums font-bold">{total_required.toLocaleString()}</span></div>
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
            const skuRows = perSkuProgress(breakdown, po.items);

            return (
              <div className="space-y-6">
                {/* ============ Order Items — Assembly & Packing (full width) ============ */}
                <SkuProgressCard skuRows={skuRows} />

                {/* ============ Expand / collapse toggle bar for the 4 component tables ============ */}
                <div className="flex flex-wrap items-center gap-2 px-4 py-3 bg-slate-50 border border-slate-200" data-testid="table-visibility-toggles">
                  <span className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mr-2">Tables:</span>
                  {COMPONENT_CATEGORIES.map((cat) => {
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

                {/* ============ Component breakdowns, in order: Hardware → Assembly → Fasteners → Packaging ============ */}
                {[...COMPONENT_CATEGORIES, "Uncategorized"].map((category) => {
                  const rows = breakdown.filter((b) => (b.component_category || "Uncategorized") === category);
                  if (rows.length === 0) return null;
                  // Headers ALWAYS render; the table body collapses based on tableVisibility
                  const canCollapse = COMPONENT_CATEGORIES.includes(category);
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
  const starvedCount = skuRows.filter((s) => s.starved).length;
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
            {starvedCount > 0 && (
              <div className="mt-2 mono text-[10px] uppercase tracking-widest text-red-700 flex items-center gap-1.5" data-testid="starved-banner">
                <AlertTriangle className="h-3 w-3" strokeWidth={2.5} />
                {starvedCount} SKU{starvedCount !== 1 ? "s" : ""} STARVED · waiting on finished components
              </div>
            )}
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
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={9} className="px-3 py-8 text-center text-sm text-slate-400 mono">No SKUs match &quot;{query}&quot;</td>
              </tr>
            ) : filtered.map((s, i) => {
              const aPct = s.qty > 0 ? Math.min(100, (s.assembled / s.qty) * 100) : 0;
              const fcPct = s.qty > 0 ? Math.min(100, ((s.finalChecked || 0) / s.qty) * 100) : 0;
              const pPct = s.qty > 0 ? Math.min(100, (s.packed / s.qty) * 100) : 0;
              const fullyAssembled = s.assembled >= s.qty;
              const rowBg = s.starved
                ? "bg-red-50/60 border-l-4 border-red-500"
                : (i % 2 ? "bg-slate-50/40" : "");
              return (
                <tr key={i} className={`border-b border-slate-100 ${rowBg}`} data-testid={`sku-row-${s.sku_code}`}>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <div className="mono font-bold text-slate-800">{s.sku_code}</div>
                      {s.starved && (
                        <span className="mono text-[9px] uppercase tracking-widest px-1.5 py-0.5 bg-red-600 text-white font-bold">STARVED</span>
                      )}
                      {!s.starved && !fullyAssembled && s.readyToAssemble > 0 && (
                        <span className="mono text-[9px] uppercase tracking-widest px-1.5 py-0.5 bg-emerald-600 text-white font-bold">+{s.readyToAssemble} READY</span>
                      )}
                      {!s.starved && !fullyAssembled && s.readyToAssemble === 0 && !s.hasActivity && (
                        <span className="mono text-[9px] uppercase tracking-widest px-1.5 py-0.5 bg-slate-200 text-slate-600 font-bold">PENDING</span>
                      )}
                      {fullyAssembled && (
                        <span className="mono text-[9px] uppercase tracking-widest px-1.5 py-0.5 bg-slate-700 text-white font-bold">DONE</span>
                      )}
                    </div>
                    <div className="text-[10px] text-slate-500">{s.sku_name}</div>
                    {s.starved && s.bottleneck && (
                      <div className="mono text-[10px] text-red-700 mt-1 flex items-center gap-1" data-testid={`bottleneck-${s.sku_code}`}>
                        <AlertTriangle className="h-3 w-3" strokeWidth={2.5} />
                        Waiting: <span className="font-bold">{s.bottleneck.code}</span> ({s.bottleneck.accepted} finished, needs {s.bottleneck.qty_per_sku}/SKU)
                      </div>
                    )}
                    {s.capped && s.bottleneck && (
                      <div className="mono text-[10px] text-amber-700 mt-1 flex items-center gap-1" data-testid={`cap-${s.sku_code}`}>
                        <AlertTriangle className="h-3 w-3" strokeWidth={2.5} />
                        Capped by <span className="font-bold">{s.bottleneck.code}</span> ({s.bottleneck.accepted} finished ÷ {s.bottleneck.qty_per_sku}/SKU = {s.bottleneck.ready} sets)
                      </div>
                    )}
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
                      <div className="h-full bg-rose-500" style={{ width: `${fcPct}%` }} />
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
