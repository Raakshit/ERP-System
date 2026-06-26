import { useEffect, useState } from "react";
import api from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Plus, Trash2, Pencil, Package, Upload, Download, Loader2, Search } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";

const empty = {
  code: "", name: "", type: "", size: "", material: "",
  weight_grams: 0, dimensions: "", description: "",
};

const TYPES = ["HM Bag", "LD Polybag", "Inner Box", "Carton", "Bubble Wrap", "Tape", "Label", "Other"];

export default function Packagings() {
  const { user } = useAuth();
  const canEdit = ["admin", "supervisor"].includes(user?.role);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(empty);
  const [search, setSearch] = useState("");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFile, setUploadFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [uploadResult, setUploadResult] = useState(null);

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await api.get("/packagings");
      setItems(data);
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const startCreate = () => { setEditing(null); setForm(empty); setOpen(true); };
  const startEdit = (p) => {
    setEditing(p);
    setForm({
      code: p.code, name: p.name, type: p.type || "", size: p.size || "",
      material: p.material || "", weight_grams: p.weight_grams || 0,
      dimensions: p.dimensions || "", description: p.description || "",
    });
    setOpen(true);
  };

  const save = async () => {
    try {
      if (!form.code || !form.name) { toast.error("Code and name required"); return; }
      const payload = { ...form, weight_grams: parseFloat(form.weight_grams) || 0 };
      if (editing) {
        await api.put(`/packagings/${editing.id}`, payload);
        toast.success("Packaging updated");
      } else {
        await api.post("/packagings", payload);
        toast.success("Packaging created");
      }
      setOpen(false);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Save failed");
    }
  };

  const remove = async (id) => {
    if (!confirm("Delete this packaging item?")) return;
    try {
      await api.delete(`/packagings/${id}`);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Delete failed");
    }
  };

  const removeAll = async () => {
    if (!confirm(`Delete ALL ${items.length} packaging items? This cannot be undone.\n\nSKUs that reference these will keep their packaging history but may show "missing packaging" warnings.`)) return;
    if (!confirm("Are you absolutely sure? This will wipe the entire Packaging Master.")) return;
    try {
      const { data } = await api.delete("/packagings");
      toast.success(`Deleted ${data.deleted} packagings`);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Delete failed");
    }
  };

  const downloadTemplate = async () => {
    try {
      const res = await api.get("/packagings/sample-template", { responseType: "blob" });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = "packaging_master_template.xlsx";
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
      const { data } = await api.post("/packagings/upload", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setUploadResult(data);
      toast.success(`${data.created} created · ${data.updated} updated`);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const filtered = (() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter((p) =>
      [p.code, p.name, p.type, p.size, p.material, p.dimensions, p.description]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  })();

  return (
    <div data-testid="packagings-page">
      <div className="px-6 lg:px-10 py-8 border-b border-slate-200 bg-white flex items-center justify-between">
        <div>
          <div className="mono text-[10px] uppercase tracking-[0.3em] text-slate-500">── Master Data</div>
          <h1 className="display text-3xl lg:text-4xl font-black tracking-tighter text-slate-900 mt-2">Packaging Master</h1>
          <p className="text-sm text-slate-600 mt-1">HM bags, LD polybags, inner boxes, master cartons & other packing materials used to ship SKUs.</p>
        </div>
        <div className="flex items-center gap-2">
          <Button data-testid="pkg-template-btn" onClick={downloadTemplate} variant="outline" className="rounded-none">
            <Download className="h-4 w-4 mr-2" /> Template
          </Button>
          {canEdit && (
            <Button data-testid="pkg-upload-open-btn" onClick={() => { setUploadFile(null); setUploadResult(null); setUploadOpen(true); }} variant="outline" className="rounded-none">
              <Upload className="h-4 w-4 mr-2" /> Upload Excel
            </Button>
          )}
          {canEdit && (
            <Button onClick={startCreate} data-testid="add-pkg-btn" className="rounded-none bg-[#0052CC] hover:bg-[#0043A6]">
              <Plus className="h-4 w-4 mr-2" /> New Packaging
            </Button>
          )}
          {user?.role === "admin" && items.length > 0 && (
            <Button
              data-testid="pkg-delete-all-btn"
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
        <div className="mb-5 flex items-center gap-3 flex-wrap">
          <div className="relative flex-1 min-w-[280px] max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <Input
              data-testid="pkg-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search code, name, type, material…"
              className="rounded-none pl-10 h-10"
            />
          </div>
          <span className="mono text-[10px] uppercase tracking-widest text-slate-500">
            {filtered.length} / {items.length}
          </span>
        </div>

        {loading ? (
          <div className="text-slate-500 mono text-xs uppercase tracking-widest">Loading…</div>
        ) : items.length === 0 ? (
          <Card className="rounded-none border-slate-200 p-10 text-center">
            <Package className="h-10 w-10 text-slate-400 mx-auto" />
            <div className="display text-lg font-bold mt-3 text-slate-900">No packaging items yet</div>
            <div className="text-sm text-slate-500 mt-1">Add your first packaging material (e.g. HM bag, LD polybag, inner box, carton).</div>
          </Card>
        ) : (
          <Card className="rounded-none border-slate-200 overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                  <th className="px-4 py-3">Code</th>
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Size</th>
                  <th className="px-4 py-3">Material</th>
                  <th className="px-4 py-3 text-right">Wt (g)</th>
                  <th className="px-4 py-3">Dimensions</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((p, i) => (
                  <tr key={p.id} data-testid={`pkg-row-${p.code}`} className={`border-b border-slate-100 hover:bg-slate-50 ${i % 2 ? "bg-slate-50/30" : ""}`}>
                    <td className="px-4 py-3 mono font-bold text-slate-900">{p.code}</td>
                    <td className="px-4 py-3 font-semibold text-slate-800">{p.name}</td>
                    <td className="px-4 py-3 text-xs mono">{p.type || "—"}</td>
                    <td className="px-4 py-3 text-xs mono">{p.size || "—"}</td>
                    <td className="px-4 py-3 text-xs">{p.material || "—"}</td>
                    <td className="px-4 py-3 text-right mono tabular-nums">{p.weight_grams || "—"}</td>
                    <td className="px-4 py-3 text-xs mono">{p.dimensions || "—"}</td>
                    <td className="px-4 py-3 text-right">
                      {canEdit && (
                        <div className="flex justify-end gap-1">
                          <button data-testid={`pkg-edit-${p.code}`} onClick={() => startEdit(p)} className="p-1.5 text-slate-500 hover:text-[#0052CC]">
                            <Pencil className="h-4 w-4" />
                          </button>
                          {user?.role === "admin" && (
                            <button data-testid={`pkg-delete-${p.code}`} onClick={() => remove(p.id)} className="p-1.5 text-slate-500 hover:text-red-600">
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

      <Dialog open={uploadOpen} onOpenChange={setUploadOpen}>
        <DialogContent className="rounded-none max-w-lg">
          <DialogHeader>
            <DialogTitle className="display font-bold tracking-tight">Bulk Upload Packaging Master</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="bg-slate-50 border border-slate-200 p-3 text-xs text-slate-700 mono leading-relaxed">
              Columns: <span className="font-bold">Code · Name · Type · Size · Material · Weight (g) · Dimensions · Description</span><br />
              <span className="text-emerald-700 font-bold">MERGE MODE:</span> New codes are added · For existing codes, only non-empty cells overwrite — blanks preserve existing data.
            </div>
            <Input
              data-testid="pkg-upload-input"
              type="file"
              accept=".xlsx"
              onChange={(e) => { setUploadFile(e.target.files?.[0] || null); setUploadResult(null); }}
              className="rounded-none"
            />
            {uploadResult && (
              <div className="border border-slate-200 p-3 text-xs flex items-center gap-4" data-testid="pkg-upload-result">
                <div><span className="mono text-slate-500">Created:</span> <span className="font-bold text-emerald-700 mono tabular-nums">{uploadResult.created}</span></div>
                <div><span className="mono text-slate-500">Updated:</span> <span className="font-bold text-blue-700 mono tabular-nums">{uploadResult.updated}</span></div>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              data-testid="pkg-upload-submit"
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
        <DialogContent className="rounded-none max-w-xl">
          <DialogHeader>
            <DialogTitle className="display font-bold tracking-tight">
              {editing ? "Edit Packaging" : "New Packaging"}
            </DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Code *</Label>
              <Input
                data-testid="pkg-form-code"
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                className="mt-1 rounded-none uppercase mono"
                placeholder="e.g. PKG-HMBAG-S"
              />
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Name *</Label>
              <Input
                data-testid="pkg-form-name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="mt-1 rounded-none"
                placeholder="e.g. HM Bag Small"
              />
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Type</Label>
              <select
                data-testid="pkg-form-type"
                value={form.type}
                onChange={(e) => setForm({ ...form, type: e.target.value })}
                className="mt-1 w-full h-10 border border-slate-300 rounded-none bg-white px-2 text-sm font-mono"
              >
                <option value="">— Select type —</option>
                {TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Size</Label>
              <Input
                value={form.size}
                onChange={(e) => setForm({ ...form, size: e.target.value })}
                className="mt-1 rounded-none"
                placeholder="e.g. S / M / L / 20"
              />
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Material</Label>
              <Input
                value={form.material}
                onChange={(e) => setForm({ ...form, material: e.target.value })}
                className="mt-1 rounded-none"
                placeholder="e.g. HDPE / LDPE / Corrugated"
              />
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Weight (g)</Label>
              <Input
                type="number"
                step="0.01"
                value={form.weight_grams}
                onChange={(e) => setForm({ ...form, weight_grams: e.target.value })}
                className="mt-1 rounded-none"
              />
            </div>
            <div className="col-span-2">
              <Label className="mono text-[10px] uppercase tracking-widest">Dimensions</Label>
              <Input
                value={form.dimensions}
                onChange={(e) => setForm({ ...form, dimensions: e.target.value })}
                className="mt-1 rounded-none"
                placeholder='e.g. 30x10x5 cm'
              />
            </div>
            <div className="col-span-2">
              <Label className="mono text-[10px] uppercase tracking-widest">Description</Label>
              <Textarea
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                className="mt-1 rounded-none"
                rows={2}
              />
            </div>
          </div>
          <DialogFooter>
            <Button data-testid="pkg-form-save" onClick={save} className="rounded-none bg-[#0052CC] hover:bg-[#0043A6] w-full h-11">
              {editing ? "Save Changes" : "Create Packaging"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
