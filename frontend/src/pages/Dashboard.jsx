import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AlertTriangle, ArrowRight, Loader2, ShieldCheck, XCircle, Factory } from "lucide-react";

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
        {count} {count === 1 ? "item" : "items"}
      </div>
    )}
  </div>
);

function Stat({ label, value, tone = "slate" }) {
  const toneMap = {
    slate: "text-slate-900",
    red:   "text-rose-700",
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

function ShortfallCard({ a }) {
  return (
    <div
      data-testid={`shortfall-card-${a.po_number}-${a.sku_code}`}
      className="bg-white border-l-4 border-rose-500 border-y border-r border-slate-200 shadow-sm hover:shadow-md transition-shadow"
    >
      <div className="p-5">
        {/* Top row: client / po / delivery / severity */}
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
            {a.shortfall_pct}% short
          </Badge>
        </div>

        {/* SKU */}
        <div className="mt-3 flex items-baseline gap-3 flex-wrap">
          <div className="mono text-sm font-bold text-slate-900">{a.sku_code}</div>
          <div className="text-sm text-slate-700">{a.sku_name}</div>
          {a.finish && a.finish !== "—" && (
            <Badge variant="outline" className="rounded-none border-slate-300 mono text-[10px]">
              {a.finish}
            </Badge>
          )}
        </div>

        {/* Numbers row */}
        <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-4 border-t border-slate-200 pt-4">
          <Stat label="Required" value={a.required_qty.toLocaleString()} />
          <Stat label="Packed OK" value={a.packed_ok.toLocaleString()} tone="green" />
          <Stat label="Max Achievable" value={a.max_achievable.toLocaleString()} tone="amber" />
          <Stat label="Shortfall" value={`-${a.shortfall.toLocaleString()}`} tone="red" />
        </div>

        {/* Bottleneck */}
        {a.bottleneck && (
          <div className="mt-4 bg-rose-50 border border-rose-200 p-3">
            <div className="mono text-[10px] uppercase tracking-[0.2em] text-rose-700 mb-1">Bottleneck Component</div>
            <div className="flex items-baseline gap-2 flex-wrap">
              <span className="mono text-sm font-bold text-slate-900">{a.bottleneck.component_code}</span>
              <span className="text-sm text-slate-700">{a.bottleneck.component_name}</span>
              <span className="mono text-[11px] text-slate-500 ml-auto">
                {a.bottleneck.qty_per_sku} pcs / set
              </span>
            </div>
            {a.bottleneck_stage_label && a.bottleneck_rejected_qty > 0 && (
              <div className="mt-2 flex items-center gap-2 text-xs mono text-rose-800">
                <XCircle className="h-3.5 w-3.5" />
                <span>
                  Heaviest loss at <span className="font-bold">{a.bottleneck_stage_label}</span>:{" "}
                  <span className="font-bold">{a.bottleneck_rejected_qty.toLocaleString()}</span> rejected
                </span>
              </div>
            )}
          </div>
        )}

        {/* Action */}
        <div className="mt-4 flex items-center justify-end">
          <Link to={`/pos/${a.po_id}`}>
            <Button
              data-testid={`shortfall-open-po-${a.po_number}`}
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
        {/* URGENT ATTENTION NEEDED */}
        <section data-testid="urgent-attention-section">
          <SectionHeader
            eyebrow="── Shortfall Detector"
            title="Urgent Attention Needed"
            count={alerts?.length ?? undefined}
            accent="border-rose-300 text-rose-700 bg-rose-50"
          />

          <div className="mono text-[11px] text-slate-500 mb-4 max-w-3xl">
            SKUs on active POs where cumulative rejections mean the current pipeline can no longer
            reach the PO&apos;s required quantity — even under best-case yield from here on.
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
                  No PO is at risk of shortfall right now.
                </div>
                <div className="text-xs text-slate-600 mt-1 mono">
                  Every active PO has enough OK inventory + upstream capacity to cover its required qty.
                </div>
              </div>
            </Card>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4" data-testid="shortfall-alerts-grid">
              {alerts.map((a) => (
                <ShortfallCard key={`${a.po_id}-${a.sku_id}`} a={a} />
              ))}
            </div>
          )}
        </section>

        {/* Placeholder note — rest of dashboard will be rebuilt per user's next asks */}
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
