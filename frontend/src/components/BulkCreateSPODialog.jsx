import { useEffect, useMemo, useState } from "react";
import api from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Truck, AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { toast } from "sonner";

/**
 * BulkCreateSPODialog — opens from Shortages / Reorder Planning when the user
 * has selected multiple components and clicked "Create SPO". Segregates the
 * selection by each component's `preferred_supplier_id` and presents ONE
 * grouped card per supplier. Components without a default supplier land in
 * an "Unassigned" group where the user must explicitly pick a supplier (or
 * exclude that group from the bulk create).
 *
 * Props:
 *  - open, onOpenChange
 *  - prefillLines: [{
 *      component_id, qty, scope,
 *      // pre-resolved on caller side so we don't fetch /components again:
 *      component_code, component_name, category, subtype,
 *      preferred_supplier_id, preferred_supplier_code, preferred_supplier_name
 *    }]
 *  - onCreated(createdPRs: pr[])
 */
export default function BulkCreateSPODialog({ open, onOpenChange, prefillLines = [], onCreated }) {
  const [suppliers, setSuppliers] = useState([]);
  const [groups, setGroups] = useState([]); // see initGroups
  const [saving, setSaving] = useState(false);

  // load suppliers each time the dialog opens
  useEffect(() => {
    if (!open) return;
    (async () => {
      try {
        const { data } = await api.get("/suppliers");
        setSuppliers(data);
      } catch {
        toast.error("Failed to load suppliers");
      }
    })();
  }, [open]);

  // segregate prefill lines by preferred_supplier_id whenever dialog opens
  useEffect(() => {
    if (!open) return;
    const byKey = new Map(); // key = supplier_id || "__none__"
    prefillLines.forEach((l) => {
      const key = (l.preferred_supplier_id || "").trim() || "__none__";
      if (!byKey.has(key)) {
        byKey.set(key, {
          original_supplier_id: key === "__none__" ? "" : key,
          supplier_id: key === "__none__" ? "" : key,
          supplier_code: l.preferred_supplier_code || "",
          supplier_name: l.preferred_supplier_name || "",
          expected_date: "",
          notes: "",
          include: true,
          lines: [],
        });
      }
      byKey.get(key).lines.push({
        component_id: l.component_id,
        component_code: l.component_code || "",
        component_name: l.component_name || "",
        category: l.category || "",
        subtype: l.subtype || "",
        qty: Number(l.qty) || 0,
        rate: 0,
        scope: l.scope || "GLOBAL",
      });
    });
    // assigned groups first, "__none__" (Unassigned) last
    const arr = [...byKey.entries()]
      .sort(([a], [b]) => (a === "__none__" ? 1 : b === "__none__" ? -1 : 0))
      .map(([k, v]) => ({ ...v, key: k }));
    setGroups(arr);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const totals = useMemo(() => {
    let spoCount = 0;
    let lineCount = 0;
    let pieces = 0;
    let unassigned = 0;
    groups.forEach((g) => {
      if (g.key === "__none__") unassigned += g.lines.length;
      if (!g.include) return;
      if (!g.supplier_id) return; // can't create — needs supplier
      spoCount += 1;
      g.lines.forEach((l) => {
        const q = Number(l.qty) || 0;
        if (q > 0) { lineCount += 1; pieces += q; }
      });
    });
    return { spoCount, lineCount, pieces, unassigned };
  }, [groups]);

  const updateGroup = (idx, patch) => {
    setGroups((prev) => prev.map((g, i) => (i === idx ? { ...g, ...patch } : g)));
  };
  const updateLine = (gIdx, lIdx, patch) => {
    setGroups((prev) => prev.map((g, i) => {
      if (i !== gIdx) return g;
      return { ...g, lines: g.lines.map((l, j) => (j === lIdx ? { ...l, ...patch } : l)) };
    }));
  };

  const save = async () => {
    // sanity
    const ready = groups.filter((g) => g.include && g.supplier_id);
    if (ready.length === 0) {
      toast.error("No SPOs to create — assign a supplier to at least one group.");
      return;
    }
    // each group must have at least one positive-qty line
    for (const g of ready) {
      const ok = g.lines.some((l) => Number(l.qty) > 0);
      if (!ok) {
        toast.error(`Group "${g.supplier_code || "—"}" has no positive-qty lines.`);
        return;
      }
    }
    setSaving(true);
    const created = [];
    const failures = [];
    for (const g of ready) {
      try {
        const payload = {
          supplier_id: g.supplier_id,
          expected_date: g.expected_date || null,
          notes: g.notes || "",
          source: "shortages-bulk",
          lines: g.lines
            .filter((l) => Number(l.qty) > 0)
            .map((l) => ({
              component_id: l.component_id,
              qty: Number(l.qty),
              rate: Number(l.rate) || 0,
              scope: l.scope || "GLOBAL",
            })),
        };
        const { data } = await api.post("/purchase-requisitions", payload);
        created.push(data);
      } catch (e) {
        failures.push({ supplier: g.supplier_code || g.supplier_id, msg: e.response?.data?.detail || "error" });
      }
    }
    setSaving(false);
    if (created.length) toast.success(`Created ${created.length} SPO${created.length === 1 ? "" : "s"}`);
    if (failures.length) {
      failures.forEach((f) => toast.error(`SPO for ${f.supplier} failed: ${f.msg}`));
    } else {
      onCreated?.(created);
      onOpenChange(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-none max-w-5xl max-h-[92vh] overflow-y-auto" data-testid="bulk-create-spo-dialog">
        <DialogHeader>
          <DialogTitle className="display font-bold tracking-tight">
            Bulk Create Supplier Purchase Orders
            <span className="mono text-[11px] font-normal text-slate-500 ml-3">
              ({prefillLines.length} line{prefillLines.length === 1 ? "" : "s"} → {groups.filter((g) => g.key !== "__none__").length} supplier{groups.filter((g) => g.key !== "__none__").length === 1 ? "" : "s"}
              {totals.unassigned ? ` · ${totals.unassigned} unassigned` : ""})
            </span>
          </DialogTitle>
        </DialogHeader>

        {/* Summary strip */}
        <div className="border border-slate-200 px-4 py-3 bg-slate-50 grid grid-cols-3 gap-4 text-center">
          <div>
            <div className="mono text-[10px] uppercase tracking-widest text-slate-500">SPOs to create</div>
            <div className="display text-2xl font-black tabular-nums text-[#0052CC]">{totals.spoCount}</div>
          </div>
          <div>
            <div className="mono text-[10px] uppercase tracking-widest text-slate-500">Total Lines</div>
            <div className="display text-2xl font-black tabular-nums text-slate-900">{totals.lineCount}</div>
          </div>
          <div>
            <div className="mono text-[10px] uppercase tracking-widest text-slate-500">Total Pieces</div>
            <div className="display text-2xl font-black tabular-nums text-slate-900">{Math.round(totals.pieces).toLocaleString()}</div>
          </div>
        </div>

        {/* Groups */}
        <div className="space-y-4">
          {groups.map((g, gIdx) => {
            const isUnassigned = g.key === "__none__";
            const groupSubtotal = g.lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.rate) || 0), 0);
            return (
              <div
                key={g.key}
                data-testid={`bulk-spo-group-${isUnassigned ? "unassigned" : (g.original_supplier_id || g.supplier_id)}`}
                className={`border ${isUnassigned ? "border-amber-300" : "border-slate-200"}`}
              >
                {/* Group header */}
                <div className={`px-4 py-3 flex items-center justify-between gap-3 flex-wrap ${isUnassigned ? "bg-amber-50" : "bg-slate-50"} border-b border-slate-200`}>
                  <div className="flex items-center gap-3 flex-1 min-w-0">
                    <input
                      type="checkbox"
                      checked={g.include}
                      onChange={(e) => updateGroup(gIdx, { include: e.target.checked })}
                      className="rounded-none"
                      data-testid={`bulk-spo-include-${gIdx}`}
                    />
                    {isUnassigned ? (
                      <AlertCircle className="h-5 w-5 text-amber-700 flex-shrink-0" />
                    ) : (
                      <Truck className="h-5 w-5 text-[#0052CC] flex-shrink-0" />
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="mono text-[10px] uppercase tracking-widest text-slate-500">
                        {isUnassigned ? "Unassigned · pick a supplier below" : "Default Supplier"}
                      </div>
                      <div className="display font-bold text-slate-900 truncate">
                        {isUnassigned
                          ? `${g.lines.length} component${g.lines.length === 1 ? "" : "s"} have no default supplier`
                          : `${g.supplier_code} · ${g.supplier_name}`}
                      </div>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="mono text-[10px] uppercase tracking-widest text-slate-500">Group Subtotal</div>
                    <div className="display text-lg font-bold tabular-nums text-slate-900">₹ {groupSubtotal.toLocaleString()}</div>
                  </div>
                </div>

                {/* Group body */}
                <div className="px-4 py-3 grid grid-cols-3 gap-3">
                  <div className="col-span-2">
                    <Label className="mono text-[10px] uppercase tracking-widest">
                      {isUnassigned ? "Pick supplier *" : "Supplier (default — change to override)"}
                    </Label>
                    <select
                      value={g.supplier_id}
                      onChange={(e) => updateGroup(gIdx, { supplier_id: e.target.value })}
                      className={`mt-1 w-full h-10 border px-2 text-sm bg-white rounded-none ${
                        !g.supplier_id ? "border-amber-400" : (g.supplier_id === g.original_supplier_id ? "border-emerald-400" : "border-slate-300")
                      }`}
                      data-testid={`bulk-spo-supplier-${gIdx}`}
                    >
                      <option value="">— choose supplier —</option>
                      {suppliers.map((s) => (
                        <option key={s.id} value={s.id}>{`${s.code} · ${s.name}`}</option>
                      ))}
                    </select>
                    {!isUnassigned && g.supplier_id === g.original_supplier_id && (
                      <span className="inline-block mt-1 mono text-[9px] uppercase tracking-widest text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5">
                        ★ Default applied
                      </span>
                    )}
                  </div>
                  <div>
                    <Label className="mono text-[10px] uppercase tracking-widest">Expected Date</Label>
                    <Input
                      type="date"
                      value={g.expected_date}
                      onChange={(e) => updateGroup(gIdx, { expected_date: e.target.value })}
                      className="mt-1 rounded-none"
                      data-testid={`bulk-spo-expected-${gIdx}`}
                    />
                  </div>
                </div>

                {/* Lines table */}
                <div className="border-t border-slate-200 overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-white border-b border-slate-200">
                      <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                        <th className="px-3 py-2">Component</th>
                        <th className="px-3 py-2">Cat · Sub</th>
                        <th className="px-3 py-2 text-right">Qty</th>
                        <th className="px-3 py-2 text-right">Rate</th>
                        <th className="px-3 py-2 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {g.lines.map((l, lIdx) => {
                        const amt = (Number(l.qty) || 0) * (Number(l.rate) || 0);
                        return (
                          <tr key={`${l.component_id}-${lIdx}`} className="border-b border-slate-100" data-testid={`bulk-spo-line-${gIdx}-${l.component_code}`}>
                            <td className="px-3 py-2">
                              <div className="mono font-bold text-slate-900">{l.component_code || "—"}</div>
                              <div className="text-[11px] text-slate-700">{l.component_name}</div>
                            </td>
                            <td className="px-3 py-2 mono text-[10px] uppercase tracking-widest text-slate-600">
                              {l.category}{l.subtype ? ` · ${l.subtype}` : ""}
                            </td>
                            <td className="px-3 py-2 text-right">
                              <Input
                                type="number"
                                min="0"
                                step="any"
                                value={l.qty}
                                onChange={(e) => updateLine(gIdx, lIdx, { qty: e.target.value })}
                                className="rounded-none h-8 text-right mono w-24 ml-auto"
                                data-testid={`bulk-spo-qty-${gIdx}-${l.component_code}`}
                              />
                            </td>
                            <td className="px-3 py-2 text-right">
                              <Input
                                type="number"
                                min="0"
                                step="any"
                                value={l.rate}
                                onChange={(e) => updateLine(gIdx, lIdx, { rate: e.target.value })}
                                className="rounded-none h-8 text-right mono w-24 ml-auto"
                                data-testid={`bulk-spo-rate-${gIdx}-${l.component_code}`}
                              />
                            </td>
                            <td className="px-3 py-2 text-right mono tabular-nums font-bold">₹ {amt.toLocaleString()}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Group notes */}
                <div className="px-4 py-3 border-t border-slate-200">
                  <Label className="mono text-[10px] uppercase tracking-widest">Notes</Label>
                  <Textarea
                    value={g.notes}
                    onChange={(e) => updateGroup(gIdx, { notes: e.target.value })}
                    rows={1}
                    className="mt-1 rounded-none"
                    data-testid={`bulk-spo-notes-${gIdx}`}
                  />
                </div>
              </div>
            );
          })}
        </div>

        <DialogFooter className="flex items-center justify-between gap-3">
          {totals.unassigned > 0 && (
            <div className="mono text-[10px] uppercase tracking-widest text-amber-700 flex items-center gap-1">
              <AlertCircle className="h-3.5 w-3.5" />
              {totals.unassigned} component{totals.unassigned === 1 ? " has" : "s have"} no default supplier — pick one or uncheck the group to skip.
            </div>
          )}
          <Button
            onClick={save}
            disabled={saving || totals.spoCount === 0}
            className="rounded-none bg-[#0052CC] hover:bg-[#0043A6] h-11 ml-auto px-6"
            data-testid="bulk-spo-create-all"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <CheckCircle2 className="h-4 w-4 mr-2" />}
            {saving ? "Creating SPOs…" : `Create ${totals.spoCount} SPO${totals.spoCount === 1 ? "" : "s"}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
