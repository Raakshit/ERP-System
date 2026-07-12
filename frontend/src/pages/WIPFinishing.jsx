import { useEffect, useMemo, useState } from "react";
import api from "@/lib/api";
import HandoffRejectedBar from "@/components/HandoffRejectedBar";
import HandoffIncomingBar from "@/components/HandoffIncomingBar";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Brush, Loader2, ArrowRight, ChevronDown, ChevronRight, Warehouse, Palette, Search } from "lucide-react";
import { toast } from "sonner";
import WIPReportButton from "@/components/WIPReportButton";
import RecentEntriesDrawer from "@/components/RecentEntriesDrawer";
import StageDailyRegisterAllPOs from "@/components/StageDailyRegisterAllPOs";

/**
 * Finishing WIP entry — fourth hardware stage.
 *
 * Unlike the prior stages, finishing introduces a SPLIT BY FINISH. Each Hardware
 * component is broken down into one sub-row per FINISH (derived from the PO SKUs
 * that use it, with a % share). Operator enters OK/Reject per (component × finish).
 *
 * Input store = total polished across all POs − total finished across all POs
 * (still finish-agnostic at this point — finish is applied AT finishing).
 *
 * Over-draw is blocked at the component level: the sum of all finish-row OK qty
 * for a component cannot exceed the Finishing Store balance.
 */
