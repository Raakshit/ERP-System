import { useEffect, useMemo, useState } from "react";
import api from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import {
  Boxes, Search, Loader2, Save, RotateCcw, PackagePlus, SlidersHorizontal,
  History, ChevronDown, ChevronUp, ArrowDownToLine, ArrowUpFromLine, TrendingUp,
} from "lucide-react";
import { toast } from "sonner";

/**
 * Component Inventory — per-client live store for every Hardware component
 * used by that client's SKUs.
 *
 * Movement model (matches a factory's mental model):
 *   MACHINE STORE  in = vendor receipts + Forging OK + positive adjustments
 *                  out = Machining (OK + NG) + negative adjustments
 *   POLISH STORE   in = vendor receipts + Machining OK + returns (Finishing OK) + +ve adjustments
 *                  out = Polishing (OK + NG) + negative adjustments
 *
 * Two append-only mutation entry points:
 *   - Receive Stock (vendor delivery, +qty, captures vendor name + invoice no.)
 *   - Adjust       (correction, ±qty, requires reason)
 *
 * Each row can be expanded to see:
 *   - Today / last 7-day movement summary (in & out, by source)
 *   - Full adjustment trail (newest first)
 */
export default function ComponentInventory() {
  const [clients, setClients] = useState([]);
  const [clientCode, setClientCode] = useState("");
  const [rows, setRows] = useState([]);
  const [loadingClients, setLoadingClients] = useState(true);
  const [loadingRows, setLoadingRows] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    (async () => {
      setLoadingClients(true);
      try {
        const { data } = await api.get("/clients");
        setClients(data || []);
      } catch (e) {
        toast.error(e.response?.data?.detail || "Failed to load clients");
      } finally {
        setLoadingClients(false);
      }
    })();
  }, []);

  const refresh = async (cc) => {
    if (!cc) { setRows([]); return; }
    setLoadingRows(true);
    try {
      const { data } = await api.get(`/wip/component-inventory?client_code=${encodeURIComponent(cc)}`);
      setRows(data || []);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to load inventory");
    } finally {
      setLoadingRows(false);
    }
  };
  useEffect(() => { refresh(clientCode); }, [clientCode]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [r.component_code, r.component_name, r.subtype].some((v) => (v || "").toLowerCase().includes(q))
    );
  }, [rows, query]);

  const totals = useMemo(() => rows.reduce((t, r) => ({
    machine: t.machine + (r.machine_store || 0),
    polish:  t.polish  + (r.polish_store  || 0),
  }), { machine: 0, polish: 0 }), [rows]);

  return (
    <div className="p-6 lg:p-10 space-y-6" data-testid="component-inventory-page">
      <div className="flex items-start gap-3">
        <div className="h-10 w-10 flex items-center justify-center bg-slate-50 border border-slate-300 text-slate-700">
          <Boxes className="h-5 w-5" strokeWidth={2} />
        </div>
        <div>
          <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Production WIP · Inventory</div>
          <h1 className="display font-bold tracking-tight text-2xl text-slate-900">Component Inventory</h1>
          <div className="mono text-[11px] text-slate-500 mt-1">
            Live Machine &amp; Polish store per Hardware component used by the chosen client.
            <span className="inline-flex items-center gap-1 ml-2 text-amber-700"><RotateCcw className="h-3 w-3" />
              Polish store also includes Finish / Assembly / Final-Check / Packing buffers (re-polish pool).
            </span>
          </div>
        </div>
      </div>

      <Card className="rounded-none border-slate-200">
        <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-1.5 block">Client Code</label>
            <Select value={clientCode || undefined} onValueChange={setClientCode} disabled={loadingClients}>
              <SelectTrigger data-testid="inv-client-select" className="rounded-none h-10">
                <SelectValue placeholder={loadingClients ? "Loading…" : "Select client…"} />
              </SelectTrigger>
              <SelectContent>
                {clients.map((c) => (
                  <SelectItem key={c.id} value={c.code} data-testid={`inv-client-option-${c.code}`}>
                    <span className="mono font-bold">{c.code}</span> · {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </Card>

      {clientCode && (
        <Card className="rounded-none border-slate-200">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between flex-wrap gap-3">
            <div>
              <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">{rows.length} component{rows.length === 1 ? "" : "s"} for client {clientCode}</div>
              <div className="display font-bold tracking-tight text-base text-slate-900">Live Store Snapshot</div>
            </div>
            <div className="flex items-center gap-6">
              <div className="text-right">
                <div className="mono text-[9px] uppercase tracking-widest text-slate-500">Total Machine Store</div>
                <div className="mono tabular-nums font-bold text-lg text-slate-900">{totals.machine.toLocaleString()}</div>
              </div>
              <div className="text-right">
                <div className="mono text-[9px] uppercase tracking-widest text-slate-500">Total Polish Store</div>
                <div className="mono tabular-nums font-bold text-lg text-emerald-700">{totals.polish.toLocaleString()}</div>
              </div>
              <div className="relative w-64">
                <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <Input data-testid="inv-search" placeholder="Search code, name, subtype…" value={query} onChange={(e) => setQuery(e.target.value)} className="rounded-none pl-8 h-9 text-sm" />
              </div>
            </div>
          </div>

          {loadingRows ? (
            <div className="p-10 flex items-center justify-center text-slate-400 mono text-xs">
              <Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading…
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-400 mono">No hardware components found for this client.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-white border-b border-slate-200">
                  <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                    <th className="px-3 py-3 w-8"></th>
                    <th className="px-3 py-3">Component</th>
                    <th className="px-3 py-3 text-center" colSpan={3}>Opening Balance (one-time seed)</th>
                    <th className="px-3 py-3 text-right border-l border-slate-200">Machine Store</th>
                    <th className="px-3 py-3 text-right">Polish Store</th>
                    <th className="px-3 py-3 text-center border-l border-slate-200">Stock Actions</th>
                  </tr>
                  <tr className="text-left mono text-[9px] uppercase tracking-widest text-slate-500 border-b border-slate-200">
                    <th></th>
                    <th></th>
                    <th className="px-3 py-2 text-center">Machine Opening</th>
                    <th className="px-3 py-2 text-center">Polish Opening</th>
                    <th className="px-3 py-2 text-center">Effective Date</th>
                    <th className="border-l border-slate-200"></th>
                    <th></th>
                    <th className="border-l border-slate-200"></th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((r) => (
                    <InventoryRow key={r.component_id} row={r} clientCode={clientCode} onSaved={() => refresh(clientCode)} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

function InventoryRow({ row, clientCode, onSaved }) {
  const [openMachine, setOpenMachine] = useState(row.opening_machine ?? 0);
  const [openPolish, setOpenPolish] = useState(row.opening_polish ?? 0);
  const [date, setDate] = useState(row.effective_date || new Date().toISOString().slice(0, 10));
  const [saving, setSaving] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [dialog, setDialog] = useState(null); // null | "receive" | "adjust"

  const dirty =
    Number(openMachine || 0) !== Number(row.opening_machine || 0) ||
    Number(openPolish  || 0) !== Number(row.opening_polish  || 0) ||
    (date || "") !== (row.effective_date || "");

  const saveOpening = async () => {
    setSaving(true);
    try {
      await api.post("/wip/component-inventory/opening", {
        client_code: clientCode,
        component_id: row.component_id,
        opening_machine: parseFloat(openMachine) || 0,
        opening_polish:  parseFloat(openPolish)  || 0,
        effective_date:  date,
      });
      toast.success(`Opening saved for ${row.component_code}`);
      onSaved?.();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const adjM = row.adjustments_machine || 0;
  const adjP = row.adjustments_polish || 0;

  return (
    <>
      <tr className="border-b border-slate-100 hover:bg-slate-50" data-testid={`inv-row-${row.component_code}`}>
        <td className="px-3 py-3 text-center align-top">
          <button
            onClick={() => setExpanded((v) => !v)}
            className="text-slate-400 hover:text-slate-700"
            title="Show movement summary & adjustment trail"
            data-testid={`inv-expand-${row.component_code}`}
          >
            {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
        </td>
        <td className="px-3 py-3">
          <div className="mono font-bold text-slate-900">{row.component_code}</div>
          <div className="text-[11px] text-slate-600">{row.component_name}</div>
          {row.subtype && <div className="mono text-[9px] uppercase tracking-widest text-slate-400 mt-0.5">{row.subtype}</div>}
        </td>
        <td className="px-3 py-3 text-center">
          <Input data-testid={`inv-open-machine-${row.component_code}`} type="number" min="0" step="1" value={openMachine}
            onChange={(e) => setOpenMachine(e.target.value)} className="w-28 mx-auto rounded-none text-right h-9" />
        </td>
        <td className="px-3 py-3 text-center">
          <Input data-testid={`inv-open-polish-${row.component_code}`} type="number" min="0" step="1" value={openPolish}
            onChange={(e) => setOpenPolish(e.target.value)} className="w-28 mx-auto rounded-none text-right h-9" />
        </td>
        <td className="px-3 py-3 text-center">
          <div className="flex items-center justify-center gap-2">
            <Input data-testid={`inv-open-date-${row.component_code}`} type="date" value={date}
              onChange={(e) => setDate(e.target.value)} className="w-40 rounded-none text-xs h-9" />
            <Button data-testid={`inv-save-${row.component_code}`} size="sm" onClick={saveOpening} disabled={saving || !dirty}
              className="rounded-none bg-slate-900 hover:bg-slate-800 h-9">
              {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
            </Button>
          </div>
        </td>
        <td className="px-3 py-3 text-right border-l border-slate-200">
          <div className="mono tabular-nums font-bold text-slate-900">{row.machine_store.toLocaleString()}</div>
          <div className="mono text-[9px] uppercase tracking-widest text-slate-400">
            open {(row.opening_machine || 0).toLocaleString()}
            {adjM ? <> <span className={adjM > 0 ? "text-emerald-600" : "text-red-600"}>{adjM > 0 ? "+" : ""}{adjM.toLocaleString()} adj</span></> : null}
            {" + "}{row.raw_machine_store.toLocaleString()} live
          </div>
        </td>
        <td className="px-3 py-3 text-right">
          <div className="mono tabular-nums font-bold text-emerald-700">{row.polish_store.toLocaleString()}</div>
          <div className="mono text-[9px] text-slate-400 leading-tight">
            open {(row.opening_polish || 0).toLocaleString()}
            {adjP ? <> <span className={adjP > 0 ? "text-emerald-600" : "text-red-600"}>{adjP > 0 ? "+" : ""}{adjP.toLocaleString()} adj</span></> : null}
            {" + raw "}{row.raw_polish_store.toLocaleString()} +
            fin {row.finish_store.toLocaleString()} + asm {row.assembly_store.toLocaleString()} +
            fc {row.final_check_store.toLocaleString()} + pack {row.packing_store.toLocaleString()}
          </div>
        </td>
        <td className="px-3 py-3 text-center border-l border-slate-200">
          <div className="inline-flex flex-col gap-1.5">
            <Button size="sm" onClick={() => setDialog("receive")}
              className="rounded-none h-8 bg-emerald-600 hover:bg-emerald-700 text-[11px]"
              data-testid={`inv-receive-${row.component_code}`}>
              <PackagePlus className="h-3 w-3 mr-1" /> Receive
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDialog("adjust")}
              className="rounded-none h-7 text-[10px] border-slate-300 text-slate-700 hover:bg-slate-100"
              data-testid={`inv-adjust-${row.component_code}`}>
              <SlidersHorizontal className="h-3 w-3 mr-1" /> Adjust
            </Button>
          </div>
        </td>
      </tr>

      {expanded && (
        <tr className="border-b border-slate-100 bg-slate-50/50">
          <td></td>
          <td colSpan={7} className="px-3 py-4 space-y-4">
            <MovementSummary clientCode={clientCode} componentId={row.component_id} componentCode={row.component_code} />
            <AdjustmentHistory clientCode={clientCode} componentId={row.component_id} componentCode={row.component_code} />
          </td>
        </tr>
      )}

      <StockDialog
        open={dialog === "receive"}
        kind="receipt"
        onClose={() => setDialog(null)}
        row={row} clientCode={clientCode}
        onSaved={() => { setDialog(null); onSaved?.(); }}
      />
      <StockDialog
        open={dialog === "adjust"}
        kind="adjustment"
        onClose={() => setDialog(null)}
        row={row} clientCode={clientCode}
        onSaved={() => { setDialog(null); onSaved?.(); }}
      />
    </>
  );
}

function StockDialog({ open, kind, onClose, row, clientCode, onSaved }) {
  const isReceipt = kind === "receipt";
  const [store, setStore] = useState("machine");
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState("");
  const [vendorName, setVendorName] = useState("");
  const [invoiceNo, setInvoiceNo] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setStore("machine"); setQty(""); setReason(""); setVendorName(""); setInvoiceNo("");
      setDate(new Date().toISOString().slice(0, 10));
    }
  }, [open]);

  const submit = async () => {
    const q = parseFloat(qty);
    if (!q || Number.isNaN(q)) { toast.error("Enter a non-zero qty"); return; }
    if (isReceipt && q < 0) { toast.error("Receipts must be positive — use Adjust to remove stock"); return; }
    if (!isReceipt && !reason.trim()) { toast.error("Reason is required for adjustments"); return; }
    setSubmitting(true);
    try {
      await api.post("/wip/component-inventory/adjustment", {
        client_code: clientCode,
        component_id: row.component_id,
        store, qty: q,
        type: kind,
        reason: reason.trim(),
        vendor_name: vendorName.trim(),
        invoice_no: invoiceNo.trim(),
        effective_date: date,
      });
      toast.success(
        isReceipt
          ? `Received ${q.toLocaleString()} into ${store} store`
          : `Adjusted ${q > 0 ? "+" : ""}${q.toLocaleString()} on ${store} store`,
      );
      onSaved?.();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Save failed");
    } finally {
      setSubmitting(false);
    }
  };

  const Icon = isReceipt ? PackagePlus : SlidersHorizontal;
  const accent = isReceipt ? "bg-emerald-600 hover:bg-emerald-700" : "bg-slate-900 hover:bg-slate-800";
  const title = isReceipt ? "Receive Stock" : "Adjust Inventory";
  const description = isReceipt
    ? "Log a vendor delivery / inward consignment. Captured in the audit trail with vendor and invoice details."
    : "Append a one-off correction. Use a negative qty to remove stock (e.g. stock-take shortfall). Reason is mandatory.";

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose?.(); }}>
      <DialogContent className="rounded-none max-w-md" data-testid={`inv-${kind}-dialog`}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 display tracking-tight">
            <Icon className={`h-5 w-5 ${isReceipt ? "text-emerald-600" : "text-slate-700"}`} />
            {title} · {row.component_code}
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-600">{description}</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div>
            <label className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-1.5 block">Store</label>
            <div className="flex gap-2">
              {["machine", "polish"].map((s) => (
                <button key={s} type="button" onClick={() => setStore(s)}
                  data-testid={`inv-${kind}-store-${s}`}
                  className={`flex-1 px-3 py-2 mono text-xs uppercase tracking-widest border ${
                    store === s
                      ? (s === "machine" ? "bg-slate-900 text-white border-slate-900" : "bg-emerald-600 text-white border-emerald-600")
                      : "bg-white text-slate-600 border-slate-300 hover:border-slate-500"
                  }`}>{s} store</button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-1.5 block">
                Qty {isReceipt ? "(positive)" : "(+ to add, − to remove)"}
              </label>
              <Input data-testid={`inv-${kind}-qty`} type="number" step="1" autoFocus
                value={qty} onChange={(e) => setQty(e.target.value)}
                placeholder={isReceipt ? "e.g. 500" : "e.g. 25 or -25"}
                className="rounded-none text-right" />
            </div>
            <div>
              <label className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-1.5 block">Effective Date</label>
              <Input data-testid={`inv-${kind}-date`} type="date" value={date}
                onChange={(e) => setDate(e.target.value)} className="rounded-none" />
            </div>
          </div>

          {isReceipt ? (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-1.5 block">Vendor / Source</label>
                <Input data-testid="inv-receipt-vendor" value={vendorName}
                  onChange={(e) => setVendorName(e.target.value)} placeholder="e.g. ACME Castings" className="rounded-none" />
              </div>
              <div>
                <label className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-1.5 block">Invoice / Challan No.</label>
                <Input data-testid="inv-receipt-invoice" value={invoiceNo}
                  onChange={(e) => setInvoiceNo(e.target.value)} placeholder="e.g. INV-2024-09" className="rounded-none" />
              </div>
            </div>
          ) : null}

          <div>
            <label className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-1.5 block">
              {isReceipt ? "Note (optional)" : "Reason (required)"}
            </label>
            <Input data-testid={`inv-${kind}-reason`} value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={isReceipt ? "anything extra to note…" : "e.g. stock-take shortfall, write-off…"}
              className="rounded-none" />
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} className="rounded-none" data-testid={`inv-${kind}-cancel`}>Cancel</Button>
          <Button onClick={submit}
            disabled={submitting || !qty || (!isReceipt && !reason.trim())}
            className={`rounded-none ${accent}`}
            data-testid={`inv-${kind}-submit`}>
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : (isReceipt ? "Receive" : "Save adjustment")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MovementSummary({ clientCode, componentId, componentCode }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [days] = useState(7);

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const { data } = await api.get(`/wip/component-inventory/movements`, {
          params: { client_code: clientCode, component_id: componentId, days },
        });
        setData(data);
      } catch (e) {
        toast.error(e.response?.data?.detail || "Failed to load movements");
      } finally {
        setLoading(false);
      }
    })();
  }, [clientCode, componentId, days]);

  if (loading) return <div className="text-xs text-slate-400 mono">Loading movements…</div>;
  if (!data) return null;

  return (
    <div data-testid={`inv-movements-${componentCode}`}>
      <div className="flex items-center gap-2 mb-2">
        <TrendingUp className="h-3.5 w-3.5 text-slate-500" />
        <div className="mono text-[10px] uppercase tracking-widest text-slate-500">
          Movement summary · today &amp; last {days} days
        </div>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <StoreMovementCard
          label="Machine Store"
          accent="border-slate-900 bg-slate-900 text-white"
          inRows={[
            { label: "Vendor receipts",        today: data.machine.in_today.vendor,       period: data.machine.in_period.vendor },
            { label: "From Forging",           today: data.machine.in_today.from_forging, period: data.machine.in_period.from_forging },
            { label: "Positive adjustments",   today: data.machine.in_today.adjustments,  period: data.machine.in_period.adjustments },
          ]}
          outRows={[
            { label: "Machined out (OK+NG)",   today: data.machine.out_today.machined,    period: data.machine.out_period.machined },
            { label: "Negative adjustments",   today: data.machine.out_today.adjustments, period: data.machine.out_period.adjustments },
          ]}
          totals={{ inToday: data.machine.in_today.total, outToday: data.machine.out_today.total, inP: data.machine.in_period.total, outP: data.machine.out_period.total }}
        />
        <StoreMovementCard
          label="Polish Store"
          accent="border-emerald-700 bg-emerald-700 text-white"
          inRows={[
            { label: "Vendor receipts",        today: data.polish.in_today.vendor,         period: data.polish.in_period.vendor },
            { label: "From Machining",         today: data.polish.in_today.from_machining, period: data.polish.in_period.from_machining },
            { label: "Returns (Finishing OK)", today: data.polish.in_today.returns,        period: data.polish.in_period.returns },
            { label: "Positive adjustments",   today: data.polish.in_today.adjustments,    period: data.polish.in_period.adjustments },
          ]}
          outRows={[
            { label: "Polished out (OK+NG)",   today: data.polish.out_today.polished,      period: data.polish.out_period.polished },
            { label: "Negative adjustments",   today: data.polish.out_today.adjustments,   period: data.polish.out_period.adjustments },
          ]}
          totals={{ inToday: data.polish.in_today.total, outToday: data.polish.out_today.total, inP: data.polish.in_period.total, outP: data.polish.out_period.total }}
        />
      </div>
    </div>
  );
}

function StoreMovementCard({ label, accent, inRows, outRows, totals }) {
  return (
    <div className="border border-slate-200 bg-white">
      <div className={`px-3 py-1.5 mono text-[10px] uppercase tracking-widest border-b ${accent}`}>{label}</div>
      <div className="grid grid-cols-2 text-xs">
        <div className="border-r border-slate-200">
          <div className="px-3 py-2 flex items-center gap-1.5 bg-slate-50 border-b border-slate-200">
            <ArrowDownToLine className="h-3 w-3 text-emerald-700" />
            <span className="mono text-[10px] uppercase tracking-widest text-slate-600 font-bold">Incoming</span>
            <span className="ml-auto mono text-[9px] text-slate-400">today · {7}d</span>
          </div>
          {inRows.map((r) => (
            <div key={r.label} className="px-3 py-1.5 flex items-baseline justify-between border-b border-slate-100">
              <span className="text-[11px] text-slate-600">{r.label}</span>
              <span className="mono tabular-nums">
                <span className="font-bold text-emerald-700">{Math.round(r.today).toLocaleString()}</span>
                <span className="text-slate-400 ml-2">{Math.round(r.period).toLocaleString()}</span>
              </span>
            </div>
          ))}
          <div className="px-3 py-1.5 flex items-baseline justify-between bg-slate-50">
            <span className="mono text-[10px] uppercase tracking-widest font-bold text-slate-700">Total IN</span>
            <span className="mono tabular-nums font-bold">
              <span className="text-emerald-700">{Math.round(totals.inToday).toLocaleString()}</span>
              <span className="text-slate-500 ml-2">{Math.round(totals.inP).toLocaleString()}</span>
            </span>
          </div>
        </div>
        <div>
          <div className="px-3 py-2 flex items-center gap-1.5 bg-slate-50 border-b border-slate-200">
            <ArrowUpFromLine className="h-3 w-3 text-red-700" />
            <span className="mono text-[10px] uppercase tracking-widest text-slate-600 font-bold">Outgoing</span>
            <span className="ml-auto mono text-[9px] text-slate-400">today · {7}d</span>
          </div>
          {outRows.map((r) => (
            <div key={r.label} className="px-3 py-1.5 flex items-baseline justify-between border-b border-slate-100">
              <span className="text-[11px] text-slate-600">{r.label}</span>
              <span className="mono tabular-nums">
                <span className="font-bold text-red-700">{Math.round(r.today).toLocaleString()}</span>
                <span className="text-slate-400 ml-2">{Math.round(r.period).toLocaleString()}</span>
              </span>
            </div>
          ))}
          <div className="px-3 py-1.5 flex items-baseline justify-between bg-slate-50">
            <span className="mono text-[10px] uppercase tracking-widest font-bold text-slate-700">Total OUT</span>
            <span className="mono tabular-nums font-bold">
              <span className="text-red-700">{Math.round(totals.outToday).toLocaleString()}</span>
              <span className="text-slate-500 ml-2">{Math.round(totals.outP).toLocaleString()}</span>
            </span>
          </div>
        </div>
      </div>
      <div className="px-3 py-1.5 flex items-baseline justify-between border-t border-slate-300 bg-slate-100">
        <span className="mono text-[10px] uppercase tracking-widest font-bold text-slate-800">Net</span>
        <span className="mono tabular-nums font-bold">
          <span className={(totals.inToday - totals.outToday) >= 0 ? "text-emerald-700" : "text-red-700"}>
            {(totals.inToday - totals.outToday) >= 0 ? "+" : ""}{Math.round(totals.inToday - totals.outToday).toLocaleString()}
          </span>
          <span className={`ml-2 ${(totals.inP - totals.outP) >= 0 ? "text-emerald-600" : "text-red-600"}`}>
            {(totals.inP - totals.outP) >= 0 ? "+" : ""}{Math.round(totals.inP - totals.outP).toLocaleString()}
          </span>
        </span>
      </div>
    </div>
  );
}

function AdjustmentHistory({ clientCode, componentId, componentCode }) {
  const [loading, setLoading] = useState(true);
  const [entries, setEntries] = useState([]);

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const { data } = await api.get(`/wip/component-inventory/adjustments`, {
          params: { client_code: clientCode, component_id: componentId },
        });
        setEntries(data || []);
      } catch (e) {
        toast.error(e.response?.data?.detail || "Failed to load history");
      } finally {
        setLoading(false);
      }
    })();
  }, [clientCode, componentId]);

  return (
    <div data-testid={`inv-history-${componentCode}`}>
      <div className="flex items-center gap-2 mb-2">
        <History className="h-3.5 w-3.5 text-slate-500" />
        <div className="mono text-[10px] uppercase tracking-widest text-slate-500">
          Adjustment trail · {componentCode}
        </div>
      </div>
      {loading ? (
        <div className="text-xs text-slate-400 mono">Loading…</div>
      ) : entries.length === 0 ? (
        <div className="text-xs text-slate-400 mono italic">No receipts or adjustments yet for this component.</div>
      ) : (
        <table className="w-full text-xs bg-white border border-slate-200">
          <thead>
            <tr className="text-left mono text-[9px] uppercase tracking-widest text-slate-500 border-b border-slate-200 bg-slate-50">
              <th className="py-1.5 px-2">When</th>
              <th className="py-1.5 px-2">Effective</th>
              <th className="py-1.5 px-2">Type</th>
              <th className="py-1.5 px-2">Store</th>
              <th className="py-1.5 px-2 text-right">Qty</th>
              <th className="py-1.5 px-2">Vendor / Invoice</th>
              <th className="py-1.5 px-2">Reason</th>
              <th className="py-1.5 px-2">By</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => {
              const isReceipt = (e.type || "adjustment") === "receipt";
              return (
                <tr key={e.id} className="border-b border-slate-100" data-testid={`inv-history-row-${e.id}`}>
                  <td className="py-1.5 px-2 mono text-[11px] tabular-nums text-slate-700">{(e.created_at || "").replace("T", " ").slice(0, 16)}</td>
                  <td className="py-1.5 px-2 mono text-[11px] tabular-nums text-slate-700">{e.effective_date || "—"}</td>
                  <td className="py-1.5 px-2">
                    <span className={`mono text-[10px] uppercase tracking-widest px-1.5 py-0.5 font-bold ${isReceipt ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"}`}>
                      {isReceipt ? "Receipt" : "Adjust"}
                    </span>
                  </td>
                  <td className="py-1.5 px-2">
                    <span className={`mono text-[10px] uppercase tracking-widest px-1.5 py-0.5 text-white ${e.store === "machine" ? "bg-slate-900" : "bg-emerald-600"}`}>{e.store}</span>
                  </td>
                  <td className={`py-1.5 px-2 text-right mono tabular-nums font-bold ${e.qty > 0 ? "text-emerald-700" : "text-red-700"}`}>
                    {e.qty > 0 ? "+" : ""}{e.qty.toLocaleString()}
                  </td>
                  <td className="py-1.5 px-2 text-slate-700">
                    {e.vendor_name ? <span className="font-bold">{e.vendor_name}</span> : <span className="text-slate-300">—</span>}
                    {e.invoice_no ? <span className="text-slate-500 ml-1.5 mono text-[10px]">{e.invoice_no}</span> : null}
                  </td>
                  <td className="py-1.5 px-2 text-slate-700 max-w-[260px] truncate" title={e.reason}>{e.reason}</td>
                  <td className="py-1.5 px-2 text-slate-500">{e.created_by_name}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
