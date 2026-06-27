import React, { useEffect, useState } from "react";
import api from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Plus, Trash2, Pencil, Upload, Download, Loader2, Search, ArrowUpDown, ArrowUp, ArrowDown, ChevronRight, ChevronDown } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";

const empty = {
  code: "", name: "", collection: "", size: "", finish: "",
  production_category: "", product_type: "",
  // Extended specs (match SKU Attributes Excel template)
  assigned_unique_code: "", factory_code: "",
  net_weight_kg: 0, actual_ctc: "", product_unit: "Piece",
  client_id: "",
  // Hidden BOM lists — preserved across edits, managed exclusively via Excel BOM tabs
  bom: [], assembly_items: [], fasteners_items: [], packaging_items: [],
};

const PRODUCT_UNITS = ["Piece", "Pair", "Set"];

export default function SKUs() {
  const { user } = useAuth();
  const canEdit = ["admin", "supervisor"].includes(user?.role);
  const [skus, setSkus] = useState([]);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(empty);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFile, setUploadFile] = useState(null);
  const [uploadClientId, setUploadClientId] = useState("");
  const [uploadMode, setUploadMode] = useState("merge");
  const [uploading, setUploading] = useState(false);
  const [uploadResult, setUploadResult] = useState(null);
  const [clients, setClients] = useState([]);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState({ key: "code", dir: "asc" });
  const [expandedSkuId, setExpandedSkuId] = useState(null);
  const toggleExpand = (id) => setExpandedSkuId((cur) => (cur === id ? null : id));

  const load = async () => {
    const [s, cl] = await Promise.all([
      api.get("/skus"),
      api.get("/clients"),
    ]);
    setSkus(s.data);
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
      assigned_unique_code: s.assigned_unique_code || "",
      factory_code: s.factory_code || "",
      net_weight_kg: s.net_weight_kg || 0,
      actual_ctc: s.actual_ctc || "",
      product_unit: s.product_unit || "Piece",
      client_id: s.client_id || "",
      // Hidden BOM data — preserved unchanged across saves
      bom: (s.bom || []).map((b) => ({ ...b })),
      assembly_items: (s.assembly_items || []).map((b) => ({ ...b })),
      fasteners_items: (s.fasteners_items || []).map((b) => ({ ...b })),
      packaging_items: (s.packaging_items || []).map((b) => ({ ...b })),
    });
    setOpen(true);
  };

  // ---------- BOM helpers ----------
  // NOTE: BOM lines (hardware/assembly/fasteners/packaging) are now managed exclusively via Excel BOM tabs.
  // The form preserves existing BOM data unchanged across saves (pass-through).

  const save = async () => {
    try {
      if (!form.code || !form.name) {
        toast.error("Code and name required");
        return;
      }
      const payload = {
        ...form,
        net_weight_kg: parseFloat(form.net_weight_kg) || 0,
        client_id: form.client_id || null,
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
      if (sort.key === "net_weight_kg") {
        return (a.net_weight_kg || 0) - (b.net_weight_kg || 0);
      }
      if (sort.key === "bom_summary") {
        const ac = (a.bom?.length || 0) + (a.assembly_items?.length || 0) + (a.fasteners_items?.length || 0) + (a.packaging_items?.length || 0);
        const bc = (b.bom?.length || 0) + (b.assembly_items?.length || 0) + (b.fasteners_items?.length || 0) + (b.packaging_items?.length || 0);
        return ac - bc;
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
      fd.append("mode", uploadMode);
      const { data } = await api.post("/skus/upload", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setUploadResult(data);
      const tag = uploadMode === "replace" ? "REPLACED" : "MERGED";
      const msg = `${data.created} created · ${data.updated} ${tag.toLowerCase()}`;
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
          <h1 className="display text-3xl lg:text-4xl font-black tracking-tighter text-slate-900 mt-2">SKU Master</h1>
        </div>
        <div className="flex items-center gap-2">
          <Button data-testid="sku-template-btn" onClick={downloadTemplate} variant="outline" className="rounded-none">
            <Download className="h-4 w-4 mr-2" /> Template
          </Button>
          {canEdit && (
            <Button
              data-testid="sku-upload-open-btn"
              onClick={() => { setUploadFile(null); setUploadResult(null); setUploadClientId(""); setUploadMode("merge"); setUploadOpen(true); }}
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
          <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[1700px]">
            <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 z-10">
              <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                <th className="px-2 py-3 w-8"></th>
                {[
                  { key: "client_code", label: "Client" },
                  { key: "code", label: "SKU Code" },
                  { key: "name", label: "SKU Name" },
                  { key: "assigned_unique_code", label: "Unique Code" },
                  { key: "factory_code", label: "Factory Code" },
                  { key: "production_category", label: "Prod. Category" },
                  { key: "product_type", label: "Product Type" },
                  { key: "product_unit", label: "Unit" },
                  { key: "collection", label: "Collection" },
                  { key: "size", label: "Size" },
                  { key: "finish", label: "Finish" },
                  { key: "net_weight_kg", label: "Net Wt (kg)", align: "right" },
                  { key: "actual_ctc", label: "CTC" },
                  { key: "bom_summary", label: "BOM (H · A · F · P)", align: "right" },
                ].map((col) => (
                  <th
                    key={col.key}
                    onClick={() => toggleSort(col.key)}
                    data-testid={`sku-sort-${col.key}`}
                    className={`px-4 py-3 cursor-pointer select-none hover:bg-slate-100 whitespace-nowrap ${col.align === "right" ? "text-right" : ""}`}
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
                  <td colSpan={16} className="px-4 py-10 text-center text-sm text-slate-500 mono">
                    {skus.length === 0 ? "No SKUs yet — upload an Excel or click New SKU" : "No SKUs match your search"}
                  </td>
                </tr>
              ) : filteredSkus.map((s, i) => {
                const expanded = expandedSkuId === s.id;
                const hCount = (s.bom || []).length;
                const aCount = (s.assembly_items || []).length;
                const fCount = (s.fasteners_items || []).length;
                const pCount = (s.packaging_items || []).length;
                const totalBom = hCount + aCount + fCount + pCount;
                return (
                  <React.Fragment key={s.id}>
                    <tr className={`border-b border-slate-100 hover:bg-slate-50 ${expanded ? "bg-blue-50/40" : i % 2 ? "bg-slate-50/30" : ""}`}>
                      <td className="px-2 py-3 align-top">
                        <button
                          data-testid={`sku-expand-${s.code}`}
                          onClick={() => toggleExpand(s.id)}
                          disabled={totalBom === 0}
                          className={`p-1 rounded-none ${totalBom === 0 ? "text-slate-300 cursor-not-allowed" : "text-slate-500 hover:text-[#0052CC] hover:bg-blue-50"}`}
                          title={totalBom === 0 ? "No BOM lines on this SKU" : (expanded ? "Collapse BOM details" : "Show BOM details")}
                        >
                          {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                        </button>
                      </td>
                      <td className="px-4 py-3 text-xs whitespace-nowrap">
                        {s.client_code ? (
                          <span><span className="mono font-bold text-slate-900">{s.client_code}</span> <span className="text-slate-500">{s.client_name}</span></span>
                        ) : <span className="text-slate-300 mono">—</span>}
                      </td>
                      <td className="px-4 py-3 mono font-bold text-slate-900 whitespace-nowrap">{s.code}</td>
                      <td className="px-4 py-3 text-slate-800 whitespace-nowrap">{s.name}</td>
                      <td className="px-4 py-3 mono text-xs whitespace-nowrap">{s.assigned_unique_code || <span className="text-slate-300">—</span>}</td>
                      <td className="px-4 py-3 mono text-xs whitespace-nowrap">{s.factory_code || <span className="text-slate-300">—</span>}</td>
                      <td className="px-4 py-3 mono text-xs whitespace-nowrap">{s.production_category || <span className="text-slate-300">—</span>}</td>
                      <td className="px-4 py-3 mono text-xs whitespace-nowrap">{s.product_type || <span className="text-slate-300">—</span>}</td>
                      <td className="px-4 py-3 mono text-xs whitespace-nowrap">{s.product_unit || <span className="text-slate-300">—</span>}</td>
                      <td className="px-4 py-3 mono text-xs whitespace-nowrap">{s.collection || <span className="text-slate-300">—</span>}</td>
                      <td className="px-4 py-3 mono text-xs whitespace-nowrap">{s.size || <span className="text-slate-300">—</span>}</td>
                      <td className="px-4 py-3 mono text-xs whitespace-nowrap">{s.finish || <span className="text-slate-300">—</span>}</td>
                      <td className="px-4 py-3 text-right mono tabular-nums text-xs">{s.net_weight_kg ? Number(s.net_weight_kg).toFixed(3) : <span className="text-slate-300">—</span>}</td>
                      <td className="px-4 py-3 mono text-xs whitespace-nowrap">{s.actual_ctc || <span className="text-slate-300">—</span>}</td>
                      <td className="px-4 py-3 text-right mono text-xs tabular-nums whitespace-nowrap">
                        <button
                          onClick={() => toggleExpand(s.id)}
                          disabled={totalBom === 0}
                          className={totalBom > 0 ? "hover:underline cursor-pointer" : "cursor-not-allowed"}
                          title="Click to toggle BOM details"
                        >
                          <span className={hCount ? "font-bold text-slate-900" : "text-slate-300"}>{hCount}</span>
                          <span className="text-slate-400"> · </span>
                          <span className={aCount ? "font-bold text-emerald-700" : "text-slate-300"}>{aCount}</span>
                          <span className="text-slate-400"> · </span>
                          <span className={fCount ? "font-bold text-amber-700" : "text-slate-300"}>{fCount}</span>
                          <span className="text-slate-400"> · </span>
                          <span className={pCount ? "font-bold text-blue-700" : "text-slate-300"}>{pCount}</span>
                        </button>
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
                    {expanded && (
                      <tr data-testid={`sku-bom-expanded-${s.code}`} className="bg-slate-50/80 border-b border-slate-200">
                        <td></td>
                        <td colSpan={15} className="p-4">
                          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
                            <BomCard title="Hardware BOM"   accent="slate"   items={s.bom || []} />
                            <BomCard title="Assembly BOM"   accent="emerald" items={s.assembly_items || []} />
                            <BomCard title="Fasteners BOM"  accent="amber"   items={s.fasteners_items || []} />
                            <BomCard title="Packaging BOM"  accent="blue"    items={s.packaging_items || []} />
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
          </div>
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
              <Label className="mono text-[10px] uppercase tracking-widest mb-2 block">Upload Mode</Label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  data-testid="sku-upload-mode-merge"
                  onClick={() => setUploadMode("merge")}
                  className={`text-left border p-3 transition-colors ${
                    uploadMode === "merge"
                      ? "border-[#0052CC] bg-blue-50 ring-1 ring-[#0052CC]"
                      : "border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <div className="font-bold text-sm">Merge</div>
                  <div className="text-[11px] text-slate-600 mt-1 leading-snug">
                    Blank cells preserve existing values. Each BOM tab merges by Component Code (no wipe).
                  </div>
                </button>
                <button
                  type="button"
                  data-testid="sku-upload-mode-replace"
                  onClick={() => setUploadMode("replace")}
                  className={`text-left border p-3 transition-colors ${
                    uploadMode === "replace"
                      ? "border-red-500 bg-red-50 ring-1 ring-red-500"
                      : "border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <div className="font-bold text-sm">Replace (Complete)</div>
                  <div className="text-[11px] text-slate-600 mt-1 leading-snug">
                    File content fully overwrites each matched SKU. Blank cells wipe values. <span className="text-red-700 font-bold">BOM tabs absent in the file will be cleared on the SKU.</span>
                  </div>
                </button>
              </div>
              <p className="text-[10px] text-slate-500 mt-2 mono leading-snug">
                Both modes only touch SKUs whose Code appears in the file. SKUs not in the file are untouched.
              </p>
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
                  <div><span className="mono text-slate-500">Mode:</span> <span className={`font-bold mono text-[10px] uppercase tracking-widest ${uploadResult.mode === "replace" ? "text-red-700" : "text-blue-700"}`}>{uploadResult.mode || "merge"}</span></div>
                  <div><span className="mono text-slate-500">Created:</span> <span className="font-bold text-emerald-700 mono tabular-nums">{uploadResult.created}</span></div>
                  <div><span className="mono text-slate-500">{uploadResult.mode === "replace" ? "Replaced" : "Updated"}:</span> <span className="font-bold text-blue-700 mono tabular-nums">{uploadResult.updated}</span></div>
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
                <Field label="Client" className="col-span-2">
                  <select
                    data-testid="sku-form-client"
                    value={form.client_id || ""}
                    onChange={(e) => setForm({ ...form, client_id: e.target.value })}
                    className="h-10 w-full border border-slate-300 rounded-none bg-white px-2 text-sm font-mono"
                  >
                    <option value="">— No client (leave unlinked) —</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>{c.code} · {c.name}</option>
                    ))}
                  </select>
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
              </div>
            </FormSection>

            {/* BOM lines are managed exclusively via the SKU Master Excel BOM tabs. */}
            {editing && (
              <div className="bg-slate-50 border border-slate-200 px-3 py-2 text-[11px] text-slate-600 mono leading-relaxed">
                <span className="font-bold text-slate-700">BOM items</span> (Hardware · Assembly · Fasteners · Packaging) are managed via the SKU Master Excel BOM tabs. Current:{' '}
                <span className="font-bold">{(form.bom || []).length}</span> H ·{' '}
                <span className="font-bold">{(form.assembly_items || []).length}</span> A ·{' '}
                <span className="font-bold">{(form.fasteners_items || []).length}</span> F ·{' '}
                <span className="font-bold">{(form.packaging_items || []).length}</span> P (preserved on save).
              </div>
            )}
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

function BomCard({ title, items, accent = "slate" }) {
  const accentMap = {
    slate:   "border-l-slate-400  text-slate-700",
    emerald: "border-l-emerald-500 text-emerald-700",
    amber:   "border-l-amber-500   text-amber-700",
    blue:    "border-l-blue-500    text-blue-700",
  };
  return (
    <div className={`bg-white border border-slate-200 border-l-4 ${accentMap[accent]}`}>
      <div className="px-3 py-2 border-b border-slate-100 flex items-center justify-between">
        <div className="mono text-[10px] uppercase tracking-widest font-bold">{title}</div>
        <div className="mono text-[10px] text-slate-500 tabular-nums">
          {items.length} line{items.length === 1 ? "" : "s"}
        </div>
      </div>
      {items.length === 0 ? (
        <div className="px-3 py-3 text-[11px] text-slate-400 mono italic">No lines</div>
      ) : (
        <table className="w-full text-xs">
          <thead className="bg-slate-50">
            <tr className="text-left mono text-[9px] uppercase tracking-widest text-slate-500">
              <th className="px-3 py-1.5">Code</th>
              <th className="px-3 py-1.5">Name</th>
              <th className="px-3 py-1.5 text-right">Qty</th>
            </tr>
          </thead>
          <tbody>
            {items.map((it, i) => (
              <tr key={`${it.component_id || it.component_code}-${i}`} className="border-t border-slate-100">
                <td className="px-3 py-1.5 mono font-bold text-slate-900 whitespace-nowrap">{it.component_code}</td>
                <td className="px-3 py-1.5 text-slate-700">{it.component_name}</td>
                <td className="px-3 py-1.5 text-right mono tabular-nums">{it.qty_per_sku}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
