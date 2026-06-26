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

const empty = {
  code: "", name: "", collection: "", size: "", finish: "",
  production_category: "", product_type: "", units_per_carton: 0,
  // Extended specs
  assigned_unique_code: "", factory_code: "",
  net_weight_kg: 0, actual_ctc: "", threading: "", product_unit: "Piece",
  // Primary packaging
  hm_bag_code: "", ld_polybag_code: "", bubble_bag_code: "", inner_box_code: "", inner_box_quantity: 0,
  carton_code: "", carton_net_weight_kg: 0, carton_gross_weight_kg: 0,
  // Lists
  bom: [], assembly_items: [], fasteners_items: [], packaging_items: [],
};

const PRODUCT_UNITS = ["Piece", "Pair", "Set"];

export default function SKUs() {
  const { user } = useAuth();
  const canEdit = ["admin", "supervisor"].includes(user?.role);
  const [skus, setSkus] = useState([]);
  const [components, setComponents] = useState([]);
  const [packagings, setPackagings] = useState([]);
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
    // Packagings are now part of components (category="Packaging")
    setPackagings(c.data.filter((x) => x.category === "Packaging"));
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
      units_per_carton: s.units_per_carton || 0,
      assigned_unique_code: s.assigned_unique_code || "",
      factory_code: s.factory_code || "",
      net_weight_kg: s.net_weight_kg || 0,
      actual_ctc: s.actual_ctc || "",
      threading: s.threading || "",
      product_unit: s.product_unit || "Piece",
      hm_bag_code: s.hm_bag_code || "",
      ld_polybag_code: s.ld_polybag_code || "",
      bubble_bag_code: s.bubble_bag_code || "",
      inner_box_code: s.inner_box_code || "",
      inner_box_quantity: s.inner_box_quantity || 0,
      carton_code: s.carton_code || "",
      carton_net_weight_kg: s.carton_net_weight_kg || 0,
      carton_gross_weight_kg: s.carton_gross_weight_kg || 0,
      bom: (s.bom || []).map((b) => ({ ...b })),
      assembly_items: (s.assembly_items || []).map((b) => ({ ...b })),
      fasteners_items: (s.fasteners_items || []).map((b) => ({ ...b })),
      packaging_items: (s.packaging_items || []).map((b) => ({ ...b })),
    });
    setOpen(true);
  };

  // ---------- Hardware BOM helpers ----------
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

  // ---------- Assembly helpers ----------
  const addAssembly = () => setForm((f) => ({ ...f, assembly_items: [...f.assembly_items, { component_id: "", component_code: "", component_name: "", qty_per_sku: 1 }] }));
  const removeAssembly = (i) => setForm((f) => ({ ...f, assembly_items: f.assembly_items.filter((_, idx) => idx !== i) }));
  const setAssemblyComponent = (i, componentId) => {
    const comp = components.find((c) => c.id === componentId);
    if (!comp) return;
    setForm((f) => ({
      ...f,
      assembly_items: f.assembly_items.map((b, idx) => idx === i ? { ...b, component_id: comp.id, component_code: comp.code, component_name: comp.name } : b),
    }));
  };
  const setAssemblyQty = (i, qty) => setForm((f) => ({
    ...f, assembly_items: f.assembly_items.map((b, idx) => idx === i ? { ...b, qty_per_sku: parseFloat(qty) || 0 } : b),
  }));

  // ---------- Fasteners helpers ----------
  const addFasteners = () => setForm((f) => ({ ...f, fasteners_items: [...f.fasteners_items, { component_id: "", component_code: "", component_name: "", qty_per_sku: 1 }] }));
  const removeFasteners = (i) => setForm((f) => ({ ...f, fasteners_items: f.fasteners_items.filter((_, idx) => idx !== i) }));
  const setFastenersComponent = (i, componentId) => {
    const comp = components.find((c) => c.id === componentId);
    if (!comp) return;
    setForm((f) => ({
      ...f,
      fasteners_items: f.fasteners_items.map((b, idx) => idx === i ? { ...b, component_id: comp.id, component_code: comp.code, component_name: comp.name } : b),
    }));
  };
  const setFastenersQty = (i, qty) => setForm((f) => ({
    ...f, fasteners_items: f.fasteners_items.map((b, idx) => idx === i ? { ...b, qty_per_sku: parseFloat(qty) || 0 } : b),
  }));

  // ---------- Packaging helpers ----------
  const addPackaging = () => setForm((f) => ({ ...f, packaging_items: [...f.packaging_items, { component_id: "", component_code: "", component_name: "", qty_per_sku: 1 }] }));
  const removePackaging = (i) => setForm((f) => ({ ...f, packaging_items: f.packaging_items.filter((_, idx) => idx !== i) }));
  const setPackagingItem = (i, componentId) => {
    const comp = components.find((c) => c.id === componentId);
    if (!comp) return;
    setForm((f) => ({
      ...f,
      packaging_items: f.packaging_items.map((b, idx) => idx === i ? { ...b, component_id: comp.id, component_code: comp.code, component_name: comp.name } : b),
    }));
  };
  const setPackagingQty = (i, qty) => setForm((f) => ({
    ...f, packaging_items: f.packaging_items.map((b, idx) => idx === i ? { ...b, qty_per_sku: parseFloat(qty) || 0 } : b),
  }));

  const save = async () => {
    try {
      if (!form.code || !form.name) {
        toast.error("Code and name required");
        return;
      }
      const validBom = form.bom.filter((b) => b.component_id && b.qty_per_sku > 0);
      const validAssembly = form.assembly_items.filter((b) => b.component_id && b.qty_per_sku > 0);
      const validFasteners = form.fasteners_items.filter((b) => b.component_id && b.qty_per_sku > 0);
      const validPackaging = form.packaging_items.filter((b) => b.component_id && b.qty_per_sku > 0);
      const payload = {
        ...form,
        units_per_carton: parseInt(form.units_per_carton, 10) || 0,
        net_weight_kg: parseFloat(form.net_weight_kg) || 0,
        inner_box_quantity: parseInt(form.inner_box_quantity, 10) || 0,
        carton_net_weight_kg: parseFloat(form.carton_net_weight_kg) || 0,
        bom: validBom,
        assembly_items: validAssembly,
        fasteners_items: validFasteners,
        packaging_items: validPackaging,
      };
      // carton_gross_weight_kg is auto-computed server-side; strip if present
      delete payload.carton_gross_weight_kg;
      if (editing) {
        await api.put(`/skus/${editing.id}`, payload);
        toast.success("SKU updated");
      } else {
        await api.post("/skus", payload);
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
      if (sort.key === "components") {
        const acount = (a.bom?.length || 0) + (a.assembly_items?.length || 0) + (a.fasteners_items?.length || 0) + (a.packaging_items?.length || 0);
        const bcount = (b.bom?.length || 0) + (b.assembly_items?.length || 0) + (b.fasteners_items?.length || 0) + (b.packaging_items?.length || 0);
        return acount - bcount;
      }
      if (sort.key === "units_per_carton") {
        return (a.units_per_carton || 0) - (b.units_per_carton || 0);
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
          <h1 className="display text-3xl lg:text-4xl font-black tracking-tighter text-slate-900 mt-2">SKU Attributes</h1>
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
                  { key: "production_category", label: "Prod. Category" },
                  { key: "product_type", label: "Product Type" },
                  { key: "code", label: "Code" },
                  { key: "name", label: "Name" },
                  { key: "collection", label: "Collection" },
                  { key: "size", label: "Size" },
                  { key: "finish", label: "Finish" },
                  { key: "units_per_carton", label: "Pcs/Carton", align: "right" },
                  { key: "components", label: "Items (H·A·F·P)", align: "right" },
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
                  <td colSpan={11} className="px-4 py-10 text-center text-sm text-slate-500 mono">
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
                  <td className="px-4 py-3 mono text-xs">{s.production_category || "—"}</td>
                  <td className="px-4 py-3 mono text-xs">{s.product_type || "—"}</td>
                  <td className="px-4 py-3 mono font-bold text-slate-900">{s.code}</td>
                  <td className="px-4 py-3 text-slate-800">{s.name}</td>
                  <td className="px-4 py-3 mono text-xs">{s.collection || "—"}</td>
                  <td className="px-4 py-3 mono text-xs">{s.size || "—"}</td>
                  <td className="px-4 py-3 mono text-xs">{s.finish || "—"}</td>
                  <td className="px-4 py-3 text-right mono tabular-nums">{s.units_per_carton || <span className="text-slate-300">—</span>}</td>
                  <td className="px-4 py-3 text-right mono text-xs tabular-nums">
                    <span className="font-bold text-slate-900">{(s.bom || []).length}</span>
                    <span className="text-slate-400"> · </span>
                    <span className="text-slate-700">{(s.assembly_items || []).length}</span>
                    <span className="text-slate-400"> · </span>
                    <span className="text-slate-700">{(s.fasteners_items || []).length}</span>
                    <span className="text-slate-400"> · </span>
                    <span className="text-amber-700">{(s.packaging_items || []).length}</span>
                  </td>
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
              <div className="font-bold mb-1">5-tab workbook:</div>
              <div>• <span className="font-bold">Tab 1 — Hardware BOM</span> · SKU Code · Component Code · Qty/SKU</div>
              <div>• <span className="font-bold">Tab 2 — Assembly BOM</span> · SKU Code · Component Code · Qty/SKU</div>
              <div>• <span className="font-bold">Tab 3 — Fasteners BOM</span> · SKU Code · Component Code · Qty/SKU</div>
              <div>• <span className="font-bold">Tab 4 — Packaging BOM</span> · SKU Code · Packaging Code · Qty/SKU (extras only)</div>
              <div>• <span className="font-bold">Tab 5 — SKU Attributes</span> · all SKU-level metadata (one row per SKU)</div>
              <div className="mt-2"><span className="text-emerald-700 font-bold">MERGE MODE:</span> Each tab is merged independently. Carton Gross Weight is auto-computed.</div>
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
                {uploadResult.missing_packagings?.length > 0 && (
                  <div>
                    <div className="mono text-[10px] uppercase tracking-widest text-amber-700 mt-2">Missing Packagings (skipped)</div>
                    <ul className="text-[11px] text-slate-700 mono mt-1 max-h-32 overflow-y-auto">
                      {uploadResult.missing_packagings.map((m, i) => <li key={i}>· {m}</li>)}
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
        <DialogContent className="rounded-none max-w-3xl max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="display font-bold tracking-tight">
              {editing ? "Edit SKU" : "New SKU"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-5">
            {/* ───── IDENTIFICATION ───── */}
            <FormSection title="Identification">
              <div className="grid grid-cols-2 gap-3">
                <Field label="Code *">
                  <Input data-testid="sku-form-code" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} className="rounded-none" />
                </Field>
                <Field label="Name *">
                  <Input data-testid="sku-form-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="rounded-none" />
                </Field>
                <Field label="Assigned Unique Code">
                  <Input data-testid="sku-form-uid" value={form.assigned_unique_code} onChange={(e) => setForm({ ...form, assigned_unique_code: e.target.value })} className="rounded-none" placeholder="e.g. UID-DH-001" />
                </Field>
                <Field label="Factory Code">
                  <Input data-testid="sku-form-factory" value={form.factory_code} onChange={(e) => setForm({ ...form, factory_code: e.target.value })} className="rounded-none" placeholder="e.g. FAC-DH-101" />
                </Field>
                <Field label="Production Category">
                  <Input data-testid="sku-form-prod-cat" value={form.production_category} onChange={(e) => setForm({ ...form, production_category: e.target.value })} className="rounded-none" placeholder="e.g. Cast Brass · Stamped Steel" />
                </Field>
                <Field label="Product Type">
                  <Input data-testid="sku-form-prod-type" value={form.product_type} onChange={(e) => setForm({ ...form, product_type: e.target.value })} className="rounded-none" placeholder="e.g. Door Handle · Cabinet Pull" />
                </Field>
                <Field label="Product Unit">
                  <select
                    data-testid="sku-form-product-unit"
                    value={form.product_unit}
                    onChange={(e) => setForm({ ...form, product_unit: e.target.value })}
                    className="h-10 w-full border border-slate-300 rounded-none bg-white px-2 text-sm font-mono"
                  >
                    {PRODUCT_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                  </select>
                </Field>
                <Field label="Collection">
                  <Input value={form.collection} onChange={(e) => setForm({ ...form, collection: e.target.value })} className="rounded-none" />
                </Field>
              </div>
            </FormSection>

            {/* ───── SPECIFICATIONS ───── */}
            <FormSection title="Specifications">
              <div className="grid grid-cols-2 gap-3">
                <Field label="Size">
                  <Input value={form.size} onChange={(e) => setForm({ ...form, size: e.target.value })} className="rounded-none" />
                </Field>
                <Field label="Finish">
                  <Input value={form.finish} onChange={(e) => setForm({ ...form, finish: e.target.value })} className="rounded-none" />
                </Field>
                <Field label="Net Weight (kg)">
                  <Input
                    data-testid="sku-form-net-wt"
                    type="number" step="0.01" min="0"
                    value={form.net_weight_kg}
                    onChange={(e) => setForm({ ...form, net_weight_kg: e.target.value })}
                    className="rounded-none"
                    placeholder="per single piece"
                  />
                </Field>
                <Field label="Actual CTC">
                  <Input
                    data-testid="sku-form-ctc"
                    value={form.actual_ctc}
                    onChange={(e) => setForm({ ...form, actual_ctc: e.target.value })}
                    className="rounded-none"
                    placeholder="e.g. 96mm · 128mm"
                  />
                </Field>
                <Field label="Threading" className="col-span-2">
                  <Input
                    data-testid="sku-form-threading"
                    value={form.threading}
                    onChange={(e) => setForm({ ...form, threading: e.target.value })}
                    className="rounded-none"
                    placeholder="e.g. M6 / M8 / BSP / —"
                  />
                </Field>
              </div>
            </FormSection>

            {/* ───── PRIMARY PACKAGING ───── */}
            <FormSection title="Primary Packaging" subtitle="Standard packaging assigned to this SKU (referenced from Packaging Master)">
              <div className="grid grid-cols-2 gap-3">
                <Field label="HM Bag Code">
                  <PackagingSelect testid="sku-form-hmbag" value={form.hm_bag_code} onChange={(v) => setForm({ ...form, hm_bag_code: v })} packagings={packagings} typeFilter="HM Bag" />
                </Field>
                <Field label="LD Polybag Code">
                  <PackagingSelect testid="sku-form-ldpb" value={form.ld_polybag_code} onChange={(v) => setForm({ ...form, ld_polybag_code: v })} packagings={packagings} typeFilter="LD Polybag" />
                </Field>
                <Field label="Bubble Bag Code">
                  <PackagingSelect testid="sku-form-bbag" value={form.bubble_bag_code} onChange={(v) => setForm({ ...form, bubble_bag_code: v })} packagings={packagings} typeFilter="Bubble Bag" />
                </Field>
                <Field label="Inner Box Code">
                  <PackagingSelect testid="sku-form-inbox" value={form.inner_box_code} onChange={(v) => setForm({ ...form, inner_box_code: v })} packagings={packagings} typeFilter="Inner Box" />
                </Field>
                <Field label="Inner Box Quantity">
                  <Input
                    data-testid="sku-form-inbox-qty"
                    type="number" min="0" step="1"
                    value={form.inner_box_quantity}
                    onChange={(e) => setForm({ ...form, inner_box_quantity: e.target.value })}
                    className="rounded-none"
                    placeholder="pcs per inner box"
                  />
                </Field>
                <Field label="Carton Code">
                  <PackagingSelect testid="sku-form-carton" value={form.carton_code} onChange={(v) => setForm({ ...form, carton_code: v })} packagings={packagings} typeFilter="Carton" />
                </Field>
                <Field label="Carton Quantity (pcs/carton)">
                  <Input
                    data-testid="sku-form-upc"
                    type="number" min="0" step="1"
                    value={form.units_per_carton}
                    onChange={(e) => setForm({ ...form, units_per_carton: e.target.value })}
                    className="rounded-none"
                    placeholder="e.g. 20"
                  />
                </Field>
                <Field label="Carton Net Weight (kg)">
                  <Input
                    data-testid="sku-form-cnwt"
                    type="number" min="0" step="0.01"
                    value={form.carton_net_weight_kg}
                    onChange={(e) => setForm({ ...form, carton_net_weight_kg: e.target.value })}
                    className="rounded-none"
                  />
                </Field>
                <Field label="Carton Gross Weight (kg) — auto">
                  <Input
                    data-testid="sku-form-cgwt"
                    type="text"
                    readOnly
                    value={form.carton_gross_weight_kg ? Number(form.carton_gross_weight_kg).toFixed(3) : "computed on save"}
                    className="rounded-none bg-slate-100 text-slate-600 cursor-not-allowed"
                  />
                </Field>
              </div>
            </FormSection>

            {/* === HARDWARE BOM === */}
            <ItemsSection
              testid="hardware"
              title="Hardware BOM"
              subtitle="Raw cast/forged/machined parts that flow through production stages"
              items={form.bom}
              onAdd={addBom}
              onRemove={removeBom}
              onChangeItem={setBomComponent}
              onChangeQty={setBomQty}
              options={components.filter((c) => c.category === "Hardware")}
              optionLabel={(c) => `${c.code} · ${c.name}`}
              valueKey="component_id"
              emptyText="Add hardware components (will be tracked through Forging → Machining → Polishing → Finishing)."
            />

            {/* === ASSEMBLY BOM === */}
            <ItemsSection
              testid="assembly"
              title="Assembly BOM"
              subtitle="Washers, springs, circlips, grub screws, brass pins…"
              items={form.assembly_items}
              onAdd={addAssembly}
              onRemove={removeAssembly}
              onChangeItem={setAssemblyComponent}
              onChangeQty={setAssemblyQty}
              options={components.filter((c) => c.category === "Assembly")}
              optionLabel={(c) => `${c.code} · ${c.name}${c.subtype ? ` (${c.subtype})` : ""}`}
              valueKey="component_id"
              emptyText="Add assembly items from Component Master (category: Assembly)."
            />

            {/* === FASTENERS BOM === */}
            <ItemsSection
              testid="fasteners"
              title="Fasteners BOM"
              subtitle="Wood screws, machine screws, bolts, nuts…"
              items={form.fasteners_items}
              onAdd={addFasteners}
              onRemove={removeFasteners}
              onChangeItem={setFastenersComponent}
              onChangeQty={setFastenersQty}
              options={components.filter((c) => c.category === "Fasteners")}
              optionLabel={(c) => `${c.code} · ${c.name}${c.subtype ? ` (${c.subtype})` : ""}`}
              valueKey="component_id"
              emptyText="Add fasteners from Component Master (category: Fasteners)."
            />

            {/* === PACKAGING BOM (extras) === */}
            <ItemsSection
              testid="packaging"
              title="Packaging BOM"
              subtitle="Extras — bubble wrap, tape, labels, inserts. Primary packaging is set above."
              items={form.packaging_items}
              onAdd={addPackaging}
              onRemove={removePackaging}
              onChangeItem={setPackagingItem}
              onChangeQty={setPackagingQty}
              options={components.filter((c) => c.category === "Packaging")}
              optionLabel={(c) => `${c.code} · ${c.name}${c.subtype ? ` (${c.subtype})` : ""}`}
              valueKey="component_id"
              emptyText="Add extra packaging materials from Component Master (category: Packaging)."
              accent="amber"
            />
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

function FormSection({ title, subtitle, children }) {
  return (
    <div className="border border-slate-200 bg-slate-50/40 p-3">
      <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-700 font-bold pb-2 mb-3 border-b border-slate-200">
        {title}
        {subtitle && <span className="ml-2 text-slate-500 normal-case tracking-normal font-normal">— {subtitle}</span>}
      </div>
      {children}
    </div>
  );
}

function Field({ label, children, className = "" }) {
  return (
    <div className={className}>
      <Label className="mono text-[10px] uppercase tracking-widest text-slate-600">{label}</Label>
      <div className="mt-1">{children}</div>
    </div>
  );
}

function PackagingSelect({ testid, value, onChange, packagings, typeFilter }) {
  const filtered = typeFilter ? packagings.filter((p) => p.subtype === typeFilter) : packagings;
  const showAll = filtered.length === 0 && packagings.length > 0;
  const opts = showAll ? packagings : filtered;
  return (
    <select
      data-testid={testid}
      value={value || ""}
      onChange={(e) => onChange(e.target.value)}
      className="h-10 w-full border border-slate-300 rounded-none bg-white px-2 text-sm font-mono"
    >
      <option value="">
        {packagings.length === 0
          ? "No packaging in Component Master — add items first"
          : showAll
            ? `No "${typeFilter}" subtype — pick any…`
            : "— Select —"}
      </option>
      {opts.map((p) => (
        <option key={p.id} value={p.code}>{p.code} · {p.name}{p.subtype ? ` (${p.subtype})` : ""}</option>
      ))}
    </select>
  );
}

function ItemsSection({
  testid,
  title,
  subtitle,
  items,
  onAdd,
  onRemove,
  onChangeItem,
  onChangeQty,
  options,
  optionLabel,
  valueKey,
  emptyText,
  accent = "blue",
}) {
  const accentBorder = accent === "amber" ? "border-l-4 border-l-amber-400" : "border-l-4 border-l-[#0052CC]";
  return (
    <div className={`border-t border-slate-200 pt-4 ${accentBorder} pl-3`} data-testid={`sku-section-${testid}`}>
      <div className="flex items-center justify-between mb-2">
        <div>
          <Label className="mono text-[10px] uppercase tracking-widest text-slate-900 font-bold">{title}</Label>
          <div className="text-[10px] text-slate-500 mt-0.5">{subtitle}</div>
        </div>
        <Button data-testid={`sku-add-${testid}`} type="button" size="sm" onClick={onAdd} variant="outline" className="rounded-none">
          <Plus className="h-3 w-3 mr-1" /> Add
        </Button>
      </div>
      <div className="space-y-2">
        {items.length === 0 && (
          <div className="text-xs text-slate-400 mono py-2">{emptyText}</div>
        )}
        {items.map((b, i) => (
          <div key={i} className="border border-slate-200 p-2 flex items-center gap-2">
            <select
              data-testid={`sku-${testid}-select-${i}`}
              value={b[valueKey] || ""}
              onChange={(e) => onChangeItem(i, e.target.value)}
              className="flex-1 h-10 border border-slate-300 rounded-none bg-white px-2 text-sm font-mono"
            >
              <option value="">
                {options.length === 0 ? "Master is empty — add items first" : "Select item…"}
              </option>
              {options.map((o) => (
                <option key={o.id} value={o.id}>{optionLabel(o)}</option>
              ))}
            </select>
            <Input
              data-testid={`sku-${testid}-qty-${i}`}
              type="number"
              step="0.01"
              value={b.qty_per_sku}
              onChange={(e) => onChangeQty(i, e.target.value)}
              className="w-24 rounded-none"
              placeholder="Qty"
            />
            <button type="button" onClick={() => onRemove(i)} data-testid={`sku-${testid}-remove-${i}`} className="p-1 text-slate-400 hover:text-red-600">
              <X className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
