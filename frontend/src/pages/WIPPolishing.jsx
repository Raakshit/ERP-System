import { useEffect, useMemo, useState } from "react";
import api from "@/lib/api";
import HandoffRejectedBar from "@/components/HandoffRejectedBar";
import HandoffIncomingBar from "@/components/HandoffIncomingBar";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sparkles, Loader2, ArrowRight, ChevronDown, ChevronRight, Warehouse, Search } from "lucide-react";
import { toast } from "sonner";
import WIPReportButton from "@/components/WIPReportButton";
import RecentEntriesDrawer from "@/components/RecentEntriesDrawer";
import StageDailyRegisterAllPOs from "@/components/StageDailyRegisterAllPOs";

/**
 * Polishing WIP entry — third hardware stage.
 *
 * Same model as Machining: Client + PO dropdowns → hardware-component bulk table.
 * Input store = total machined across all POs − total polished across all POs.
 * OK qty flows forward to Finishing. Over-draw is blocked; over-production
 * relative to PO is allowed (surplus rolls into Finishing store).
 */
export default function WIPPolishing() {
  const [clients, setClients] = useState([]);
  const [pos, setPos] = useState([]);
  const [clientCode, setClientCode] = useState("");
  const [poId, setPoId] = useState("");
  const [summary, setSummary] = useState(null);
  const [storeMap, setStoreMap] = useState({});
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
    if (!id) { setSummary(null); setStoreMap({}); return; }
    setLoadingSummary(true);
    try {
      const [sumRes, storeRes] = await Promise.all([
        api.get(`/wip/hardware-summary?po_id=${id}`),
        api.get(`/wip/store/polishing_check`),
      ]);
      setSummary(sumRes.data);
      const m = {};
      for (const r of (storeRes.data || [])) m[r.component_id] = r;
      setStoreMap(m);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to load PO components");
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
    <div className="p-6 lg:p-10 space-y-6" data-testid="wip-polishing-page">
      <div className="flex items-start gap-3 justify-between">
        <div className="flex items-start gap-3">
        <div className="h-10 w-10 flex items-center justify-center bg-violet-50 border border-violet-300 text-violet-700">
          <Sparkles className="h-5 w-5" strokeWidth={2} />
        </div>
        <div>
          <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Production WIP · Stage Entry</div>
          <h1 className="display font-bold tracking-tight text-2xl text-slate-900">Polishing</h1>
          <div className="mono text-[11px] text-slate-500 mt-1">
            Drawn from <span className="font-bold text-slate-700">Polishing Store</span> (machined − polished, across all POs). OK qty flows forward to Finishing.
          </div>
        </div>
        </div>
        <WIPReportButton stage="polishing_check" accentClass="bg-violet-600 hover:bg-violet-700" />
      </div>

      <HandoffIncomingBar stage="polishing_check" onChange={() => refresh(poId)} />
      <HandoffRejectedBar stage="polishing_check" onChange={() => refresh(poId)} />

      <StageDailyRegisterAllPOs stage="polishing_check" accentClass="bg-violet-600 hover:bg-violet-700" />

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
              <SelectTrigger data-testid="polishing-client-select" className="rounded-none h-10">
                <SelectValue placeholder={loadingList ? "Loading…" : "Select client…"} />
              </SelectTrigger>
              <SelectContent>
                {activeClients.length === 0 ? (
                  <div className="px-3 py-2 mono text-xs text-slate-400">No open POs to record against.</div>
                ) : activeClients.map((c) => (
                  <SelectItem key={c.id} value={c.code} data-testid={`polishing-client-option-${c.code}`}>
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
              <SelectTrigger data-testid="polishing-po-select" className="rounded-none h-10">
                <SelectValue placeholder={!clientCode ? "Pick a client first…" : clientPos.length === 0 ? "No open POs for this client" : "Select PO…"} />
              </SelectTrigger>
              <SelectContent>
                {clientPos.map((p) => (
                  <SelectItem key={p.id} value={p.id} data-testid={`polishing-po-option-${p.po_number}`}>
                    <span className="mono font-bold">{p.po_number}</span>
                    <span className="text-slate-500 ml-2">· {(p.items || []).length} SKU{(p.items || []).length === 1 ? "" : "s"}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </Card>

      {/* Polishing bulk table */}
      {poId && (
        <Card className="rounded-none border-slate-200" data-testid="polishing-bulk-table-card">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2 flex-wrap">
            <div>
              <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Hardware Bulk Entry</div>
              <div className="display font-bold tracking-tight text-base text-slate-900">Polishing Entry · {summary?.po?.po_number}</div>
            </div>
            <div className="mono text-[11px] text-slate-500 flex items-center gap-1">
              <ArrowRight className="h-3 w-3" /> OK qty auto-flows to <span className="font-bold text-slate-700">Finishing</span>
            </div>
          </div>
          {loadingSummary ? (
            <div className="p-10 flex items-center justify-center text-slate-400 mono text-xs">
              <Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading components…
            </div>
          ) : !(summary?.components?.length) ? (
            <div className="p-10 text-center text-sm text-slate-400 mono">This PO has no Hardware components in its BOMs.</div>
          ) : (
            <>
              <div className="px-4 py-2.5 border-b border-slate-200 bg-white flex items-center justify-end">
                <div className="relative w-72">
                  <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <Input data-testid="polishing-comp-search" placeholder="Search component…" value={query} onChange={(e) => setQuery(e.target.value)} className="rounded-none pl-8 h-8 text-xs" />
                </div>
              </div>
              <PolishingBulkTable rows={summary.components.filter((r) => !query.trim() || `${r.component_code} ${r.component_name}`.toLowerCase().includes(query.trim().toLowerCase()))} storeMap={storeMap} poId={poId} onRecorded={() => refresh(poId)} />
            </>
          )}
        </Card>
      )}
      {poId && <RecentEntriesDrawer poId={poId} stage="polishing_check" accentClass="bg-violet-600 hover:bg-violet-700" onChange={() => refresh(poId)} />}
    </div>
  );
}

function PolishingBulkTable({ rows, storeMap, poId, onRecorded }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-white border-b border-slate-200">
          <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
            <th className="px-3 py-3 w-8"></th>
            <th className="px-3 py-3">Component</th>
            <th className="px-3 py-3 text-right">PO Required</th>
            <th className="px-3 py-3 text-right">Polishing Store</th>
            <th className="px-3 py-3 text-right">Polished (this PO)</th>
            <th className="px-3 py-3 text-right">Rejected</th>
            <th className="px-3 py-3 text-right border-l border-slate-200">Sent to Finishing</th>
            <th className="px-3 py-3 text-center border-l border-slate-200">New OK Qty</th>
            <th className="px-3 py-3 text-center">New Reject Qty</th>
            <th className="px-3 py-3"></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <PolishingRow key={r.component_id} row={r} store={storeMap[r.component_id]} poId={poId} onRecorded={onRecorded} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PolishingRow({ row, store, poId, onRecorded }) {
  const [ok, setOk] = useState("");
  const [ng, setNg] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const polished = row.stages?.polishing_check?.accepted || 0;
  const rejected = row.stages?.polishing_check?.rejected || 0;
  const available = store?.available || 0;
  const pendingOk = parseFloat(ok) || 0;
  const pendingNg = parseFloat(ng) || 0;
  const totalChecked = pendingOk + pendingNg;
  const overdraw = (pendingOk + pendingNg) > available;

  const submit = async () => {
    if (totalChecked <= 0) {
      toast.error("Enter OK or Reject quantity");
      return;
    }
    if (overdraw) {
      toast.error(`Insufficient Polishing Store · only ${available.toLocaleString()} available`);
      return;
    }
    setSubmitting(true);
    try {
      await api.post("/production-entries", {
        po_id: poId,
        sku_id: null,
        component_id: row.component_id,
        stage: "polishing_check",
        qty_checked: totalChecked,
        qty_accepted: pendingOk,
        qty_rejected: pendingNg,
        qty_rework: 0,
        qty_moved_forward: pendingOk,
      });
      toast.success(`Recorded · ${pendingOk} OK · ${pendingNg} rejected → Finishing`);
      setOk(""); setNg("");
      onRecorded?.();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Save failed");
    } finally {
      setSubmitting(false);
    }
  };

  const remaining = Math.max(0, row.required - polished);

  return (
    <>
      <tr className="border-b border-slate-100 hover:bg-slate-50" data-testid={`polishing-row-${row.component_code}`}>
        <td className="px-3 py-3 text-center">
          <button onClick={() => setExpanded((v) => !v)} className="text-slate-400 hover:text-slate-700" data-testid={`polishing-expand-${row.component_code}`}>
            {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
        </td>
        <td className="px-3 py-3">
          <div className="mono font-bold text-slate-900">{row.component_code}</div>
          <div className="text-[11px] text-slate-600">{row.component_name}</div>
        </td>
        <td className="px-3 py-3 text-right mono tabular-nums font-bold text-slate-900">{row.required.toLocaleString()}</td>
        <td className="px-3 py-3 text-right">
          <div className="inline-flex items-center gap-1 mono tabular-nums font-bold text-amber-700">
            <Warehouse className="h-3 w-3" /> {available.toLocaleString()}
          </div>
          <div className="mono text-[9px] uppercase tracking-widest text-slate-400">machined − polished</div>
        </td>
        <td className="px-3 py-3 text-right mono tabular-nums text-emerald-700 font-bold">{polished.toLocaleString()}</td>
        <td className="px-3 py-3 text-right mono tabular-nums text-red-700">{rejected ? rejected.toLocaleString() : "·"}</td>
        <td className="px-3 py-3 text-right border-l border-slate-200">
          <div className="mono tabular-nums font-bold text-violet-700">{polished.toLocaleString()}</div>
          <div className="mono text-[9px] uppercase tracking-widest text-slate-400">
            {remaining > 0 ? `${remaining.toLocaleString()} pending` : polished > row.required ? `+${(polished - row.required).toLocaleString()} extra` : "complete"}
          </div>
        </td>
        <td className="px-3 py-3 text-center border-l border-slate-200">
          <Input
            data-testid={`polishing-ok-${row.component_code}`}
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
            data-testid={`polishing-ng-${row.component_code}`}
            type="number" min="0" step="1"
            value={ng}
            onChange={(e) => setNg(e.target.value)}
            className="w-24 mx-auto rounded-none text-right"
            placeholder="0"
          />
        </td>
        <td className="px-3 py-3">
          <Button
            data-testid={`polishing-submit-${row.component_code}`}
            onClick={submit}
            disabled={submitting || totalChecked <= 0 || overdraw}
            className="rounded-none bg-violet-600 hover:bg-violet-700 h-9"
            size="sm"
          >
            {submitting ? <Loader2 className="h-3 w-3 animate-spin" /> : "Submit"}
          </Button>
        </td>
      </tr>
      {expanded && (
        <tr className="bg-slate-50/50 border-b border-slate-100">
          <td></td>
          <td colSpan={9} className="px-6 py-3">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div>
                <div className="mono text-[10px] uppercase tracking-widest text-slate-500 mb-2">SKU breakup for this PO</div>
                <table className="text-xs w-full">
                  <thead>
                    <tr className="text-left text-slate-500 mono">
                      <th className="py-1 pr-4">SKU</th>
                      <th className="py-1 pr-4 text-right">PO Qty</th>
                      <th className="py-1 pr-4 text-right">Qty / SKU</th>
                      <th className="py-1 text-right">Required</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(row.sku_breakup || []).map((s, i) => (
                      <tr key={i} className="border-t border-slate-200">
                        <td className="py-1 pr-4">
                          <div className="mono font-bold text-slate-900">{s.sku_code}</div>
                          <div className="text-slate-500 text-[11px]">{s.sku_name}</div>
                        </td>
                        <td className="py-1 pr-4 text-right mono tabular-nums">{s.sku_qty}</td>
                        <td className="py-1 pr-4 text-right mono tabular-nums">{s.qty_per_sku}</td>
                        <td className="py-1 text-right mono tabular-nums font-bold">{s.required.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div>
                <div className="mono text-[10px] uppercase tracking-widest text-slate-500 mb-2">Store math</div>
                <table className="text-xs">
                  <tbody>
                    <tr><td className="py-1 pr-4 text-slate-500 mono">Machined (all POs)</td><td className="py-1 mono tabular-nums font-bold">{(store?.produced_upstream || 0).toLocaleString()}</td></tr>
                    <tr><td className="py-1 pr-4 text-slate-500 mono">Polished (all POs)</td><td className="py-1 mono tabular-nums font-bold">{(store?.consumed_here || 0).toLocaleString()}</td></tr>
                    <tr className="border-t border-slate-200"><td className="py-1 pr-4 text-slate-700 mono font-bold">Polishing Store</td><td className="py-1 mono tabular-nums font-bold text-amber-700">{available.toLocaleString()}</td></tr>
                  </tbody>
                </table>
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
