import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AlertTriangle, ArrowRight, Loader2, ShieldCheck, Factory } from "lucide-react";

const PageHeader = ({ title, sub }) => (
  <div className="px-6 lg:px-10 py-8 border-b border-slate-200 bg-white">
    <div className="mono text-[10px] uppercase tracking-[0.3em] text-slate-500">{sub}</div>
    <h1 className="display text-3xl lg:text-4xl font-black tracking-tighter text-slate-900 mt-2">{title}</h1>
  </div>
);

const SectionHeader = ({ eyebrow, title, count, accent }) => (
  <div className="flex items-end justify-between gap-4 mb-4">
    <div>
      <div className="mono text-[10px] uppercase tracking-[0.3em] text-slate-500">{eyebrow}</div>
      <h2 className="display text-xl lg:text-2xl font-black tracking-tight text-slate-900 mt-1">{title}</h2>
    </div>
    {typeof count === "number" && (
      <div className={`mono text-[11px] uppercase tracking-widest px-2.5 py-1 border ${accent}`}>
        {count} {count === 1 ? "component" : "components"}
      </div>
    )}
  </div>
);

function Stat({ label, value, tone = "slate" }) {
  const toneMap = {
    slate: "text-slate-900",
    red: "text-rose-700",
    green: "text-emerald-700",
    amber: "text-amber-700",
  };
  return (
    <div className="flex flex-col">
      <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">{label}</div>
      <div className={`display text-2xl font-black tabular-nums mono ${toneMap[tone] || toneMap.slate}`}>{value}</div>
    </div>
  );
}

function LifeStageRow({ stage }) {
  const hasNg = stage.ng > 0;
  const survival = stage.ok + stage.ng;
  return (
    <div
      data-testid={`life-stage-${stage.stage}`}
      className={`grid grid-cols-12 gap-2 items-center py-2 px-3 border-b border-slate-100 last:border-b-0 ${
        hasNg ? "bg-rose-50/60" : "bg-white"
      }`}
    >
      <div className="col-span-5 mono text-xs text-slate-700 truncate">{stage.label}</div>
      <div className="col-span-2 text-right mono text-sm tabular-nums text-emerald-700 font-bold">
        {stage.ok.toLocaleString()}
      </div>
      <div className={`col-span-2 text-right mono text-sm tabular-nums font-bold ${hasNg ? "text-rose-700" : "text-slate-300"}`}>
        {hasNg ? `-${stage.ng.toLocaleString()}` : "0"}
      </div>
      <div className="col-span-3 text-right mono text-[11px] text-slate-500 tabular-nums">
        {survival > 0 ? `${stage.ok.toLocaleString()} kept` : "—"}
      </div>
    </div>
  );
}

