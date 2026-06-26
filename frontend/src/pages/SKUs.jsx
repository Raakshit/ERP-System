import { useEffect, useState } from "react";
import api from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter,
} from "@/components/ui/dialog";
import { Plus, Trash2, Pencil, X } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";

const empty = { code: "", name: "", collection: "", size: "", finish: "", bom: [] };

export default function SKUs() {
  const { user } = useAuth();
  const canEdit = ["admin", "supervisor"].includes(user?.role);
  const [skus, setSkus] = useState([]);
  const [components, setComponents] = useState([]);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(empty);

  const load = async () => {
    const [s, c] = await Promise.all([api.get("/skus"), api.get("/components")]);
    setSkus(s.data);
    setComponents(c.data);
  };
  useEffect(() => { load(); }, []);

  const startCreate = () => {
    setEditing(null);
    setForm(empty);
    setOpen(true);
  };
  const startEdit = (s) => {
    setEditing(s);
    setForm({
      code: s.code, name: s.name, collection: s.collection, size: s.size, finish: s.finish,
      bom: s.bom.map((b) => ({ ...b })),
    });
    setOpen(true);
  };

  const addBom = () => setForm((f) => ({ ...f, bom: [...f.bom, { component_id: "", component_code: "", component_name: "", qty_per_sku: 1 }] }));
  const removeBom = (i) => setForm((f) => ({ ...f, bom: f.bom.filter((_, idx) => idx !== i) }));
  const setBomComponent = (i, componentId) => {
    const comp = components.find((c) => c.id === componentId);
    if (!comp) return;
    setForm((f) => ({
      ...f,
      bom: f.bom.map((b, idx) => idx === i ? { ...b, component_id: comp.id, component_code: comp.code, component_name: comp.name } : b),
    }));
  };
  const setBomQty = (i, qty) => setForm((f) => ({
    ...f, bom: f.bom.map((b, idx) => idx === i ? { ...b, qty_per_sku: parseFloat(qty) || 0 } : b),
  }));

  const save = async () => {
    try {
      if (!form.code || !form.name) {
        toast.error("Code and name required");
        return;
      }
      const validBom = form.bom.filter((b) => b.component_id && b.qty_per_sku > 0);
      if (editing) {
        await api.put(`/skus/${editing.id}`, { ...form, bom: validBom });
        toast.success("SKU updated");
      } else {
        await api.post("/skus", { ...form, bom: validBom });
        toast.success("SKU created");
      }
      setOpen(false);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Save failed");
    }
  };

  const remove = async (id) => {
    if (!confirm("Delete this SKU?")) return;
    await api.delete(`/skus/${id}`);
    load();
  };

  return (
    <div data-testid="skus-page">
      <div className="px-6 lg:px-10 py-8 border-b border-slate-200 bg-white flex items-center justify-between">
        <div>
          <div className="mono text-[10px] uppercase tracking-[0.3em] text-slate-500">── Master Data</div>
          <h1 className="display text-3xl lg:text-4xl font-black tracking-tighter text-slate-900 mt-2">SKU Master & BOM</h1>
        </div>
        {canEdit && (
          <Button onClick={startCreate} data-testid="add-sku-btn" className="rounded-none bg-[#0052CC] hover:bg-[#0043A6]">
            <Plus className="h-4 w-4 mr-2" /> New SKU
          </Button>
        )}
      </div>

      <div className="p-6 lg:p-10">
        <Card className="rounded-none border-slate-200 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                <th className="px-4 py-3">Code</th>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Collection</th>
                <th className="px-4 py-3">Size</th>
                <th className="px-4 py-3">Finish</th>
                <th className="px-4 py-3 text-right">Components</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {skus.map((s, i) => (
                <tr key={s.id} className={`border-b border-slate-100 hover:bg-slate-50 ${i % 2 ? "bg-slate-50/30" : ""}`}>
                  <td className="px-4 py-3 mono font-bold text-slate-900">{s.code}</td>
                  <td className="px-4 py-3 text-slate-800">{s.name}</td>
                  <td className="px-4 py-3 mono text-xs">{s.collection || "—"}</td>
                  <td className="px-4 py-3 mono text-xs">{s.size || "—"}</td>
                  <td className="px-4 py-3 mono text-xs">{s.finish || "—"}</td>
                  <td className="px-4 py-3 text-right mono tabular-nums font-bold">{s.bom.length}</td>
                  <td className="px-4 py-3 text-right">
                    {canEdit && (
                      <div className="flex justify-end gap-1">
                        <button data-testid={`sku-edit-${s.code}`} onClick={() => startEdit(s)} className="p-1.5 text-slate-500 hover:text-[#0052CC]">
                          <Pencil className="h-4 w-4" />
                        </button>
                        {user?.role === "admin" && (
                          <button data-testid={`sku-delete-${s.code}`} onClick={() => remove(s.id)} className="p-1.5 text-slate-500 hover:text-red-600">
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="rounded-none max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="display font-bold tracking-tight">
              {editing ? "Edit SKU" : "New SKU"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="mono text-[10px] uppercase tracking-widest">Code *</Label>
                <Input data-testid="sku-form-code" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} className="mt-1 rounded-none" />
              </div>
              <div>
                <Label className="mono text-[10px] uppercase tracking-widest">Name *</Label>
                <Input data-testid="sku-form-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="mt-1 rounded-none" />
              </div>
              <div>
                <Label className="mono text-[10px] uppercase tracking-widest">Collection</Label>
                <Input value={form.collection} onChange={(e) => setForm({ ...form, collection: e.target.value })} className="mt-1 rounded-none" />
              </div>
              <div>
                <Label className="mono text-[10px] uppercase tracking-widest">Size</Label>
                <Input value={form.size} onChange={(e) => setForm({ ...form, size: e.target.value })} className="mt-1 rounded-none" />
              </div>
              <div className="col-span-2">
                <Label className="mono text-[10px] uppercase tracking-widest">Finish</Label>
                <Input value={form.finish} onChange={(e) => setForm({ ...form, finish: e.target.value })} className="mt-1 rounded-none" />
              </div>
            </div>

            <div className="border-t border-slate-200 pt-4">
              <div className="flex items-center justify-between mb-2">
                <Label className="mono text-[10px] uppercase tracking-widest">BOM — Components & Qty/SKU</Label>
                <Button data-testid="sku-add-bom" type="button" size="sm" onClick={addBom} variant="outline" className="rounded-none">
                  <Plus className="h-3 w-3 mr-1" /> Add
                </Button>
              </div>
              <div className="space-y-2">
                {form.bom.length === 0 && (
                  <div className="text-xs text-slate-500 mono py-3">No components yet. Add at least one to enable AI recognition.</div>
                )}
                {form.bom.map((b, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <select
                      data-testid={`bom-component-${i}`}
                      value={b.component_id}
                      onChange={(e) => setBomComponent(i, e.target.value)}
                      className="flex-1 h-10 border border-slate-300 rounded-none bg-white px-2 text-sm font-mono"
                    >
                      <option value="">Select component…</option>
                      {components.map((c) => (
                        <option key={c.id} value={c.id}>{c.code} · {c.name}</option>
                      ))}
                    </select>
                    <Input
                      data-testid={`bom-qty-${i}`}
                      type="number"
                      step="0.01"
                      value={b.qty_per_sku}
                      onChange={(e) => setBomQty(i, e.target.value)}
                      className="w-24 rounded-none"
                    />
                    <button type="button" onClick={() => removeBom(i)} className="p-2 text-slate-400 hover:text-red-600">
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button onClick={save} data-testid="sku-form-save" className="rounded-none bg-[#0052CC] hover:bg-[#0043A6] w-full h-11">
              {editing ? "Save Changes" : "Create SKU"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
