import { useEffect, useMemo, useState } from "react";
import api from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { PackageCheck, Loader2, AlertTriangle } from "lucide-react";
import { toast } from "sonner";

/**
 * New GRN dialog — supports multi-SPO GRN entry.
 * Flow: pick supplier → see all OPEN SPOs (sent/partial) for that supplier →
 * enter receipt qty against any line in any SPO → submit creates ONE GRN.
 */
export default function NewGRNDialog({ open, onOpenChange, onCreated, defaultSupplierId = "" }) {
  const [suppliers, setSuppliers] = useState([]);
  const [openPRs, setOpenPRs] = useState([]);
  const [supplierId, setSupplierId] = useState("");
  const [challanNo, setChallanNo] = useState("");
  const [invoiceNo, setInvoiceNo] = useState("");
  const [receivedDate, setReceivedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState("");
  // qtyMap[`${pr_id}|${line_id}`] = qty
  const [qtyMap, setQtyMap] = useState({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSupplierId(defaultSupplierId || "");
    setChallanNo(""); setInvoiceNo(""); setNotes("");
    setReceivedDate(new Date().toISOString().slice(0, 10));
    setQtyMap({});
    (async () => {
      try {
        const s = await api.get("/suppliers");
        setSuppliers(s.data);
      } catch { toast.error("Failed to load suppliers"); }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Load all OPEN SPOs for selected supplier
  useEffect(() => {
    if (!open) return;
    if (!supplierId) { setOpenPRs([]); return; }
    (async () => {
      try {
        const [sent, partial] = await Promise.all([
          api.get(`/purchase-requisitions?status=sent&supplier_id=${supplierId}`),
          api.get(`/purchase-requisitions?status=partial&supplier_id=${supplierId}`),
        ]);
        setOpenPRs([...sent.data, ...partial.data]);
      } catch { toast.error("Failed to load open SPOs"); }
    })();
  }, [open, supplierId]);

  const supplier = suppliers.find((s) => s.id === supplierId);

  const allRows = useMemo(() => {
    const rows = [];
    openPRs.forEach((p) => {
      (p.lines || []).forEach((l) => {
        const remaining = Math.max(0, (l.qty || 0) - (l.received_qty || 0));
        if (remaining <= 0) return;
        rows.push({
          pr_id: p.id, pr_number: p.pr_number, line_id: l.id,
          component_code: l.component_code, component_name: l.component_name,
          category: l.category, subtype: l.subtype,
          ordered: l.qty, already: l.received_qty || 0, remaining,
        });
      });
    });
    rows.sort((a, b) => a.pr_number.localeCompare(b.pr_number) || a.component_code.localeCompare(b.component_code));
    return rows;
  }, [openPRs]);

  const totals = useMemo(() => {
    let qty = 0, lines = 0, over = 0, overLines = 0;
    const rowsByKey = new Map(allRows.map((r) => [`${r.pr_id}|${r.line_id}`, r]));
    Object.entries(qtyMap).forEach(([k, v]) => {
      const n = Number(v) || 0;
      if (n > 0) {
        qty += n;
        lines += 1;
        const row = rowsByKey.get(k);
        const remain = row ? row.remaining : 0;
        if (n > remain) {
          over += n - remain;
          overLines += 1;
        }
      }
    });
    return { qty, lines, over, overLines };
  }, [qtyMap, allRows]);

  const submit = async () => {
    if (!supplierId) { toast.error("Pick a supplier first"); return; }
    if (!challanNo.trim()) { toast.error("Challan / DC # is required"); return; }
    const lines = Object.entries(qtyMap)
      .map(([k, v]) => {
        const [pr_id, line_id] = k.split("|");
        return { pr_id, line_id, qty_received: Number(v) || 0 };
      })
      .filter((l) => l.qty_received > 0);
    if (lines.length === 0) { toast.error("Enter at least one receipt qty"); return; }
    setSaving(true);
    try {
      const { data } = await api.post("/grns", {
        challan_no: challanNo, invoice_no: invoiceNo, received_date: receivedDate, notes, lines,
      });
      toast.success(`${data.grn_number} created · ${data.lines.length} lines · ${data.total_qty} pcs`);
      onCreated?.(data);
      onOpenChange(false);
    } catch (e) {
      toast.error(e.response?.data?.detail || "GRN failed");
    } finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-none max-w-4xl max-h-[92vh] overflow-y-auto" data-testid="new-grn-dialog">
        <DialogHeader>
          <DialogTitle className="display font-bold tracking-tight">New GRN · Goods Receipt</DialogTitle>
        </DialogHeader>

        <div className="grid grid-cols-12 gap-3">
          <div className="col-span-4">
            <Label className="mono text-[10px] uppercase tracking-widest">Supplier *</Label>
            <select value={supplierId} onChange={(e) => { setSupplierId(e.target.value); setQtyMap({}); }} className="mt-1 w-full h-10 border border-slate-300 px-2 text-sm bg-white rounded-none" data-testid="grn-supplier">
              <option value="">— select —</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
            </select>
          </div>
          <div className="col-span-3">
            <Label className="mono text-[10px] uppercase tracking-widest">Challan / DC # *</Label>
            <Input value={challanNo} onChange={(e) => setChallanNo(e.target.value)} className={`mt-1 rounded-none mono ${!challanNo.trim() ? "border-amber-300" : ""}`} placeholder="vendor DC# (required)" data-testid="grn-challan" />
          </div>
          <div className="col-span-3">
            <Label className="mono text-[10px] uppercase tracking-widest">Invoice #</Label>
            <Input value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} className="mt-1 rounded-none mono" placeholder="optional" data-testid="grn-invoice" />
          </div>
          <div className="col-span-2">
            <Label className="mono text-[10px] uppercase tracking-widest">Date</Label>
            <Input type="date" value={receivedDate} onChange={(e) => setReceivedDate(e.target.value)} className="mt-1 rounded-none mono" data-testid="grn-date" />
          </div>
        </div>

        {!supplier ? (
          <div className="border border-slate-200 mt-3 p-10 text-center mono text-[11px] text-slate-400">
            Pick a supplier to see their open SPO lines.
          </div>
        ) : allRows.length === 0 ? (
          <div className="border border-slate-200 mt-3 p-10 text-center mono text-[11px] text-slate-400">
            No open SPOs (sent/partial) for <strong>{supplier.name}</strong>.
          </div>
        ) : (
          <div className="border border-slate-200 mt-3 max-h-[50vh] overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 sticky top-0">
                <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                  <th className="px-3 py-2">SPO #</th>
                  <th className="px-3 py-2 min-w-[260px]">Component</th>
                  <th className="px-3 py-2 text-right">Ordered</th>
                  <th className="px-3 py-2 text-right">Already</th>
                  <th className="px-3 py-2 text-right">Remaining</th>
                  <th className="px-3 py-2 text-right">Receive Now</th>
                </tr>
              </thead>
              <tbody>
                {allRows.map((r) => {
                  const key = `${r.pr_id}|${r.line_id}`;
                  const entered = Number(qtyMap[key]) || 0;
                  const isOver = entered > r.remaining;
                  const overBy = isOver ? entered - r.remaining : 0;
                  return (
                    <tr key={key} className="border-b border-slate-100" data-testid={`grn-line-${r.pr_number}-${r.component_code}`}>
                      <td className="px-3 py-1.5 mono font-bold text-slate-900">{r.pr_number}</td>
                      <td className="px-3 py-1.5">
                        <div className="mono font-bold text-slate-900">{r.component_code}</div>
                        <div className="text-[11px] text-slate-700">{r.component_name}</div>
                        <div className="mono text-[9px] uppercase tracking-widest text-slate-500">{r.category}{r.subtype ? ` · ${r.subtype}` : ""}</div>
                      </td>
                      <td className="px-3 py-1.5 text-right mono tabular-nums">{r.ordered}</td>
                      <td className="px-3 py-1.5 text-right mono tabular-nums text-emerald-700">{r.already}</td>
                      <td className="px-3 py-1.5 text-right mono tabular-nums text-amber-700">{r.remaining}</td>
                      <td className="px-3 py-1.5 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {isOver && (
                            <span
                              className="inline-flex items-center gap-1 mono text-[9px] uppercase tracking-widest text-amber-700 bg-amber-50 border border-amber-300 px-1.5 py-0.5"
                              title={`Over-receipt: +${overBy} pcs more than ordered`}
                              data-testid={`grn-over-warning-${r.pr_number}-${r.component_code}`}
                            >
                              <AlertTriangle className="h-3 w-3" />
                              +{overBy}
                            </span>
                          )}
                          <Input type="number" min="0" step="any"
                            value={qtyMap[key] ?? ""}
                            onChange={(e) => setQtyMap({ ...qtyMap, [key]: e.target.value })}
                            className={`rounded-none h-8 text-right mono w-24 ${isOver ? "border-amber-400 bg-amber-50" : ""}`}
                            data-testid={`grn-qty-${r.pr_number}-${r.component_code}`}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="mt-3">
          <Label className="mono text-[10px] uppercase tracking-widest">Notes</Label>
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} className="mt-1 rounded-none" placeholder="optional remarks" data-testid="grn-notes" />
        </div>

        {totals.lines > 0 && (
          <div className={`mt-3 px-3 py-2 flex items-center justify-between border ${totals.over > 0 ? "bg-amber-50 border-amber-300" : "bg-blue-50 border-blue-200"}`} data-testid="grn-summary">
            <div className={`mono text-[10px] uppercase tracking-widest ${totals.over > 0 ? "text-amber-900" : "text-blue-900"}`}>
              {totals.lines} line{totals.lines === 1 ? "" : "s"} · {Math.round(totals.qty)} pieces
            </div>
            {totals.over > 0 && (
              <div className="mono text-[10px] uppercase tracking-widest text-amber-900 font-bold flex items-center gap-1.5" data-testid="grn-over-summary">
                <AlertTriangle className="h-3.5 w-3.5" />
                Over-receipt: +{Math.round(totals.over)} pcs across {totals.overLines} line{totals.overLines === 1 ? "" : "s"}
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          <Button onClick={submit} disabled={saving || totals.lines === 0 || !challanNo.trim()} className="rounded-none bg-[#0052CC] hover:bg-[#0043A6] w-full h-11" data-testid="grn-submit">
            {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <PackageCheck className="h-4 w-4 mr-2" />}
            Create GRN
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
