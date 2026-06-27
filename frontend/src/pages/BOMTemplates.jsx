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
import { Plus, Trash2, Pencil, X, Search, Wand2, Layers, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";

const CATEGORIES = ["Hardware", "Assembly", "Fasteners", "Packaging"];

const emptyForm = {
  name: "",
  description: "",
  category: "Fasteners",
  items: [],
};

export default function BOMTemplates() {
  const { user } = useAuth();
  const canEdit = ["admin", "supervisor"].includes(user?.role);
  const canDelete = user?.role === "admin";

  const [templates, setTemplates] = useState([]);
  const [components, setComponents] = useState([]);
  const [skus, setSkus] = useState([]);
  const [clients, setClients] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [loading, setLoading] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [applyOpen, setApplyOpen] = useState(false);
  const [search, setSearch] = useState("");

  const load = async () => {
    setLoading(true);
    try {
      const [t, c, s, cl] = await Promise.all([
        api.get("/bom-templates"),
        api.get("/components"),
        api.get("/skus"),
        api.get("/clients"),
      ]);
      setTemplates(t.data);
      setComponents(c.data);
      setSkus(s.data);
      setClients(cl.data);
      if (!selectedId && t.data.length) setSelectedId(t.data[0].id);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  const selected = templates.find((t) => t.id === selectedId) || null;

  const startCreate = () => {
    setEditing(null);
    setForm({ ...emptyForm });
    setFormOpen(true);
  };
  const startEdit = (t) => {
    setEditing(t);
    setForm({
      name: t.name,
      description: t.description || "",
      category: t.category,
      items: (t.items || []).map((it) => ({ ...it })),
    });
    setFormOpen(true);
  };

  const filteredTemplates = templates.filter((t) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return [t.name, t.description, t.category].some((v) => (v || "").toLowerCase().includes(q));
  });

  const optionsForCategory = useMemo(
    () => components.filter((c) => c.category === form.category),
    [components, form.category]
  );

  const addItem = () =>
    setForm((f) => ({
      ...f,
      items: [...f.items, { component_id: "", component_code: "", component_name: "", qty_per_sku: 1 }],
    }));
  const removeItem = (i) => setForm((f) => ({ ...f, items: f.items.filter((_, idx) => idx !== i) }));
  const setItemComponent = (i, componentId) => {
    const c = components.find((x) => x.id === componentId);
    if (!c) return;
    setForm((f) => ({
      ...f,
      items: f.items.map((it, idx) =>
        idx === i ? { ...it, component_id: c.id, component_code: c.code, component_name: c.name } : it
      ),
    }));
  };
  const setItemQty = (i, qty) =>
    setForm((f) => ({
      ...f,
      items: f.items.map((it, idx) => (idx === i ? { ...it, qty_per_sku: parseFloat(qty) || 0 } : it)),
    }));

  const save = async () => {
    if (!form.name.trim()) {
      toast.error("Template name is required");
      return;
    }
    if (!form.category) {
      toast.error("Category is required");
      return;
    }
    const validItems = form.items.filter((i) => i.component_id && i.qty_per_sku > 0);
    if (validItems.length === 0) {
      toast.error("Add at least one valid component line");
      return;
    }
    const payload = {
      name: form.name.trim(),
      description: form.description.trim(),
      category: form.category,
      items: validItems,
    };
    try {
      if (editing) {
        const { data } = await api.put(`/bom-templates/${editing.id}`, payload);
        toast.success("Template updated");
        setSelectedId(data.id);
      } else {
        const { data } = await api.post("/bom-templates", payload);
        toast.success("Template created");
        setSelectedId(data.id);
      }
      setFormOpen(false);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Save failed");
    }
  };

  const remove = async (t) => {
    if (!confirm(`Delete template "${t.name}"? SKUs that already received its items will keep them — only the template definition is removed.`)) return;
    try {
      await api.delete(`/bom-templates/${t.id}`);
      toast.success("Template deleted");
      if (selectedId === t.id) setSelectedId(null);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Delete failed");
    }
  };

  return (
    <div className="flex gap-6 h-[calc(100vh-9rem)]" data-testid="bom-templates-page">
      {/* LEFT — Template list */}
      <Card className="rounded-none border-slate-200 w-80 flex flex-col" data-testid="bom-tpl-list">
        <div className="p-4 border-b border-slate-200">
          <div className="flex items-center justify-between mb-3">
            <div>
              <div className="display font-bold tracking-tight text-lg">BOM Templates</div>
              <div className="text-[10px] mono uppercase tracking-widest text-slate-500 mt-0.5">
                {templates.length} template{templates.length === 1 ? "" : "s"}
              </div>
            </div>
            {canEdit && (
              <Button
                data-testid="bom-tpl-new"
                onClick={startCreate}
                size="sm"
                className="rounded-none bg-[#0052CC] hover:bg-[#0043A6] h-9 px-3"
              >
                <Plus className="h-3.5 w-3.5 mr-1" /> New
              </Button>
            )}
          </div>
          <div className="relative">
            <Search className="h-3.5 w-3.5 absolute left-2.5 top-2.5 text-slate-400" />
            <Input
              data-testid="bom-tpl-search"
              placeholder="Search templates…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="rounded-none pl-8 h-9 text-sm"
            />
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">
          {loading ? (
            <div className="p-6 text-center text-sm text-slate-400 mono">Loading…</div>
          ) : filteredTemplates.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-400 mono">
              {templates.length === 0 ? "No templates yet" : "No matches"}
            </div>
          ) : (
            filteredTemplates.map((t) => {
              const active = t.id === selectedId;
              return (
                <button
                  key={t.id}
                  data-testid={`bom-tpl-item-${t.id}`}
                  onClick={() => setSelectedId(t.id)}
                  className={`w-full text-left border-b border-slate-100 px-4 py-3 transition-colors hover:bg-slate-50 ${
                    active ? "bg-blue-50 border-l-4 border-l-[#0052CC]" : "border-l-4 border-l-transparent"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-bold text-sm text-slate-900 truncate">{t.name}</div>
                    <CategoryBadge cat={t.category} />
                  </div>
                  <div className="mono text-[10px] uppercase tracking-widest text-slate-500 mt-1">
                    {(t.items || []).length} line{(t.items || []).length === 1 ? "" : "s"}
                  </div>
                  {t.description && (
                    <div className="text-xs text-slate-500 mt-1 line-clamp-2">{t.description}</div>
                  )}
                </button>
              );
            })
          )}
        </div>
      </Card>

      {/* RIGHT — Template detail / preview */}
      <div className="flex-1 overflow-y-auto" data-testid="bom-tpl-detail">
        {!selected ? (
          <div className="h-full flex flex-col items-center justify-center text-slate-500">
            <Layers className="h-12 w-12 text-slate-300 mb-3" />
            <div className="mono text-xs uppercase tracking-widest">
              {templates.length === 0
                ? "Create a BOM template to get started"
                : "Pick a template on the left"}
            </div>
          </div>
        ) : (
          <Card className="rounded-none border-slate-200">
            <div className="border-b border-slate-200 p-5 flex items-start justify-between">
              <div>
                <div className="flex items-center gap-3">
                  <h2 className="display font-bold tracking-tight text-2xl">{selected.name}</h2>
                  <CategoryBadge cat={selected.category} />
                </div>
                {selected.description && (
                  <div className="text-sm text-slate-600 mt-1.5 max-w-2xl">{selected.description}</div>
                )}
                <div className="mono text-[10px] uppercase tracking-widest text-slate-500 mt-2">
                  Created · {selected.created_at?.slice(0, 10)} · {(selected.items || []).length} line items
                </div>
              </div>
              {canEdit && (
                <div className="flex gap-2">
                  <Button
                    data-testid="bom-tpl-apply"
                    onClick={() => setApplyOpen(true)}
                    className="rounded-none bg-[#0052CC] hover:bg-[#0043A6] h-10"
                  >
                    <Wand2 className="h-4 w-4 mr-2" /> Apply to SKUs
                  </Button>
                  <Button
                    data-testid="bom-tpl-edit"
                    onClick={() => startEdit(selected)}
                    variant="outline"
                    className="rounded-none h-10"
                  >
                    <Pencil className="h-4 w-4 mr-1" /> Edit
                  </Button>
                  {canDelete && (
                    <Button
                      data-testid="bom-tpl-delete"
                      onClick={() => remove(selected)}
                      variant="outline"
                      className="rounded-none h-10 text-red-600 hover:bg-red-50"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              )}
            </div>

            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                  <th className="px-5 py-3">#</th>
                  <th className="px-5 py-3">Component Code</th>
                  <th className="px-5 py-3">Component Name</th>
                  <th className="px-5 py-3 text-right">Qty / SKU</th>
                </tr>
              </thead>
              <tbody>
                {(selected.items || []).length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-5 py-10 text-center text-sm text-slate-500 mono">
                      No line items in this template yet — click Edit to add components.
                    </td>
                  </tr>
                ) : (
                  selected.items.map((it, i) => (
                    <tr key={`${it.component_id}-${i}`} className="border-b border-slate-100">
                      <td className="px-5 py-3 mono text-xs text-slate-400">{i + 1}</td>
                      <td className="px-5 py-3 mono font-bold text-slate-900">{it.component_code}</td>
                      <td className="px-5 py-3 text-slate-800">{it.component_name}</td>
                      <td className="px-5 py-3 text-right mono tabular-nums">{it.qty_per_sku}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </Card>
        )}
      </div>

      {/* CREATE / EDIT DIALOG */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="rounded-none max-w-2xl max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="display font-bold tracking-tight">
              {editing ? "Edit BOM Template" : "New BOM Template"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <Label className="mono text-[10px] uppercase tracking-widest">Template Name *</Label>
                <Input
                  data-testid="bom-tpl-form-name"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="mt-1 rounded-none"
                  placeholder="e.g. HH Cabinet Handle Fasteners"
                />
              </div>
              <div>
                <Label className="mono text-[10px] uppercase tracking-widest">Category *</Label>
                <select
                  data-testid="bom-tpl-form-category"
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value, items: [] })}
                  disabled={!!editing}
                  className="mt-1 h-10 w-full border border-slate-300 rounded-none bg-white px-2 text-sm font-mono disabled:bg-slate-100 disabled:cursor-not-allowed"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                {editing && (
                  <div className="text-[10px] mono text-slate-500 mt-1">Category cannot be changed after creation</div>
                )}
              </div>
              <div>
                <Label className="mono text-[10px] uppercase tracking-widest">Components Available</Label>
                <div className="mt-1 h-10 px-2 border border-slate-200 bg-slate-50 mono text-sm flex items-center text-slate-700">
                  {optionsForCategory.length} in {form.category}
                </div>
              </div>
              <div className="col-span-2">
                <Label className="mono text-[10px] uppercase tracking-widest">Description</Label>
                <Textarea
                  data-testid="bom-tpl-form-desc"
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="mt-1 rounded-none"
                  rows={2}
                  placeholder="What this template covers and when to apply it"
                />
              </div>
            </div>

            <div className="border-t border-slate-200 pt-4 border-l-4 border-l-[#0052CC] pl-3">
              <div className="flex items-center justify-between mb-2">
                <div>
                  <Label className="mono text-[10px] uppercase tracking-widest text-slate-900 font-bold">
                    {form.category} Line Items
                  </Label>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    Add components &amp; per-SKU quantities. These lines will land in the SKU&apos;s {form.category} bucket on apply.
                  </div>
                </div>
                <Button
                  data-testid="bom-tpl-add-line"
                  type="button"
                  size="sm"
                  onClick={addItem}
                  variant="outline"
                  className="rounded-none"
                  disabled={optionsForCategory.length === 0}
                >
                  <Plus className="h-3 w-3 mr-1" /> Add
                </Button>
              </div>
              <div className="space-y-2">
                {form.items.length === 0 && (
                  <div className="text-xs text-slate-400 mono py-2">
                    {optionsForCategory.length === 0
                      ? `No components in ${form.category} — create some in Component Master first.`
                      : "No lines yet. Click Add to start."}
                  </div>
                )}
                {form.items.map((it, i) => (
                  <div key={i} className="border border-slate-200 p-2 flex items-center gap-2">
                    <select
                      data-testid={`bom-tpl-line-select-${i}`}
                      value={it.component_id || ""}
                      onChange={(e) => setItemComponent(i, e.target.value)}
                      className="flex-1 h-10 border border-slate-300 rounded-none bg-white px-2 text-sm font-mono"
                    >
                      <option value="">Select component…</option>
                      {optionsForCategory.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.code} · {c.name}{c.subtype ? ` (${c.subtype})` : ""}
                        </option>
                      ))}
                    </select>
                    <Input
                      data-testid={`bom-tpl-line-qty-${i}`}
                      type="number"
                      step="0.01"
                      min="0"
                      value={it.qty_per_sku}
                      onChange={(e) => setItemQty(i, e.target.value)}
                      className="w-24 rounded-none"
                      placeholder="Qty"
                    />
                    <button
                      type="button"
                      data-testid={`bom-tpl-line-remove-${i}`}
                      onClick={() => removeItem(i)}
                      className="p-1 text-slate-400 hover:text-red-600"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button onClick={save} data-testid="bom-tpl-form-save" className="rounded-none bg-[#0052CC] hover:bg-[#0043A6] w-full h-11">
              {editing ? "Save Changes" : "Create Template"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* APPLY DIALOG */}
      {selected && (
        <ApplyTemplateDialog
          open={applyOpen}
          onOpenChange={setApplyOpen}
          template={selected}
          skus={skus}
          clients={clients}
          onApplied={() => load()}
        />
      )}
    </div>
  );
}

function CategoryBadge({ cat }) {
  const map = {
    Hardware:  "bg-slate-100 text-slate-800 border-slate-300",
    Assembly:  "bg-emerald-50 text-emerald-800 border-emerald-300",
    Fasteners: "bg-amber-50 text-amber-800 border-amber-300",
    Packaging: "bg-blue-50 text-blue-800 border-blue-300",
  };
  return (
    <span className={`mono text-[9px] uppercase tracking-widest border px-1.5 py-0.5 ${map[cat] || ""}`}>
      {cat}
    </span>
  );
}

function FilterSelect({ testid, label, value, onChange, options, clientLookup, emptyHint }) {
  const isEmpty = options.length === 0;
  // For Client filter: optional lookup to render "CODE · Name"
  const labelFor = (code) => {
    if (!clientLookup) return code;
    const c = clientLookup.find((x) => x.code === code);
    return c ? `${c.code} · ${c.name}` : code;
  };
  return (
    <div>
      <Label className="mono text-[9px] uppercase tracking-widest text-slate-500">{label}</Label>
      <select
        data-testid={testid}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={isEmpty}
        className={`mt-0.5 h-9 w-full border rounded-none px-2 text-sm font-mono ${
          value ? "border-[#0052CC] bg-blue-50 text-slate-900" :
          isEmpty ? "border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed" :
          "border-slate-300 bg-white"
        }`}
      >
        <option value="">{isEmpty && emptyHint ? `— ${emptyHint} —` : "All"}</option>
        {options.map((o) => (
          <option key={o} value={o}>{labelFor(o)}</option>
        ))}
      </select>
    </div>
  );
}

function ApplyTemplateDialog({ open, onOpenChange, template, skus, clients = [], onApplied }) {
  const [mode, setMode] = useState("merge");
  const [search, setSearch] = useState("");
  const [filterClient, setFilterClient] = useState("");
  const [filterProdCat, setFilterProdCat] = useState("");
  const [filterProdType, setFilterProdType] = useState("");
  const [filterCollection, setFilterCollection] = useState("");
  const [filterSize, setFilterSize] = useState("");
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [applying, setApplying] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (open) {
      setMode("merge");
      setSearch("");
      setFilterClient("");
      setFilterProdCat("");
      setFilterProdType("");
      setFilterCollection("");
      setFilterSize("");
      setSelectedIds(new Set());
      setResult(null);
    }
  }, [open]);

  const filtered = skus.filter((s) => {
    const q = search.trim().toLowerCase();
    if (q && ![s.code, s.name, s.collection, s.production_category, s.product_type, s.client_code, s.client_name, s.size].some((v) => (v || "").toString().toLowerCase().includes(q))) return false;
    if (filterClient && s.client_code !== filterClient) return false;
    if (filterProdCat && (s.production_category || "") !== filterProdCat) return false;
    if (filterProdType && (s.product_type || "") !== filterProdType) return false;
    if (filterCollection && (s.collection || "") !== filterCollection) return false;
    if (filterSize && (s.size || "") !== filterSize) return false;
    return true;
  });

  const toggle = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const selectAll = () => setSelectedIds(new Set(filtered.map((s) => s.id)));
  const clearAll = () => setSelectedIds(new Set());

  const uniq = (key) => [...new Set(skus.map((s) => s[key]).filter(Boolean))].sort();
  // Client list: union of (clients master) ∪ (client_codes already on SKUs) — so all clients show up,
  // even brand-new ones that no SKU has been linked to yet.
  const clientOptions = [...new Set([
    ...clients.map((c) => c.code).filter(Boolean),
    ...skus.map((s) => s.client_code).filter(Boolean),
  ])].sort();
  const prodCats = uniq("production_category");
  const prodTypes = uniq("product_type");
  const collections = uniq("collection");
  const sizes = uniq("size");

  const activeFilterCount =
    (filterClient ? 1 : 0) +
    (filterProdCat ? 1 : 0) +
    (filterProdType ? 1 : 0) +
    (filterCollection ? 1 : 0) +
    (filterSize ? 1 : 0) +
    (search.trim() ? 1 : 0);
  const clearFilters = () => {
    setSearch("");
    setFilterClient("");
    setFilterProdCat("");
    setFilterProdType("");
    setFilterCollection("");
    setFilterSize("");
  };

  const apply = async () => {
    if (selectedIds.size === 0) {
      toast.error("Select at least one SKU");
      return;
    }
    setApplying(true);
    setResult(null);
    try {
      const { data } = await api.post(`/bom-templates/${template.id}/apply`, {
        sku_ids: [...selectedIds],
        mode,
      });
      setResult(data);
      toast.success(`Applied to ${data.applied} SKU${data.applied === 1 ? "" : "s"}`);
      onApplied?.();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Apply failed");
    } finally {
      setApplying(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-none max-w-3xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="display font-bold tracking-tight">
            Apply &quot;{template.name}&quot;
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="bg-slate-50 border border-slate-200 p-3 text-xs text-slate-700 mono leading-relaxed">
            <div>
              <span className="font-bold">{template.category}</span> template ·{" "}
              <span className="font-bold">{(template.items || []).length}</span> line item{(template.items || []).length === 1 ? "" : "s"} will land in each selected SKU&apos;s {template.category} bucket.
            </div>
          </div>

          {/* Mode */}
          <div>
            <Label className="mono text-[10px] uppercase tracking-widest mb-2 block">Mode</Label>
            <div className="grid grid-cols-2 gap-2">
              <button
                data-testid="apply-mode-merge"
                onClick={() => setMode("merge")}
                className={`text-left border p-3 transition-colors ${
                  mode === "merge"
                    ? "border-[#0052CC] bg-blue-50 ring-1 ring-[#0052CC]"
                    : "border-slate-200 hover:bg-slate-50"
                }`}
              >
                <div className="font-bold text-sm">Merge</div>
                <div className="text-xs text-slate-600 mt-1">
                  Keep existing items. Add new template lines. Same component → overwrite qty.
                </div>
              </button>
              <button
                data-testid="apply-mode-replace"
                onClick={() => setMode("replace")}
                className={`text-left border p-3 transition-colors ${
                  mode === "replace"
                    ? "border-red-500 bg-red-50 ring-1 ring-red-500"
                    : "border-slate-200 hover:bg-slate-50"
                }`}
              >
                <div className="font-bold text-sm">Replace</div>
                <div className="text-xs text-slate-600 mt-1">
                  Wipe each SKU&apos;s {template.category} bucket and set it to the template&apos;s lines. Destructive.
                </div>
              </button>
            </div>
          </div>

          {/* SKU picker */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <Label className="mono text-[10px] uppercase tracking-widest">Target SKUs</Label>
              <div className="mono text-[10px] text-slate-600">
                <span className="font-bold text-slate-900">{selectedIds.size}</span> selected · {filtered.length} visible · {skus.length} total
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 mb-2">
              <div className="relative sm:col-span-2 lg:col-span-3">
                <Search className="h-3.5 w-3.5 absolute left-2.5 top-2.5 text-slate-400" />
                <Input
                  data-testid="apply-sku-search"
                  placeholder="Search SKU code / name…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="rounded-none pl-8 h-9 text-sm"
                />
              </div>
              <FilterSelect
                testid="apply-client-filter"
                label="Client"
                value={filterClient}
                onChange={setFilterClient}
                options={clientOptions}
                clientLookup={clients}
              />
              <FilterSelect
                testid="apply-prodcat-filter"
                label="Production Category"
                value={filterProdCat}
                onChange={setFilterProdCat}
                options={prodCats}
                emptyHint="No SKU has production category set"
              />
              <FilterSelect
                testid="apply-prodtype-filter"
                label="Product Type"
                value={filterProdType}
                onChange={setFilterProdType}
                options={prodTypes}
                emptyHint="No SKU has product type set"
              />
              <FilterSelect
                testid="apply-collection-filter"
                label="Collection"
                value={filterCollection}
                onChange={setFilterCollection}
                options={collections}
                emptyHint="No SKU has collection set"
              />
              <FilterSelect
                testid="apply-size-filter"
                label="Size"
                value={filterSize}
                onChange={setFilterSize}
                options={sizes}
                emptyHint="No SKU has size set"
              />
              <div className="flex items-end">
                <button
                  type="button"
                  data-testid="apply-clear-filters"
                  onClick={clearFilters}
                  disabled={activeFilterCount === 0}
                  className="w-full h-9 mono text-[10px] uppercase tracking-widest border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:text-slate-300 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                >
                  Clear filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
                </button>
              </div>
            </div>
            <div className="flex items-center gap-3 mb-2">
              <button data-testid="apply-select-all" type="button" onClick={selectAll} className="mono text-[10px] uppercase tracking-widest text-[#0052CC] hover:underline">
                Select all visible ({filtered.length})
              </button>
              <button data-testid="apply-clear-all" type="button" onClick={clearAll} className="mono text-[10px] uppercase tracking-widest text-slate-500 hover:underline">
                Clear
              </button>
            </div>
            <div className="border border-slate-200 max-h-72 overflow-y-auto" data-testid="apply-sku-list">
              {filtered.length === 0 ? (
                <div className="p-6 text-center text-sm text-slate-400 mono">No SKUs match the filter.</div>
              ) : (
                filtered.map((s) => {
                  const checked = selectedIds.has(s.id);
                  return (
                    <label
                      key={s.id}
                      data-testid={`apply-sku-row-${s.code}`}
                      className={`flex items-center gap-3 px-3 py-2 border-b border-slate-100 cursor-pointer hover:bg-slate-50 ${checked ? "bg-blue-50" : ""}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggle(s.id)}
                        className="h-4 w-4 accent-[#0052CC]"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="mono font-bold text-sm text-slate-900">{s.code}</span>
                          <span className="text-[12px] text-slate-700 leading-snug truncate">{s.name}</span>
                        </div>
                        <div className="mono text-[9px] uppercase tracking-widest text-slate-400 mt-0.5">
                          {[s.client_code, s.production_category, s.product_type, s.collection, s.size].filter(Boolean).join(" · ")}
                        </div>
                      </div>
                    </label>
                  );
                })
              )}
            </div>
          </div>

          {result && (
            <div className="border border-emerald-300 bg-emerald-50 p-3 text-xs text-slate-700 mono">
              ✓ Applied to <span className="font-bold text-emerald-700">{result.applied}</span> SKU{result.applied === 1 ? "" : "s"} ·
              {' '}{result.category} ({result.bucket}) ·
              {' '}{result.template_items_count} line item{result.template_items_count === 1 ? "" : "s"}
              {result.not_found?.length > 0 && (
                <div className="mt-1 text-amber-700">Not found: {result.not_found.length}</div>
              )}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button
            data-testid="apply-confirm"
            onClick={apply}
            disabled={applying || selectedIds.size === 0}
            className="rounded-none bg-[#0052CC] hover:bg-[#0043A6] w-full h-11"
          >
            {applying ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Wand2 className="h-4 w-4 mr-2" />}
            Apply {mode === "merge" ? "(Merge)" : "(Replace)"} to {selectedIds.size} SKU{selectedIds.size === 1 ? "" : "s"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
