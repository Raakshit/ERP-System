import { useEffect, useRef, useState } from "react";
import api from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter,
} from "@/components/ui/dialog";
import { Plus, Trash2, Pencil, Upload, Image as ImageIcon, Download, Loader2, Settings, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import AuthImage from "@/components/AuthImage";
import ApplyComponentDialog from "@/components/ApplyComponentDialog";
import { COMPONENT_CATEGORIES } from "@/lib/constants";

const emptyForm = {
  code: "", name: "", description: "",
  category: "Hardware", subtype: "",
  material: "", weight_kg: 0, length_mm: 0, width_mm: 0, height_mm: 0,
  attributes: {},
  preferred_supplier_id: "",
};

export default function Components() {
  const { user } = useAuth();
  const canEdit = ["admin", "supervisor"].includes(user?.role);
  const [items, setItems] = useState([]);
  const [subtypes, setSubtypes] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [step, setStep] = useState(1); // 1 = category, 2 = subtype (if needed), 3 = full form
  const fileInputs = useRef({});
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFile, setUploadFile] = useState(null);
  const [uploadMode, setUploadMode] = useState("merge");
  const [uploading, setUploading] = useState(false);
  const [uploadResult, setUploadResult] = useState(null);
  const [filter, setFilter] = useState("All");
  const [subtypeFilter, setSubtypeFilter] = useState("All");
  const [subtypesOpen, setSubtypesOpen] = useState(false);
  // Apply-to-SKUs dialog state
  const [skusForApply, setSkusForApply] = useState([]);
  const [clientsForApply, setClientsForApply] = useState([]);
  const [applyComp, setApplyComp] = useState(null);

  const load = async () => {
    const [c, s, sup] = await Promise.all([
      api.get("/components"),
      api.get("/component-subtypes"),
      api.get("/suppliers"),
    ]);
    setItems(c.data);
    setSubtypes(s.data);
    setSuppliers(sup.data || []);
  };
  useEffect(() => { load(); }, []);

  // Lazy-load SKUs + clients only when the user first opens an apply dialog
  const openApply = async (c) => {
    if (skusForApply.length === 0) {
      try {
        const [skuRes, cliRes] = await Promise.all([
          api.get("/skus"),
          api.get("/clients"),
        ]);
        setSkusForApply(skuRes.data || []);
        setClientsForApply(cliRes.data || []);
      } catch (e) {
        toast.error(e.response?.data?.detail || "Failed to load SKUs / clients");
        return;
      }
    }
    setApplyComp(c);
  };

  const startCreate = () => {
    setEditing(null);
    setForm({ ...emptyForm, category: filter !== "All" ? filter : "Hardware" });
    setStep(1);
    setOpen(true);
  };
  const startEdit = (c) => {
    setEditing(c);
    setForm({
      code: c.code, name: c.name, description: c.description || "",
      category: c.category || "Hardware",
      subtype: c.subtype || "",
      material: c.material || "",
      weight_kg: c.weight_kg || 0,
      length_mm: c.length_mm || 0,
      width_mm: c.width_mm || 0,
      height_mm: c.height_mm || 0,
      attributes: c.attributes || {},
      preferred_supplier_id: c.preferred_supplier_id || "",
    });
    setStep(3);
    setOpen(true);
  };

  // Subtype helpers
  const subtypesForCategory = (cat) => subtypes.filter((s) => s.category === cat);
  const subtypeFields = (() => {
    if (form.category === "Hardware") return [];
    const found = subtypes.find((s) => s.category === form.category && s.name === form.subtype);
    return found?.fields || [];
  })();

  const save = async () => {
    try {
      if (!form.code || !form.name) { toast.error("Code and name required"); return; }
      const payload = {
        ...form,
        weight_kg: parseFloat(form.weight_kg) || 0,
        length_mm: parseFloat(form.length_mm) || 0,
        width_mm: parseFloat(form.width_mm) || 0,
        height_mm: parseFloat(form.height_mm) || 0,
        preferred_supplier_id: form.preferred_supplier_id || "",
      };
      if (editing) {
        await api.put(`/components/${editing.id}`, payload);
        toast.success("Component updated");
      } else {
        await api.post("/components", payload);
        toast.success("Component created");
      }
      setOpen(false);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Save failed");
    }
  };

  const remove = async (id) => {
    if (!confirm("Delete this component?")) return;
    await api.delete(`/components/${id}`);
    load();
  };

  const removeAll = async () => {
    if (!confirm(`Delete ALL ${items.length} components? This cannot be undone.\n\nSKUs that reference these components will keep their BOM history but may show "missing component" warnings.`)) return;
    if (!confirm("Are you absolutely sure? This will wipe the entire Component Master.")) return;
    try {
      const { data } = await api.delete("/components");
      toast.success(`Deleted ${data.deleted} components`);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Delete failed");
    }
  };

  const uploadPhoto = async (id, file, isPrimary = false) => {
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    form.append("is_primary", isPrimary);
    try {
      await api.post(`/components/${id}/photo`, form, { headers: { "Content-Type": "multipart/form-data" } });
      toast.success("Photo uploaded — AI will improve over time");
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Upload failed");
    }
  };

  const downloadTemplate = async () => {
    try {
      const res = await api.get("/components/sample-template", { responseType: "blob" });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = "component_master_template.xlsx";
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
      fd.append("mode", uploadMode);
      const { data } = await api.post("/components/upload", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setUploadResult(data);
      const tag = uploadMode === "replace" ? "replaced" : "updated";
      const msg = `${data.created} created · ${data.updated} ${tag}`;
      if (data.duplicates_in_file?.length) {
        toast.warning(msg + " · duplicates skipped");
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
    <div data-testid="components-page">
      <div className="px-6 lg:px-10 py-8 border-b border-slate-200 bg-white flex items-center justify-between">
        <div>
          <div className="mono text-[10px] uppercase tracking-[0.3em] text-slate-500">── Master Data</div>
          <h1 className="display text-3xl lg:text-4xl font-black tracking-tighter text-slate-900 mt-2">Component Master</h1>
          <p className="text-sm text-slate-600 mt-1">Upload training photos to improve AI recognition accuracy.</p>
        </div>
        <div className="flex items-center gap-2">
          <Button data-testid="comp-template-btn" onClick={downloadTemplate} variant="outline" className="rounded-none">
            <Download className="h-4 w-4 mr-2" /> Template
          </Button>
          {canEdit && (
            <Button
              data-testid="comp-upload-open-btn"
              onClick={() => { setUploadFile(null); setUploadResult(null); setUploadMode("merge"); setUploadOpen(true); }}
              variant="outline"
              className="rounded-none"
            >
              <Upload className="h-4 w-4 mr-2" /> Upload Excel
            </Button>
          )}
          {canEdit && (
            <Button onClick={startCreate} data-testid="add-component-btn" className="rounded-none bg-[#0052CC] hover:bg-[#0043A6]">
              <Plus className="h-4 w-4 mr-2" /> New Component
            </Button>
          )}
          {user?.role === "admin" && items.length > 0 && (
            <Button
              data-testid="comp-delete-all-btn"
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
        {/* Category filter chips */}
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mr-2">Category:</div>
          {["All", ...COMPONENT_CATEGORIES].map((cat) => {
            const count = cat === "All"
              ? items.length
              : items.filter((c) => (c.category || "") === cat).length;
            const active = filter === cat;
            return (
              <button
                key={cat}
                data-testid={`filter-${cat.replace(/\s+/g, "-").toLowerCase()}`}
                onClick={() => { setFilter(cat); setSubtypeFilter("All"); }}
                className={`mono text-[11px] uppercase tracking-widest px-3 py-2 border transition-colors ${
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

        {/* Subtype filter chips — appear only when a specific category is selected.
            Only show subtypes that exist in the canonical master list (managed via
            the "Manage subtypes" dialog). Stray subtypes that may have slipped onto
            components via Excel upload or legacy seed data are intentionally NOT
            surfaced as chips — they still display on the card itself, but the user
            controls which subtypes are "valid" via the master. */}
        {filter !== "All" && (() => {
          const itemsInCat = items.filter((c) => (c.category || "") === filter);
          const allSubs = subtypes
            .filter((s) => s.category === filter)
            .map((s) => s.name);
          if (allSubs.length === 0) return null;
          const noSubtypeCount = itemsInCat.filter((c) => !c.subtype).length;
          return (
            <div className="flex flex-wrap items-center gap-2 mb-6 pl-3 border-l-2 border-l-[#0052CC]" data-testid="subtype-filter-row">
              <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mr-2">Subtype:</div>
              <button
                data-testid="subfilter-all"
                onClick={() => setSubtypeFilter("All")}
                className={`mono text-[11px] uppercase tracking-widest px-3 py-2 border transition-colors ${
                  subtypeFilter === "All"
                    ? "bg-slate-900 border-slate-900 text-white"
                    : "bg-white border-slate-300 text-slate-700 hover:bg-slate-50"
                }`}
              >
                All <span className="ml-1 tabular-nums opacity-75">{itemsInCat.length}</span>
              </button>
              {allSubs.map((sub) => {
                const count = itemsInCat.filter((c) => (c.subtype || "") === sub).length;
                const active = subtypeFilter === sub;
                return (
                  <button
                    key={sub}
                    data-testid={`subfilter-${sub.replace(/\s+/g, "-").toLowerCase()}`}
                    onClick={() => setSubtypeFilter(sub)}
                    className={`mono text-[11px] uppercase tracking-widest px-3 py-2 border transition-colors ${
                      active
                        ? "bg-slate-900 border-slate-900 text-white"
                        : count === 0
                          ? "bg-slate-50 border-slate-200 text-slate-400 hover:bg-slate-100"
                          : "bg-white border-slate-300 text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {sub} <span className="ml-1 tabular-nums opacity-75">{count}</span>
                  </button>
                );
              })}
              {noSubtypeCount > 0 && (
                <button
                  data-testid="subfilter-none"
                  onClick={() => setSubtypeFilter("__none__")}
                  className={`mono text-[11px] uppercase tracking-widest px-3 py-2 border transition-colors ${
                    subtypeFilter === "__none__"
                      ? "bg-slate-900 border-slate-900 text-white"
                      : "bg-white border-slate-300 text-slate-500 italic hover:bg-slate-50"
                  }`}
                  title="Items in this category that have no subtype assigned"
                >
                  No subtype <span className="ml-1 tabular-nums opacity-75">{noSubtypeCount}</span>
                </button>
              )}
            </div>
          );
        })()}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {items
            .filter((c) => filter === "All" || (c.category || "") === filter)
            .filter((c) => {
              if (filter === "All" || subtypeFilter === "All") return true;
              if (subtypeFilter === "__none__") return !c.subtype;
              return (c.subtype || "") === subtypeFilter;
            })
            .map((c) => (
            <Card key={c.id} data-testid={`component-card-${c.code}`} className="rounded-none border-slate-200 overflow-hidden flex flex-col">
              <div className="aspect-video bg-slate-100 relative">
                {c.primary_photo ? (
                  <AuthImage path={c.primary_photo} alt={c.name} className="w-full h-full object-cover" fallback={<ImageIcon className="h-10 w-10 text-slate-300" />} />
                ) : (
                  <div className="flex items-center justify-center h-full text-slate-300">
                    <ImageIcon className="h-12 w-12" strokeWidth={1.5} />
                  </div>
                )}
                <div className="absolute top-2 right-2 mono text-[9px] uppercase tracking-widest bg-white/95 px-2 py-1 text-slate-700">
                  {c.training_photos.length} photo{c.training_photos.length !== 1 ? "s" : ""}
                </div>
              </div>
              <div className="p-4 flex-1 flex flex-col">
                <div className="flex items-center gap-2">
                  <div className="mono text-[10px] uppercase tracking-widest text-slate-500">{c.category || "Uncategorized"}</div>
                  {c.subtype && (
                    <div className="mono text-[9px] uppercase tracking-widest border border-slate-300 text-slate-600 px-1.5 py-0.5">
                      {c.subtype}
                    </div>
                  )}
                </div>
                <div className="display font-bold text-base text-slate-900 mt-1">{c.code}</div>
                <div className="text-sm text-slate-700 mt-0.5">{c.name}</div>
                {c.description && <div className="text-xs text-slate-500 mt-2 line-clamp-2">{c.description}</div>}

                {canEdit && (
                  <div className="flex items-center gap-2 mt-4 pt-3 border-t border-slate-100">
                    <input
                      type="file"
                      accept="image/*"
                      ref={(el) => (fileInputs.current[c.id] = el)}
                      onChange={(e) => uploadPhoto(c.id, e.target.files?.[0], !c.primary_photo)}
                      className="hidden"
                    />
                    <button
                      data-testid={`upload-photo-${c.code}`}
                      onClick={() => fileInputs.current[c.id]?.click()}
                      className="flex-1 mono text-[10px] uppercase tracking-widest border border-slate-300 py-2 hover:bg-slate-50"
                    >
                      <Upload className="h-3 w-3 inline mr-1" /> Train Photo
                    </button>
                    <button
                      data-testid={`component-apply-${c.code}`}
                      onClick={() => openApply(c)}
                      title="Apply to SKUs"
                      className="p-2 text-slate-500 hover:text-[#0052CC] border border-slate-300"
                    >
                      <Wand2 className="h-3.5 w-3.5" />
                    </button>
                    <button data-testid={`component-edit-${c.code}`} onClick={() => startEdit(c)} className="p-2 text-slate-500 hover:text-[#0052CC] border border-slate-300">
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    {user?.role === "admin" && (
                      <button data-testid={`component-delete-${c.code}`} onClick={() => remove(c.id)} className="p-2 text-slate-500 hover:text-red-600 border border-slate-300">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            </Card>
          ))}
        </div>
      </div>

      <ApplyComponentDialog
        open={!!applyComp}
        onOpenChange={(v) => { if (!v) setApplyComp(null); }}
        component={applyComp}
        skus={skusForApply}
        clients={clientsForApply}
        onApplied={() => { /* SKUs cache stays — no reload needed for component list */ }}
      />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="rounded-none max-w-lg max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="display font-bold tracking-tight">
              {editing ? "Edit Component" : `New Component${step > 1 ? ` — ${form.category}` : ""}${form.subtype && step > 2 ? ` · ${form.subtype}` : ""}`}
            </DialogTitle>
          </DialogHeader>

          {/* STEP 1 — Pick category */}
          {step === 1 && (
            <div className="space-y-3">
              <div className="mono text-[10px] uppercase tracking-widest text-slate-500">Step 1 of {form.category === "Hardware" ? "2" : "3"} — Component Type</div>
              <div className="grid grid-cols-2 gap-3">
                {COMPONENT_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    data-testid={`comp-cat-${cat.toLowerCase()}`}
                    onClick={() => setForm({ ...form, category: cat, subtype: "", attributes: {} })}
                    className={`border p-4 text-left transition-colors ${
                      form.category === cat
                        ? "border-[#0052CC] bg-blue-50 ring-2 ring-[#0052CC]/20"
                        : "border-slate-300 hover:bg-slate-50"
                    }`}
                  >
                    <div className="display font-bold text-slate-900">{cat}</div>
                    <div className="text-xs text-slate-500 mt-1">
                      {cat === "Hardware" && "Cast/forged/machined parts"}
                      {cat === "Assembly" && "Washers, springs, circlips, pins…"}
                      {cat === "Fasteners" && "Screws, bolts, nuts"}
                      {cat === "Packaging" && "HM Bag, polybag, inner box, carton…"}
                    </div>
                  </button>
                ))}
              </div>
              <DialogFooter>
                <Button onClick={() => setStep(form.category === "Hardware" ? 3 : 2)} data-testid="comp-step1-next" className="rounded-none bg-[#0052CC] hover:bg-[#0043A6] w-full h-11">
                  Continue →
                </Button>
              </DialogFooter>
            </div>
          )}

          {/* STEP 2 — Pick subtype (Assembly / Fasteners / Packaging only) */}
          {step === 2 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="mono text-[10px] uppercase tracking-widest text-slate-500">Step 2 of 3 — {form.category} Type</div>
                <button
                  data-testid="comp-manage-subtypes"
                  onClick={() => setSubtypesOpen(true)}
                  className="mono text-[10px] uppercase tracking-widest text-slate-500 hover:text-[#0052CC] inline-flex items-center gap-1"
                >
                  <Settings className="h-3 w-3" /> Manage Subtypes
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2 max-h-96 overflow-y-auto">
                {subtypesForCategory(form.category).map((s) => (
                  <button
                    key={s.id}
                    data-testid={`comp-subtype-${s.name.replace(/\s+/g, "-").toLowerCase()}`}
                    onClick={() => setForm({ ...form, subtype: s.name })}
                    className={`border p-3 text-left transition-colors ${
                      form.subtype === s.name
                        ? "border-[#0052CC] bg-blue-50 ring-2 ring-[#0052CC]/20"
                        : "border-slate-300 hover:bg-slate-50"
                    }`}
                  >
                    <div className="display font-bold text-sm text-slate-900">{s.name}</div>
                    <div className="text-[10px] text-slate-500 mt-1 mono">
                      {s.fields.length} field{s.fields.length !== 1 ? "s" : ""}
                    </div>
                  </button>
                ))}
                {subtypesForCategory(form.category).length === 0 && (
                  <div className="col-span-2 text-sm text-slate-500 text-center py-6 mono">
                    No subtypes yet. Click &quot;Manage Subtypes&quot; to add one.
                  </div>
                )}
              </div>
              <DialogFooter className="gap-2">
                <Button onClick={() => setStep(1)} variant="outline" className="rounded-none flex-1 h-11">← Back</Button>
                <Button
                  onClick={() => setStep(3)}
                  disabled={!form.subtype}
                  data-testid="comp-step2-next"
                  className="rounded-none bg-[#0052CC] hover:bg-[#0043A6] flex-1 h-11"
                >
                  Continue →
                </Button>
              </DialogFooter>
            </div>
          )}

          {/* STEP 3 — Fill details */}
          {step === 3 && (
            <div className="space-y-3">
              <div className="mono text-[10px] uppercase tracking-widest text-slate-500">
                {editing ? "Edit Details" : `Step ${form.category === "Hardware" ? "2 of 2" : "3 of 3"} — Details`}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="mono text-[10px] uppercase tracking-widest">Code *</Label>
                  <Input data-testid="comp-form-code" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} className="mt-1 rounded-none" />
                </div>
                <div>
                  <Label className="mono text-[10px] uppercase tracking-widest">Name *</Label>
                  <Input data-testid="comp-form-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="mt-1 rounded-none" />
                </div>
                <div className="col-span-2">
                  <Label className="mono text-[10px] uppercase tracking-widest">Description</Label>
                  <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="mt-1 rounded-none" rows={2} />
                </div>
                {/* Core dimensional fields — present on all categories (match Excel template columns) */}
                <div>
                  <Label className="mono text-[10px] uppercase tracking-widest">Material</Label>
                  <Input data-testid="comp-form-material" value={form.material} onChange={(e) => setForm({ ...form, material: e.target.value })} className="mt-1 rounded-none" placeholder="e.g. Brass / Steel / HDPE" />
                </div>
                <div>
                  <Label className="mono text-[10px] uppercase tracking-widest">Weight (kg)</Label>
                  <Input data-testid="comp-form-weight" type="number" step="0.001" value={form.weight_kg} onChange={(e) => setForm({ ...form, weight_kg: e.target.value })} className="mt-1 rounded-none" />
                </div>
                <div>
                  <Label className="mono text-[10px] uppercase tracking-widest">Length (mm)</Label>
                  <Input data-testid="comp-form-length" type="number" step="0.1" value={form.length_mm} onChange={(e) => setForm({ ...form, length_mm: e.target.value })} className="mt-1 rounded-none" />
                </div>
                <div>
                  <Label className="mono text-[10px] uppercase tracking-widest">Width (mm)</Label>
                  <Input data-testid="comp-form-width" type="number" step="0.1" value={form.width_mm} onChange={(e) => setForm({ ...form, width_mm: e.target.value })} className="mt-1 rounded-none" />
                </div>
                <div className="col-span-2">
                  <Label className="mono text-[10px] uppercase tracking-widest">Height (mm)</Label>
                  <Input data-testid="comp-form-height" type="number" step="0.1" value={form.height_mm} onChange={(e) => setForm({ ...form, height_mm: e.target.value })} className="mt-1 rounded-none" />
                </div>
                {/* Default Supplier — auto-selected when creating SPOs from Shortages / Reorder Planning */}
                <div className="col-span-2 border-t border-slate-200 pt-3 mt-1">
                  <Label className="mono text-[10px] uppercase tracking-widest">Default Supplier</Label>
                  <select
                    data-testid="comp-form-default-supplier"
                    value={form.preferred_supplier_id || ""}
                    onChange={(e) => setForm({ ...form, preferred_supplier_id: e.target.value })}
                    className="mt-1 w-full h-10 border border-slate-300 px-2 text-sm bg-white rounded-none"
                  >
                    <option value="">— none —</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>{s.code} · {s.name}</option>
                    ))}
                  </select>
                  <p className="text-[10px] text-slate-500 mt-1 mono">Auto-selected when creating SPOs from Shortages or Reorder Planning. Can always be overridden on the SPO dialog.</p>
                </div>
                {/* Subtype-specific extra attributes (Assembly / Fasteners / Packaging only) */}
                {form.category !== "Hardware" && subtypeFields.length > 0 && (
                  <div className="col-span-2 border-t border-slate-200 pt-3 mt-1">
                    <div className="mono text-[10px] uppercase tracking-widest text-slate-500 mb-2">
                      {form.subtype} — additional attributes
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      {subtypeFields.map((f) => (
                        <div key={f.key} className={subtypeFields.length === 1 ? "col-span-2" : ""}>
                          <Label className="mono text-[10px] uppercase tracking-widest">{f.label}</Label>
                          <Input
                            data-testid={`comp-form-attr-${f.key}`}
                            type={f.type === "number" ? "number" : "text"}
                            step={f.type === "number" ? "any" : undefined}
                            value={form.attributes[f.key] ?? ""}
                            onChange={(e) => setForm({ ...form, attributes: { ...form.attributes, [f.key]: e.target.value } })}
                            className="mt-1 rounded-none"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
              <DialogFooter className="gap-2">
                {!editing && (
                  <Button onClick={() => setStep(form.category === "Hardware" ? 1 : 2)} variant="outline" className="rounded-none flex-1 h-11">← Back</Button>
                )}
                <Button onClick={save} data-testid="comp-form-save" className="rounded-none bg-[#0052CC] hover:bg-[#0043A6] flex-1 h-11">
                  {editing ? "Save Changes" : "Create Component"}
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <SubtypesDialog
        open={subtypesOpen}
        onOpenChange={setSubtypesOpen}
        category={form.category}
        subtypes={subtypes}
        onChange={async () => {
          const { data } = await api.get("/component-subtypes");
          setSubtypes(data);
        }}
        canEdit={canEdit}
      />

      <Dialog open={uploadOpen} onOpenChange={setUploadOpen}>
        <DialogContent className="rounded-none max-w-lg">
          <DialogHeader>
            <DialogTitle className="display font-bold tracking-tight">Bulk Upload Component Master</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="bg-slate-50 border border-slate-200 p-3 text-xs text-slate-700 mono leading-relaxed">
              <div className="font-bold mb-1">Minimal 4-tab workbook — only identification fields:</div>
              <div>• <span className="font-bold">Hardware</span> · Code · Name</div>
              <div>• <span className="font-bold">Assembly · Fasteners · Packaging</span> · Code · Name · Subtype</div>
              <div className="mt-2 text-slate-600">All other details (description, material, weight, dimensions, subtype-specific attributes, photos) are filled in via the app's UI after import.</div>
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest mb-2 block">Upload Mode</Label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  data-testid="comp-upload-mode-merge"
                  onClick={() => setUploadMode("merge")}
                  className={`text-left border p-3 transition-colors ${
                    uploadMode === "merge"
                      ? "border-[#0052CC] bg-blue-50 ring-1 ring-[#0052CC]"
                      : "border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <div className="font-bold text-sm">Merge</div>
                  <div className="text-[11px] text-slate-600 mt-1 leading-snug">
                    Blank cells preserve existing values. Attribute keys merge by key.
                  </div>
                </button>
                <button
                  type="button"
                  data-testid="comp-upload-mode-replace"
                  onClick={() => setUploadMode("replace")}
                  className={`text-left border p-3 transition-colors ${
                    uploadMode === "replace"
                      ? "border-red-500 bg-red-50 ring-1 ring-red-500"
                      : "border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <div className="font-bold text-sm">Replace (Complete)</div>
                  <div className="text-[11px] text-slate-600 mt-1 leading-snug">
                    File content fully overwrites each matched component. Blank cells wipe values. <span className="text-red-700 font-bold">Attributes are replaced entirely.</span>
                  </div>
                </button>
              </div>
              <p className="text-[10px] text-slate-500 mt-2 mono leading-snug">
                Both modes only touch components whose Code appears in the file. Components not in the file are untouched.
              </p>
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Excel File (.xlsx)</Label>
              <Input
                data-testid="comp-upload-input"
                type="file"
                accept=".xlsx"
                onChange={(e) => { setUploadFile(e.target.files?.[0] || null); setUploadResult(null); }}
                className="mt-1 rounded-none"
              />
            </div>
            {uploadResult && (
              <div className="border border-slate-200 p-3 space-y-2 text-xs" data-testid="comp-upload-result">
                <div className="flex items-center gap-4">
                  <div><span className="mono text-slate-500">Mode:</span> <span className={`font-bold mono text-[10px] uppercase tracking-widest ${uploadResult.mode === "replace" ? "text-red-700" : "text-blue-700"}`}>{uploadResult.mode || "merge"}</span></div>
                  <div><span className="mono text-slate-500">Created:</span> <span className="font-bold text-emerald-700 mono tabular-nums">{uploadResult.created}</span></div>
                  <div><span className="mono text-slate-500">{uploadResult.mode === "replace" ? "Replaced" : "Updated"}:</span> <span className="font-bold text-blue-700 mono tabular-nums">{uploadResult.updated}</span></div>
                </div>
                {uploadResult.duplicates_in_file?.length > 0 && (
                  <div>
                    <div className="mono text-[10px] uppercase tracking-widest text-amber-700 mt-2">Duplicate Codes in File (skipped)</div>
                    <ul className="text-[11px] text-slate-700 mono mt-1 max-h-28 overflow-y-auto">
                      {uploadResult.duplicates_in_file.map((m, i) => <li key={i}>· {m}</li>)}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              data-testid="comp-upload-submit"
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
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// SubtypesDialog: manage subtypes (add/delete) for a category
// ─────────────────────────────────────────────────────────────
function SubtypesDialog({ open, onOpenChange, category, subtypes, onChange, canEdit }) {
  const [newName, setNewName] = useState("");
  const [newFields, setNewFields] = useState([{ key: "", label: "", type: "text" }]);

  const cleanFields = () => newFields
    .map((f) => ({ key: (f.key || "").trim(), label: (f.label || "").trim(), type: f.type || "text" }))
    .filter((f) => f.key && f.label);

  const create = async () => {
    if (!newName.trim()) { toast.error("Name required"); return; }
    try {
      await api.post("/component-subtypes", {
        category, name: newName.trim(), fields: cleanFields(),
      });
      toast.success(`Created ${category} subtype "${newName}"`);
      setNewName("");
      setNewFields([{ key: "", label: "", type: "text" }]);
      onChange();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to create subtype");
    }
  };

  const remove = async (id, name) => {
    if (!confirm(`Delete subtype "${name}"? Components using it will keep their data.`)) return;
    try {
      await api.delete(`/component-subtypes/${id}`);
      toast.success("Subtype deleted");
      onChange();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Delete failed");
    }
  };

  const list = subtypes.filter((s) => s.category === category);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-none max-w-2xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="display font-bold tracking-tight">
            Manage {category} Subtypes
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-5">
          <div>
            <div className="mono text-[10px] uppercase tracking-widest text-slate-500 mb-2">Existing</div>
            {list.length === 0 ? (
              <div className="text-sm text-slate-500 mono py-3">No subtypes yet.</div>
            ) : (
              <div className="space-y-1">
                {list.map((s) => (
                  <div key={s.id} className="flex items-center justify-between border border-slate-200 px-3 py-2" data-testid={`subtype-row-${s.name.replace(/\s+/g, "-").toLowerCase()}`}>
                    <div>
                      <div className="font-bold text-slate-900 text-sm">{s.name}</div>
                      <div className="text-[10px] text-slate-500 mono">{s.fields.map((f) => f.label).join(" · ") || "no fields"}</div>
                    </div>
                    {canEdit && (
                      <button data-testid={`subtype-delete-${s.name.replace(/\s+/g, "-").toLowerCase()}`} onClick={() => remove(s.id, s.name)} className="p-1.5 text-slate-400 hover:text-red-600">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {canEdit && (
            <div className="border-t border-slate-200 pt-4">
              <div className="mono text-[10px] uppercase tracking-widest text-slate-700 font-bold mb-2">Add new subtype</div>
              <div className="space-y-3">
                <div>
                  <Label className="mono text-[10px] uppercase tracking-widest">Name</Label>
                  <Input
                    data-testid="new-subtype-name"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    className="mt-1 rounded-none"
                    placeholder={category === "Packaging" ? "e.g. Cellophane Sleeve" : category === "Fasteners" ? "e.g. Self-tapping Screw" : "e.g. Lock Washer"}
                  />
                </div>
                <div>
                  <Label className="mono text-[10px] uppercase tracking-widest mb-1 block">Fields</Label>
                  <div className="space-y-2">
                    {newFields.map((f, i) => (
                      <div key={i} className="grid grid-cols-12 gap-2 items-center">
                        <Input
                          placeholder="key (snake_case)"
                          value={f.key}
                          onChange={(e) => {
                            const arr = [...newFields];
                            arr[i].key = e.target.value;
                            setNewFields(arr);
                          }}
                          className="col-span-4 rounded-none mono text-xs"
                        />
                        <Input
                          placeholder="Label (display name)"
                          value={f.label}
                          onChange={(e) => {
                            const arr = [...newFields];
                            arr[i].label = e.target.value;
                            setNewFields(arr);
                          }}
                          className="col-span-5 rounded-none text-xs"
                        />
                        <select
                          value={f.type}
                          onChange={(e) => {
                            const arr = [...newFields];
                            arr[i].type = e.target.value;
                            setNewFields(arr);
                          }}
                          className="col-span-2 h-10 border border-slate-300 rounded-none bg-white px-2 text-xs font-mono"
                        >
                          <option value="text">text</option>
                          <option value="number">number</option>
                        </select>
                        <button
                          onClick={() => setNewFields(newFields.filter((_, idx) => idx !== i))}
                          className="col-span-1 p-1 text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setNewFields([...newFields, { key: "", label: "", type: "text" }])}
                      className="rounded-none"
                    >
                      <Plus className="h-3 w-3 mr-1" /> Add Field
                    </Button>
                  </div>
                </div>
                <Button onClick={create} data-testid="create-subtype-btn" className="rounded-none bg-[#0052CC] hover:bg-[#0043A6] w-full h-10">
                  Create Subtype
                </Button>
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
