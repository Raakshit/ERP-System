import { useEffect, useMemo, useState } from "react";
import api from "@/lib/api";
import HandoffRejectedBar from "@/components/HandoffRejectedBar";
import HandoffIncomingBar from "@/components/HandoffIncomingBar";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Layers, Loader2, ArrowRight, ChevronDown, ChevronRight, AlertTriangle, Search } from "lucide-react";
import { toast } from "sonner";
import WIPReportButton from "@/components/WIPReportButton";
import RecentEntriesDrawer from "@/components/RecentEntriesDrawer";
import StageDailyRegisterAllPOs from "@/components/StageDailyRegisterAllPOs";

/**
 * Assembly WIP entry — fifth stage. SKU-level (not component-level).
 *
 * Each SKU pulls the finished components in its specific FINISH from the global
 * (component × finish) pool. Max assemblable = min(available / qty_per_sku) over the
 * SKU's hardware BOM — the bottleneck (e.g. 1000 BASE ORB + 800 ROD ORB → max 800 sets).
 *
 * Operator enters Assembled OK qty + Reject qty. On submit, a production_entry is
 * logged at stage=assembly_check tagged to (po_id, sku_id); component consumption
 * is implicit and recomputed live by the backend.
 */
export default function WIPAssembly() {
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
      const { data } = await api.get(`/wip/assembly-summary?po_id=${id}`);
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
    <div className="p-6 lg:p-10 space-y-6" data-testid="wip-assembly-page">
      <div className="flex items-start gap-3 justify-between">
        <div className="flex items-start gap-3">
        <div className="h-10 w-10 flex items-center justify-center bg-emerald-50 border border-emerald-300 text-emerald-700">
          <Layers className="h-5 w-5" strokeWidth={2} />
        </div>
        <div>
          <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Production WIP · Stage Entry</div>
          <h1 className="display font-bold tracking-tight text-2xl text-slate-900">Assembly</h1>
          <div className="mono text-[11px] text-slate-500 mt-1">
            Pulls finished components in each SKU&apos;s specific finish. <span className="font-bold text-slate-700">Max assemblable = min over BOM</span> (bottleneck shown per row). OK qty flows to Final Checking.
          </div>
        </div>
        </div>
        <WIPReportButton stage="assembly" accentClass="bg-emerald-600 hover:bg-emerald-700" />
      </div>

      <HandoffIncomingBar stage="assembly" onChange={() => refresh(poId)} />
      <HandoffRejectedBar stage="assembly" onChange={() => refresh(poId)} />

      <StageDailyRegisterAllPOs stage="assembly" accentClass="bg-emerald-600 hover:bg-emerald-700" />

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
              <SelectTrigger data-testid="assembly-client-select" className="rounded-none h-10">
                <SelectValue placeholder={loadingList ? "Loading…" : "Select client…"} />
              </SelectTrigger>
              <SelectContent>
                {activeClients.length === 0 ? (
                  <div className="px-3 py-2 mono text-xs text-slate-400">No open POs.</div>
                ) : activeClients.map((c) => (
                  <SelectItem key={c.id} value={c.code} data-testid={`assembly-client-option-${c.code}`}>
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
              <SelectTrigger data-testid="assembly-po-select" className="rounded-none h-10">
                <SelectValue placeholder={!clientCode ? "Pick a client first…" : clientPos.length === 0 ? "No open POs for this client" : "Select PO…"} />
              </SelectTrigger>
              <SelectContent>
                {clientPos.map((p) => (
                  <SelectItem key={p.id} value={p.id} data-testid={`assembly-po-option-${p.po_number}`}>
                    <span className="mono font-bold">{p.po_number}</span>
                    <span className="text-slate-500 ml-2">· {(p.items || []).length} SKU{(p.items || []).length === 1 ? "" : "s"}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </Card>

      {/* Assembly per-SKU entry */}
      {poId && (
        <Card className="rounded-none border-slate-200" data-testid="assembly-table-card">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2 flex-wrap">
            <div>
              <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">SKU-Level Entry</div>
              <div className="display font-bold tracking-tight text-base text-slate-900">Assembly Entry · {summary?.po?.po_number}</div>
            </div>
            <div className="mono text-[11px] text-slate-500 flex items-center gap-1">
              <ArrowRight className="h-3 w-3" /> Assembled sets auto-flow to <span className="font-bold text-slate-700">Final Checking</span>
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
                  <Input data-testid="assembly-sku-search" placeholder="Search SKU or finish…" value={query} onChange={(e) => setQuery(e.target.value)} className="rounded-none pl-8 h-8 text-xs" />
                </div>
              </div>
              <AssemblyTable rows={summary.skus.filter((r) => !query.trim() || `${r.sku_code} ${r.sku_name} ${r.finish}`.toLowerCase().includes(query.trim().toLowerCase()))} poId={poId} onRecorded={() => refresh(poId)} />
            </>
          )}
        </Card>
      )}
      {poId && <RecentEntriesDrawer poId={poId} stage="assembly" accentClass="bg-emerald-600 hover:bg-emerald-700" onChange={() => refresh(poId)} />}
    </div>
  );
}

function AssemblyTable({ rows, poId, onRecorded }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-white border-b border-slate-200">
          <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
            <th className="px-3 py-3 w-8"></th>
            <th className="px-3 py-3">SKU</th>
            <th className="px-3 py-3">Finish</th>
            <th className="px-3 py-3 text-right">PO Qty</th>
            <th className="px-3 py-3 text-right">Assembled OK</th>
            <th className="px-3 py-3 text-right">Rejected</th>
            <th className="px-3 py-3 text-right border-l border-slate-200">Max Assemblable Now</th>
            <th className="px-3 py-3 text-center border-l border-slate-200">Assembled OK Qty</th>
            <th className="px-3 py-3 text-center">Reject Qty</th>
            <th className="px-3 py-3"></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <AssemblyRow key={r.sku_id} row={r} poId={poId} onRecorded={onRecorded} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AssemblyRow({ row, poId, onRecorded }) {
  const [ok, setOk] = useState("");
  const [ng, setNg] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const pendingOk = parseFloat(ok) || 0;
  const pendingNg = parseFloat(ng) || 0;
  const totalChecked = pendingOk + pendingNg;
  const overdraw = (pendingOk + pendingNg) > row.max_assemblable_now;
  const remaining = Math.max(0, row.po_qty - row.assembled_ok);

  const submit = async () => {
    if (totalChecked <= 0) {
      toast.error("Enter Assembled OK or Reject quantity");
      return;
    }
    if (overdraw) {
      toast.error(`Cannot assemble ${pendingOk} · only ${row.max_assemblable_now} sets possible (short: ${(row.short_components || []).join(", ") || "—"})`);
      return;
    }
    setSubmitting(true);
    try {
      await api.post("/production-entries", {
        po_id: poId,
        sku_id: row.sku_id,
        component_id: null,
        stage: "assembly",
        qty_checked: totalChecked,
        qty_accepted: pendingOk,
        qty_rejected: pendingNg,
        qty_rework: 0,
        qty_moved_forward: pendingOk,
      });
      toast.success(`Recorded · ${pendingOk} sets of ${row.sku_code} assembled`);
      setOk(""); setNg("");
      onRecorded?.();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Save failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <tr className="border-b border-slate-100 hover:bg-slate-50" data-testid={`assembly-row-${row.sku_code}`}>
        <td className="px-3 py-3 text-center">
          <button
            data-testid={`assembly-expand-${row.sku_code}`}
            onClick={() => setExpanded((v) => !v)}
            className="text-slate-400 hover:text-slate-700"
          >
            {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
        </td>
        <td className="px-3 py-3">
          <div className="mono font-bold text-slate-900">{row.sku_code}</div>
          <div className="text-[11px] text-slate-600">{row.sku_name}</div>
        </td>
        <td className="px-3 py-3 text-slate-700">{row.finish}</td>
        <td className="px-3 py-3 text-right mono tabular-nums font-bold text-slate-900">{row.po_qty.toLocaleString()}</td>
        <td className="px-3 py-3 text-right">
          <div className="mono tabular-nums font-bold text-emerald-700">{row.assembled_ok.toLocaleString()}</div>
          {remaining > 0
            ? <div className="mono text-[9px] uppercase tracking-widest text-slate-400">{remaining.toLocaleString()} pending</div>
            : row.assembled_ok > row.po_qty
              ? <div className="mono text-[9px] uppercase tracking-widest text-slate-400">+{(row.assembled_ok - row.po_qty).toLocaleString()} extra</div>
              : row.assembled_ok > 0
                ? <div className="mono text-[9px] uppercase tracking-widest text-emerald-600">complete</div>
                : null}
        </td>
        <td className="px-3 py-3 text-right mono tabular-nums text-red-700">{row.assembled_rejected ? row.assembled_rejected.toLocaleString() : "·"}</td>
        <td className="px-3 py-3 text-right border-l border-slate-200">
          <div className="mono tabular-nums font-bold text-emerald-700">{row.max_assemblable_now.toLocaleString()}</div>
          {(row.short_components || []).length > 0 && (
            <div className="mono text-[9px] uppercase tracking-widest text-amber-700 inline-flex items-center gap-1 mt-0.5 flex-wrap justify-end">
              <AlertTriangle className="h-3 w-3 shrink-0" />
              <span>{(row.short_components || []).join(", ")}</span>
            </div>
          )}
        </td>
        <td className="px-3 py-3 text-center border-l border-slate-200">
          <Input
            data-testid={`assembly-ok-${row.sku_code}`}
            type="number" min="0" step="1"
            value={ok}
            onChange={(e) => setOk(e.target.value)}
            className={`w-24 mx-auto rounded-none text-right ${overdraw ? "border-red-500 ring-1 ring-red-200" : ""}`}
            placeholder="0"
          />
          {overdraw && <div className="mono text-[9px] uppercase tracking-widest text-red-600 mt-1">over max</div>}
        </td>
        <td className="px-3 py-3 text-center">
          <Input
            data-testid={`assembly-ng-${row.sku_code}`}
            type="number" min="0" step="1"
            value={ng}
            onChange={(e) => setNg(e.target.value)}
            className="w-24 mx-auto rounded-none text-right"
            placeholder="0"
          />
        </td>
        <td className="px-3 py-3">
          <Button
            data-testid={`assembly-submit-${row.sku_code}`}
            onClick={submit}
            disabled={submitting || totalChecked <= 0 || overdraw}
            className="rounded-none bg-emerald-600 hover:bg-emerald-700 h-9"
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
            <div className="mono text-[10px] uppercase tracking-widest text-slate-500 mb-2">
              BOM availability in <span className="font-bold text-slate-700">{row.finish}</span> (pool shared across all POs)
            </div>
            <table className="text-xs w-full max-w-3xl">
              <thead>
                <tr className="text-left text-slate-500 mono">
                  <th className="py-1 pr-4">Component</th>
                  <th className="py-1 pr-4 text-right">Qty / SKU</th>
                  <th className="py-1 pr-4 text-right">Available in Finish</th>
                  <th className="py-1 text-right">Max Sets from This</th>
                </tr>
              </thead>
              <tbody>
                {(row.bom || []).map((b, i) => {
                  const isShort = (row.short_components || []).includes(b.component_code);
                  return (
                    <tr key={i} className={`border-t border-slate-200 ${isShort ? "bg-amber-50/60" : ""}`}>
                      <td className="py-1 pr-4">
                        <div className="mono font-bold text-slate-900">{b.component_code}</div>
                        <div className="text-slate-500 text-[11px]">{b.component_name}</div>
                      </td>
                      <td className="py-1 pr-4 text-right mono tabular-nums">{b.qty_per_sku}</td>
                      <td className="py-1 pr-4 text-right mono tabular-nums font-bold">{b.available_in_finish.toLocaleString()}</td>
                      <td className="py-1 text-right mono tabular-nums font-bold inline-flex items-center justify-end gap-1 w-full">
                        {isShort && <AlertTriangle className="h-3 w-3 text-amber-700" />}
                        {Math.floor(b.max_from_this).toLocaleString()}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </td>
        </tr>
      )}
    </>
  );
}
