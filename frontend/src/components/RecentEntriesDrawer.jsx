import { useEffect, useState } from "react";
import api from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { History, Loader2, XCircle, ShieldAlert, ChevronDown, ChevronUp } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";

/**
 * Drop-in panel showing the last N production entries for a given (po_id, stage).
 *
 * Behavior:
 *   - Lists most-recent entries first (timestamp, checker, component/SKU, OK, NG, finish).
 *   - Operators (role=checker/manager) see entries read-only.
 *   - Supervisors/Admins see a "Void" button per non-voided entry. Voiding opens a
 *     confirm modal with a mandatory reason field; on submit, POSTs to
 *     /api/production-entries/{id}/void and refreshes both this list and the
 *     parent stage data via the `onChange` callback.
 *   - Voided rows are shown greyed-out + strikethrough with the void reason and
 *     who voided it, preserving the audit trail in-place.
 *
 * Use on every WIP page — pass poId, stage, accentClass, and onChange.
 */
export default function RecentEntriesDrawer({ poId, stage, accentClass = "bg-slate-700", onChange }) {
  const { user } = useAuth();
  const canVoid = user && (user.role === "admin" || user.role === "supervisor");

  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(false);
  const [voidTarget, setVoidTarget] = useState(null); // entry being voided
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const load = async () => {
    if (!poId || !stage) return;
    setLoading(true);
    try {
      const { data } = await api.get(`/production-entries`, { params: { po_id: poId, stage, limit: 30 } });
      setEntries(data || []);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to load recent entries");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { if (open) load(); }, [open, poId, stage]);

  const submitVoid = async () => {
    if (!reason.trim()) { toast.error("Reason is required"); return; }
    setSubmitting(true);
    try {
      await api.post(`/production-entries/${voidTarget.id}/void`, { reason: reason.trim() });
      toast.success("Entry voided · store balances will refresh");
      setVoidTarget(null);
      setReason("");
      await load();
      onChange?.();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Void failed");
    } finally {
      setSubmitting(false);
    }
  };

  if (!poId) return null;

  return (
    <div className="mt-4" data-testid={`recent-entries-${stage}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between px-4 py-3 border border-slate-200 bg-white hover:bg-slate-50 transition"
        data-testid={`recent-entries-toggle-${stage}`}
      >
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-slate-600" />
          <div className="text-left">
            <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Recent Entries · Last 30</div>
            <div className="display font-bold tracking-tight text-sm text-slate-900">
              {open ? "Hide" : "Show"} entries for this PO + stage
              {canVoid && <span className="ml-2 mono text-[10px] font-normal text-amber-700">· void with reason</span>}
            </div>
          </div>
        </div>
        {open ? <ChevronUp className="h-4 w-4 text-slate-500" /> : <ChevronDown className="h-4 w-4 text-slate-500" />}
      </button>

      {open && (
        <div className="border-x border-b border-slate-200 bg-white">
          {loading ? (
            <div className="p-6 flex items-center justify-center text-slate-400 mono text-xs">
              <Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading…
            </div>
          ) : entries.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-400 mono">No entries yet for this PO + stage.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                    <th className="px-3 py-2.5">When</th>
                    <th className="px-3 py-2.5">Checker</th>
                    <th className="px-3 py-2.5">Component / SKU</th>
                    <th className="px-3 py-2.5">Finish</th>
                    <th className="px-3 py-2.5 text-right">OK</th>
                    <th className="px-3 py-2.5 text-right">Reject</th>
                    <th className="px-3 py-2.5 text-right pr-4">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((e) => {
                    const voided = !!e.voided_at;
                    const ts = (e.created_at || "").replace("T", " ").slice(0, 16);
                    const label = e.component_code || e.sku_code || "—";
                    const sub = e.component_name || e.sku_name || "";
                    return (
                      <tr key={e.id} className={`border-b border-slate-100 ${voided ? "bg-red-50/40" : "hover:bg-slate-50"}`} data-testid={`entry-row-${e.id}`}>
                        <td className={`px-3 py-2.5 mono text-[11px] tabular-nums ${voided ? "text-slate-400 line-through" : "text-slate-700"}`}>{ts}</td>
                        <td className={`px-3 py-2.5 text-xs ${voided ? "text-slate-400 line-through" : "text-slate-700"}`}>{e.checker_name}</td>
                        <td className={`px-3 py-2.5 ${voided ? "text-slate-400 line-through" : ""}`}>
                          <div className="mono font-bold text-[12px]">{label}</div>
                          {sub && <div className="text-[10px] text-slate-500">{sub}</div>}
                        </td>
                        <td className={`px-3 py-2.5 mono text-[11px] ${voided ? "text-slate-400 line-through" : "text-slate-700"}`}>{e.finish || "—"}</td>
                        <td className={`px-3 py-2.5 text-right mono tabular-nums font-bold ${voided ? "text-slate-400 line-through" : "text-emerald-700"}`}>{(e.qty_accepted || 0).toLocaleString()}</td>
                        <td className={`px-3 py-2.5 text-right mono tabular-nums ${voided ? "text-slate-400 line-through" : (e.qty_rejected ? "text-red-700" : "text-slate-400")}`}>{e.qty_rejected ? e.qty_rejected.toLocaleString() : "·"}</td>
                        <td className="px-3 py-2.5 text-right pr-4">
                          {voided ? (
                            <div className="text-right">
                              <div className="mono text-[10px] uppercase tracking-widest text-red-700 font-bold">Voided</div>
                              <div className="text-[10px] text-slate-500 max-w-[200px] truncate" title={e.void_reason}>{e.void_reason || ""}</div>
                              <div className="text-[10px] text-slate-400">by {e.voided_by_name}</div>
                            </div>
                          ) : canVoid ? (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => { setVoidTarget(e); setReason(""); }}
                              className="rounded-none h-7 text-[11px] text-red-700 border-red-300 hover:bg-red-50"
                              data-testid={`void-btn-${e.id}`}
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
        <DialogContent className="rounded-none max-w-md" data-testid="void-dialog">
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
              <div><span className="text-slate-500 mono text-[10px] uppercase tracking-widest">Item · </span><span className="mono font-bold">{voidTarget.component_code || voidTarget.sku_code}</span></div>
              <div><span className="text-slate-500 mono text-[10px] uppercase tracking-widest">Qty · </span><span className="mono text-emerald-700 font-bold">{voidTarget.qty_accepted} OK</span>{voidTarget.qty_rejected ? <span className="mono text-red-700 font-bold ml-1.5">· {voidTarget.qty_rejected} NG</span> : null}</div>
              <div><span className="text-slate-500 mono text-[10px] uppercase tracking-widest">Entered by · </span><span>{voidTarget.checker_name}</span></div>
            </div>
          )}
          <div>
            <label className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-1.5 block">Reason (required)</label>
            <Input
              data-testid="void-reason-input"
              autoFocus
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. wrong PO, double entry, qty typo…"
              className="rounded-none"
            />
          </div>
          <DialogFooter className="flex sm:justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => { setVoidTarget(null); setReason(""); }} className="rounded-none" data-testid="void-cancel">Cancel</Button>
            <Button
              onClick={submitVoid}
              disabled={submitting || !reason.trim()}
              className={`rounded-none ${accentClass}`}
              data-testid="void-confirm"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Confirm Void"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
