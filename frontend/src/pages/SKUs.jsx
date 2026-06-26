import { useEffect, useState } from "react";
import api from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter,
} from "@/components/ui/dialog";
import { Plus, Trash2, Pencil, X, Upload, Download, Loader2, Search, ArrowUpDown, ArrowUp, ArrowDown } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import { COMPONENT_CATEGORIES } from "@/lib/constants";

const empty = { code: "", name: "", collection: "", size: "", finish: "", production_category: "", product_type: "", bom: [] };

export default function SKUs() {
  const { user } = useAuth();
  const canEdit = ["admin", "supervisor"].includes(user?.role);
  const [skus, setSkus] = useState([]);
  const [components, setComponents] = useState([]);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(empty);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFile, setUploadFile] = useState(null);
  const [uploadClientId, setUploadClientId] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadResult, setUploadResult] = useState(null);
  const [clients, setClients] = useState([]);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState({ key: "code", dir: "asc" });

  const load = async () => {
    const [s, c, cl] = await Promise.all([
      api.get("/skus"),
      api.get("/components"),
      api.get("/clients"),
    ]);
    setSkus(s.data);
    setComponents(c.data);
    setClients(cl.data);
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
      production_category: s.production_category || "",
      product_type: s.product_type || "",
      bom: s.bom.map((b) => {
        const comp = components.find((c) => c.id === b.component_id);
        return { ...b, _category: comp?.category || "Hardware Items" };
      }),
    });
    setOpen(true);
  };

  const addBom = () => setForm((f) => ({ ...f, bom: [...f.bom, { component_id: "", component_code: "", component_name: "", qty_per_sku: 1, _category: "Hardware Items" }] }));
  const removeBom = (i) => setForm((f) => ({ ...f, bom: f.bom.filter((_, idx) => idx !== i) }));
  const setBomCategory = (i, cat) => {
    setForm((f) => ({
      ...f,
      bom: f.bom.map((b, idx) => idx === i ? { ...b, _category: cat, component_id: "", component_code: "", component_name: "" } : b),
    }));
  };
  const setBomComponent = (i, componentId) => {
    const comp = components.find((c) => c.id === componentId);
    if (!comp) return;
    setForm((f) => ({
      ...f,
      bom: f.bom.map((b, idx) => idx === i ? { ...b, component_id: comp.id, component_code: comp.code, component_name: comp.name, _category: comp.category || b._category } : b),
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
      // Strip _category before sending
      const validBom = form.bom
        .filter((b) => b.component_id && b.qty_per_sku > 0)
        .map(({ _category, ...rest }) => rest);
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

  const removeAll = async () => {
    if (!confirm(`Delete ALL ${skus.length} SKUs? This cannot be undone.\n\nProduction entries that reference these SKUs will keep their history.`)) return;
    if (!confirm("Are you absolutely sure? Type-confirm again to proceed.")) return;
    try {
      const { data } = await api.delete("/skus");
      toast.success(`Deleted ${data.deleted} SKUs`);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Delete failed");
    }
  };

  // Filtering + sorting
  const filteredSkus = (() => {
    const q = search.trim().toLowerCase();
    const filtered = !q ? skus : skus.filter((s) =>
      [s.code, s.name, s.collection, s.size, s.finish, s.client_code, s.client_name, s.production_category, s.product_type]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
    const sorted = [...filtered].sort((a, b) => {
      const av = (a[sort.key] ?? "").toString().toLowerCase();
      const bv = (b[sort.key] ?? "").toString().toLowerCase();
      // numeric sort for components count
      if (sort.key === "components") {
        return (a.bom?.length || 0) - (b.bom?.length || 0);
      }
      if (av < bv) return -1;
      if (av > bv) return 1;
      return 0;
    });
    return sort.dir === "asc" ? sorted : sorted.reverse();
  })();

  const toggleSort = (key) => {
    setSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: "asc" }
    );
  };

  const renderSortIcon = (col) => {
    if (sort.key !== col) return <ArrowUpDown className="h-3 w-3 inline opacity-30" />;
    return sort.dir === "asc"
      ? <ArrowUp className="h-3 w-3 inline text-[#0052CC]" />
      : <ArrowDown className="h-3 w-3 inline text-[#0052CC]" />;
  };

  const downloadTemplate = async () => {
    try {
      const res = await api.get("/skus/sample-template", { responseType: "blob" });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = "sku_master_template.xlsx";
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast.error("Template download failed");
    }
  };

  const upload = async () => {
    if (!uploadFile) return;
    setUploading(true);
    setUploadResult(null);
    try {
      const fd = new FormData();
      fd.append("file", uploadFile);
      if (uploadClientId) fd.append("client_id", uploadClientId);
      const { data } = await api.post("/skus/upload", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setUploadResult(data);
      const msg = `${data.created} created · ${data.updated} updated`;
      if (data.missing_components.length || data.errors.length) {
        toast.warning(msg + " · with warnings");
      } else {
        toast.success(msg);
      }
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div data-testid="skus-page">
      <div className="px-6 lg:px-10 py-8 border-b border-slate-200 bg-white flex items-center justify-between">
        <div>
          <div className="mono text-[10px] uppercase tracking-[0.3em] text-slate-500">── Master Data</div>
          <h1 className="display text-3xl lg:text-4xl font-black tracking-tighter text-slate-900 mt-2">SKU Master & BOM</h1>
        </div>
        <div className="flex items-center gap-2">
          <Button data-testid="sku-template-btn" onClick={downloadTemplate} variant="outline" className="rounded-none">
            <Download className="h-4 w-4 mr-2" /> Template
          </Button>
          {canEdit && (
            <Button
              data-testid="sku-upload-open-btn"
              onClick={() => { setUploadFile(null); setUploadResult(null); setUploadClientId(""); setUploadOpen(true); }}
              variant="outline"
              className="rounded-none"
            >
              <Upload className="h-4 w-4 mr-2" /> Upload Excel
            </Button>
          )}
          {canEdit && (
            <Button onClick={startCreate} data-testid="add-sku-btn" className="rounded-none bg-[#0052CC] hover:bg-[#0043A6]">
              <Plus className="h-4 w-4 mr-2" /> New SKU
            </Button>
          )}
          {user?.role === "admin" && skus.length > 0 && (
            <Button
              data-testid="sku-delete-all-btn"
              onClick={removeAll}
              variant="outline"
              className="rounded-none border-red-300 text-red-700 hover:bg-red-50"
            >
              <Trash2 className="h-4 w-4 mr-2" /> Delete All
            </Button>
          )}
        </div>
      </div>

      <div className="p-6 lg:p-10">
        {/* Search bar */}
        <div className="mb-5 flex items-center gap-3 flex-wrap">
          <div className="relative flex-1 min-w-[280px] max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <Input
              data-testid="sku-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search code, name, client, collection, size, finish…"
              className="rounded-none pl-10 h-10"
            />
          </div>
          <span className="mono text-[10px] uppercase tracking-widest text-slate-500">
            {filteredSkus.length} / {skus.length} SKU{skus.length !== 1 ? "s" : ""}
          </span>
          {search && (
            <button
              data-testid="sku-search-clear"
              onClick={() => setSearch("")}
              className="mono text-[10px] uppercase tracking-widest text-slate-500 hover:text-[#0052CC]"
            >
              ✕ Clear
            </button>
          )}
        </div>

        <Card className="rounded-none border-slate-200 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                {[
                  { key: "client_code", label: "Client" },
                  { key: "code", label: "Code" },
                  { key: "name", label: "Name" },
                  { key: "product_type", label: "Product Type" },
                  { key: "production_category", label: "Prod. Category" },
                  { key: "collection", label: "Collection" },
                  { key: "size", label: "Size" },
                  { key: "finish", label: "Finish" },
                  { key: "components", label: "BOM", align: "right" },
                ].map((col) => (
                  <th
                    key={col.key}
                    onClick={() => toggleSort(col.key)}
                    data-testid={`sku-sort-${col.key}`}
                    className={`px-4 py-3 cursor-pointer select-none hover:bg-slate-100 ${col.align === "right" ? "text-right" : ""}`}
                  >
                    <span className="inline-flex items-center gap-1">
                      {col.label} {renderSortIcon(col.key)}
                    </span>
                  </th>
                ))}
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredSkus.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-10 text-center text-sm text-slate-500 mono">
                    {skus.length === 0 ? "No SKUs yet — upload an Excel or click New SKU" : "No SKUs match your search"}
                  </td>
                </tr>
              ) : filteredSkus.map((s, i) => (
                <tr key={s.id} className={`border-b border-slate-100 hover:bg-slate-50 ${i % 2 ? "bg-slate-50/30" : ""}`}>
                  <td className="px-4 py-3 text-xs">
                    {s.client_code ? (
                      <span><span className="mono font-bold text-slate-900">{s.client_code}</span> <span className="text-slate-500">{s.client_name}</span></span>
                    ) : <span className="text-slate-300 mono">—</span>}
                  </td>
                  <td className="px-4 py-3 mono font-bold text-slate-900">{s.code}</td>
                  <td className="px-4 py-3 text-slate-800">{s.name}</td>
                  <td className="px-4 py-3 mono text-xs">{s.product_type || "—"}</td>
                  <td className="px-4 py-3 mono text-xs">{s.production_category || "—"}</td>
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

      <Dialog open={uploadOpen} onOpenChange={setUploadOpen}>
        <DialogContent className="rounded-none max-w-lg">
          <DialogHeader>
            <DialogTitle className="display font-bold tracking-tight">Bulk Upload SKU Master</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="bg-slate-50 border border-slate-200 p-3 text-xs text-slate-700 mono leading-relaxed">
              Columns: <span className="font-bold">SKU Code · SKU Name · Collection · Size · Finish · Production Category · Product Type · Component Code · Qty per SKU</span><br />
              <span className="text-emerald-700 font-bold">MERGE MODE:</span> New SKUs are added · For existing SKU codes, BOM lines are merged — duplicate component rows are replaced with the new qty, other existing BOM lines are preserved.
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Tag SKUs to Client (optional)</Label>
              <select
                data-testid="sku-upload-client"
                value={uploadClientId}
                onChange={(e) => setUploadClientId(e.target.value)}
                className="mt-1 w-full h-10 border border-slate-300 rounded-none bg-white px-2 text-sm font-mono"
              >
                <option value="">— No client (leave unlinked) —</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>{c.code} · {c.name}</option>
                ))}
              </select>
              <p className="text-[10px] text-slate-500 mt-1 mono">
                If selected, every SKU in this file will be tagged to this client (overwriting any prior tag).
              </p>
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Excel File (.xlsx)</Label>
              <Input
                data-testid="sku-upload-input"
                type="file"
                accept=".xlsx"
                onChange={(e) => { setUploadFile(e.target.files?.[0] || null); setUploadResult(null); }}
                className="mt-1 rounded-none"
              />
            </div>
            {uploadResult && (
              <div className="border border-slate-200 p-3 space-y-2 text-xs" data-testid="sku-upload-result">
                <div className="flex items-center gap-4">
                  <div><span className="mono text-slate-500">Created:</span> <span className="font-bold text-emerald-700 mono tabular-nums">{uploadResult.created}</span></div>
                  <div><span className="mono text-slate-500">Updated:</span> <span className="font-bold text-blue-700 mono tabular-nums">{uploadResult.updated}</span></div>
                </div>
                {uploadResult.missing_components?.length > 0 && (
                  <div>
                    <div className="mono text-[10px] uppercase tracking-widest text-amber-700 mt-2">Missing Components (skipped)</div>
                    <ul className="text-[11px] text-slate-700 mono mt-1 max-h-32 overflow-y-auto">
                      {uploadResult.missing_components.map((m, i) => <li key={i}>· {m}</li>)}
                    </ul>
                  </div>
                )}
                {uploadResult.errors?.length > 0 && (
                  <div>
                    <div className="mono text-[10px] uppercase tracking-widest text-red-700 mt-2">Errors</div>
                    <ul className="text-[11px] text-red-700 mono mt-1">
                      {uploadResult.errors.map((m, i) => <li key={i}>· {m}</li>)}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              data-testid="sku-upload-submit"
              onClick={upload}
              disabled={!uploadFile || uploading}
              className="rounded-none bg-[#0052CC] hover:bg-[#0043A6] w-full h-11"
            >
              {uploading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Upload className="h-4 w-4 mr-2" />}
              Upload & Import
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
              <div>
                <Label className="mono text-[10px] uppercase tracking-widest">Production Category</Label>
                <Input
                  data-testid="sku-form-prod-cat"
                  value={form.production_category}
                  onChange={(e) => setForm({ ...form, production_category: e.target.value })}
                  className="mt-1 rounded-none"
                  placeholder="e.g. Cast Brass · Stamped Steel"
                />
              </div>
              <div>
                <Label className="mono text-[10px] uppercase tracking-widest">Product Type</Label>
                <Input
                  data-testid="sku-form-prod-type"
                  value={form.product_type}
                  onChange={(e) => setForm({ ...form, product_type: e.target.value })}
                  className="mt-1 rounded-none"
                  placeholder="e.g. Door Handle · Cabinet Pull · Knob"
                />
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
                {form.bom.map((b, i) => {
                  const cat = b._category || "Hardware Items";
                  const filteredComps = components.filter((c) => (c.category || "Hardware Items") === cat);
                  return (
                    <div key={i} className="border border-slate-200 p-3 space-y-2">
                      <div className="flex items-center gap-1">
                        <span className="mono text-[9px] uppercase tracking-widest text-slate-500 mr-1">Category:</span>
                        {COMPONENT_CATEGORIES.map((c) => (
                          <button
                            key={c}
                            type="button"
                            data-testid={`bom-cat-${i}-${c.replace(/\s+/g, "-").toLowerCase()}`}
                            onClick={() => setBomCategory(i, c)}
                            className={`mono text-[10px] uppercase tracking-widest px-2 py-1 border ${
                              cat === c
                                ? "bg-[#0052CC] border-[#0052CC] text-white"
                                : "bg-white border-slate-300 text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            {c.replace(" Items", "")}
                          </button>
                        ))}
                        <button type="button" onClick={() => removeBom(i)} className="ml-auto p-1 text-slate-400 hover:text-red-600">
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          data-testid={`bom-component-${i}`}
                          value={b.component_id}
                          onChange={(e) => setBomComponent(i, e.target.value)}
                          className="flex-1 h-10 border border-slate-300 rounded-none bg-white px-2 text-sm font-mono"
                        >
                          <option value="">
                            {filteredComps.length === 0
                              ? `No components in "${cat}" — add one in Component Master`
                              : `Select ${cat.replace(" Items", "").toLowerCase()} component…`}
                          </option>
                          {filteredComps.map((c) => (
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
                          placeholder="Qty"
                        />
                      </div>
                    </div>
                  );
                })}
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
