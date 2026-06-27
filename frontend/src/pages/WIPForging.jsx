import { useEffect, useMemo, useState } from "react";
import api from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Flame, Search, Loader2, ArrowRight } from "lucide-react";
import { toast } from "sonner";

/**
 * Forging / Casting dept entry page.
 *
 * Flow:
 *   1. Pick Client (chip row, derived from clients with at least one open PO)
 *   2. Pick PO (cards filtered to that client)
 *   3. Hardware-only bulk components table — one row per Hardware component
 *      with cumulative Done/Rejected/Sent-to-Machining + per-row OK + NG inputs
 *      + Submit. Submit splits the qty proportionally across the SKUs that use
 *      that component (so per-SKU progress on PO Detail stays accurate).
 */
export default function WIPForging() {
  const [clients, setClients] = useState([]);
  const [pos, setPos] = useState([]);
  const [clientCode, setClientCode] = useState("");
  const [poId, setPoId] = useState("");
  const [status, setStatus] = useState(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [poSearch, setPoSearch] = useState("");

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

  const loadStatus = async (id) => {
    if (!id) { setStatus(null); return; }
    setLoadingStatus(true);
    try {
      const { data } = await api.get(`/pos/${id}/status`);
      setStatus(data);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to load PO status");
    } finally {
      setLoadingStatus(false);
    }
  };

  useEffect(() => { loadStatus(poId); }, [poId]);

  // Clients with at least one PO
  const activeClients = useMemo(() => {
    const codes = new Set(pos.map((p) => p.client_code).filter(Boolean));
    return clients.filter((c) => codes.has(c.code));
  }, [clients, pos]);

  const filteredPos = useMemo(() => {
    const q = poSearch.trim().toLowerCase();
    return pos
      .filter((p) => !clientCode || p.client_code === clientCode)
      .filter((p) => !q || [p.po_number, p.client_name].some((v) => (v || "").toLowerCase().includes(q)));
  }, [pos, clientCode, poSearch]);

  // Group Hardware breakdown rows by component_id
  const hardwareRows = useMemo(() => {
    if (!status?.breakdown) return [];
    const byId = {};
    for (const r of status.breakdown) {
      if ((r.component_category || "") !== "Hardware") continue;
      if (!byId[r.component_id]) {
        byId[r.component_id] = {
          component_id: r.component_id,
          component_code: r.component_code,
          component_name: r.component_name,
          total_required: 0,
          ok_done: 0,
          rejected: 0,
          sku_rows: [],
        };
      }
      byId[r.component_id].total_required += r.required;
      byId[r.component_id].ok_done += r.stages.forging_check.accepted;
      byId[r.component_id].rejected += r.stages.forging_check.rejected;
      byId[r.component_id].sku_rows.push(r);
    }
    return Object.values(byId).sort((a, b) => b.total_required - a.total_required);
  }, [status]);

  return (
    <div className="p-6 lg:p-10 space-y-6" data-testid="wip-forging-page">
      {/* Header */}
      <div className="flex items-start gap-3">
        <div className="h-10 w-10 flex items-center justify-center bg-orange-50 border border-orange-300 text-orange-700">
          <Flame className="h-5 w-5" strokeWidth={2} />
        </div>
        <div>
          <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Production WIP · Stage Entry</div>
          <h1 className="display font-bold tracking-tight text-2xl text-slate-900">Forging / Casting</h1>
          <div className="mono text-[11px] text-slate-500 mt-1">Bulk-record OK &amp; reject quantities per Hardware component. Auto-splits across SKUs using the component.</div>
        </div>
      </div>

      {/* Step 1: Client */}
      <Card className="rounded-none border-slate-200">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2 flex-wrap">
          <div>
            <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Step 1</div>
            <div className="display font-bold tracking-tight text-base text-slate-900">Pick a Client</div>
          </div>
          {clientCode && (
            <button data-testid="forging-clear-client" onClick={() => { setClientCode(""); setPoId(""); setStatus(null); }} className="mono text-[10px] uppercase tracking-widest text-slate-500 hover:underline">
              Clear &times;
            </button>
          )}
        </div>
        <div className="p-4 flex flex-wrap gap-2">
          {loadingList ? (
            <div className="text-slate-400 mono text-xs flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" /> Loading clients…</div>
          ) : activeClients.length === 0 ? (
            <div className="text-slate-400 mono text-xs">No open POs to record against.</div>
          ) : activeClients.map((c) => {
            const active = clientCode === c.code;
            const count = pos.filter((p) => p.client_code === c.code).length;
            return (
              <button
                key={c.id}
                data-testid={`forging-client-${c.code}`}
                onClick={() => { setClientCode(c.code); setPoId(""); setStatus(null); }}
                className={`mono text-[11px] uppercase tracking-widest px-3 py-2 border transition-colors ${
                  active ? "bg-orange-50 border-orange-500 text-orange-800 font-bold ring-1 ring-orange-500" : "bg-white border-slate-300 text-slate-700 hover:bg-slate-50"
                }`}
              >
                <span className="font-bold">{c.code}</span> · {c.name}
                <span className="ml-2 tabular-nums opacity-75">{count}</span>
              </button>
            );
          })}
        </div>
      </Card>

      {/* Step 2: PO */}
      {clientCode && (
        <Card className="rounded-none border-slate-200">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2 flex-wrap">
            <div>
              <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Step 2</div>
              <div className="display font-bold tracking-tight text-base text-slate-900">Pick a PO</div>
            </div>
            <div className="relative w-64">
              <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <Input data-testid="forging-po-search" placeholder="Search PO number…" value={poSearch} onChange={(e) => setPoSearch(e.target.value)} className="rounded-none pl-8 h-9 text-sm" />
            </div>
          </div>
          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {filteredPos.length === 0 ? (
              <div className="text-slate-400 mono text-xs col-span-full">No open POs for this client.</div>
            ) : filteredPos.map((p) => {
              const active = poId === p.id;
              return (
                <button
                  key={p.id}
                  data-testid={`forging-po-${p.po_number}`}
                  onClick={() => setPoId(p.id)}
                  className={`text-left border p-3 transition-colors ${active ? "border-orange-500 bg-orange-50 ring-1 ring-orange-500" : "border-slate-200 hover:bg-slate-50"}`}
                >
                  <div className="mono font-bold text-slate-900">{p.po_number}</div>
                  <div className="text-[11px] text-slate-500 mono">{p.client_code} · {p.client_name}</div>
                  <div className="mono text-[10px] uppercase tracking-widest text-slate-400 mt-1">{(p.items || []).length} SKU{(p.items || []).length === 1 ? "" : "s"}</div>
                </button>
              );
            })}
          </div>
        </Card>
      )}

      {/* Step 3: Hardware bulk table */}
      {poId && (
        <Card className="rounded-none border-slate-200" data-testid="forging-bulk-table-card">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2 flex-wrap">
            <div>
              <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Step 3</div>
              <div className="display font-bold tracking-tight text-base text-slate-900">Hardware Components — Forging Entry</div>
            </div>
            <div className="mono text-[11px] text-slate-500 flex items-center gap-1">
              <ArrowRight className="h-3 w-3" /> OK qty auto-flows to <span className="font-bold text-slate-700">Machining</span>
            </div>
          </div>
          {loadingStatus ? (
            <div className="p-10 flex items-center justify-center text-slate-400 mono text-xs">
              <Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading components…
            </div>
          ) : hardwareRows.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-400 mono">This PO has no Hardware components in its BOMs.</div>
          ) : (
            <ForgingBulkTable rows={hardwareRows} stage="forging_check" onRecorded={() => loadStatus(poId)} poId={poId} />
          )}
        </Card>
      )}
    </div>
  );
}

