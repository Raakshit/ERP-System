import { useEffect, useMemo, useState } from "react";
import api from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Plus, Trash2, Pencil, Truck, Search, X } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";

const empty = {
  code: "", name: "", contact_person: "", email: "", phone: "",
  address: "", gst_number: "", lead_time_days: 0, payment_terms: "",
  components_supplied: [], notes: "",
};

export default function Suppliers() {
  const { user } = useAuth();
  const canEdit = ["admin", "supervisor"].includes(user?.role);
  const [suppliers, setSuppliers] = useState([]);
  const [components, setComponents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(empty);
  const [search, setSearch] = useState("");
  const [compSearch, setCompSearch] = useState("");
  const [catFilter, setCatFilter] = useState("All"); // All | Assembly | Fasteners | Packaging
  const [subFilter, setSubFilter] = useState("All"); // All | <subtype> | (no subtype)

  const load = async () => {
    setLoading(true);
    try {
      const [s, c] = await Promise.all([
        api.get("/suppliers"),
        api.get("/components"),
      ]);
      setSuppliers(s.data);
      setComponents(c.data.filter((x) => x.category !== "Hardware"));
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const compById = useMemo(() => {
    const m = {};
    components.forEach((c) => { m[c.id] = c; });
    return m;
  }, [components]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return suppliers;
    return suppliers.filter((s) =>
      `${s.code} ${s.name} ${s.contact_person} ${s.email} ${s.phone}`.toLowerCase().includes(q)
    );
  }, [suppliers, search]);

  const startCreate = () => { setEditing(null); setForm(empty); setCatFilter("All"); setSubFilter("All"); setCompSearch(""); setOpen(true); };
  const startEdit = (s) => {
    setEditing(s);
    setForm({
      code: s.code, name: s.name,
      contact_person: s.contact_person || "", email: s.email || "",
      phone: s.phone || "", address: s.address || "",
      gst_number: s.gst_number || "",
      lead_time_days: s.lead_time_days || 0,
      payment_terms: s.payment_terms || "",
      components_supplied: s.components_supplied || [],
      notes: s.notes || "",
    });
    setCatFilter("All"); setSubFilter("All"); setCompSearch("");
    setOpen(true);
  };

  const save = async () => {
    try {
      if (!form.code || !form.name) { toast.error("Code and name required"); return; }
      const payload = { ...form, lead_time_days: Number(form.lead_time_days) || 0 };
      if (editing) {
        await api.put(`/suppliers/${editing.id}`, payload);
        toast.success("Supplier updated");
      } else {
        await api.post("/suppliers", payload);
        toast.success("Supplier created");
      }
      setOpen(false);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Save failed");
    }
  };

  const remove = async (id) => {
    if (!confirm("Delete this supplier?")) return;
    try {
      await api.delete(`/suppliers/${id}`);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Delete failed");
    }
  };

  const toggleComp = (cid) => {
    setForm((f) => ({
      ...f,
      components_supplied: f.components_supplied.includes(cid)
        ? f.components_supplied.filter((x) => x !== cid)
        : [...f.components_supplied, cid],
    }));
  };

  const filteredCompList = useMemo(() => {
    const q = compSearch.trim().toLowerCase();
    return components.filter((c) => {
      if (catFilter !== "All" && (c.category || "") !== catFilter) return false;
      if (subFilter !== "All") {
        const s = (c.subtype || "").trim();
        if (subFilter === "(no subtype)") { if (s !== "") return false; }
        else if (s !== subFilter) return false;
      }
      if (q && !`${c.code} ${c.name} ${c.subtype || ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [components, compSearch, catFilter, subFilter]);

  // Subtype chips only when a specific category is selected
  const subtypeOptions = useMemo(() => {
    if (catFilter === "All") return [];
    const inCat = components.filter((c) => (c.category || "") === catFilter);
    const present = [...new Set(inCat.map((c) => (c.subtype || "").trim()))];
    const named = present.filter(Boolean).sort();
    const hasBlank = present.includes("");
    return ["All", ...named, ...(hasBlank ? ["(no subtype)"] : [])];
  }, [components, catFilter]);

  // Reset subtype filter when category changes
  useEffect(() => { setSubFilter("All"); }, [catFilter]);

  // Per-category counts (for the chip badges)
  const catCounts = useMemo(() => {
    const m = { All: components.length };
    components.forEach((c) => {
      const k = c.category || "";
      m[k] = (m[k] || 0) + 1;
    });
    return m;
  }, [components]);

  return (
    <div data-testid="suppliers-page">
      <div className="px-6 lg:px-10 py-8 border-b border-slate-200 bg-white flex items-center justify-between flex-wrap gap-4">
        <div>
          <div className="mono text-[10px] uppercase tracking-[0.3em] text-slate-500">── MRP · Planning</div>
          <h1 className="display text-3xl lg:text-4xl font-black tracking-tighter text-slate-900 mt-2">Supplier Master</h1>
          <p className="text-sm text-slate-600 mt-1">Vendors who supply Assembly · Fasteners · Packaging components. Drives Purchase Requisitions.</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="relative w-72">
            <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <Input data-testid="suppliers-search" placeholder="Search suppliers…" value={search} onChange={(e) => setSearch(e.target.value)} className="rounded-none pl-8 h-9 text-sm" />
          </div>
          {canEdit && (
            <Button onClick={startCreate} data-testid="add-supplier-btn" className="rounded-none bg-[#0052CC] hover:bg-[#0043A6]">
              <Plus className="h-4 w-4 mr-2" /> New Supplier
            </Button>
          )}
        </div>
      </div>

      <div className="p-6 lg:p-10">
        {loading ? (
          <div className="text-slate-500 mono text-xs uppercase tracking-widest">Loading…</div>
        ) : filtered.length === 0 ? (
          <Card className="rounded-none border-slate-200 p-10 text-center">
            <Truck className="h-10 w-10 text-slate-400 mx-auto" />
            <div className="display text-lg font-bold mt-3 text-slate-900">No suppliers yet</div>
            <div className="text-sm text-slate-500 mt-1">Add your first vendor to start creating Purchase Requisitions.</div>
          </Card>
        ) : (
          <Card className="rounded-none border-slate-200 overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                  <th className="px-4 py-3">Code</th>
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Contact</th>
                  <th className="px-4 py-3">Phone</th>
                  <th className="px-4 py-3 text-right">Lead Time</th>
                  <th className="px-4 py-3">Payment Terms</th>
                  <th className="px-4 py-3 text-right">Components</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((s, i) => (
                  <tr key={s.id} data-testid={`supplier-row-${s.code}`} className={`border-b border-slate-100 hover:bg-slate-50 ${i % 2 ? "bg-slate-50/30" : ""}`}>
                    <td className="px-4 py-3 mono font-bold text-slate-900">{s.code}</td>
                    <td className="px-4 py-3 font-semibold text-slate-800">{s.name}</td>
                    <td className="px-4 py-3 text-slate-700">{s.contact_person || "—"}</td>
                    <td className="px-4 py-3 mono text-xs text-slate-600">{s.phone || "—"}</td>
                    <td className="px-4 py-3 text-right mono tabular-nums text-slate-700">{s.lead_time_days ? `${s.lead_time_days} d` : "—"}</td>
                    <td className="px-4 py-3 mono text-xs text-slate-600">{s.payment_terms || "—"}</td>
                    <td className="px-4 py-3 text-right mono tabular-nums text-slate-700">{(s.components_supplied || []).length}</td>
                    <td className="px-4 py-3 text-right">
                      {canEdit && (
                        <div className="flex justify-end gap-1">
                          <button data-testid={`supplier-edit-${s.code}`} onClick={() => startEdit(s)} className="p-1.5 text-slate-500 hover:text-[#0052CC]">
                            <Pencil className="h-4 w-4" />
                          </button>
                          {user?.role === "admin" && (
                            <button data-testid={`supplier-delete-${s.code}`} onClick={() => remove(s.id)} className="p-1.5 text-slate-500 hover:text-red-600">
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
        )}
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="rounded-none max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="display font-bold tracking-tight">
              {editing ? "Edit Supplier" : "New Supplier"}
            </DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Code *</Label>
              <Input data-testid="supplier-form-code" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} className="mt-1 rounded-none uppercase mono" placeholder="SUP-001" />
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Name *</Label>
              <Input data-testid="supplier-form-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="mt-1 rounded-none" placeholder="Acme Fasteners Pvt Ltd" />
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Contact Person</Label>
              <Input value={form.contact_person} onChange={(e) => setForm({ ...form, contact_person: e.target.value })} className="mt-1 rounded-none" />
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Phone</Label>
              <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="mt-1 rounded-none" />
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Email</Label>
              <Input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="mt-1 rounded-none" />
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">GST Number</Label>
              <Input value={form.gst_number} onChange={(e) => setForm({ ...form, gst_number: e.target.value })} className="mt-1 rounded-none mono" />
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Lead Time (days)</Label>
              <Input type="number" min="0" value={form.lead_time_days} onChange={(e) => setForm({ ...form, lead_time_days: e.target.value })} className="mt-1 rounded-none mono" />
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Payment Terms</Label>
              <Input value={form.payment_terms} onChange={(e) => setForm({ ...form, payment_terms: e.target.value })} className="mt-1 rounded-none" placeholder="Net 30, 50% adv…" />
            </div>
            <div className="col-span-2">
              <Label className="mono text-[10px] uppercase tracking-widest">Address</Label>
              <Textarea value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="mt-1 rounded-none" rows={2} />
            </div>
            <div className="col-span-2">
              <Label className="mono text-[10px] uppercase tracking-widest">Notes</Label>
              <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="mt-1 rounded-none" rows={2} />
            </div>

            {/* Components supplied multiselect */}
            <div className="col-span-2">
              <Label className="mono text-[10px] uppercase tracking-widest">
                Components Supplied <span className="text-slate-400 normal-case tracking-normal">· {form.components_supplied.length} selected</span>
              </Label>
              <div className="border border-slate-200 mt-1">
                <div className="px-2.5 py-2 border-b border-slate-200 bg-slate-50">
                  <div className="relative">
                    <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <Input placeholder="Search components…" value={compSearch} onChange={(e) => setCompSearch(e.target.value)} className="rounded-none pl-8 h-8 text-xs" data-testid="supplier-comp-search" />
                  </div>
                  {/* Category filter chips */}
                  <div className="flex flex-wrap items-center gap-1.5 mt-2" data-testid="supplier-cat-filter-row">
                    {["All", "Assembly", "Fasteners", "Packaging", "Tools & Consumables"].map((cat) => {
                      const count = catCounts[cat] || 0;
                      const active = catFilter === cat;
                      return (
                        <button
                          key={cat}
                          type="button"
                          data-testid={`supplier-cat-filter-${cat.toLowerCase()}`}
                          onClick={() => setCatFilter(cat)}
                          className={`mono text-[10px] uppercase tracking-widest px-2 py-1 border transition-colors ${
                            active
                              ? "bg-[#0052CC] border-[#0052CC] text-white"
                              : "bg-white border-slate-300 text-slate-700 hover:bg-slate-50"
                          }`}
                        >
                          {cat} <span className="ml-1 tabular-nums opacity-75">{count}</span>
                        </button>
                      );
                    })}
                  </div>
                  {/* Subtype filter chips — appear when a specific category is selected */}
                  {catFilter !== "All" && subtypeOptions.length > 1 && (
                    <div className="flex flex-wrap items-center gap-1.5 mt-2 pl-2 border-l-2 border-l-[#0052CC]" data-testid="supplier-sub-filter-row">
                      {subtypeOptions.map((sub) => {
                        const count = sub === "All"
                          ? components.filter((c) => (c.category || "") === catFilter).length
                          : sub === "(no subtype)"
                            ? components.filter((c) => (c.category || "") === catFilter && !c.subtype).length
                            : components.filter((c) => (c.category || "") === catFilter && (c.subtype || "") === sub).length;
                        const active = subFilter === sub;
                        return (
                          <button
                            key={sub}
                            type="button"
                            data-testid={`supplier-sub-filter-${sub.replace(/\s+/g, "-").toLowerCase().replace(/[()]/g, "")}`}
                            onClick={() => setSubFilter(sub)}
                            className={`mono text-[10px] uppercase tracking-widest px-2 py-1 border transition-colors ${
                              active
                                ? "bg-slate-900 border-slate-900 text-white"
                                : "bg-white border-slate-300 text-slate-600 hover:bg-slate-50"
                            } ${sub === "(no subtype)" && !active ? "italic text-slate-500" : ""}`}
                          >
                            {sub} <span className="ml-1 tabular-nums opacity-75">{count}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
                {form.components_supplied.length > 0 && (
                  <div className="px-2.5 py-2 border-b border-slate-200 bg-blue-50/40 flex flex-wrap gap-1">
                    {form.components_supplied.map((cid) => {
                      const c = compById[cid];
                      if (!c) return null;
                      return (
                        <span key={cid} className="inline-flex items-center gap-1 px-2 py-0.5 bg-blue-600 text-white mono text-[10px] uppercase tracking-widest">
                          {c.code}
                          <button onClick={() => toggleComp(cid)} className="hover:text-red-200"><X className="h-3 w-3" /></button>
                        </span>
                      );
                    })}
                  </div>
                )}
                <div className="max-h-56 overflow-y-auto">
                  {filteredCompList.length === 0 ? (
                    <div className="px-3 py-6 text-center mono text-[11px] text-slate-400">No components match.</div>
                  ) : (
                    filteredCompList.map((c) => {
                      const sel = form.components_supplied.includes(c.id);
                      return (
                        <button
                          type="button"
                          key={c.id}
                          onClick={() => toggleComp(c.id)}
                          className={`w-full text-left px-3 py-1.5 border-b border-slate-100 hover:bg-slate-50 flex items-center gap-3 ${sel ? "bg-blue-50/50" : ""}`}
                          data-testid={`supplier-comp-${c.code}`}
                        >
                          <input type="checkbox" checked={sel} readOnly className="rounded-none" />
                          <div className="flex-1 min-w-0">
                            <div className="mono text-xs font-bold text-slate-900 truncate">{c.code}</div>
                            <div className="text-[11px] text-slate-700 truncate">{c.name}</div>
                          </div>
                          <span className="mono text-[9px] uppercase tracking-widest text-slate-500">{c.category}{c.subtype ? ` · ${c.subtype}` : ""}</span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button data-testid="supplier-form-save" onClick={save} className="rounded-none bg-[#0052CC] hover:bg-[#0043A6] w-full h-11">
              {editing ? "Save Changes" : "Create Supplier"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
