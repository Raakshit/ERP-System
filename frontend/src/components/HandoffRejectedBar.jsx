import { useEffect, useState } from "react";
import api from "@/lib/api";
import { Button } from "@/components/ui/button";
import { AlertOctagon, CheckCircle2, Loader2 } from "lucide-react";
import { toast } from "sonner";

/**
 * HandoffRejectedBar — surfaces unacknowledged rejections coming BACK to
 * the sending stage. When the next department rejects an entry (typically
 * with a "short by 5" or "wrong finish" reason), the producer sees a red
 * notification strip here with the details and a one-click Acknowledge
 * button. Acknowledging just dismisses the notification (the entry itself
 * is already soft-voided by the rejection). The sender is then expected to
 * create a fresh entry with the correct qty.
 *
 * Props:
 *   stage: producer stage (e.g., "forging_check")
 *   onChange?: callback fired after Acknowledge succeeds — parent can refresh.
 */
export default function HandoffRejectedBar({ stage, onChange }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);

  const load = async () => {
    if (!stage) return;
    setLoading(true);
    try {
      const { data } = await api.get("/production-entries/rejected", { params: { stage } });
      setRows(data || []);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to load rejections");
    } finally { setLoading(false); }
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [stage]);

  const ack = async (r) => {
    setBusyId(r.id);
    try {
      await api.post(`/production-entries/${r.id}/acknowledge-rejection`);
      toast.success("Acknowledged");
      await load();
      onChange?.();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Acknowledge failed");
    } finally { setBusyId(null); }
  };

  if (loading) return null;
  if (rows.length === 0) return null;

  return (
    <div className="border border-red-400 bg-red-50" data-testid="handoff-rejected-bar">
      <div className="px-4 py-2.5 border-b border-red-300 bg-red-100 flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <AlertOctagon className="h-4 w-4 text-red-700" />
          <div>
            <div className="mono text-[10px] uppercase tracking-widest text-red-900 font-bold">
              Sent back — rejected by next stage
            </div>
            <div className="mono text-[11px] text-red-800">
              {rows.length} of your submission{rows.length === 1 ? " was" : "s were"} rejected. Verify, then re-submit with corrected qty.
            </div>
          </div>
        </div>
        <div className="mono text-[10px] uppercase tracking-widest text-red-900 font-bold bg-red-200 border border-red-400 px-2 py-1">
          Action required
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-red-100 border-b border-red-300">
            <tr className="text-left mono text-[9px] uppercase tracking-widest text-red-900">
              <th className="px-3 py-1.5">Rejected at</th>
              <th className="px-3 py-1.5">PO</th>
              <th className="px-3 py-1.5">Item</th>
              <th className="px-3 py-1.5 text-right">Qty sent</th>
              <th className="px-3 py-1.5">Rejected by</th>
              <th className="px-3 py-1.5">Reason</th>
              <th className="px-3 py-1.5 text-right">Action</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-red-100 hover:bg-red-100/40" data-testid={`rejected-row-${r.id}`}>
                <td className="px-3 py-1.5 mono text-[10px] text-slate-600 whitespace-nowrap">
                  {(r.handoff_rejected_at || "").slice(0, 16).replace("T", " ")}
                </td>
                <td className="px-3 py-1.5 mono font-bold text-slate-900">{r.po_number || "—"}</td>
                <td className="px-3 py-1.5">
                  <div className="mono font-bold text-slate-900">{r.component_code || r.sku_code || "—"}</div>
                  <div className="text-[10px] text-slate-600 truncate max-w-[240px]">{r.component_name || ""}</div>
                </td>
                <td className="px-3 py-1.5 text-right mono tabular-nums font-bold">{Math.round(r.qty_accepted || 0).toLocaleString()}</td>
                <td className="px-3 py-1.5 mono text-[11px] text-slate-700">{r.handoff_rejected_by_name || "—"}</td>
                <td className="px-3 py-1.5 text-[11px] text-red-800 max-w-[280px]">
                  <div className="line-clamp-2" title={r.handoff_rejected_reason || ""}>{r.handoff_rejected_reason || "—"}</div>
                </td>
                <td className="px-3 py-1.5 text-right">
                  <Button
                    onClick={() => ack(r)}
                    disabled={busyId === r.id}
                    className="rounded-none h-7 px-2 bg-red-700 hover:bg-red-800 mono text-[10px] uppercase tracking-widest"
                    data-testid={`rejected-ack-${r.id}`}
                  >
                    {busyId === r.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5 mr-1" />}
                    Acknowledge
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
