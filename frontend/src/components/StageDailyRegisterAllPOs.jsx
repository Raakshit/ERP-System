import { useEffect, useMemo, useState } from "react";
import api from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import {
  History, Loader2, XCircle, ShieldAlert, ChevronDown, ChevronUp,
  CheckCircle2, Clock, AlertOctagon,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";

/**
 * Daily Entry Register — CROSS-PO variant, one per WIP page.
 * Same layout/features as RecentEntriesDrawer, but not scoped to a single PO:
 *   • Adds PO number + Client columns since entries come from many POs
 *   • Filters: date range + free-text (client / PO / component / checker)
 *   • Void action for supervisors
 * Intended to be dropped near the top of each WIP stage page so a checker can
 * see the whole day's activity across every client + PO without picking one.
 */
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const todayISO = () => new Date().toISOString().slice(0, 10);
const parseTs = (iso) => {
  if (!iso) return { date: "—", day: "—", time: "—" };
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(d.getTime())) return { date: iso, day: "—", time: "—" };
  const pad = (n) => String(n).padStart(2, "0");
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    day: WEEKDAYS[d.getDay()],
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
};

export default function StageDailyRegisterAllPOs({ stage, accentClass = "bg-slate-700" }) {
  const { user } = useAuth();
  const canVoid = user && (user.role === "admin" || user.role === "supervisor");

  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState([]);
  const [poMap, setPoMap] = useState({}); // po_id → { po_number, client_code, client_name }
  const [loading, setLoading] = useState(false);
  const [voidTarget, setVoidTarget] = useState(null);
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [start, setStart] = useState(todayISO());
  const [end, setEnd] = useState(todayISO());
  const [query, setQuery] = useState("");

  const load = async () => {
    if (!stage) return;
    setLoading(true);
    try {
      const [entriesRes, posRes] = await Promise.all([
        api.get(`/production-entries`, { params: { stage, start, end, limit: 5000 } }),
        api.get(`/pos`),
      ]);
      setEntries(entriesRes.data || []);
      const map = {};
      (posRes.data || []).forEach((p) => {
        map[p.id] = { po_number: p.po_number, client_code: p.client_code || "", client_name: p.client_name || "" };
      });
      setPoMap(map);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to load entries");
    } finally { setLoading(false); }
  };

  // eslint-disable-next-line
  useEffect(() => { if (open) load(); }, [open, stage, start, end]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => {
      const p = poMap[e.po_id] || {};
      return `${e.component_code || ""} ${e.component_name || ""} ${e.sku_code || ""} ${e.checker_name || ""} ${e.po_number || p.po_number || ""} ${p.client_code || ""} ${p.client_name || ""}`
        .toLowerCase()
        .includes(q);
    });
  }, [entries, poMap, query]);

  const submitVoid = async () => {
    if (!reason.trim()) { toast.error("Reason is required"); return; }
    setSubmitting(true);
    try {
      await api.post(`/production-entries/${voidTarget.id}/void`, { reason: reason.trim() });
      toast.success("Entry voided");
      setVoidTarget(null); setReason("");
      await load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Void failed");
    } finally { setSubmitting(false); }
  };

  const totals = filtered.reduce(
    (a, e) => ({
      lines: a.lines + 1,
      ok: a.ok + (e.qty_accepted || 0),
      ng: a.ng + (e.qty_rejected || 0),
      pending: a.pending + (e.handoff_status === "pending_receipt" && !e.voided_at ? 1 : 0),
      accepted: a.accepted + (e.handoff_status === "accepted" ? 1 : 0),
      rejected: a.rejected + (e.handoff_status === "rejected" ? 1 : 0),
      pos: a.pos.add(e.po_id),
    }),
    { lines: 0, ok: 0, ng: 0, pending: 0, accepted: 0, rejected: 0, pos: new Set() }
  );

  return (
    <div data-testid={`daily-register-all-${stage}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between px-4 py-3 border border-slate-200 bg-white hover:bg-slate-50 transition"
        data-testid={`daily-register-all-toggle-${stage}`}
      >
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-slate-600" />
          <div className="text-left">
            <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Daily Entry Register · All POs</div>
            <div className="display font-bold tracking-tight text-sm text-slate-900">
              {open ? "Hide" : "Show"} entries across every client + PO for this stage
              <span className="ml-2 mono text-[10px] font-normal text-slate-500">
                · pick a date range to search
              </span>
            </div>
          </div>
        </div>
        {open ? <ChevronUp className="h-4 w-4 text-slate-500" /> : <ChevronDown className="h-4 w-4 text-slate-500" />}
      </button>

      {open && (
        <div className="border-x border-b border-slate-200 bg-white">
          {/* Filters */}
          <div className="px-3 py-2 border-b border-slate-200 bg-slate-50 flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1.5">
              <label className="mono text-[10px] uppercase tracking-widest text-slate-500">From</label>
              <Input type="date" value={start} onChange={(e) => setStart(e.target.value)} className="rounded-none h-8 w-36 text-xs" data-testid={`register-all-start-${stage}`} />
            </div>
            <div className="flex items-center gap-1.5">
              <label className="mono text-[10px] uppercase tracking-widest text-slate-500">To</label>
              <Input type="date" value={end} onChange={(e) => setEnd(e.target.value)} className="rounded-none h-8 w-36 text-xs" data-testid={`register-all-end-${stage}`} />
            </div>
            <div className="flex gap-1">
              <button
                onClick={() => { const t = todayISO(); setStart(t); setEnd(t); }}
                className="px-2 h-8 mono text-[10px] uppercase tracking-widest border border-slate-300 bg-white hover:bg-slate-100"
                data-testid={`register-all-today-${stage}`}
              >Today</button>
              <button
                onClick={() => {
                  const d = new Date(); d.setDate(d.getDate() - 6);
                  setStart(d.toISOString().slice(0, 10));
                  setEnd(todayISO());
                }}
                className="px-2 h-8 mono text-[10px] uppercase tracking-widest border border-slate-300 bg-white hover:bg-slate-100"
                data-testid={`register-all-7d-${stage}`}
              >Last 7d</button>
              <button
                onClick={() => {
                  const d = new Date(); d.setDate(d.getDate() - 29);
                  setStart(d.toISOString().slice(0, 10));
                  setEnd(todayISO());
                }}
                className="px-2 h-8 mono text-[10px] uppercase tracking-widest border border-slate-300 bg-white hover:bg-slate-100"
                data-testid={`register-all-30d-${stage}`}
              >Last 30d</button>
            </div>
            <Input placeholder="search client / PO / component / checker…" value={query} onChange={(e) => setQuery(e.target.value)} className="rounded-none h-8 text-xs flex-1 min-w-[220px]" data-testid={`register-all-search-${stage}`} />
            <div className="mono text-[10px] uppercase tracking-widest text-slate-600 whitespace-nowrap">
              {totals.lines} lines · {totals.pos.size} POs · {Math.round(totals.ok).toLocaleString()} ok · {Math.round(totals.ng).toLocaleString()} ng
              <span className="ml-2 text-emerald-700">{totals.accepted}✓</span>
              <span className="ml-1 text-amber-700">{totals.pending}⏳</span>
              <span className="ml-1 text-red-700">{totals.rejected}✗</span>
            </div>
          </div>

          {loading ? (
            <div className="p-6 flex items-center justify-center text-slate-400 mono text-xs">
              <Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading…
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-400 mono">No entries in this range across any PO.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                    <th className="px-3 py-2.5">Date</th>
                    <th className="px-3 py-2.5">Day</th>
                    <th className="px-3 py-2.5">Time</th>
                    <th className="px-3 py-2.5">Client</th>
                    <th className="px-3 py-2.5">PO</th>
                    <th className="px-3 py-2.5">Component / SKU</th>
                    <th className="px-3 py-2.5">Finish</th>
                    <th className="px-3 py-2.5 text-right">OK</th>
                    <th className="px-3 py-2.5 text-right">Reject</th>
                    <th className="px-3 py-2.5">Next Stage</th>
                    <th className="px-3 py-2.5 text-right pr-4">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((e) => {
                    const voided = !!e.voided_at;
                    const { date, day, time } = parseTs(e.created_at);
                    const label = e.component_code || e.sku_code || "—";
                    const sub = e.component_name || e.sku_name || "";
                    const rowClass = voided ? "text-slate-400 line-through" : "";
                    const p = poMap[e.po_id] || {};
                    let statusCell;
                    if (voided && e.handoff_status !== "rejected") {
                      statusCell = <span className="mono text-[10px] uppercase tracking-widest text-slate-400">voided</span>;
                    } else if (e.handoff_status === "accepted") {
                      statusCell = (
                        <div className="flex items-center gap-1.5 text-emerald-700" title={`Accepted by ${e.handoff_accepted_by_name || "—"}`}>
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span className="mono text-[10px] uppercase tracking-widest font-bold">accepted</span>
                        </div>
                      );
                    } else if (e.handoff_status === "rejected") {
                      statusCell = (
                        <div className="text-red-700" title={e.handoff_rejected_reason || ""}>
                          <div className="flex items-center gap-1.5">
                            <AlertOctagon className="h-3.5 w-3.5" />
                            <span className="mono text-[10px] uppercase tracking-widest font-bold">rejected</span>
                          </div>
                          <div className="text-[10px] mt-0.5 max-w-[180px] truncate">{e.handoff_rejected_reason || "—"}</div>
                        </div>
                      );
                    } else {
                      statusCell = (
                        <div className="flex items-center gap-1.5 text-amber-700">
                          <Clock className="h-3.5 w-3.5" />
                          <span className="mono text-[10px] uppercase tracking-widest font-bold">pending</span>
                        </div>
                      );
                    }
                    return (
                      <tr key={e.id} className={`border-b border-slate-100 ${voided ? "bg-red-50/40" : "hover:bg-slate-50"}`} data-testid={`entry-all-row-${e.id}`}>
                        <td className={`px-3 py-2.5 mono text-[11px] tabular-nums ${rowClass || "text-slate-700"}`}>{date}</td>
                        <td className={`px-3 py-2.5 mono text-[11px] ${rowClass || "text-slate-600"}`}>{day}</td>
                        <td className={`px-3 py-2.5 mono text-[11px] tabular-nums ${rowClass || "text-slate-700"}`}>{time}</td>
                        <td className={`px-3 py-2.5 mono text-[11px] ${rowClass || "text-slate-900 font-bold"}`}>{p.client_code || "—"}</td>
                        <td className={`px-3 py-2.5 mono text-[11px] ${rowClass || "text-slate-900 font-bold"}`}>{e.po_number || p.po_number || "—"}</td>
                        <td className={`px-3 py-2.5 ${rowClass}`}>
                          <div className="mono font-bold text-[12px]">{label}</div>
                          {sub && <div className="text-[10px] text-slate-500">{sub}</div>}
                        </td>
                        <td className={`px-3 py-2.5 mono text-[11px] ${rowClass || "text-slate-700"}`}>{e.finish || "—"}</td>
                        <td className={`px-3 py-2.5 text-right mono tabular-nums font-bold ${rowClass || "text-emerald-700"}`}>{(e.qty_accepted || 0).toLocaleString()}</td>
                        <td className={`px-3 py-2.5 text-right mono tabular-nums ${rowClass || (e.qty_rejected ? "text-red-700" : "text-slate-400")}`}>{e.qty_rejected ? e.qty_rejected.toLocaleString() : "·"}</td>
                        <td className="px-3 py-2.5">{statusCell}</td>
                        <td className="px-3 py-2.5 text-right pr-4">
                          {voided && e.handoff_status !== "rejected" ? (
                            <div className="text-right">
                              <div className="mono text-[10px] uppercase tracking-widest text-red-700 font-bold">Voided</div>
                              <div className="text-[10px] text-slate-500 max-w-[160px] truncate" title={e.void_reason}>{e.void_reason || ""}</div>
                            </div>
                          ) : e.handoff_status === "rejected" ? (
                            <span className="mono text-[10px] text-slate-400">—</span>
                          ) : canVoid && !voided ? (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => { setVoidTarget(e); setReason(""); }}
                              className="rounded-none h-7 text-[11px] text-red-700 border-red-300 hover:bg-red-50"
                              data-testid={`void-all-btn-${e.id}`}
                            >
                              <XCircle className="h-3 w-3 mr-1" /> Void
                            </Button>
                          ) : (
                            <span className="mono text-[10px] text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <Dialog open={!!voidTarget} onOpenChange={(o) => { if (!o) { setVoidTarget(null); setReason(""); } }}>
        <DialogContent className="rounded-none max-w-md" data-testid="void-dialog-all">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 display tracking-tight">
              <ShieldAlert className="h-5 w-5 text-red-600" />
              Void this entry?
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-600">
              The entry will be excluded from store math and reports, but kept in the
              database with your reason for audit. This cannot be undone from the UI.
            </DialogDescription>
          </DialogHeader>
          {voidTarget && (
            <div className="border border-slate-200 p-3 bg-slate-50 text-xs space-y-1">
              <div><span className="text-slate-500 mono text-[10px] uppercase tracking-widest">When · </span><span className="mono">{(voidTarget.created_at || "").replace("T", " ").slice(0, 16)}</span></div>
              <div><span className="text-slate-500 mono text-[10px] uppercase tracking-widest">PO · </span><span className="mono font-bold">{voidTarget.po_number}</span></div>
              <div><span className="text-slate-500 mono text-[10px] uppercase tracking-widest">Item · </span><span className="mono font-bold">{voidTarget.component_code || voidTarget.sku_code}</span></div>
              <div><span className="text-slate-500 mono text-[10px] uppercase tracking-widest">Qty · </span><span className="mono text-emerald-700 font-bold">{voidTarget.qty_accepted} OK</span>{voidTarget.qty_rejected ? <span className="mono text-red-700 font-bold ml-1.5">· {voidTarget.qty_rejected} NG</span> : null}</div>
            </div>
          )}
          <div>
            <label className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-1.5 block">Reason (required)</label>
            <Input
              data-testid="void-reason-input-all"
              autoFocus
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. wrong PO, double entry, qty typo…"
              className="rounded-none"
            />
          </div>
          <DialogFooter className="flex sm:justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => { setVoidTarget(null); setReason(""); }} className="rounded-none" data-testid="void-cancel-all">Cancel</Button>
            <Button onClick={submitVoid} disabled={submitting || !reason.trim()} className={`rounded-none ${accentClass}`} data-testid="void-confirm-all">
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Confirm Void"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
