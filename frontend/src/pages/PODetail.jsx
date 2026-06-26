import { useEffect, useState, Fragment } from "react";
import { useParams, Link } from "react-router-dom";
import api from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { ArrowLeft, Camera } from "lucide-react";
import { Button } from "@/components/ui/button";
import { COMPONENT_CATEGORIES } from "@/lib/constants";

const STAGES = [
  { key: "forging_check", label: "Forging" },
  { key: "machining_check", label: "Machining" },
  { key: "polishing_check", label: "Polishing" },
  { key: "finishing_check", label: "Finishing" },
  { key: "final_check", label: "Assembly" },
  { key: "packing", label: "Packing" },
];

const PRE_STAGES = ["forging_check", "machining_check", "polishing_check", "finishing_check"];
const POST_STAGES = ["final_check", "packing"];

const CATEGORY_ACCENTS = {
  "Hardware Items": { bar: "bg-[#0052CC]", chip: "bg-[#0052CC]/10 text-[#0052CC] border-[#0052CC]/30" },
  "Assembly Items": { bar: "bg-emerald-600", chip: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  "Packing Items": { bar: "bg-amber-600", chip: "bg-amber-50 text-amber-800 border-amber-200" },
};

function emptyStage() { return { accepted: 0, rejected: 0 }; }

function groupByComponent(rows) {
  const map = new Map();
  for (const r of rows) {
    const key = r.component_id;
    if (!map.has(key)) {
      const agg = {};
      for (const s of [...PRE_STAGES, ...POST_STAGES]) agg[s] = emptyStage();
      map.set(key, {
        component_id: r.component_id,
        component_code: r.component_code,
        component_name: r.component_name,
        component_category: r.component_category,
        total_required: 0,
        aggregate: agg,
        skus: [],
      });
    }
    const g = map.get(key);
    g.total_required += r.required;
    for (const s of [...PRE_STAGES, ...POST_STAGES]) {
      g.aggregate[s].accepted += r.stages[s].accepted;
      g.aggregate[s].rejected += r.stages[s].rejected;
    }
    g.skus.push({
      sku_code: r.sku_code,
      sku_qty: r.sku_qty,
      qty_per_sku: r.qty_per_sku,
      required: r.required,
      stages: r.stages,
    });
  }
  return Array.from(map.values());
}

export default function PODetail() {
  const { poId } = useParams();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [entries, setEntries] = useState([]);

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

        {/* Component-wise stage breakdown — split by category */}
        <div>
          <div className="mono text-[10px] uppercase tracking-[0.3em] text-slate-500">Component WIP</div>
          <h2 className="display text-xl font-bold mt-1 mb-4 text-slate-900">Stage-by-Stage Breakdown</h2>

          {breakdown.length === 0 ? (
            <Card className="rounded-none border-slate-200 p-6 text-center text-sm text-slate-500">
              No BOM mapped for these SKUs. Add components and BOM in SKU master.
            </Card>
          ) : (
            <div className="space-y-6">
              {[...COMPONENT_CATEGORIES, "Uncategorized"].map((category) => {
                const rows = breakdown.filter((b) => (b.component_category || "Uncategorized") === category);
                if (rows.length === 0) return null;
                const groups = groupByComponent(rows);
                const catReq = rows.reduce((a, b) => a + b.required, 0);
                const catPacked = rows.reduce((a, b) => a + b.packed, 0);
                const catPct = catReq > 0 ? (catPacked / catReq) * 100 : 0;
                const accent = CATEGORY_ACCENTS[category] || { bar: "bg-slate-500", chip: "bg-slate-100 text-slate-700 border-slate-300" };
                return (
                  <Card key={category} className="rounded-none border-slate-200 overflow-hidden" data-testid={`breakdown-${category.replace(/\s+/g, "-").toLowerCase()}`}>
                    <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between flex-wrap gap-3">
                      <div className="flex items-center gap-3">
                        <span className={`mono text-[10px] uppercase tracking-[0.2em] px-2 py-1 border ${accent.chip}`}>
                          {category}
                        </span>
                        <span className="display text-base font-bold text-slate-900">
                          {category} Requirement
                        </span>
                        <span className="mono text-[11px] text-slate-500">
                          {groups.length} component{groups.length !== 1 ? "s" : ""}
                        </span>
                      </div>
                      <div className="flex items-center gap-4">
                        <div className="mono text-[11px] text-slate-600">
                          <span className="text-slate-400">Required:</span>{" "}
                          <span className="tabular-nums font-bold text-slate-900">{catReq.toLocaleString()}</span>
                        </div>
                        <div className="mono text-[11px] text-slate-600">
                          <span className="text-slate-400">Packed:</span>{" "}
                          <span className="tabular-nums font-bold text-emerald-700">{catPacked.toLocaleString()}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="w-32 h-1.5 bg-slate-200 overflow-hidden">
                            <div className={`h-full ${accent.bar}`} style={{ width: `${Math.min(100, catPct)}%` }} />
                          </div>
                          <span className="mono text-[11px] font-bold tabular-nums text-slate-700 w-12 text-right">
                            {catPct.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="px-4 py-2 bg-slate-50 border-b border-slate-200">
                      <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">
                        Forging → Finishing rolled up by Component · Assembly + Packing split per SKU
                      </div>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-white border-b border-slate-200">
                          <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                            <th className="px-3 py-3">Component / SKU</th>
                            <th className="px-3 py-3 text-right">Req.</th>
                            {PRE_STAGES.map((s) => (
                              <th key={s} className="px-3 py-3 text-center border-l border-slate-200" colSpan={2}>
                                {STAGES.find((x) => x.key === s).label}
                              </th>
                            ))}
                            <th className="px-3 py-3 text-center border-l-2 border-slate-300" colSpan={2}>Assembly</th>
                            <th className="px-3 py-3 text-center border-l border-slate-200" colSpan={2}>Packing</th>
                          </tr>
                          <tr className="text-left mono text-[9px] uppercase tracking-widest text-slate-400 border-b border-slate-200">
                            <th className="px-3 pb-2"></th>
                            <th className="px-3 pb-2"></th>
                            {PRE_STAGES.flatMap((s) => [
                              <th key={`${s}-ok`} className="px-2 pb-2 text-right border-l border-slate-200 text-emerald-600">OK</th>,
                              <th key={`${s}-nok`} className="px-2 pb-2 text-right text-red-600">NG</th>,
                            ])}
                            <th className="px-2 pb-2 text-right border-l-2 border-slate-300 text-emerald-600">OK</th>
                            <th className="px-2 pb-2 text-right text-red-600">NG</th>
                            <th className="px-2 pb-2 text-right border-l border-slate-200 text-emerald-600">OK</th>
                            <th className="px-2 pb-2 text-right text-red-600">NG</th>
                          </tr>
                        </thead>
                        <tbody>
                          {groups.map((g, gi) => (
                            <Fragment key={`${category}-grp-${gi}`}>
                              {/* Component aggregate row (rolled up across SKUs) */}
                              <tr className="bg-slate-100/60 border-t-2 border-slate-300">
                                <td className="px-3 py-2.5">
                                  <div className="mono font-bold text-slate-900">{g.component_code}</div>
                                  <div className="text-[11px] text-slate-600">{g.component_name}</div>
                                  <div className="mono text-[9px] uppercase tracking-widest text-slate-400 mt-0.5">
                                    Bulk total · {g.skus.length} SKU{g.skus.length !== 1 ? "s" : ""}
                                  </div>
                                </td>
                                <td className="px-3 py-2.5 text-right mono tabular-nums font-bold text-slate-900">{g.total_required.toLocaleString()}</td>
                                {PRE_STAGES.flatMap((s) => [
                                  <td key={`${gi}-${s}-ok`} className="px-2 py-2.5 text-right mono tabular-nums text-emerald-700 font-bold border-l border-slate-200">
                                    {g.aggregate[s].accepted || "·"}
                                  </td>,
                                  <td key={`${gi}-${s}-nok`} className="px-2 py-2.5 text-right mono tabular-nums text-red-700 font-bold">
                                    {g.aggregate[s].rejected || "·"}
                                  </td>,
                                ])}
                                {/* Assembly + Packing show ↓ pointing to per-SKU rows */}
                                <td className="px-2 py-2.5 text-right mono text-slate-400 border-l-2 border-slate-300" colSpan={2}>
                                  <span className="text-[10px] mono uppercase tracking-widest">split ↓</span>
                                </td>
                                <td className="px-2 py-2.5 text-right mono text-slate-400 border-l border-slate-200" colSpan={2}>
                                  <span className="text-[10px] mono uppercase tracking-widest">split ↓</span>
                                </td>
                              </tr>

                              {/* Per-SKU sub-rows (Assembly + Packing only) */}
                              {g.skus.map((s, si) => (
                                <tr key={`${category}-comp-${gi}-sku-${si}`} className="border-b border-slate-100">
                                  <td className="px-3 py-2 pl-8">
                                    <div className="flex items-center gap-2">
                                      <span className="text-slate-300">↳</span>
                                      <div>
                                        <div className="mono font-bold text-slate-700">{s.sku_code}</div>
                                        <div className="text-[10px] text-slate-500 mono">
                                          {s.qty_per_sku} × {s.sku_qty} SKU
                                        </div>
                                      </div>
                                    </div>
                                  </td>
                                  <td className="px-3 py-2 text-right mono tabular-nums text-slate-600">{s.required.toLocaleString()}</td>
                                  {PRE_STAGES.flatMap((st) => [
                                    <td key={`${gi}-${si}-${st}-ok`} className="px-2 py-2 text-right mono text-slate-300 border-l border-slate-200">·</td>,
                                    <td key={`${gi}-${si}-${st}-nok`} className="px-2 py-2 text-right mono text-slate-300">·</td>,
                                  ])}
                                  <td className="px-2 py-2 text-right mono tabular-nums text-emerald-700 border-l-2 border-slate-300">
                                    {s.stages.final_check.accepted || "·"}
                                  </td>
                                  <td className="px-2 py-2 text-right mono tabular-nums text-red-700">
                                    {s.stages.final_check.rejected || "·"}
                                  </td>
                                  <td className="px-2 py-2 text-right mono tabular-nums text-emerald-700 border-l border-slate-200">
                                    {s.stages.packing.accepted || "·"}
                                  </td>
                                  <td className="px-2 py-2 text-right mono tabular-nums text-red-700">
                                    {s.stages.packing.rejected || "·"}
                                  </td>
                                </tr>
                              ))}
                            </Fragment>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>

        {/* Recent entries */}
        <Card className="rounded-none border-slate-200 overflow-hidden">
          <div className="p-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
            <div>
              <div className="mono text-[10px] uppercase tracking-[0.3em] text-slate-500">Audit Trail</div>
              <h3 className="display text-lg font-bold text-slate-900">Recent Checks</h3>
            </div>
          </div>
          {entries.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-500 mono">No entries yet for this PO.</div>
          ) : (
            <table className="w-full text-xs">
              <thead className="bg-white border-b border-slate-200">
                <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                  <th className="px-4 py-2">When</th>
                  <th className="px-4 py-2">Checker</th>
                  <th className="px-4 py-2">Stage</th>
                  <th className="px-4 py-2">Component</th>
                  <th className="px-4 py-2 text-right">Checked</th>
                  <th className="px-4 py-2 text-right text-emerald-700">OK</th>
                  <th className="px-4 py-2 text-right text-red-700">NG</th>
                  <th className="px-4 py-2 text-right text-amber-700">Rework</th>
                  <th className="px-4 py-2 text-right">Moved</th>
                  <th className="px-4 py-2">AI Conf</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id} className="border-b border-slate-100">
                    <td className="px-4 py-2 mono text-[11px] text-slate-600">{new Date(e.created_at).toLocaleString()}</td>
                    <td className="px-4 py-2 font-semibold">{e.checker_name}</td>
                    <td className="px-4 py-2 mono uppercase text-[11px]">{e.stage.replace("_check","")}</td>
                    <td className="px-4 py-2 mono">{e.component_code}</td>
                    <td className="px-4 py-2 text-right mono tabular-nums">{e.qty_checked}</td>
                    <td className="px-4 py-2 text-right mono tabular-nums text-emerald-700">{e.qty_accepted}</td>
                    <td className="px-4 py-2 text-right mono tabular-nums text-red-700">{e.qty_rejected}</td>
                    <td className="px-4 py-2 text-right mono tabular-nums text-amber-700">{e.qty_rework}</td>
                    <td className="px-4 py-2 text-right mono tabular-nums">{e.qty_moved_forward}</td>
                    <td className="px-4 py-2 mono text-[11px]">
                      {e.ai_confidence != null ? `${Math.round(e.ai_confidence * 100)}%` : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    </div>
  );
}