export default function WIPFinishing() {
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
        api.get(`/wip/finishing-summary?po_id=${id}`),
        api.get(`/wip/store/finishing_check`),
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
    <div className="p-6 lg:p-10 space-y-6" data-testid="wip-finishing-page">
      <div className="flex items-start gap-3 justify-between">
        <div className="flex items-start gap-3">
        <div className="h-10 w-10 flex items-center justify-center bg-rose-50 border border-rose-300 text-rose-700">
          <Brush className="h-5 w-5" strokeWidth={2} />
        </div>
        <div>
          <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Production WIP · Stage Entry</div>
          <h1 className="display font-bold tracking-tight text-2xl text-slate-900">Finishing</h1>
          <div className="mono text-[11px] text-slate-500 mt-1">
            Drawn from <span className="font-bold text-slate-700">Finishing Store</span> (polished − finished). Quantity is recorded
            <span className="font-bold text-slate-700"> per finish</span>; OK qty flows forward to Assembly.
          </div>
        </div>
        </div>
        <WIPReportButton stage="finishing_check" accentClass="bg-rose-600 hover:bg-rose-700" />
      </div>

      <HandoffIncomingBar stage="finishing_check" onChange={() => refresh(poId)} />
      <HandoffRejectedBar stage="finishing_check" onChange={() => refresh(poId)} />

      <StageDailyRegisterAllPOs stage="finishing_check" accentClass="bg-rose-600 hover:bg-rose-700" />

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
              <SelectTrigger data-testid="finishing-client-select" className="rounded-none h-10">
                <SelectValue placeholder={loadingList ? "Loading…" : "Select client…"} />
              </SelectTrigger>
              <SelectContent>
                {activeClients.length === 0 ? (
                  <div className="px-3 py-2 mono text-xs text-slate-400">No open POs to record against.</div>
                ) : activeClients.map((c) => (
                  <SelectItem key={c.id} value={c.code} data-testid={`finishing-client-option-${c.code}`}>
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
              <SelectTrigger data-testid="finishing-po-select" className="rounded-none h-10">
                <SelectValue placeholder={!clientCode ? "Pick a client first…" : clientPos.length === 0 ? "No open POs for this client" : "Select PO…"} />
              </SelectTrigger>
              <SelectContent>
                {clientPos.map((p) => (
                  <SelectItem key={p.id} value={p.id} data-testid={`finishing-po-option-${p.po_number}`}>
                    <span className="mono font-bold">{p.po_number}</span>
                    <span className="text-slate-500 ml-2">· {(p.items || []).length} SKU{(p.items || []).length === 1 ? "" : "s"}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </Card>

      {/* Finishing per-finish entry */}
      {poId && (
        <Card className="rounded-none border-slate-200" data-testid="finishing-bulk-table-card">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2 flex-wrap">
            <div>
              <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Per-Finish Entry</div>
              <div className="display font-bold tracking-tight text-base text-slate-900">Finishing Entry · {summary?.po?.po_number}</div>
            </div>
            <div className="mono text-[11px] text-slate-500 flex items-center gap-1">
              <ArrowRight className="h-3 w-3" /> OK qty auto-flows to <span className="font-bold text-slate-700">Assembly</span>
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
                  <Input data-testid="finishing-comp-search" placeholder="Search component or finish…" value={query} onChange={(e) => setQuery(e.target.value)} className="rounded-none pl-8 h-8 text-xs" />
                </div>
              </div>
              <div className="divide-y divide-slate-200">
                {summary.components
                  .filter((c) => {
                    const s = query.trim().toLowerCase();
                    if (!s) return true;
                    if (`${c.component_code} ${c.component_name}`.toLowerCase().includes(s)) return true;
                    return (c.finishes || []).some((f) => (f.finish || "").toLowerCase().includes(s));
                  })
                  .map((c) => (
                  <FinishingComponentBlock
                    key={c.component_id}
                    comp={c}
                    store={storeMap[c.component_id]}
                    poId={poId}
                    onRecorded={() => refresh(poId)}
                  />
                ))}
              </div>
            </>
          )}
        </Card>
      )}
      {poId && <RecentEntriesDrawer poId={poId} stage="finishing_check" accentClass="bg-rose-600 hover:bg-rose-700" onChange={() => refresh(poId)} />}
    </div>
  );
}

function FinishingComponentBlock({ comp, store, poId, onRecorded }) {
  const [open, setOpen] = useState(true);
  const available = store?.available || 0;
  const remaining = Math.max(0, comp.required - comp.accepted);

  return (
    <div data-testid={`finishing-comp-${comp.component_code}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        data-testid={`finishing-comp-toggle-${comp.component_code}`}
        className="w-full flex items-center justify-between px-4 py-3 bg-white hover:bg-slate-50 transition-colors text-left"
      >
        <div className="flex items-center gap-3">
          {open ? <ChevronDown className="h-4 w-4 text-slate-400" /> : <ChevronRight className="h-4 w-4 text-slate-400" />}
          <div>
            <div className="mono font-bold text-slate-900">{comp.component_code}</div>
            <div className="text-[11px] text-slate-600">{comp.component_name}</div>
          </div>
        </div>
        <div className="flex items-center gap-6 text-sm">
          <div className="text-right">
            <div className="mono text-[9px] uppercase tracking-widest text-slate-400">PO Required</div>
            <div className="mono tabular-nums font-bold text-slate-900">{comp.required.toLocaleString()}</div>
          </div>
          <div className="text-right">
            <div className="mono text-[9px] uppercase tracking-widest text-slate-400">Finished</div>
            <div className="mono tabular-nums font-bold text-emerald-700">{comp.accepted.toLocaleString()}</div>
          </div>
          <div className="text-right">
            <div className="mono text-[9px] uppercase tracking-widest text-slate-400">Pending</div>
            <div className="mono tabular-nums font-bold text-slate-700">{remaining.toLocaleString()}</div>
          </div>
          <div className="text-right">
            <div className="mono text-[9px] uppercase tracking-widest text-slate-400">Finishing Store</div>
            <div className="inline-flex items-center gap-1 mono tabular-nums font-bold text-amber-700">
              <Warehouse className="h-3 w-3" /> {available.toLocaleString()}
            </div>
          </div>
        </div>
      </button>

      {open && (
        <div className="border-t border-slate-100 bg-slate-50/30">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600 bg-white border-b border-slate-200">
                <th className="px-4 py-2.5">Finish</th>
                <th className="px-3 py-2.5 text-right">Required</th>
                <th className="px-3 py-2.5 text-right">OK Done</th>
                <th className="px-3 py-2.5 text-right">Rejected</th>
                <th className="px-3 py-2.5 text-center border-l border-slate-200">New OK Qty</th>
                <th className="px-3 py-2.5 text-center">New Reject Qty</th>
                <th className="px-3 py-2.5"></th>
              </tr>
            </thead>
            <tbody>
              {comp.finishes.map((f) => (
                <FinishRow
                  key={f.finish}
                  comp={comp}
                  row={f}
                  storeAvailable={available}
                  poId={poId}
                  onRecorded={onRecorded}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function FinishRow({ comp, row, storeAvailable, poId, onRecorded }) {
  const [ok, setOk] = useState("");
  const [ng, setNg] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const pendingOk = parseFloat(ok) || 0;
  const pendingNg = parseFloat(ng) || 0;
  const totalChecked = pendingOk + pendingNg;
  // Block over-draw against the global component-level Finishing Store.
  // Rejections physically consume material too (scrapped pieces were still
  // drawn from the polished pool), so we validate OK+REJECT against the
  // available store — not just OK.
  const overdraw = totalChecked > storeAvailable;
  const remaining = Math.max(0, row.required - row.accepted);

  const submit = async () => {
    if (totalChecked <= 0) {
      toast.error("Enter OK or Reject quantity");
      return;
    }
    if (overdraw) {
      toast.error(`Insufficient Finishing Store · only ${storeAvailable.toLocaleString()} of ${comp.component_code} polished and ready (you entered ${pendingOk} OK + ${pendingNg} reject = ${totalChecked})`);
      return;
    }
    setSubmitting(true);
    try {
      await api.post("/production-entries", {
        po_id: poId,
        sku_id: null,
        component_id: comp.component_id,
        stage: "finishing_check",
        qty_checked: totalChecked,
        qty_accepted: pendingOk,
        qty_rejected: pendingNg,
        qty_rework: 0,
        qty_moved_forward: pendingOk,
        finish: row.finish,
      });
      toast.success(`Recorded · ${pendingOk} OK · ${pendingNg} rejected of ${comp.component_code} (${row.finish})`);
      setOk(""); setNg("");
      onRecorded?.();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Save failed");
    } finally {
      setSubmitting(false);
    }
  };

  const safeFinishId = (row.finish || "_").replace(/[^a-zA-Z0-9]+/g, "-");

  return (
    <tr className="border-b border-slate-100 hover:bg-white" data-testid={`finishing-row-${comp.component_code}-${safeFinishId}`}>
      <td className="px-4 py-2.5">
        <div className="inline-flex items-center gap-2">
          <Palette className="h-3.5 w-3.5 text-rose-600" strokeWidth={2.5} />
          <span className="text-slate-900 font-medium">{row.finish}</span>
        </div>
      </td>
      <td className="px-3 py-2.5 text-right mono tabular-nums font-bold text-slate-900">{row.required.toLocaleString()}</td>
      <td className="px-3 py-2.5 text-right">
        <div className="mono tabular-nums font-bold text-emerald-700">{row.accepted.toLocaleString()}</div>
        {remaining > 0
          ? <div className="mono text-[9px] uppercase tracking-widest text-slate-400">{remaining.toLocaleString()} pending</div>
          : row.accepted > row.required
            ? <div className="mono text-[9px] uppercase tracking-widest text-slate-400">+{(row.accepted - row.required).toLocaleString()} extra</div>
            : row.accepted > 0
              ? <div className="mono text-[9px] uppercase tracking-widest text-emerald-600">complete</div>
              : null}
      </td>
      <td className="px-3 py-2.5 text-right mono tabular-nums text-red-700">{row.rejected ? row.rejected.toLocaleString() : "·"}</td>
      <td className="px-3 py-2.5 text-center border-l border-slate-200">
        <Input
          data-testid={`finishing-ok-${comp.component_code}-${safeFinishId}`}
          type="number" min="0" step="1"
          value={ok}
          onChange={(e) => setOk(e.target.value)}
          className={`w-24 mx-auto rounded-none text-right ${overdraw ? "border-red-500 ring-1 ring-red-200" : ""}`}
          placeholder="0"
        />
        {overdraw && <div className="mono text-[9px] uppercase tracking-widest text-red-600 mt-1">over store</div>}
      </td>
      <td className="px-3 py-2.5 text-center">
        <Input
          data-testid={`finishing-ng-${comp.component_code}-${safeFinishId}`}
          type="number" min="0" step="1"
          value={ng}
          onChange={(e) => setNg(e.target.value)}
          className="w-24 mx-auto rounded-none text-right"
          placeholder="0"
        />
      </td>
      <td className="px-3 py-2.5">
        <Button
          data-testid={`finishing-submit-${comp.component_code}-${safeFinishId}`}
          onClick={submit}
          disabled={submitting || totalChecked <= 0 || overdraw}
          className="rounded-none bg-rose-600 hover:bg-rose-700 h-9"
          size="sm"
        >
          {submitting ? <Loader2 className="h-3 w-3 animate-spin" /> : "Submit"}
        </Button>
      </td>
    </tr>
  );
}
