import { useEffect, useMemo, useState } from "react";
import api from "@/lib/api";
import HandoffRejectedBar from "@/components/HandoffRejectedBar";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Flame, Loader2, ArrowRight, ChevronDown, ChevronRight, Search } from "lucide-react";
import { toast } from "sonner";
import WIPReportButton from "@/components/WIPReportButton";
import RecentEntriesDrawer from "@/components/RecentEntriesDrawer";
import StageDailyRegisterAllPOs from "@/components/StageDailyRegisterAllPOs";

/**
 * Forging / Casting WIP entry — first hardware stage.
 *
 * Flow:
 *   1. Pick Client (chips, derived from clients with at least one open PO)
 *   2. Pick PO (cards filtered to that client)
 *   3. Hardware-component bulk table — one row per UNIQUE component in the PO's
 *      hardware BOM. Operator enters OK qty + Reject qty for the component
 *      (bulk, *not* split per SKU). Cumulative OK qty flows forward to Machining.
 */
export default function WIPForging() {
  const [clients, setClients] = useState([]);
  const [pos, setPos] = useState([]);
  const [clientCode, setClientCode] = useState("");
  const [poId, setPoId] = useState("");
  const [summary, setSummary] = useState(null); // { po, components: [...] }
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

  const loadSummary = async (id) => {
    if (!id) { setSummary(null); return; }
    setLoadingSummary(true);
    try {
      const { data } = await api.get(`/wip/hardware-summary?po_id=${id}`);
      setSummary(data);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to load PO components");
    } finally {
      setLoadingSummary(false);
    }
  };

  useEffect(() => { loadSummary(poId); }, [poId]);

  const activeClients = useMemo(() => {
    const codes = new Set(pos.map((p) => p.client_code).filter(Boolean));
    return clients.filter((c) => codes.has(c.code));
  }, [clients, pos]);

  const clientPos = useMemo(
    () => pos.filter((p) => !clientCode || p.client_code === clientCode),
    [pos, clientCode],
  );

  return (
    <div className="p-6 lg:p-10 space-y-6" data-testid="wip-forging-page">
      <div className="flex items-start gap-3 justify-between">
        <div className="flex items-start gap-3">
        <div className="h-10 w-10 flex items-center justify-center bg-orange-50 border border-orange-300 text-orange-700">
          <Flame className="h-5 w-5" strokeWidth={2} />
        </div>
        <div>
          <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Production WIP · Stage Entry</div>
          <h1 className="display font-bold tracking-tight text-2xl text-slate-900">Forging / Casting</h1>
          <div className="mono text-[11px] text-slate-500 mt-1">
            Bulk-record OK &amp; reject qty per Hardware component. OK qty flows forward to Machining (no per-SKU split).
          </div>
        </div>
        </div>
        <WIPReportButton stage="forging_check" accentClass="bg-orange-600 hover:bg-orange-700" />
      </div>

      <HandoffRejectedBar stage="forging_check" onChange={() => loadSummary(poId)} />

      <StageDailyRegisterAllPOs stage="forging_check" accentClass="bg-orange-600 hover:bg-orange-700" />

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
              <SelectTrigger data-testid="forging-client-select" className="rounded-none h-10">
                <SelectValue placeholder={loadingList ? "Loading…" : "Select client…"} />
              </SelectTrigger>
              <SelectContent>
                {activeClients.length === 0 ? (
                  <div className="px-3 py-2 mono text-xs text-slate-400">No open POs to record against.</div>
                ) : activeClients.map((c) => (
                  <SelectItem key={c.id} value={c.code} data-testid={`forging-client-option-${c.code}`}>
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
              <SelectTrigger data-testid="forging-po-select" className="rounded-none h-10">
                <SelectValue placeholder={!clientCode ? "Pick a client first…" : clientPos.length === 0 ? "No open POs for this client" : "Select PO…"} />
              </SelectTrigger>
              <SelectContent>
                {clientPos.map((p) => (
                  <SelectItem key={p.id} value={p.id} data-testid={`forging-po-option-${p.po_number}`}>
                    <span className="mono font-bold">{p.po_number}</span>
                    <span className="text-slate-500 ml-2">· {(p.items || []).length} SKU{(p.items || []).length === 1 ? "" : "s"}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </Card>

      {/* Hardware bulk table */}
      {poId && (
        <Card className="rounded-none border-slate-200" data-testid="forging-bulk-table-card">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2 flex-wrap">
            <div>
              <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Hardware Bulk Entry</div>
              <div className="display font-bold tracking-tight text-base text-slate-900">Forging Entry · {summary?.po?.po_number}</div>
            </div>
            <div className="mono text-[11px] text-slate-500 flex items-center gap-1">
              <ArrowRight className="h-3 w-3" /> OK qty auto-flows to <span className="font-bold text-slate-700">Machining</span>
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
                  <Input data-testid="forging-comp-search" placeholder="Search component code or name…" value={query} onChange={(e) => setQuery(e.target.value)} className="rounded-none pl-8 h-8 text-xs" />
                </div>
              </div>
              <ForgingBulkTable rows={filterRows(summary.components, query)} poId={poId} onRecorded={() => loadSummary(poId)} />
            </>
          )}
        </Card>
      )}
      {poId && <RecentEntriesDrawer poId={poId} stage="forging_check" accentClass="bg-orange-600 hover:bg-orange-700" onChange={() => loadSummary(poId)} />}
    </div>
  );
}

// Generic search filter for component-keyed and SKU-keyed rows used by all WIP pages.
function filterRows(rows, q) {
  const s = (q || "").trim().toLowerCase();
  if (!s) return rows;
  return (rows || []).filter((r) => {
    const haystack = [r.component_code, r.component_name, r.sku_code, r.sku_name, r.subtype]
      .filter(Boolean).join(" ").toLowerCase();
    return haystack.includes(s);
  });
}

function ForgingBulkTable({ rows, poId, onRecorded }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-white border-b border-slate-200">
          <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
            <th className="px-3 py-3 w-8"></th>
            <th className="px-3 py-3">Component</th>
            <th className="px-3 py-3 text-right">PO Required</th>
            <th className="px-3 py-3 text-right">OK Done</th>
            <th className="px-3 py-3 text-right">Rejected</th>
            <th className="px-3 py-3 text-right border-l border-slate-200">Sent to Machining</th>
            <th className="px-3 py-3 text-center border-l border-slate-200">New OK Qty</th>
            <th className="px-3 py-3 text-center">New Reject Qty</th>
            <th className="px-3 py-3"></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <ForgingRow key={r.component_id} row={r} poId={poId} onRecorded={onRecorded} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ForgingRow({ row, poId, onRecorded }) {
  const [ok, setOk] = useState("");
  const [ng, setNg] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const okDone = row.stages?.forging_check?.accepted || 0;
  const rejected = row.stages?.forging_check?.rejected || 0;
  const pendingOk = parseFloat(ok) || 0;
  const pendingNg = parseFloat(ng) || 0;
  const totalChecked = pendingOk + pendingNg;
  const remaining = Math.max(0, row.required - okDone);

  const submit = async () => {
    if (totalChecked <= 0) {
      toast.error("Enter OK or Reject quantity");
      return;
    }
    setSubmitting(true);
    try {
      await api.post("/production-entries", {
        po_id: poId,
        sku_id: null,
        component_id: row.component_id,
        stage: "forging_check",
        qty_checked: totalChecked,
        qty_accepted: pendingOk,
        qty_rejected: pendingNg,
        qty_rework: 0,
        qty_moved_forward: pendingOk,
      });
      toast.success(`Recorded · ${pendingOk} OK · ${pendingNg} rejected → Machining`);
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
      <tr className="border-b border-slate-100 hover:bg-slate-50" data-testid={`forging-row-${row.component_code}`}>
        <td className="px-3 py-3 text-center">
          <button
            data-testid={`forging-expand-${row.component_code}`}
            onClick={() => setExpanded((v) => !v)}
            className="text-slate-400 hover:text-slate-700"
            aria-label="Toggle SKU breakup"
          >
            {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
        </td>
        <td className="px-3 py-3">
          <div className="mono font-bold text-slate-900">{row.component_code}</div>
          <div className="text-[11px] text-slate-600">{row.component_name}</div>
          <div className="mono text-[9px] uppercase tracking-widest text-slate-400 mt-0.5">
            used in {row.sku_breakup?.length || 0} SKU{(row.sku_breakup?.length || 0) === 1 ? "" : "s"}
          </div>
        </td>
        <td className="px-3 py-3 text-right mono tabular-nums font-bold text-slate-900">{row.required.toLocaleString()}</td>
        <td className="px-3 py-3 text-right mono tabular-nums text-emerald-700 font-bold">{okDone.toLocaleString()}</td>
        <td className="px-3 py-3 text-right mono tabular-nums text-red-700">{rejected ? rejected.toLocaleString() : "·"}</td>
        <td className="px-3 py-3 text-right border-l border-slate-200">
          <div className="mono tabular-nums font-bold text-blue-700">{okDone.toLocaleString()}</div>
          <div className="mono text-[9px] uppercase tracking-widest text-slate-400">
            {remaining > 0 ? `${remaining.toLocaleString()} pending` : okDone > row.required ? `+${(okDone - row.required).toLocaleString()} extra` : "complete"}
          </div>
        </td>
        <td className="px-3 py-3 text-center border-l border-slate-200">
          <Input
            data-testid={`forging-ok-${row.component_code}`}
            type="number" min="0" step="1"
            value={ok}
            onChange={(e) => setOk(e.target.value)}
            className="w-24 mx-auto rounded-none text-right"
            placeholder="0"
          />
        </td>
        <td className="px-3 py-3 text-center">
          <Input
            data-testid={`forging-ng-${row.component_code}`}
            type="number" min="0" step="1"
            value={ng}
            onChange={(e) => setNg(e.target.value)}
            className="w-24 mx-auto rounded-none text-right"
            placeholder="0"
          />
        </td>
        <td className="px-3 py-3">
          <Button
            data-testid={`forging-submit-${row.component_code}`}
            onClick={submit}
            disabled={submitting || totalChecked <= 0}
            className="rounded-none bg-orange-600 hover:bg-orange-700 h-9"
            size="sm"
          >
            {submitting ? <Loader2 className="h-3 w-3 animate-spin" /> : "Submit"}
          </Button>
        </td>
      </tr>
      {expanded && (
        <tr className="bg-slate-50/50 border-b border-slate-100">
          <td></td>
          <td colSpan={8} className="px-6 py-3">
            <div className="mono text-[10px] uppercase tracking-widest text-slate-500 mb-2">SKU breakup for this component on this PO</div>
            <table className="text-xs w-full max-w-2xl">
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
          </td>
        </tr>
      )}
    </>
  );
}
