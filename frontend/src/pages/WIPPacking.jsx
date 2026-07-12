import { useEffect, useMemo, useState } from "react";
import api from "@/lib/api";
import HandoffRejectedBar from "@/components/HandoffRejectedBar";
import HandoffIncomingBar from "@/components/HandoffIncomingBar";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Package, Loader2, Warehouse, CheckCircle2, Search, ChevronDown, ChevronRight, Boxes } from "lucide-react";
import { toast } from "sonner";
import WIPReportButton from "@/components/WIPReportButton";
import RecentEntriesDrawer from "@/components/RecentEntriesDrawer";
import StageDailyRegisterAllPOs from "@/components/StageDailyRegisterAllPOs";

/**
 * Packing WIP entry — seventh / final stage. SKU-level dispatch packing.
 *
 * Input pool per SKU = total final-checked across all POs − total packed across all POs.
 * No downstream stage; packed OK qty is the "ready-to-ship" qty for the PO.
 */
export default function WIPPacking() {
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
      const { data } = await api.get(`/wip/packing-summary?po_id=${id}`);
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
    <div className="p-6 lg:p-10 space-y-6" data-testid="wip-packing-page">
      <div className="flex items-start gap-3 justify-between">
        <div className="flex items-start gap-3">
        <div className="h-10 w-10 flex items-center justify-center bg-indigo-50 border border-indigo-300 text-indigo-700">
          <Package className="h-5 w-5" strokeWidth={2} />
        </div>
        <div>
          <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Production WIP · Stage Entry</div>
          <h1 className="display font-bold tracking-tight text-2xl text-slate-900">Packing</h1>
          <div className="mono text-[11px] text-slate-500 mt-1">
            Drawn from <span className="font-bold text-slate-700">Packing Store</span> (final-checked − packed, across all POs). Packed OK qty is ready-to-ship.
          </div>
        </div>
        </div>
        <WIPReportButton stage="packing" accentClass="bg-indigo-600 hover:bg-indigo-700" />
      </div>

      <HandoffIncomingBar stage="packing" onChange={() => refresh(poId)} />
      <HandoffRejectedBar stage="packing" onChange={() => refresh(poId)} />

      <StageDailyRegisterAllPOs stage="packing" accentClass="bg-indigo-600 hover:bg-indigo-700" />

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
              <SelectTrigger data-testid="packing-client-select" className="rounded-none h-10">
                <SelectValue placeholder={loadingList ? "Loading…" : "Select client…"} />
              </SelectTrigger>
              <SelectContent>
                {activeClients.length === 0 ? (
                  <div className="px-3 py-2 mono text-xs text-slate-400">No open POs.</div>
                ) : activeClients.map((c) => (
                  <SelectItem key={c.id} value={c.code} data-testid={`packing-client-option-${c.code}`}>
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
              <SelectTrigger data-testid="packing-po-select" className="rounded-none h-10">
                <SelectValue placeholder={!clientCode ? "Pick a client first…" : clientPos.length === 0 ? "No open POs for this client" : "Select PO…"} />
              </SelectTrigger>
              <SelectContent>
                {clientPos.map((p) => (
                  <SelectItem key={p.id} value={p.id} data-testid={`packing-po-option-${p.po_number}`}>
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
        <Card className="rounded-none border-slate-200" data-testid="packing-table-card">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2 flex-wrap">
            <div>
              <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">SKU-Level Entry</div>
              <div className="display font-bold tracking-tight text-base text-slate-900">Packing · {summary?.po?.po_number}</div>
            </div>
            <div className="mono text-[11px] text-slate-500 inline-flex items-center gap-1">
              <CheckCircle2 className="h-3 w-3" /> Packed OK is ready-to-ship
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
                  <Input data-testid="packing-sku-search" placeholder="Search SKU, finish…" value={query} onChange={(e) => setQuery(e.target.value)} className="rounded-none pl-8 h-8 text-xs" />
                </div>
              </div>
              <PackingTable rows={summary.skus.filter((r) => !query.trim() || `${r.sku_code} ${r.sku_name} ${r.finish}`.toLowerCase().includes(query.trim().toLowerCase()))} poId={poId} onRecorded={() => refresh(poId)} />
            </>
          )}
        </Card>
      )}
      {poId && <RecentEntriesDrawer poId={poId} stage="packing" accentClass="bg-indigo-600 hover:bg-indigo-700" onChange={() => refresh(poId)} />}
    </div>
  );
}

function PackingTable({ rows, poId, onRecorded }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-white border-b border-slate-200">
          <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
            <th className="px-2 py-3 w-8"></th>
            <th className="px-3 py-3">SKU</th>
            <th className="px-3 py-3">Finish</th>
            <th className="px-3 py-3 text-right">PO Qty</th>
            <th className="px-3 py-3 text-right">Packing Store</th>
            <th className="px-3 py-3 text-right">Packed OK</th>
            <th className="px-3 py-3 text-right">Cartons Packed</th>
            <th className="px-3 py-3 text-right">Rejected</th>
            <th className="px-3 py-3 text-right border-l border-slate-200">Ready to Ship</th>
            <th className="px-3 py-3 text-center border-l border-slate-200">Packed OK Qty</th>
            <th className="px-3 py-3 text-center">Rejection Qty</th>
            <th className="px-3 py-3"></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <PackingRow key={r.sku_id} row={r} poId={poId} onRecorded={onRecorded} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PackagingBomPanel({ row }) {
  const bom = row.packaging_bom || [];
  if (bom.length === 0) {
    return (
      <div className="p-4 mono text-[11px] text-slate-500">
        No Packaging BOM defined for this SKU. Add packaging items from the SKU master to see them here.
      </div>
    );
  }
  return (
    <div className="p-4">
      <div className="flex items-center gap-2 mb-2">
        <Boxes className="h-3.5 w-3.5 text-slate-500" />
        <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">
          Packaging BOM · {row.sku_code}
        </div>
      </div>
      <div className="border border-slate-200 bg-white">
        <div className="grid grid-cols-12 gap-2 items-center px-3 py-1.5 bg-slate-100 border-b border-slate-200 mono text-[10px] uppercase tracking-widest text-slate-600">
          <div className="col-span-2">Code</div>
          <div className="col-span-4">Component</div>
          <div className="col-span-2">Subtype</div>
          <div className="col-span-2 text-right">Qty per SKU</div>
          <div className="col-span-2 text-right">Pieces per Pack</div>
        </div>
        {bom.map((b) => (
          <div
            key={b.component_id}
            data-testid={`pkg-bom-row-${row.sku_code}-${b.component_code}`}
            className="grid grid-cols-12 gap-2 items-center px-3 py-2 border-b border-slate-100 last:border-b-0"
          >
            <div className="col-span-2 mono text-xs font-bold text-slate-900 truncate">{b.component_code || "—"}</div>
            <div className="col-span-4 text-xs text-slate-700 truncate">{b.component_name || "—"}</div>
            <div className="col-span-2 mono text-[11px] text-slate-600 truncate">{b.subtype || "—"}</div>
            <div className="col-span-2 text-right mono text-xs tabular-nums text-slate-800">
              {b.qty_per_sku ? b.qty_per_sku : "—"}
            </div>
            <div className="col-span-2 text-right mono text-xs tabular-nums text-slate-800 font-bold">
              {b.pieces_per_pack ? b.pieces_per_pack.toLocaleString() : "—"}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function PackingRow({ row, poId, onRecorded }) {
  const [ok, setOk] = useState("");
  const [ng, setNg] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const pendingOk = parseFloat(ok) || 0;
  const pendingNg = parseFloat(ng) || 0;
  const totalChecked = pendingOk + pendingNg;
  const overdraw = (pendingOk + pendingNg) > row.available_from_final_check;
  const remaining = Math.max(0, row.po_qty - row.packed_ok);

  const submit = async () => {
    if (totalChecked <= 0) {
      toast.error("Enter Packed OK or Reject quantity");
      return;
    }
    if (overdraw) {
      toast.error(`Insufficient Packing Store · only ${row.available_from_final_check.toLocaleString()} of ${row.sku_code} final-checked and ready`);
      return;
    }
    setSubmitting(true);
    try {
      await api.post("/production-entries", {
        po_id: poId,
        sku_id: row.sku_id,
        component_id: null,
        stage: "packing",
        qty_checked: totalChecked,
        qty_accepted: pendingOk,
        qty_rejected: pendingNg,
        qty_rework: 0,
        qty_moved_forward: pendingOk,
      });
      toast.success(`Recorded · ${pendingOk} packed · ${pendingNg} rejected of ${row.sku_code}`);
      setOk(""); setNg("");
      onRecorded?.();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Save failed");
    } finally {
      setSubmitting(false);
    }
  };

  const cartonQty = row.units_per_carton || 0;
  const cartonsPacked = cartonQty > 0 ? Math.floor(row.packed_ok / cartonQty) : 0;
  const cartonsFractional = cartonQty > 0 && row.packed_ok % cartonQty !== 0;

  return (
    <>
      <tr className="border-b border-slate-100 hover:bg-slate-50" data-testid={`packing-row-${row.sku_code}`}>
        <td className="px-2 py-3 align-top">
          <button
            type="button"
            data-testid={`packing-expand-${row.sku_code}`}
            onClick={() => setExpanded((v) => !v)}
            className="h-6 w-6 flex items-center justify-center border border-slate-300 hover:bg-slate-900 hover:text-white hover:border-slate-900 text-slate-500"
            aria-label={expanded ? "Collapse" : "Expand packaging BOM"}
          >
            {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </button>
        </td>
        <td className="px-3 py-3">
          <div className="mono font-bold text-slate-900">{row.sku_code}</div>
          <div className="text-[11px] text-slate-600">{row.sku_name}</div>
        </td>
        <td className="px-3 py-3 text-slate-700">{row.finish}</td>
        <td className="px-3 py-3 text-right mono tabular-nums font-bold text-slate-900">{row.po_qty.toLocaleString()}</td>
        <td className="px-3 py-3 text-right">
          <div className={`inline-flex items-center gap-1 mono tabular-nums font-bold ${row.available_from_final_check >= row.po_qty ? "text-emerald-700" : "text-amber-700"}`}>
            <Warehouse className="h-3 w-3" /> {row.available_from_final_check.toLocaleString()}
          </div>
          <div className="mono text-[9px] uppercase tracking-widest text-slate-400">checked − packed</div>
        </td>
        <td className="px-3 py-3 text-right mono tabular-nums text-emerald-700 font-bold">{row.packed_ok.toLocaleString()}</td>
        <td className="px-3 py-3 text-right">
          {cartonQty > 0 ? (
            <>
              <div className="mono tabular-nums font-bold text-indigo-700">{cartonsPacked.toLocaleString()}</div>
              <div className="mono text-[9px] uppercase tracking-widest text-slate-400">
                {row.packed_ok ? `${row.packed_ok} ÷ ${cartonQty}` : "—"}
                {cartonsFractional && <span className="text-amber-700"> · {row.packed_ok % cartonQty} extra</span>}
              </div>
            </>
          ) : <span className="mono text-slate-300">·</span>}
        </td>
        <td className="px-3 py-3 text-right mono tabular-nums text-red-700">{row.packed_rejected ? row.packed_rejected.toLocaleString() : "·"}</td>
        <td className="px-3 py-3 text-right border-l border-slate-200">
          <div className="mono tabular-nums font-bold text-indigo-700">{row.packed_ok.toLocaleString()}</div>
          <div className="mono text-[9px] uppercase tracking-widest text-slate-400">
            {remaining > 0
              ? `${remaining.toLocaleString()} pending`
              : row.packed_ok > row.po_qty
                ? `+${(row.packed_ok - row.po_qty).toLocaleString()} extra`
                : row.packed_ok > 0 ? "complete" : ""}
          </div>
        </td>
        <td className="px-3 py-3 text-center border-l border-slate-200">
          <Input
            data-testid={`packing-ok-${row.sku_code}`}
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
            data-testid={`packing-ng-${row.sku_code}`}
            type="number" min="0" step="1"
            value={ng}
            onChange={(e) => setNg(e.target.value)}
            className="w-24 mx-auto rounded-none text-right"
            placeholder="0"
          />
        </td>
        <td className="px-3 py-3">
          <Button
            data-testid={`packing-submit-${row.sku_code}`}
            onClick={submit}
            disabled={submitting || totalChecked <= 0 || overdraw}
            className="rounded-none bg-indigo-600 hover:bg-indigo-700 h-9"
            size="sm"
          >
            {submitting ? <Loader2 className="h-3 w-3 animate-spin" /> : "Submit"}
          </Button>
        </td>
      </tr>
      {expanded && (
        <tr data-testid={`packing-bom-panel-${row.sku_code}`} className="bg-slate-50/60 border-b border-slate-200">
          <td colSpan={12}>
            <PackagingBomPanel row={row} />
          </td>
        </tr>
      )}
    </>
  );
}
