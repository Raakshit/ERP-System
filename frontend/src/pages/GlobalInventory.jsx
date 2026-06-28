import { useEffect, useMemo, useState } from "react";
import api from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import {
  Globe, Search, Loader2, Save, PackagePlus, SlidersHorizontal, History,
  ChevronDown, ChevronUp,
} from "lucide-react";
import { toast } from "sonner";

const NON_HW = ["Assembly", "Fasteners", "Packaging", "Tools & Consumables"];

/**
 * Global Inventory — single shared pool per Assembly / Fasteners / Packaging
 * component across all clients (commodity items: screws, boxes, labels…).
 *
 *   on_hand = opening seed + Σ adjustments (qty)
 *           − consumed in Assembly stage (assembly_items + fasteners_items)
 *           − consumed in Packing stage (packaging_items)
 *
 * Two append-only mutation paths (identical model to ComponentInventory):
 *   - Receive Stock (vendor delivery, +qty, vendor + invoice captured)
 *   - Adjust (correction, ±qty, mandatory reason)
 *
 * Per-row expand: full adjustment history (newest first).
 */
export default function GlobalInventory() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [cat, setCat] = useState("All");
  const [subtype, setSubtype] = useState("All");

  const refresh = async () => {
    setLoading(true);
    try {
      const { data } = await api.get("/inventory/global-components");
      setRows(data || []);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to load global inventory");
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { refresh(); }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (cat !== "All" && r.category !== cat) return false;
      if (subtype !== "All") {
        const s = (r.subtype || "").trim();
        if (subtype === "(no subtype)" ? s !== "" : s !== subtype) return false;
      }
      if (q && ![r.component_code, r.component_name, r.subtype].some((v) => (v || "").toLowerCase().includes(q))) return false;
      return true;
    });
  }, [rows, query, cat, subtype]);

  // Subtype chips: only show when a specific category is picked. Always include
  // an "All" entry and, when applicable, a "(no subtype)" bucket for rows whose
  // subtype field is blank.
  const subtypeOptions = useMemo(() => {
    if (cat === "All") return [];
    const inCat = rows.filter((r) => r.category === cat);
    const present = [...new Set(inCat.map((r) => (r.subtype || "").trim()))];
    const named = present.filter(Boolean).sort();
    const hasBlank = present.includes("");
    return ["All", ...named, ...(hasBlank ? ["(no subtype)"] : [])];
  }, [rows, cat]);

  // Reset subtype filter whenever category changes
  useEffect(() => { setSubtype("All"); }, [cat]);

  const totals = useMemo(() => rows.reduce((t, r) => ({
    on_hand: t.on_hand + (r.on_hand || 0),
    consumed: t.consumed + (r.consumed || 0),
    reserved: t.reserved + (r.reserved || 0),
    available: t.available + (r.available || 0),
  }), { on_hand: 0, consumed: 0, reserved: 0, available: 0 }), [rows]);

  return (
    <div className="p-6 lg:p-10 space-y-6" data-testid="global-inventory-page">
      <div className="flex items-start gap-3">
        <div className="h-10 w-10 flex items-center justify-center bg-slate-50 border border-slate-300 text-slate-700">
          <Globe className="h-5 w-5" strokeWidth={2} />
        </div>
        <div>
          <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">MRP · Planning · Inventory</div>
          <h1 className="display font-bold tracking-tight text-2xl text-slate-900">Global Inventory · Assembly · Fasteners · Packaging</h1>
          <div className="mono text-[11px] text-slate-500 mt-1">
            One shared pool per component across all clients. Hardware lives on its own per-client page.
          </div>
        </div>
      </div>

      <Card className="rounded-none border-slate-200">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="mono text-[10px] uppercase tracking-widest text-slate-500 mr-1">Category:</span>
            {["All", ...NON_HW].map((c) => (
              <button key={c} onClick={() => setCat(c)} data-testid={`gi-cat-${c}`}
                className={`px-3 py-1.5 mono text-[10px] uppercase tracking-widest border ${cat === c ? "bg-slate-900 text-white border-slate-900" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}>
                {c}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-4 flex-wrap">
            <div className="text-right">
              <div className="mono text-[9px] uppercase tracking-widest text-slate-500">On Hand</div>
              <div className="mono tabular-nums font-bold text-base text-slate-900">{Math.round(totals.on_hand).toLocaleString()}</div>
            </div>
            <div className="text-right">
              <div className="mono text-[9px] uppercase tracking-widest text-slate-500">Reserved</div>
              <div className="mono tabular-nums font-bold text-base text-amber-700">{Math.round(totals.reserved).toLocaleString()}</div>
            </div>
            <div className="text-right">
              <div className="mono text-[9px] uppercase tracking-widest text-slate-500">Available</div>
              <div className={`mono tabular-nums font-bold text-lg ${totals.available < 0 ? "text-red-700" : "text-emerald-700"}`}>
                {Math.round(totals.available).toLocaleString()}
              </div>
            </div>
            <div className="relative w-64">
              <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <Input data-testid="gi-search" placeholder="Search code, name, subtype…" value={query}
                onChange={(e) => setQuery(e.target.value)} className="rounded-none pl-8 h-9 text-sm" />
            </div>
          </div>
        </div>

        {/* Subtype chips — only when a specific category is picked */}
        {subtypeOptions.length > 0 && (
          <div className="px-4 py-2.5 border-b border-slate-200 bg-white flex items-center gap-2 flex-wrap" data-testid="gi-subtype-bar">
            <span className="mono text-[10px] uppercase tracking-widest text-slate-500 mr-1">{cat} subtypes:</span>
            {subtypeOptions.map((s) => (
              <button key={s} onClick={() => setSubtype(s)} data-testid={`gi-subtype-${s}`}
                className={`px-2.5 py-1 mono text-[10px] uppercase tracking-widest border ${
                  subtype === s
                    ? "bg-blue-600 text-white border-blue-600"
                    : s === "(no subtype)"
                      ? "border-dashed border-slate-300 bg-slate-50 text-slate-500 hover:border-slate-500"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                }`}>
                {s}
              </button>
            ))}
          </div>
        )}

        {loading ? (
          <div className="p-10 flex items-center justify-center text-slate-400 mono text-xs">
            <Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading…
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-400 mono">No matching components.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-white border-b border-slate-200">
                <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                  <th className="px-3 py-3 w-8"></th>
                  <th className="px-3 py-3 min-w-[320px]">Component</th>
                  <th className="px-3 py-3">Category</th>
                  <th className="px-2 py-3 text-center w-[260px]">Opening · Date</th>
                  <th className="px-3 py-3 text-right border-l border-slate-200">Opening</th>
                  <th className="px-3 py-3 text-right">Adjustments</th>
                  <th className="px-3 py-3 text-right">Consumed</th>
                  <th className="px-3 py-3 text-right border-l border-slate-200">On Hand</th>
                  <th className="px-3 py-3 text-right">Reserved</th>
                  <th className="px-3 py-3 text-right border-l border-slate-200">Available</th>
                  <th className="px-3 py-3 text-center border-l border-slate-200">Stock Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => <GlobalRow key={r.component_id} row={r} onSaved={refresh} />)}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function GlobalRow({ row, onSaved }) {
  const [opening, setOpening] = useState(row.opening ?? 0);
  const [date, setDate] = useState(row.effective_date || new Date().toISOString().slice(0, 10));
  const [savingOpening, setSavingOpening] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [dialog, setDialog] = useState(null); // null | "receive" | "adjust"

  const dirty = Number(opening || 0) !== Number(row.opening || 0) || (date || "") !== (row.effective_date || "");

  const saveOpening = async () => {
    setSavingOpening(true);
    try {
      await api.post("/wip/component-inventory/opening", {
        client_code: "GLOBAL",
        component_id: row.component_id,
        opening_machine: parseFloat(opening) || 0,   // single bucket — re-using existing field
        opening_polish: 0,
        effective_date: date,
      });
      toast.success(`Opening saved · ${row.component_code}`);
      onSaved?.();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Save failed");
    } finally { setSavingOpening(false); }
  };

  return (
    <>
      <tr className="border-b border-slate-100 hover:bg-slate-50" data-testid={`gi-row-${row.component_code}`}>
        <td className="px-3 py-3 text-center align-top">
          <button onClick={() => setExpanded((v) => !v)} className="text-slate-400 hover:text-slate-700"
            data-testid={`gi-expand-${row.component_code}`}>
            {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
        </td>
        <td className="px-3 py-3 min-w-[320px]">
          <div className="mono font-bold text-slate-900 text-sm">{row.component_code}</div>
          <div className="text-[12px] text-slate-700 leading-snug">{row.component_name}</div>
          {row.subtype && <div className="mono text-[9px] uppercase tracking-widest text-slate-400 mt-0.5">{row.subtype}</div>}
        </td>
        <td className="px-3 py-3">
          <span className="mono text-[10px] uppercase tracking-widest px-1.5 py-0.5 bg-slate-100 text-slate-700">{row.category}</span>
        </td>
        <td className="px-2 py-3 text-center">
          <div className="flex items-center justify-center gap-1.5">
            <Input data-testid={`gi-opening-${row.component_code}`} type="number" min="0" step="1" value={opening}
              onChange={(e) => setOpening(e.target.value)} className="w-20 rounded-none text-right h-9 text-xs px-1.5" />
            <Input data-testid={`gi-opening-date-${row.component_code}`} type="date" value={date}
              onChange={(e) => setDate(e.target.value)} className="w-32 rounded-none text-[10px] h-9 px-1.5" />
            <Button data-testid={`gi-save-opening-${row.component_code}`} size="sm" onClick={saveOpening}
              disabled={savingOpening || !dirty} className="rounded-none bg-slate-900 hover:bg-slate-800 h-9 px-2">
              {savingOpening ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
            </Button>
          </div>
        </td>
        <td className="px-3 py-3 text-right mono tabular-nums border-l border-slate-200">{Math.round(row.opening || 0).toLocaleString()}</td>
        <td className={`px-3 py-3 text-right mono tabular-nums ${row.adjustments > 0 ? "text-emerald-700" : row.adjustments < 0 ? "text-red-700" : "text-slate-400"}`}>
          {row.adjustments ? (row.adjustments > 0 ? "+" : "") + Math.round(row.adjustments).toLocaleString() : "·"}
        </td>
        <td className="px-3 py-3 text-right mono tabular-nums text-slate-700">{Math.round(row.consumed || 0).toLocaleString()}</td>
        <td className="px-3 py-3 text-right mono tabular-nums border-l border-slate-200">
          <div className="font-bold text-slate-900 text-base">{Math.round(row.on_hand).toLocaleString()}</div>
        </td>
        <td className="px-3 py-3 text-right mono tabular-nums">
          {row.reserved > 0 ? (
            <div className="font-bold text-amber-700" title={`${row.reserved_pos?.length || 0} PO line item(s)`}>
              {Math.round(row.reserved).toLocaleString()}
            </div>
          ) : (
            <span className="text-slate-300">·</span>
          )}
        </td>
        <td className="px-3 py-3 text-right mono tabular-nums border-l border-slate-200">
          <div className={`font-bold text-base ${row.available < 0 ? "text-red-700" : "text-emerald-700"}`}>
            {row.available < 0 ? "−" : ""}{Math.abs(Math.round(row.available)).toLocaleString()}
          </div>
          {row.available < 0 && <div className="mono text-[9px] uppercase tracking-widest text-red-600">overcommit</div>}
        </td>
        <td className="px-3 py-3 text-center border-l border-slate-200">
          <div className="inline-flex flex-col gap-1.5">
            <Button size="sm" onClick={() => setDialog("receive")} className="rounded-none h-8 bg-emerald-600 hover:bg-emerald-700 text-[11px]"
              data-testid={`gi-receive-${row.component_code}`}>
              <PackagePlus className="h-3 w-3 mr-1" /> Receive
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDialog("adjust")} className="rounded-none h-7 text-[10px] border-slate-300 text-slate-700 hover:bg-slate-100"
              data-testid={`gi-adjust-${row.component_code}`}>
              <SlidersHorizontal className="h-3 w-3 mr-1" /> Adjust
            </Button>
          </div>
        </td>
      </tr>

      {expanded && (
        <tr className="border-b border-slate-100 bg-slate-50/50">
          <td></td>
          <td colSpan={10} className="px-3 py-3 space-y-3">
            {row.reserved_pos && row.reserved_pos.length > 0 && (
              <div>
                <div className="mono text-[10px] uppercase tracking-widest text-slate-500 mb-1.5">
                  Reservation breakdown · {row.reserved_pos.length} line item{row.reserved_pos.length === 1 ? "" : "s"} from confirmed POs
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {row.reserved_pos.slice(0, 12).map((p, i) => (
                    <span key={i} className="mono text-[10px] px-2 py-1 bg-amber-50 border border-amber-300 text-amber-900">
                      <span className="font-bold">{p.po_number}</span> · {p.sku_code} · {Math.round(p.qty).toLocaleString()}
                    </span>
                  ))}
                  {row.reserved_pos.length > 12 && (
                    <span className="mono text-[10px] px-2 py-1 text-slate-500">+{row.reserved_pos.length - 12} more</span>
                  )}
                </div>
              </div>
            )}
            <Trail componentId={row.component_id} componentCode={row.component_code} />
          </td>
        </tr>
      )}

      <StockDialog open={dialog === "receive"} kind="receipt" onClose={() => setDialog(null)}
        row={row} onSaved={() => { setDialog(null); onSaved?.(); }} />
      <StockDialog open={dialog === "adjust"} kind="adjustment" onClose={() => setDialog(null)}
        row={row} onSaved={() => { setDialog(null); onSaved?.(); }} />
    </>
  );
}

function StockDialog({ open, kind, onClose, row, onSaved }) {
  const isReceipt = kind === "receipt";
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState("");
  const [vendorName, setVendorName] = useState("");
  const [invoiceNo, setInvoiceNo] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setQty(""); setReason(""); setVendorName(""); setInvoiceNo("");
      setDate(new Date().toISOString().slice(0, 10));
    }
  }, [open]);

  const submit = async () => {
    const q = parseFloat(qty);
    if (!q || Number.isNaN(q)) { toast.error("Enter a non-zero qty"); return; }
    if (isReceipt && q < 0) { toast.error("Receipts must be positive"); return; }
    if (!isReceipt && !reason.trim()) { toast.error("Reason is required"); return; }
    setSubmitting(true);
    try {
      await api.post("/wip/component-inventory/adjustment", {
        client_code: "GLOBAL",
        component_id: row.component_id,
        store: "main",
        qty: q, type: kind,
        reason: reason.trim(),
        vendor_name: vendorName.trim(),
        invoice_no: invoiceNo.trim(),
        effective_date: date,
      });
      toast.success(isReceipt ? `Received ${q.toLocaleString()} pcs` : `Adjusted ${q > 0 ? "+" : ""}${q.toLocaleString()}`);
      onSaved?.();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Save failed");
    } finally { setSubmitting(false); }
  };

  const Icon = isReceipt ? PackagePlus : SlidersHorizontal;
  const accent = isReceipt ? "bg-emerald-600 hover:bg-emerald-700" : "bg-slate-900 hover:bg-slate-800";

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose?.(); }}>
      <DialogContent className="rounded-none max-w-md" data-testid={`gi-${kind}-dialog`}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 display tracking-tight">
            <Icon className={`h-5 w-5 ${isReceipt ? "text-emerald-600" : "text-slate-700"}`} />
            {isReceipt ? "Receive Stock" : "Adjust Inventory"} · {row.component_code}
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-600">
            {isReceipt
              ? "Log a vendor delivery / inward consignment. Captured in the audit trail with vendor + invoice."
              : "Append a correction. Negative qty removes stock. Reason is mandatory."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-1.5 block">
                Qty {isReceipt ? "(positive)" : "(± allowed)"}
              </label>
              <Input data-testid={`gi-${kind}-qty`} type="number" step="1" autoFocus value={qty}
                onChange={(e) => setQty(e.target.value)} placeholder={isReceipt ? "e.g. 500" : "e.g. 25 or -25"}
                className="rounded-none text-right" />
            </div>
            <div>
              <label className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-1.5 block">Effective Date</label>
              <Input data-testid={`gi-${kind}-date`} type="date" value={date} onChange={(e) => setDate(e.target.value)} className="rounded-none" />
            </div>
          </div>
          {isReceipt && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-1.5 block">Vendor / Source</label>
                <Input data-testid="gi-receipt-vendor" value={vendorName} onChange={(e) => setVendorName(e.target.value)} placeholder="e.g. ACME Castings" className="rounded-none" />
              </div>
              <div>
                <label className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-1.5 block">Invoice / Challan No.</label>
                <Input data-testid="gi-receipt-invoice" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} placeholder="e.g. INV-2024-09" className="rounded-none" />
              </div>
            </div>
          )}
          <div>
            <label className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-1.5 block">
              {isReceipt ? "Note (optional)" : "Reason (required)"}
            </label>
            <Input data-testid={`gi-${kind}-reason`} value={reason} onChange={(e) => setReason(e.target.value)}
              placeholder={isReceipt ? "extra context…" : "e.g. stock-take shortfall, write-off…"} className="rounded-none" />
          </div>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} className="rounded-none" data-testid={`gi-${kind}-cancel`}>Cancel</Button>
          <Button onClick={submit} disabled={submitting || !qty || (!isReceipt && !reason.trim())} className={`rounded-none ${accent}`}
            data-testid={`gi-${kind}-submit`}>
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : (isReceipt ? "Receive" : "Save adjustment")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Trail({ componentId, componentCode }) {
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const { data } = await api.get("/wip/component-inventory/adjustments", {
          params: { client_code: "GLOBAL", component_id: componentId },
        });
        setEntries(data || []);
      } catch (e) {
        toast.error(e.response?.data?.detail || "Failed to load trail");
      } finally { setLoading(false); }
    })();
  }, [componentId]);

  return (
    <div>
      <div className="flex items-center gap-2 mb-2">
        <History className="h-3.5 w-3.5 text-slate-500" />
        <div className="mono text-[10px] uppercase tracking-widest text-slate-500">Trail · {componentCode}</div>
      </div>
      {loading ? <div className="text-xs text-slate-400 mono">Loading…</div>
       : entries.length === 0 ? <div className="text-xs text-slate-400 mono italic">No receipts or adjustments yet.</div>
       : (
        <table className="w-full text-xs bg-white border border-slate-200">
          <thead>
            <tr className="text-left mono text-[9px] uppercase tracking-widest text-slate-500 border-b border-slate-200 bg-slate-50">
              <th className="py-1.5 px-2">When</th>
              <th className="py-1.5 px-2">Effective</th>
              <th className="py-1.5 px-2">Type</th>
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
                <tr key={e.id} className="border-b border-slate-100">
                  <td className="py-1.5 px-2 mono text-[11px] tabular-nums text-slate-700">{(e.created_at || "").replace("T", " ").slice(0, 16)}</td>
                  <td className="py-1.5 px-2 mono text-[11px] tabular-nums text-slate-700">{e.effective_date || "—"}</td>
                  <td className="py-1.5 px-2"><span className={`mono text-[10px] uppercase tracking-widest px-1.5 py-0.5 font-bold ${isReceipt ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"}`}>{isReceipt ? "Receipt" : "Adjust"}</span></td>
                  <td className={`py-1.5 px-2 text-right mono tabular-nums font-bold ${e.qty > 0 ? "text-emerald-700" : "text-red-700"}`}>{e.qty > 0 ? "+" : ""}{e.qty.toLocaleString()}</td>
                  <td className="py-1.5 px-2 text-slate-700">{e.vendor_name ? <span className="font-bold">{e.vendor_name}</span> : <span className="text-slate-300">—</span>}{e.invoice_no ? <span className="text-slate-500 ml-1.5 mono text-[10px]">{e.invoice_no}</span> : null}</td>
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
