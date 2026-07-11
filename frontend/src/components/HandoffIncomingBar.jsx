import { useEffect, useState } from "react";
import api from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { CheckCircle2, XCircle, PackageCheck, Loader2, Inbox } from "lucide-react";
import { toast } from "sonner";

/**
 * HandoffIncomingBar — shows entries from the PREVIOUS stage awaiting
 * physical receipt/acceptance at the current stage. Two actions per row:
 *   • Accept — moves the qty into this stage's WIP buffer (unlocks it for work)
 *   • Reject — opens a "reason" dialog; on submit the sender entry is voided
 *     with a "Rejected at handoff: <reason>" audit line.
 *
 * The first stage in the pipeline (forging_check) has no upstream sender —
 * the backend returns [] for it, so this component quietly renders nothing.
 *
 * Props:
 *   stage: current receiving stage (e.g., "machining_check")
 *   onChange?: callback fired after Accept/Reject succeeds — parent can refresh
 *     its WIP store map, buffers, etc.
 */
export default function HandoffIncomingBar({ stage, onChange }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [rejectFor, setRejectFor] = useState(null); // entry being rejected
  const [rejectReason, setRejectReason] = useState("");
  const [busyId, setBusyId] = useState(null);

  const load = async () => {
    if (!stage) return;
    setLoading(true);
    try {
      const { data } = await api.get("/production-entries/incoming", { params: { stage } });
      setRows(data || []);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to load incoming queue");
    } finally { setLoading(false); }
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [stage]);

  const accept = async (r) => {
    setBusyId(r.id);
    try {
      await api.post(`/production-entries/${r.id}/accept-handoff`);
      toast.success(`Accepted ${Math.round(r.qty_accepted || 0)} pcs of ${r.component_code || r.sku_code || ""}`);
      await load();
      onChange?.();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Accept failed");
    } finally { setBusyId(null); }
  };

  const submitReject = async () => {
    const r = rejectFor;
    if (!r) return;
    if (!rejectReason.trim()) { toast.error("Enter a rejection reason"); return; }
    setBusyId(r.id);
    try {
      await api.post(`/production-entries/${r.id}/reject-handoff`, { reason: rejectReason.trim() });
      toast.success(`Rejected — sent back to sender`);
      setRejectFor(null); setRejectReason("");
      await load();
      onChange?.();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Reject failed");
    } finally { setBusyId(null); }
  };

  if (loading) return null;
  if (rows.length === 0) return null;

  return (
    <>
      <div className="border border-amber-300 bg-amber-50" data-testid="handoff-incoming-bar">
        <div className="px-4 py-2.5 border-b border-amber-300 flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <Inbox className="h-4 w-4 text-amber-700" />
            <div>
              <div className="mono text-[10px] uppercase tracking-widest text-amber-900 font-bold">
                Incoming — awaiting physical receipt
              </div>
              <div className="mono text-[11px] text-amber-800">
                {rows.length} entr{rows.length === 1 ? "y" : "ies"} from the previous stage. Verify stock, then Accept (or Reject with reason).
              </div>
            </div>
          </div>
          <div className="mono text-[10px] uppercase tracking-widest text-amber-900 font-bold bg-amber-100 border border-amber-300 px-2 py-1">
            {rows.reduce((s, r) => s + Math.round(r.qty_accepted || 0), 0).toLocaleString()} pcs pending
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-amber-100 border-b border-amber-300">
              <tr className="text-left mono text-[9px] uppercase tracking-widest text-amber-900">
                <th className="px-3 py-1.5">Sent</th>
                <th className="px-3 py-1.5">PO</th>
                <th className="px-3 py-1.5">Item</th>
                <th className="px-3 py-1.5 text-right">Qty</th>
                <th className="px-3 py-1.5">Sender</th>
                <th className="px-3 py-1.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-amber-100 hover:bg-amber-100/60" data-testid={`handoff-row-${r.id}`}>
                  <td className="px-3 py-1.5 mono text-[10px] text-slate-600 whitespace-nowrap">{(r.created_at || "").slice(0, 16).replace("T", " ")}</td>
                  <td className="px-3 py-1.5 mono font-bold text-slate-900">{r.po_number || "—"}</td>
                  <td className="px-3 py-1.5">
                    <div className="mono font-bold text-slate-900">{r.component_code || r.sku_code || "—"}</div>
                    <div className="text-[10px] text-slate-600 truncate max-w-[280px]">{r.component_name || ""}</div>
                  </td>
                  <td className="px-3 py-1.5 text-right mono tabular-nums font-bold">{Math.round(r.qty_accepted || 0).toLocaleString()}</td>
                  <td className="px-3 py-1.5 mono text-[11px] text-slate-700">{r.checker_name || "—"}</td>
                  <td className="px-3 py-1.5 text-right">
                    <div className="flex justify-end gap-1.5">
                      <Button
                        onClick={() => accept(r)}
                        disabled={busyId === r.id}
                        className="rounded-none h-7 px-2 bg-emerald-600 hover:bg-emerald-700 mono text-[10px] uppercase tracking-widest"
                        data-testid={`handoff-accept-${r.id}`}
                      >
                        {busyId === r.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5 mr-1" />}
                        Accept
                      </Button>
                      <Button
                        onClick={() => { setRejectFor(r); setRejectReason(""); }}
                        disabled={busyId === r.id}
                        variant="outline"
                        className="rounded-none h-7 px-2 border-red-300 text-red-700 hover:bg-red-50 mono text-[10px] uppercase tracking-widest"
                        data-testid={`handoff-reject-${r.id}`}
                      >
                        <XCircle className="h-3.5 w-3.5 mr-1" />
                        Reject
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Reject reason dialog */}
      <Dialog open={!!rejectFor} onOpenChange={(o) => { if (!o) { setRejectFor(null); setRejectReason(""); } }}>
        <DialogContent className="rounded-none max-w-md" data-testid="handoff-reject-dialog">
          <DialogHeader>
            <DialogTitle className="display font-bold tracking-tight text-red-800 flex items-center gap-2">
              <XCircle className="h-5 w-5" /> Reject handoff
            </DialogTitle>
          </DialogHeader>
          {rejectFor && (
            <div className="space-y-2">
              <div className="border border-slate-200 bg-slate-50 p-2.5 text-xs">
                <div className="mono text-[10px] uppercase tracking-widest text-slate-500">Rejecting</div>
                <div className="mono font-bold text-slate-900">{rejectFor.component_code || rejectFor.sku_code}</div>
                <div className="text-[11px] text-slate-700">{rejectFor.component_name || ""}</div>
                <div className="mono text-[11px] text-slate-600 mt-1">
                  Qty {Math.round(rejectFor.qty_accepted || 0).toLocaleString()} · PO {rejectFor.po_number} · from {rejectFor.checker_name}
                </div>
              </div>
              <div>
                <label className="mono text-[10px] uppercase tracking-widest text-slate-700">Reason for rejection *</label>
                <Textarea
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  rows={3}
                  placeholder="e.g., short by 5 pcs, wrong finish, damaged goods…"
                  className="rounded-none mt-1"
                  data-testid="handoff-reject-reason"
                />
              </div>
              <div className="mono text-[10px] text-amber-800 bg-amber-50 border border-amber-200 px-2 py-1.5">
                <PackageCheck className="h-3.5 w-3.5 inline mr-1" />
                The sender&apos;s entry will be soft-voided and this rejection reason will be preserved for audit.
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectFor(null)} className="rounded-none">Cancel</Button>
            <Button
              onClick={submitReject}
              disabled={!rejectReason.trim() || busyId === rejectFor?.id}
              className="rounded-none bg-red-600 hover:bg-red-700"
              data-testid="handoff-reject-submit"
            >
              {busyId === rejectFor?.id ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <XCircle className="h-4 w-4 mr-2" />}
              Reject &amp; send back
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
