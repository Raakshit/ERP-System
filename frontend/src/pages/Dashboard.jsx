import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "@/lib/api";
import { Card } from "@/components/ui/card";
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
              </div>
            </Card>
          ) : (
            <div className="bg-white border border-slate-200" data-testid="shortfall-alerts-table">
              {/* Header */}
              <div className="grid grid-cols-12 gap-3 items-center px-4 py-2.5 bg-slate-100 border-b border-slate-200 mono text-[10px] uppercase tracking-widest text-slate-600">
                <div className="col-span-1">Client</div>
                <div className="col-span-1">PO</div>
                <div className="col-span-3">Component</div>
                <div className="col-span-1 text-right">Required</div>
                <div className="col-span-1 text-right">Forging</div>
                <div className="col-span-1 text-right">Machining</div>
                <div className="col-span-1 text-right">Polishing</div>
                <div className="col-span-1 text-right">Finishing</div>
                <div className="col-span-1 text-rose-700">Rejected in</div>
                <div className="col-span-1 text-right">Action</div>
              </div>
              {/* Rows */}
              {alerts.map((a) => (
                <div
                  key={`${a.po_id}-${a.component_id}`}
                  data-testid={`shortfall-row-${a.po_number}-${a.component_code}`}
                  className="grid grid-cols-12 gap-3 items-center px-4 py-3 border-b border-slate-100 last:border-b-0 hover:bg-rose-50/40"
                >
                  <div className="col-span-1 mono text-xs font-bold text-slate-900 truncate">{a.client_code}</div>
                  <div className="col-span-1 mono text-xs font-bold text-slate-900 truncate">{a.po_number}</div>
                  <div className="col-span-3 flex items-center gap-2 min-w-0">
                    <AlertTriangle className="h-3.5 w-3.5 text-rose-600 shrink-0" strokeWidth={2.5} />
                    <span className="mono text-sm font-bold text-slate-900 truncate">{a.component_code}</span>
                    <span className="text-xs text-slate-500 truncate">{a.component_name}</span>
                  </div>
                  <div className="col-span-1 text-right mono text-sm tabular-nums text-slate-900 font-bold">
                    {a.required_pieces.toLocaleString()}
                  </div>
                  <div className="col-span-1 text-right mono text-sm tabular-nums text-emerald-700 font-bold">
                    {a.forge_ok.toLocaleString()}
                  </div>
                  <div className="col-span-1 text-right mono text-sm tabular-nums text-emerald-700 font-bold">
                    {a.machining_ok.toLocaleString()}
                  </div>
                  <div className="col-span-1 text-right mono text-sm tabular-nums text-emerald-700 font-bold">
                    {a.polishing_ok.toLocaleString()}
                  </div>
                  <div className="col-span-1 text-right mono text-sm tabular-nums text-emerald-700 font-bold">
                    {a.finishing_ok.toLocaleString()}
                  </div>
                  <div className="col-span-1 flex flex-wrap gap-1">
                    {a.rejected_stages.map((r) => (
                      <span
                        key={r.stage}
                        data-testid={`rej-chip-${a.component_code}-${r.stage}`}
                        className="mono text-[10px] uppercase tracking-wider px-1.5 py-0.5 bg-rose-100 text-rose-800 border border-rose-300"
                        title={`${r.ng.toLocaleString()} rejected`}
                      >
                        {r.label} <span className="font-bold">-{r.ng.toLocaleString()}</span>
                      </span>
                    ))}
                  </div>
                  <div className="col-span-1 text-right">
                    <Link to={`/pos/${a.po_id}`}>
                      <Button
                        data-testid={`shortfall-open-po-${a.po_number}-${a.component_code}`}
                        size="sm"
                        variant="outline"
                        className="rounded-none mono text-[10px] uppercase tracking-widest border-slate-300 hover:bg-slate-900 hover:text-white hover:border-slate-900"
                      >
                        Open <ArrowRight className="h-3 w-3 ml-1" />
                      </Button>
                    </Link>
                  </div>
                </div>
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