function ForgingBulkTable({ rows, stage, poId, onRecorded }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-white border-b border-slate-200">
          <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
            <th className="px-3 py-3">Component</th>
            <th className="px-3 py-3 text-right">Required</th>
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
            <ForgingRow key={r.component_id} row={r} stage={stage} poId={poId} onRecorded={onRecorded} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ForgingRow({ row, stage, poId, onRecorded }) {
  const [ok, setOk] = useState("");
  const [ng, setNg] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const pendingOk = parseFloat(ok) || 0;
  const pendingNg = parseFloat(ng) || 0;
  const totalChecked = pendingOk + pendingNg;
  const remaining = Math.max(0, row.total_required - row.ok_done);

  const submit = async () => {
    if (totalChecked <= 0) {
      toast.error("Enter OK or Reject quantity");
      return;
    }
    setSubmitting(true);
    try {
      // Split qty proportionally across the SKUs using this component
      const totalReq = row.sku_rows.reduce((a, b) => a + b.required, 0);
      if (totalReq <= 0) {
        toast.error("Required qty is zero — cannot allocate");
        return;
      }
      // Allocate using largest-remainder method so integer entries sum exactly
      const okAllocs = allocateProportional(pendingOk, row.sku_rows.map((s) => s.required), totalReq);
      const ngAllocs = allocateProportional(pendingNg, row.sku_rows.map((s) => s.required), totalReq);
      const payloads = [];
      row.sku_rows.forEach((s, i) => {
        const skuOk = okAllocs[i];
        const skuNg = ngAllocs[i];
        if (skuOk === 0 && skuNg === 0) return;
        payloads.push({
          po_id: poId,
          sku_id: s.sku_id || s.sku?.id || undefined, // status payload uses sku_code; we'll resolve below
          sku_code: s.sku_code,
          component_id: row.component_id,
          stage,
          qty_checked: skuOk + skuNg,
          qty_accepted: skuOk,
          qty_rejected: skuNg,
          qty_rework: 0,
          qty_moved_forward: skuOk,
        });
      });
      // The status payload only carries sku_code, not sku_id. Resolve sku_id once for the PO.
      const skusRes = await api.get("/skus");
      const codeToId = Object.fromEntries(skusRes.data.map((sk) => [sk.code, sk.id]));
      for (const p of payloads) {
        if (!p.sku_id) p.sku_id = codeToId[p.sku_code];
        delete p.sku_code;
      }
      // Post all entries in parallel
      await Promise.all(payloads.map((p) => api.post("/production-entries", p)));
      toast.success(`Recorded · ${pendingOk} OK · ${pendingNg} rejected → split across ${payloads.length} SKU${payloads.length === 1 ? "" : "s"}`);
      setOk(""); setNg("");
      onRecorded?.();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Save failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <tr className="border-b border-slate-100 hover:bg-slate-50" data-testid={`forging-row-${row.component_code}`}>
      <td className="px-3 py-3">
        <div className="mono font-bold text-slate-900">{row.component_code}</div>
        <div className="text-[11px] text-slate-600">{row.component_name}</div>
        <div className="mono text-[9px] uppercase tracking-widest text-slate-400 mt-0.5">used in {row.sku_rows.length} SKU{row.sku_rows.length === 1 ? "" : "s"}</div>
      </td>
      <td className="px-3 py-3 text-right mono tabular-nums font-bold text-slate-900">{row.total_required.toLocaleString()}</td>
      <td className="px-3 py-3 text-right mono tabular-nums text-emerald-700 font-bold">{row.ok_done.toLocaleString()}</td>
      <td className="px-3 py-3 text-right mono tabular-nums text-red-700">{row.rejected || "·"}</td>
      <td className="px-3 py-3 text-right border-l border-slate-200">
        <div className="mono tabular-nums font-bold text-blue-700">{row.ok_done.toLocaleString()}</div>
        <div className="mono text-[9px] uppercase tracking-widest text-slate-400">{remaining > 0 ? `${remaining.toLocaleString()} pending` : "complete"}</div>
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
  );
}

/** Largest-remainder allocation so that sum(out) === total exactly (integers). */
function allocateProportional(total, weights, totalWeight) {
  if (total <= 0 || totalWeight <= 0) return weights.map(() => 0);
  const raw = weights.map((w) => (w / totalWeight) * total);
  const floors = raw.map((x) => Math.floor(x));
  let remainder = total - floors.reduce((a, b) => a + b, 0);
  const fracIdx = raw
    .map((x, i) => ({ i, frac: x - Math.floor(x) }))
    .sort((a, b) => b.frac - a.frac);
  let k = 0;
  while (remainder > 0 && k < fracIdx.length) {
    floors[fracIdx[k].i] += 1;
    remainder -= 1;
    k += 1;
  }
  return floors;
}
