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
import { Plus, Trash2, Pencil, Upload, Image as ImageIcon, Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import AuthImage from "@/components/AuthImage";
import { COMPONENT_CATEGORIES } from "@/lib/constants";

const empty = { code: "", name: "", description: "", category: "Hardware Items" };

export default function Components() {
  const { user } = useAuth();
  const canEdit = ["admin", "supervisor"].includes(user?.role);
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(empty);
  const fileInputs = useRef({});
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFile, setUploadFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [uploadResult, setUploadResult] = useState(null);
  const [filter, setFilter] = useState("All");

  const load = async () => {
    const { data } = await api.get("/components");
    setItems(data);
  };
  useEffect(() => { load(); }, []);

  const startCreate = () => { setEditing(null); setForm({ ...empty, category: filter !== "All" ? filter : "Hardware Items" }); setOpen(true); };
  const startEdit = (c) => {
    setEditing(c);
    setForm({ code: c.code, name: c.name, description: c.description || "", category: c.category || "Hardware Items" });
    setOpen(true);
  };

  const save = async () => {
    try {
      if (!form.code || !form.name) { toast.error("Code and name required"); return; }
      if (editing) {
        await api.put(`/components/${editing.id}`, form);
        toast.success("Component updated");
      } else {
        await api.post("/components", form);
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
      const { data } = await api.post("/components/upload", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setUploadResult(data);
      const msg = `${data.created} created · ${data.updated} updated`;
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
              onClick={() => { setUploadFile(null); setUploadResult(null); setUploadOpen(true); }}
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
        <div className="flex flex-wrap items-center gap-2 mb-6">
          <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mr-2">Filter:</div>
          {["All", ...COMPONENT_CATEGORIES].map((cat) => {
            const count = cat === "All"
              ? items.length
              : items.filter((c) => (c.category || "") === cat).length;
            const active = filter === cat;
            return (
              <button
                key={cat}
                data-testid={`filter-${cat.replace(/\s+/g, "-").toLowerCase()}`}
                onClick={() => setFilter(cat)}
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

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {items.filter((c) => filter === "All" || (c.category || "") === filter).map((c) => (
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
                <div className="mono text-[10px] uppercase tracking-widest text-slate-500">{c.category || "Uncategorized"}</div>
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

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="rounded-none max-w-md">
          <DialogHeader>
            <DialogTitle className="display font-bold tracking-tight">
              {editing ? "Edit Component" : "New Component"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Code *</Label>
              <Input data-testid="comp-form-code" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} className="mt-1 rounded-none" />
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Name *</Label>
              <Input data-testid="comp-form-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="mt-1 rounded-none" />
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Category *</Label>
              <select
                data-testid="comp-form-category"
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                className="mt-1 w-full h-10 border border-slate-300 rounded-none bg-white px-2 text-sm font-mono"
              >
                {COMPONENT_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Description</Label>
              <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="mt-1 rounded-none" rows={3} />
            </div>
          </div>
          <DialogFooter>
            <Button onClick={save} data-testid="comp-form-save" className="rounded-none bg-[#0052CC] hover:bg-[#0043A6] w-full h-11">
              {editing ? "Save Changes" : "Create"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={uploadOpen} onOpenChange={setUploadOpen}>
        <DialogContent className="rounded-none max-w-lg">
          <DialogHeader>
            <DialogTitle className="display font-bold tracking-tight">Bulk Upload Component Master</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="bg-slate-50 border border-slate-200 p-3 text-xs text-slate-700 mono leading-relaxed">
              Columns: <span className="font-bold">Code · Name · Category · Description</span><br />
              <span className="text-emerald-700 font-bold">MERGE MODE:</span> New codes are added · For existing codes, only non-empty cells overwrite — blanks preserve existing data. Training photos must be uploaded individually after import.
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
                  <div><span className="mono text-slate-500">Created:</span> <span className="font-bold text-emerald-700 mono tabular-nums">{uploadResult.created}</span></div>
                  <div><span className="mono text-slate-500">Updated:</span> <span className="font-bold text-blue-700 mono tabular-nums">{uploadResult.updated}</span></div>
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
