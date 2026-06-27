import { useEffect, useState } from "react";
import api from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Camera, Search, Loader2 } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";
import { toast } from "sonner";

/**
 * Generic Production-WIP stage page. Each department lands here to record
 * order entries (qty checked / accepted / rejected / rework / moved-forward)
 * against the open POs for THEIR stage only.
 *
 * Pulled in by 7 thin wrappers — Forging / Casting, Machining, Polishing,
 * Finishing, Assembly, Packing, Final Checking — that just pass `stage` +
 * `stageLabel` props.
 */
export default function WIPStage({ stage, stageLabel, accent = "blue", icon: Icon }) {
  const { user } = useAuth();
  const [pos, setPos] = useState([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [recent, setRecent] = useState([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const [poRes, entRes] = await Promise.all([
          api.get("/pos"),
          api.get(`/production-entries?stage=${stage}&limit=15`).catch(() => ({ data: [] })),
        ]);
        if (cancelled) return;
        setPos(poRes.data || []);
        setRecent(entRes.data || []);
      } catch (e) {
        if (!cancelled) toast.error(e.response?.data?.detail || "Failed to load page");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [stage]);

  const filteredPos = pos
    .filter((p) => (p.status || "open") !== "closed")
    .filter((p) => {
      const q = search.trim().toLowerCase();
      if (!q) return true;
      return [p.po_number, p.client_name, p.client_code].some((v) => (v || "").toString().toLowerCase().includes(q));
    });

  const accentMap = {
    slate:   "bg-slate-100 text-slate-800 border-slate-300",
    blue:    "bg-blue-50 text-blue-800 border-blue-300",
    emerald: "bg-emerald-50 text-emerald-800 border-emerald-300",
    amber:   "bg-amber-50 text-amber-800 border-amber-300",
    orange:  "bg-orange-50 text-orange-800 border-orange-300",
    rose:    "bg-rose-50 text-rose-800 border-rose-300",
    indigo:  "bg-indigo-50 text-indigo-800 border-indigo-300",
  };
  const chipCls = accentMap[accent] || accentMap.blue;

  return (
    <div className="p-6 lg:p-10 space-y-6" data-testid={`wip-stage-${stage}`}>
      {/* Header */}
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <div className="flex items-center gap-3">
            {Icon && (
              <div className={`h-10 w-10 flex items-center justify-center border ${chipCls}`}>
                <Icon className="h-5 w-5" strokeWidth={2} />
              </div>
            )}
            <div>
              <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Production WIP · Stage Entry</div>
              <h1 className="display font-bold tracking-tight text-2xl text-slate-900">{stageLabel}</h1>
            </div>
          </div>
          <div className="mono text-[11px] text-slate-500 mt-2">
            Logged in as <span className="font-bold text-slate-700">{user?.name}</span> · {user?.role}
          </div>
        </div>
        <Link to={`/scanner?stage=${stage}`}>
          <Button data-testid={`wip-${stage}-quick-scan`} className="rounded-none bg-[#0052CC] hover:bg-[#0043A6] h-10">
            <Camera className="h-4 w-4 mr-2" /> Quick Scan &amp; Record
          </Button>
        </Link>
      </div>

      {/* Open POs list */}
      <Card className="rounded-none border-slate-200">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3 flex-wrap">
          <div>
            <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Step 1</div>
            <div className="display font-bold tracking-tight text-base text-slate-900">Pick an open PO to record entries against</div>
          </div>
          <div className="relative w-72">
            <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <Input
              data-testid={`wip-${stage}-po-search`}
              placeholder="Search PO number, client…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="rounded-none pl-8 h-9 text-sm"
            />
          </div>
        </div>

        {loading ? (
          <div className="p-10 flex items-center justify-center text-slate-400 mono text-xs">
            <Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading…
          </div>
        ) : filteredPos.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-400 mono">
            {pos.length === 0 ? "No POs yet" : "No open POs match your search"}
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {filteredPos.map((p) => (
              <li key={p.id}>
                <Link
                  to={`/pos/${p.id}?stage=${stage}`}
                  data-testid={`wip-${stage}-po-${p.po_number}`}
                  className="block px-4 py-3 hover:bg-slate-50 transition-colors"
                >
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="mono font-bold text-slate-900">{p.po_number}</span>
                      {p.client_code && (
                        <span className="mono text-[11px] text-slate-500 truncate">
                          {p.client_code} · {p.client_name}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="mono text-[10px] uppercase tracking-widest text-slate-500">
                        {(p.items || []).length} SKU{(p.items || []).length === 1 ? "" : "s"}
                      </span>
                      <span className={`mono text-[10px] uppercase tracking-widest px-2 py-0.5 border ${chipCls}`}>
                        Record {stageLabel}
                      </span>
                    </div>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* Recent activity for this stage */}
      {recent.length > 0 && (
        <Card className="rounded-none border-slate-200">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
            <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Recent Activity</div>
            <div className="display font-bold tracking-tight text-base text-slate-900">Latest {stageLabel} entries</div>
          </div>
          <table className="w-full text-xs">
            <thead className="bg-white border-b border-slate-200">
              <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                <th className="px-4 py-2.5">When</th>
                <th className="px-4 py-2.5">By</th>
                <th className="px-4 py-2.5">PO · SKU</th>
                <th className="px-4 py-2.5">Component</th>
                <th className="px-4 py-2.5 text-right">Checked</th>
                <th className="px-4 py-2.5 text-right">OK</th>
                <th className="px-4 py-2.5 text-right">NG</th>
              </tr>
            </thead>
            <tbody>
              {recent.map((e, i) => (
                <tr key={e.id || i} className="border-b border-slate-100">
                  <td className="px-4 py-2 mono text-slate-500">{(e.created_at || "").slice(0, 16).replace("T", " ")}</td>
                  <td className="px-4 py-2 mono text-slate-700">{e.checker_name || "—"}</td>
                  <td className="px-4 py-2 mono">
                    <div className="font-bold">{e.po_number || e.po_id?.slice(0, 8)}</div>
                    <div className="text-slate-500 text-[10px]">{e.sku_code}</div>
                  </td>
                  <td className="px-4 py-2 mono">
                    <div className="font-bold">{e.component_code}</div>
                    <div className="text-slate-500 text-[10px]">{e.component_name}</div>
                  </td>
                  <td className="px-4 py-2 text-right mono tabular-nums">{e.qty_checked}</td>
                  <td className="px-4 py-2 text-right mono tabular-nums text-emerald-700 font-bold">{e.qty_accepted}</td>
                  <td className="px-4 py-2 text-right mono tabular-nums text-red-700">{e.qty_rejected || "·"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {/* Hint */}
      <div className="bg-slate-50 border border-slate-200 p-4 text-xs text-slate-600 mono leading-relaxed">
        <div className="font-bold text-slate-800 mb-1">How this page works</div>
        Pick the PO you're working on, then tap any SKU/component in the PO detail to log a {stageLabel} entry —
        qty checked, OK, rejected, rework, and (optionally) a photo. Entries are tagged to your account and
        timestamped. The PO Detail aggregates everything across stages in real time.
      </div>
    </div>
  );
}

// Convenience wrappers — pre-bind stage + label per department
export const ForgingPage = (props) => <WIPStage {...props} stage="forging_check"   stageLabel="Forging / Casting" accent="orange" />;
export const MachiningPage = (props) => <WIPStage {...props} stage="machining_check" stageLabel="Machining"        accent="slate" />;
export const PolishingPage = (props) => <WIPStage {...props} stage="polishing_check" stageLabel="Polishing"        accent="blue" />;
export const FinishingPage = (props) => <WIPStage {...props} stage="finishing_check" stageLabel="Finishing"        accent="amber" />;
export const AssemblyPage = (props) => <WIPStage {...props} stage="assembly"         stageLabel="Assembly"         accent="emerald" />;
export const PackingPage = (props) => <WIPStage {...props} stage="packing"           stageLabel="Packing"          accent="indigo" />;
export const FinalCheckingPage = (props) => <WIPStage {...props} stage="final_checking" stageLabel="Final Checking" accent="rose" />;
