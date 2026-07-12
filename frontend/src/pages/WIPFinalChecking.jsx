import { useEffect, useMemo, useState } from "react";
import api from "@/lib/api";
import HandoffRejectedBar from "@/components/HandoffRejectedBar";
import HandoffIncomingBar from "@/components/HandoffIncomingBar";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ShieldCheck, Loader2, ArrowRight, Warehouse, Search } from "lucide-react";
import { toast } from "sonner";
import WIPReportButton from "@/components/WIPReportButton";
import RecentEntriesDrawer from "@/components/RecentEntriesDrawer";
import StageDailyRegisterAllPOs from "@/components/StageDailyRegisterAllPOs";

/**
 * Final Checking WIP entry — sixth stage. SKU-level QA on assembled units.
 *
 * Input pool per SKU = total assembled across all POs − total final-checked across all POs.
 * OK qty flows forward to Packing. Operator enters Final-Checking OK qty + Reject qty.
 */
export default function WIPFinalChecking() {
  const [clients, setClients] = useState([]);
  const [pos, setPos] = useState([]);
  const [clientCode, setClientCode] = useState("");
  const [poId, setPoId] = useState("");
  const [summary, setSummary] = useState(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    (async () => {
      setLoadingList(true);
      try {
        const [cl, p] = await Promise.all([api.get("/clients"), api.get("/pos")]);
        setClients(cl.data || []);
        setPos((p.data || []).filter((x) => (x.status || "open") !== "closed"));
      } catch (e) {
        toast.error(e.response?.data?.detail || "Failed to load");
      } finally {
        setLoadingList(false);
      }
    })();
  }, []);

  const refresh = async (id) => {
    if (!id) { setSummary(null); return; }
    setLoadingSummary(true);
    try {
      const { data } = await api.get(`/wip/final-checking-summary?po_id=${id}`);
      setSummary(data);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to load");
    } finally {
      setLoadingSummary(false);
    }
  };

  useEffect(() => { refresh(poId); }, [poId]);

  const activeClients = useMemo(() => {
    const codes = new Set(pos.map((p) => p.client_code).filter(Boolean));
    return clients.filter((c) => codes.has(c.code));
  }, [clients, pos]);

  const clientPos = useMemo(
    () => pos.filter((p) => !clientCode || p.client_code === clientCode),
    [pos, clientCode],
  );

  return (
    <div className="p-6 lg:p-10 space-y-6" data-testid="wip-final-checking-page">
      <div className="flex items-start gap-3 justify-between">
        <div className="flex items-start gap-3">
        <div className="h-10 w-10 flex items-center justify-center bg-teal-50 border border-teal-300 text-teal-700">
          <ShieldCheck className="h-5 w-5" strokeWidth={2} />
        </div>
        <div>
          <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Production WIP · Stage Entry</div>
          <h1 className="display font-bold tracking-tight text-2xl text-slate-900">Final Checking</h1>
          <div className="mono text-[11px] text-slate-500 mt-1">
            Drawn from <span className="font-bold text-slate-700">Final-Checking Store</span> (assembled − checked, across all POs). OK qty flows forward to Packing.
          </div>
        </div>
        </div>
        <WIPReportButton stage="final_checking" accentClass="bg-teal-600 hover:bg-teal-700" />
      </div>

      <HandoffIncomingBar stage="final_checking" onChange={() => refresh(poId)} />
      <HandoffRejectedBar stage="final_checking" onChange={() => refresh(poId)} />

      <StageDailyRegisterAllPOs stage="final_checking" accentClass="bg-teal-600 hover:bg-teal-700" />

      {/* Pickers */}
      <Card className="rounded-none border-slate-200">
        <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-1.5 block">Client Code</label>
            <Select
              value={clientCode || undefined}
              onValueChange={(v) => { setClientCode(v); setPoId(""); setSummary(null); }}
              disabled={loadingList}
            >
              <SelectTrigger data-testid="finalcheck-client-select" className="rounded-none h-10">
                <SelectValue placeholder={loadingList ? "Loading…" : "Select client…"} />
              </SelectTrigger>
              <SelectContent>
                {activeClients.length === 0 ? (
                  <div className="px-3 py-2 mono text-xs text-slate-400">No open POs.</div>
                ) : activeClients.map((c) => (
                  <SelectItem key={c.id} value={c.code} data-testid={`finalcheck-client-option-${c.code}`}>
                    <span className="mono font-bold">{c.code}</span> · {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <label className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-1.5 block">PO Number</label>
            <Select
              value={poId || undefined}
              onValueChange={setPoId}
              disabled={!clientCode || clientPos.length === 0}
            >
              <SelectTrigger data-testid="finalcheck-po-select" className="rounded-none h-10">
                <SelectValue placeholder={!clientCode ? "Pick a client first…" : clientPos.length === 0 ? "No open POs for this client" : "Select PO…"} />
              </SelectTrigger>
              <SelectContent>
                {clientPos.map((p) => (
                  <SelectItem key={p.id} value={p.id} data-testid={`finalcheck-po-option-${p.po_number}`}>
                    <span className="mono font-bold">{p.po_number}</span>
                    <span className="text-slate-500 ml-2">· {(p.items || []).length} SKU{(p.items || []).length === 1 ? "" : "s"}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </Card>

      {/* Per-SKU entry */}
      {poId && (
        <Card className="rounded-none border-slate-200" data-testid="finalcheck-table-card">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2 flex-wrap">
            <div>
              <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">SKU-Level Entry</div>
              <div className="display font-bold tracking-tight text-base text-slate-900">Final Checking · {summary?.po?.po_number}</div>
            </div>
            <div className="mono text-[11px] text-slate-500 flex items-center gap-1">
              <ArrowRight className="h-3 w-3" /> OK qty auto-flows to <span className="font-bold text-slate-700">Packing</span>
            </div>
          </div>
          {loadingSummary ? (
            <div className="p-10 flex items-center justify-center text-slate-400 mono text-xs">
              <Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading SKUs…
            </div>
          ) : !(summary?.skus?.length) ? (
            <div className="p-10 text-center text-sm text-slate-400 mono">This PO has no SKUs.</div>
          ) : (
            <>
              <div className="px-4 py-2.5 border-b border-slate-200 bg-white flex items-center justify-end">
                <div className="relative w-72">
                  <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <Input data-testid="finalcheck-sku-search" placeholder="Search SKU or finish…" value={query} onChange={(e) => setQuery(e.target.value)} className="rounded-none pl-8 h-8 text-xs" />
                </div>
              </div>
              <FinalCheckingTable rows={summary.skus.filter((r) => !query.trim() || `${r.sku_code} ${r.sku_name} ${r.finish}`.toLowerCase().includes(query.trim().toLowerCase()))} poId={poId} onRecorded={() => refresh(poId)} />
            </>
          )}
        </Card>
      )}
      {poId && <RecentEntriesDrawer poId={poId} stage="final_checking" accentClass="bg-teal-600 hover:bg-teal-700" onChange={() => refresh(poId)} />}
    </div>
  );
}

function FinalCheckingTable({ rows, poId, onRecorded }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-white border-b border-slate-200">
          <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
            <th className="px-3 py-3">SKU</th>
            <th className="px-3 py-3">Finish</th>
            <th className="px-3 py-3 text-right">PO Qty</th>
            <th className="px-3 py-3 text-right">Final-Checking Store</th>
            <th className="px-3 py-3 text-right">Checked OK (this PO)</th>
            <th className="px-3 py-3 text-right">Rejected</th>
            <th className="px-3 py-3 text-right border-l border-slate-200">Sent to Packing</th>
            <th className="px-3 py-3 text-center border-l border-slate-200">Final Checking OK Qty</th>
            <th className="px-3 py-3 text-center">Rejection Qty</th>
            <th className="px-3 py-3"></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <FinalCheckingRow key={r.sku_id} row={r} poId={poId} onRecorded={onRecorded} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FinalCheckingRow({ row, poId, onRecorded }) {
  const [ok, setOk] = useState("");
  const [ng, setNg] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const pendingOk = parseFloat(ok) || 0;
  const pendingNg = parseFloat(ng) || 0;
  const totalChecked = pendingOk + pendingNg;
  const overdraw = (pendingOk + pendingNg) > row.available_from_assembly;
  const remaining = Math.max(0, row.po_qty - row.checked_ok);

  const submit = async () => {
    if (totalChecked <= 0) {
      toast.error("Enter OK or Reject quantity");
      return;
    }
    if (overdraw) {
      toast.error(`Insufficient Final-Checking Store · only ${row.available_from_assembly.toLocaleString()} of ${row.sku_code} assembled and ready`);
      return;
    }
    setSubmitting(true);
    try {
      await api.post("/production-entries", {
        po_id: poId,
        sku_id: row.sku_id,
        component_id: null,
        stage: "final_checking",
        qty_checked: totalChecked,
        qty_accepted: pendingOk,
        qty_rejected: pendingNg,
        qty_rework: 0,
        qty_moved_forward: pendingOk,
      });
      toast.success(`Recorded · ${pendingOk} OK · ${pendingNg} rejected of ${row.sku_code} → Packing`);
      setOk(""); setNg("");
      onRecorded?.();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Save failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <tr className="border-b border-slate-100 hover:bg-slate-50" data-testid={`finalcheck-row-${row.sku_code}`}>
      <td className="px-3 py-3">
        <div className="mono font-bold text-slate-900">{row.sku_code}</div>
        <div className="text-[11px] text-slate-600">{row.sku_name}</div>
      </td>
      <td className="px-3 py-3 text-slate-700">{row.finish}</td>
      <td className="px-3 py-3 text-right mono tabular-nums font-bold text-slate-900">{row.po_qty.toLocaleString()}</td>
      <td className="px-3 py-3 text-right">
        <div className={`inline-flex items-center gap-1 mono tabular-nums font-bold ${row.available_from_assembly >= row.po_qty ? "text-emerald-700" : "text-amber-700"}`}>
          <Warehouse className="h-3 w-3" /> {row.available_from_assembly.toLocaleString()}
        </div>
        <div className="mono text-[9px] uppercase tracking-widest text-slate-400">assembled − checked</div>
      </td>
      <td className="px-3 py-3 text-right mono tabular-nums text-emerald-700 font-bold">{row.checked_ok.toLocaleString()}</td>
      <td className="px-3 py-3 text-right mono tabular-nums text-red-700">{row.checked_rejected ? row.checked_rejected.toLocaleString() : "·"}</td>
      <td className="px-3 py-3 text-right border-l border-slate-200">
        <div className="mono tabular-nums font-bold text-teal-700">{row.checked_ok.toLocaleString()}</div>
        <div className="mono text-[9px] uppercase tracking-widest text-slate-400">
          {remaining > 0
            ? `${remaining.toLocaleString()} pending`
            : row.checked_ok > row.po_qty
              ? `+${(row.checked_ok - row.po_qty).toLocaleString()} extra`
              : row.checked_ok > 0 ? "complete" : ""}
        </div>
      </td>
      <td className="px-3 py-3 text-center border-l border-slate-200">
        <Input
          data-testid={`finalcheck-ok-${row.sku_code}`}
          type="number" min="0" step="1"
          value={ok}
          onChange={(e) => setOk(e.target.value)}
          className={`w-24 mx-auto rounded-none text-right ${overdraw ? "border-red-500 ring-1 ring-red-200" : ""}`}
          placeholder="0"
        />
        {overdraw && <div className="mono text-[9px] uppercase tracking-widest text-red-600 mt-1">over store</div>}
      </td>
      <td className="px-3 py-3 text-center">
        <Input
          data-testid={`finalcheck-ng-${row.sku_code}`}
          type="number" min="0" step="1"
          value={ng}
          onChange={(e) => setNg(e.target.value)}
          className="w-24 mx-auto rounded-none text-right"
          placeholder="0"
        />
      </td>
      <td className="px-3 py-3">
        <Button
          data-testid={`finalcheck-submit-${row.sku_code}`}
          onClick={submit}
          disabled={submitting || totalChecked <= 0 || overdraw}
          className="rounded-none bg-teal-600 hover:bg-teal-700 h-9"
          size="sm"
        >
          {submitting ? <Loader2 className="h-3 w-3 animate-spin" /> : "Submit"}
        </Button>
      </td>
    </tr>
  );
}
