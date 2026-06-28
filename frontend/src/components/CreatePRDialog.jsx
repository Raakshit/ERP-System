import { useEffect, useMemo, useState } from "react";
import api from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Plus, Trash2, Search } from "lucide-react";
import { toast } from "sonner";

/**
 * Create-PR Dialog — used both from the Purchase Requisitions page and from
 * the MRP Shortages "Create PR" button. Accepts pre-filled lines (from
 * shortages) or starts empty.
 *
 * Props:
 *  - open, onOpenChange
 *  - prefillLines: [{component_id, qty, scope}] — optional starting lines
 *  - onCreated(pr): called after successful create
 */
export default function CreatePRDialog({ open, onOpenChange, prefillLines = [], prefillSupplierId = "", onCreated }) {
  const [suppliers, setSuppliers] = useState([]);
  const [components, setComponents] = useState([]);
  const [supplierId, setSupplierId] = useState("");
  const [expectedDate, setExpectedDate] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState([]); // [{component_id, qty, rate, scope}]
  const [pickerOpen, setPickerOpen] = useState(false);
  const [compSearch, setCompSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [autoSelectedSupplier, setAutoSelectedSupplier] = useState(false);

  // load suppliers + components once when opened
  useEffect(() => {
    if (!open) return;
    (async () => {
      try {
        const [s, c] = await Promise.all([
          api.get("/suppliers"),
          api.get("/components"),
        ]);
        setSuppliers(s.data);
        setComponents(c.data.filter((x) => x.category !== "Hardware"));
      } catch (e) {
        toast.error("Failed to load suppliers/components");
      }
    })();
  }, [open]);

  // Apply prefill once each time the dialog opens
  useEffect(() => {
    if (!open) return;
    setSupplierId(prefillSupplierId || "");
    setExpectedDate("");
    setNotes("");
    setLines(prefillLines.map((l) => ({
      component_id: l.component_id,
      qty: l.qty || 0,
      rate: 0,
      scope: l.scope || "GLOBAL",
    })));
    // If caller already passed a default supplier (e.g., Reorder Planning
    // when all selected rows share one), flag it as auto-selected so the
    // user clearly sees it can be overridden.
    setAutoSelectedSupplier(Boolean(prefillSupplierId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Once components are loaded, auto-detect default supplier from the
  // prefilled lines (only if caller did not already pass one explicitly and
  // user has not picked anything yet). When all selected components share the
  // same preferred_supplier_id, we surface it as the default. The dropdown
  // below stays active so the user can always override.
  useEffect(() => {
    if (!open) return;
    if (supplierId) return;
    if (prefillSupplierId) return;
    if (components.length === 0) return;
    if (lines.length === 0) return;
    const map = {};
    components.forEach((c) => { map[c.id] = c; });
    const supIds = new Set(
      lines
        .map((l) => (map[l.component_id]?.preferred_supplier_id || "").trim())
        .filter(Boolean)
    );
    if (supIds.size === 1) {
      setSupplierId([...supIds][0]);
      setAutoSelectedSupplier(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, components, lines, prefillSupplierId]);

  // If the user manually changes the dropdown, drop the auto badge
  const onSupplierChange = (val) => {
    setSupplierId(val);
    setAutoSelectedSupplier(false);
  };

  const compById = useMemo(() => {
    const m = {};
    components.forEach((c) => { m[c.id] = c; });
    return m;
  }, [components]);

  const supplier = suppliers.find((s) => s.id === supplierId);
  const suggestedComps = useMemo(() => {
    if (!supplier) return new Set();
    return new Set(supplier.components_supplied || []);
  }, [supplier]);

  const subtotal = useMemo(
    () => lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.rate) || 0), 0),
    [lines]
  );

  const updateLine = (idx, patch) => {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  };
  const removeLine = (idx) => setLines((prev) => prev.filter((_, i) => i !== idx));
  const addLine = (cid) => {
    if (lines.some((l) => l.component_id === cid)) {
      toast.info("Already added");
      return;
    }
    setLines((prev) => [...prev, { component_id: cid, qty: 0, rate: 0, scope: "GLOBAL" }]);
    setPickerOpen(false);
    setCompSearch("");
  };

  const filteredComps = useMemo(() => {
    const q = compSearch.trim().toLowerCase();
    let pool = components;
    if (supplier && (supplier.components_supplied || []).length > 0) {
      // Suggest supplier's catalog first, but still allow all
      pool = [
        ...components.filter((c) => suggestedComps.has(c.id)),
        ...components.filter((c) => !suggestedComps.has(c.id)),
      ];
    }
    if (!q) return pool.slice(0, 200);
    return pool.filter((c) => `${c.code} ${c.name} ${c.subtype || ""}`.toLowerCase().includes(q)).slice(0, 200);
  }, [components, compSearch, supplier, suggestedComps]);

  const save = async () => {
    if (!supplierId) { toast.error("Select a supplier"); return; }
    const valid = lines.filter((l) => l.component_id && Number(l.qty) > 0);
    if (valid.length === 0) { toast.error("Add at least one line with qty > 0"); return; }
    setSaving(true);
    try {
      const payload = {
        supplier_id: supplierId,
        expected_date: expectedDate || null,
        notes,
        source: prefillLines.length ? "shortages" : "manual",
        lines: valid.map((l) => ({
          component_id: l.component_id,
          qty: Number(l.qty),
          rate: Number(l.rate) || 0,
          scope: l.scope || "GLOBAL",
        })),
      };
      const { data } = await api.post("/purchase-requisitions", payload);
      toast.success(`SPO ${data.pr_number} created`);
      onCreated?.(data);
      onOpenChange(false);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Create failed");
    } finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-none max-w-4xl max-h-[92vh] overflow-y-auto" data-testid="create-pr-dialog">
        <DialogHeader>
          <DialogTitle className="display font-bold tracking-tight">
            New Supplier Purchase Order
            {prefillLines.length > 0 && (
              <span className="mono text-[11px] font-normal text-slate-500 ml-3">({prefillLines.length} line{prefillLines.length === 1 ? "" : "s"} from Shortages)</span>
            )}
          </DialogTitle>
        </DialogHeader>

        <div className="grid grid-cols-3 gap-3">
          <div>
            <div className="flex items-center justify-between">
              <Label className="mono text-[10px] uppercase tracking-widest">
                {autoSelectedSupplier ? "Supplier (default — change to override)" : "Supplier *"}
              </Label>
              {autoSelectedSupplier && (
                <span
                  className="mono text-[9px] uppercase tracking-widest text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5"
                  data-testid="create-pr-supplier-auto-badge"
                >
                  ★ Default
                </span>
              )}
            </div>
            <select
              value={supplierId}
              onChange={(e) => onSupplierChange(e.target.value)}
              className={`mt-1 w-full h-10 border px-2 text-sm bg-white rounded-none ${autoSelectedSupplier ? "border-emerald-400" : "border-slate-300"}`}
              data-testid="create-pr-supplier"
            >
              <option value="">— choose another supplier —</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>{s.code} · {s.name}</option>
              ))}
            </select>
            {supplier && (supplier.lead_time_days || 0) > 0 && (
              <div className="mono text-[10px] text-slate-500 mt-1">Lead time: {supplier.lead_time_days} days</div>
            )}
          </div>
          <div>
            <Label className="mono text-[10px] uppercase tracking-widest">Expected Date</Label>
            <Input type="date" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} className="mt-1 rounded-none" data-testid="create-pr-expected" />
          </div>
          <div className="flex items-end justify-end">
            <div className="text-right">
              <div className="mono text-[10px] uppercase tracking-widest text-slate-500">Subtotal</div>
              <div className="display text-2xl font-black tabular-nums text-slate-900">₹ {subtotal.toLocaleString()}</div>
            </div>
          </div>
        </div>

        {/* Lines table */}
        <div className="border border-slate-200">
          <div className="px-3 py-2 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
            <div className="mono text-[10px] uppercase tracking-widest text-slate-600">Line Items ({lines.length})</div>
            <Button onClick={() => setPickerOpen(true)} size="sm" variant="outline" className="rounded-none h-8" data-testid="create-pr-add-line">
              <Plus className="h-3.5 w-3.5 mr-1" /> Add Component
            </Button>
          </div>
          {lines.length === 0 ? (
            <div className="p-10 text-center mono text-[11px] text-slate-400">No line items yet.</div>
          ) : (
            <table className="w-full text-xs">
              <thead className="bg-white border-b border-slate-200">
                <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                  <th className="px-3 py-2">Component</th>
                  <th className="px-3 py-2">Cat · Sub</th>
                  <th className="px-3 py-2 text-right">Qty</th>
                  <th className="px-3 py-2 text-right">Rate</th>
                  <th className="px-3 py-2 text-right">Amount</th>
                  <th className="px-3 py-2 w-8"></th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => {
                  const c = compById[l.component_id] || {};
                  const amt = (Number(l.qty) || 0) * (Number(l.rate) || 0);
                  return (
                    <tr key={`${l.component_id}-${i}`} className="border-b border-slate-100" data-testid={`create-pr-line-${c.code}`}>
                      <td className="px-3 py-2">
                        <div className="mono font-bold text-slate-900">{c.code || "—"}</div>
                        <div className="text-[11px] text-slate-700">{c.name || ""}</div>
                      </td>
                      <td className="px-3 py-2 mono text-[10px] uppercase tracking-widest text-slate-600">{c.category}{c.subtype ? ` · ${c.subtype}` : ""}</td>
                      <td className="px-3 py-2 text-right">
                        <Input type="number" min="0" step="any" value={l.qty} onChange={(e) => updateLine(i, { qty: e.target.value })} className="rounded-none h-8 text-right mono w-24 ml-auto" data-testid={`create-pr-qty-${c.code}`} />
                      </td>
                      <td className="px-3 py-2 text-right">
                        <Input type="number" min="0" step="any" value={l.rate} onChange={(e) => updateLine(i, { rate: e.target.value })} className="rounded-none h-8 text-right mono w-24 ml-auto" data-testid={`create-pr-rate-${c.code}`} />
                      </td>
                      <td className="px-3 py-2 text-right mono tabular-nums font-bold">₹ {amt.toLocaleString()}</td>
                      <td className="px-3 py-2 text-right">
                        <button onClick={() => removeLine(i)} className="p-1 text-slate-400 hover:text-red-600" data-testid={`create-pr-remove-${c.code}`}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div>
          <Label className="mono text-[10px] uppercase tracking-widest">Notes</Label>
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className="mt-1 rounded-none" />
        </div>

        <DialogFooter>
          <Button onClick={save} disabled={saving} className="rounded-none bg-[#0052CC] hover:bg-[#0043A6] w-full h-11" data-testid="create-pr-save">
            {saving ? "Saving…" : "Create Draft SPO"}
          </Button>
        </DialogFooter>

        {/* Component picker mini-dialog */}
        <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
          <DialogContent className="rounded-none max-w-lg max-h-[80vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="display font-bold tracking-tight">Add Component</DialogTitle>
            </DialogHeader>
            <div className="relative">
              <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <Input autoFocus placeholder="Search components…" value={compSearch} onChange={(e) => setCompSearch(e.target.value)} className="rounded-none pl-8 h-9 text-sm" data-testid="picker-search" />
            </div>
            <div className="max-h-[55vh] overflow-y-auto border border-slate-200">
              {filteredComps.length === 0 ? (
                <div className="p-8 text-center mono text-[11px] text-slate-400">No matches.</div>
              ) : (
                filteredComps.map((c) => {
                  const inCat = supplier && suggestedComps.has(c.id);
                  return (
                    <button
                      key={c.id}
                      onClick={() => addLine(c.id)}
                      className="w-full text-left px-3 py-2 border-b border-slate-100 hover:bg-slate-50 flex items-center gap-3"
                      data-testid={`picker-pick-${c.code}`}
                    >
                      <div className="flex-1 min-w-0">
                        <div className="mono font-bold text-slate-900 text-xs truncate">{c.code}</div>
                        <div className="text-[11px] text-slate-700 truncate">{c.name}</div>
                      </div>
                      <div className="text-right">
                        <div className="mono text-[9px] uppercase tracking-widest text-slate-500">{c.category}{c.subtype ? ` · ${c.subtype}` : ""}</div>
                        {inCat && <div className="mono text-[9px] uppercase tracking-widest text-emerald-700">★ supplier</div>}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  );
}