function ShortfallCard({ a }) {
  return (
    <div
      data-testid={`shortfall-card-${a.po_number}-${a.component_code}`}
      className="bg-white border-l-4 border-rose-500 border-y border-r border-slate-200 shadow-sm hover:shadow-md transition-shadow"
    >
      <div className="p-5">
        {/* Top row: client / po / delivery */}
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3 flex-wrap">
            <Badge variant="outline" className="rounded-none border-slate-300 mono text-[10px] uppercase tracking-wider">
              {a.client_code}
            </Badge>
            <span className="text-slate-400">·</span>
            <span className="mono text-sm font-bold text-slate-900">PO {a.po_number}</span>
            {a.client_name && (
              <span className="text-xs text-slate-500 truncate max-w-[220px]">{a.client_name}</span>
            )}
            {a.delivery_date && (
              <>
                <span className="text-slate-400">·</span>
                <span className="mono text-[11px] text-slate-500">
                  Delivery: <span className="text-slate-700 font-bold">{a.delivery_date}</span>
                </span>
              </>
            )}
          </div>
          <Badge className="rounded-none bg-rose-600 hover:bg-rose-600 text-white mono text-[10px] uppercase tracking-widest">
            <AlertTriangle className="h-3 w-3 mr-1" strokeWidth={2.5} />
            Bottleneck
          </Badge>
        </div>

        {/* Component identity */}
        <div className="mt-3 flex items-baseline gap-3 flex-wrap">
          <div className="mono text-base font-bold text-slate-900">{a.component_code}</div>
          <div className="text-sm text-slate-700">{a.component_name}</div>
        </div>

        {/* Numbers row (component-level totals) */}
        <div className="mt-4 grid grid-cols-3 gap-4 border-t border-slate-200 pt-4">
          <Stat label="Required (pcs)" value={a.required_pieces.toLocaleString()} />
          <Stat label="Max Achievable (pcs)" value={a.max_achievable_pieces.toLocaleString()} tone="amber" />
          <Stat label="Shortfall (pcs)" value={`-${a.shortfall_pieces.toLocaleString()}`} tone="red" />
        </div>

        {/* Hardware Life */}
        <div className="mt-5">
          <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-2">
            Component Life · Hardware Stages
          </div>
          <div className="border border-slate-200">
            <div className="grid grid-cols-12 gap-2 items-center py-1.5 px-3 bg-slate-100 border-b border-slate-200">
              <div className="col-span-5 mono text-[10px] uppercase tracking-widest text-slate-600">Stage</div>
              <div className="col-span-2 text-right mono text-[10px] uppercase tracking-widest text-emerald-700">OK</div>
              <div className="col-span-2 text-right mono text-[10px] uppercase tracking-widest text-rose-700">Rejected</div>
              <div className="col-span-3 text-right mono text-[10px] uppercase tracking-widest text-slate-500">Survived</div>
            </div>
            {a.life_hw_stages.map((s) => (
              <LifeStageRow key={s.stage} stage={s} />
            ))}
          </div>
        </div>

        {/* Per-Finish Breakdown */}
        {a.finish_breakdown?.length > 0 && (
          <div className="mt-5">
            <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-2">
              Finishing · Per-Finish for this PO
            </div>
            <div className="border border-slate-200">
              <div className="grid grid-cols-12 gap-2 items-center py-1.5 px-3 bg-slate-100 border-b border-slate-200">
                <div className="col-span-4 mono text-[10px] uppercase tracking-widest text-slate-600">Finish</div>
                <div className="col-span-2 text-right mono text-[10px] uppercase tracking-widest text-slate-600">Need</div>
                <div className="col-span-2 text-right mono text-[10px] uppercase tracking-widest text-emerald-700">Fin OK</div>
                <div className="col-span-2 text-right mono text-[10px] uppercase tracking-widest text-rose-700">Fin NG</div>
                <div className="col-span-2 text-right mono text-[10px] uppercase tracking-widest text-rose-700">Short</div>
              </div>
              {a.finish_breakdown.map((f) => (
                <div
                  key={f.finish}
                  data-testid={`finish-row-${f.finish}`}
                  className={`grid grid-cols-12 gap-2 items-center py-2 px-3 border-b border-slate-100 last:border-b-0 ${
                    f.shortfall_pieces > 0 ? "bg-rose-50/60" : "bg-white"
                  }`}
                >
                  <div className="col-span-4 mono text-xs text-slate-800 truncate">{f.finish}</div>
                  <div className="col-span-2 text-right mono text-sm tabular-nums text-slate-900 font-bold">
                    {f.required_pieces.toLocaleString()}
                  </div>
                  <div className="col-span-2 text-right mono text-sm tabular-nums text-emerald-700 font-bold">
                    {f.finish_ok.toLocaleString()}
                  </div>
                  <div className={`col-span-2 text-right mono text-sm tabular-nums font-bold ${f.finish_ng > 0 ? "text-rose-700" : "text-slate-300"}`}>
                    {f.finish_ng > 0 ? `-${f.finish_ng.toLocaleString()}` : "0"}
                  </div>
                  <div className={`col-span-2 text-right mono text-sm tabular-nums font-bold ${f.shortfall_pieces > 0 ? "text-rose-700" : "text-slate-300"}`}>
                    {f.shortfall_pieces > 0 ? `-${f.shortfall_pieces.toLocaleString()}` : "0"}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Affected SKUs */}
        {a.affected_skus?.length > 0 && (
          <div className="mt-4 bg-slate-50 border border-slate-200 p-3">
            <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-2">
              SKUs in this PO that need it
            </div>
            <div className="space-y-1">
              {a.affected_skus.map((s) => (
                <div key={s.sku_code} className="flex items-center gap-2 flex-wrap text-xs">
                  <span className="mono font-bold text-slate-900">{s.sku_code}</span>
                  <span className="text-slate-600 truncate max-w-[280px]">{s.sku_name}</span>
                  <span className="ml-auto mono text-slate-500">
                    {s.sku_qty} sets × {s.qty_per_sku} ={" "}
                    <span className="text-slate-900 font-bold">{s.pieces_required.toLocaleString()} pcs</span>
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Action */}
        <div className="mt-4 flex items-center justify-end">
          <Link to={`/pos/${a.po_id}`}>
            <Button
              data-testid={`shortfall-open-po-${a.po_number}-${a.component_code}`}
              size="sm"
              variant="outline"
              className="rounded-none mono text-[11px] uppercase tracking-widest border-slate-300 hover:bg-slate-900 hover:text-white hover:border-slate-900"
            >
              Open PO Detail <ArrowRight className="h-3.5 w-3.5 ml-2" />
            </Button>
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const [alerts, setAlerts] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    (async () => {
      try {
        const { data } = await api.get("/dashboard/shortfall-alerts");
        setAlerts(data.alerts || []);
      } catch (e) {
        setError(e?.response?.data?.detail || "Failed to load alerts");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  return (
    <div data-testid="dashboard-page">
      <PageHeader sub="── Management View" title="Production Dashboard" />

      <div className="p-6 lg:p-10 space-y-8">
        <section data-testid="urgent-attention-section">
          <SectionHeader
            eyebrow="── Shortfall Detector"
            title="Urgent Attention Needed"
            count={alerts?.length ?? undefined}
            accent="border-rose-300 text-rose-700 bg-rose-50"
          />

          <div className="mono text-[11px] text-slate-500 mb-4 max-w-3xl">
            Every component × finish on an active PO where cumulative rejections have permanently
            reduced the maximum achievable OK pieces below what this PO requires. Life-stage table
            shows where the loss happened.
          </div>

          {loading ? (
            <Card className="rounded-none border-slate-200 p-10 flex items-center justify-center text-slate-500 mono text-xs">
              <Loader2 className="h-4 w-4 animate-spin mr-2" /> Scanning active POs…
            </Card>
          ) : error ? (
            <Card className="rounded-none border-rose-300 bg-rose-50 p-6 mono text-xs text-rose-700">
              {error}
            </Card>
          ) : alerts.length === 0 ? (
            <Card className="rounded-none border-emerald-200 bg-emerald-50/60 p-8 flex items-start gap-4">
              <div className="h-10 w-10 flex items-center justify-center bg-emerald-100 border border-emerald-300 text-emerald-700">
                <ShieldCheck className="h-5 w-5" strokeWidth={2} />
              </div>
              <div>
                <div className="mono text-[10px] uppercase tracking-[0.2em] text-emerald-700">All Clear</div>
                <div className="display text-lg font-black text-slate-900 mt-1">
                  No component on any active PO is currently a bottleneck.
                </div>
                <div className="text-xs text-slate-600 mt-1 mono">
                  Every component has enough OK pieces in the pipeline to cover PO demand.
                </div>
              </div>
            </Card>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4" data-testid="shortfall-alerts-grid">
              {alerts.map((a) => (
                <ShortfallCard key={`${a.po_id}-${a.component_id}`} a={a} />
              ))}
            </div>
          )}
        </section>

        <section className="border-t border-dashed border-slate-300 pt-8">
          <div className="flex items-center gap-3 text-slate-400 mono text-[11px] uppercase tracking-widest">
            <Factory className="h-4 w-4" />
            <span>Additional dashboard sections will appear here as you define them.</span>
          </div>
        </section>
      </div>
    </div>
  );
}
