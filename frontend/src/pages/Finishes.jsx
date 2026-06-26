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
import { Plus, Trash2, Pencil, Palette } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";

const empty = { code: "", name: "", description: "" };

export default function Finishes() {
  const { user } = useAuth();
  const canEdit = ["admin", "supervisor"].includes(user?.role);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(empty);

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await api.get("/finishes");
      setItems(data);
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const startCreate = () => { setEditing(null); setForm(empty); setOpen(true); };
  const startEdit = (f) => {
    setEditing(f);
    setForm({ code: f.code, name: f.name, description: f.description || "" });
    setOpen(true);
  };

  const save = async () => {
    try {
      if (!form.code || !form.name) { toast.error("Code and name required"); return; }
      if (editing) {
        await api.put(`/finishes/${editing.id}`, form);
        toast.success("Finish updated");
      } else {
        await api.post("/finishes", form);
        toast.success("Finish created");
      }
      setOpen(false);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Save failed");
    }
  };

  const remove = async (id) => {
    if (!confirm("Delete this finish?")) return;
    try {
      await api.delete(`/finishes/${id}`);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Delete failed");
    }
  };

  return (
    <div data-testid="finishes-page">
      <div className="px-6 lg:px-10 py-8 border-b border-slate-200 bg-white flex items-center justify-between">
        <div>
          <div className="mono text-[10px] uppercase tracking-[0.3em] text-slate-500">── Master Data</div>
          <h1 className="display text-3xl lg:text-4xl font-black tracking-tighter text-slate-900 mt-2">Finish Master</h1>
          <p className="text-sm text-slate-600 mt-1">Define finish codes used during the Finishing stage (e.g. BRZ → Bronze, ORB → Oil Rubbed Bronze).</p>
        </div>
        {canEdit && (
          <Button onClick={startCreate} data-testid="add-finish-btn" className="rounded-none bg-[#0052CC] hover:bg-[#0043A6]">
            <Plus className="h-4 w-4 mr-2" /> New Finish
          </Button>
        )}
      </div>

      <div className="p-6 lg:p-10">
        {loading ? (
          <div className="text-slate-500 mono text-xs uppercase tracking-widest">Loading…</div>
        ) : items.length === 0 ? (
          <Card className="rounded-none border-slate-200 p-10 text-center">
            <Palette className="h-10 w-10 text-slate-400 mx-auto" />
            <div className="display text-lg font-bold mt-3 text-slate-900">No finishes yet</div>
            <div className="text-sm text-slate-500 mt-1">Add your first finish (e.g. BRZ — Bronze) to use during Finishing checks.</div>
          </Card>
        ) : (
          <Card className="rounded-none border-slate-200 overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                  <th className="px-4 py-3">Code</th>
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Description</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {items.map((f, i) => (
                  <tr key={f.id} data-testid={`finish-row-${f.code}`} className={`border-b border-slate-100 hover:bg-slate-50 ${i % 2 ? "bg-slate-50/30" : ""}`}>
                    <td className="px-4 py-3 mono font-bold text-slate-900">{f.code}</td>
                    <td className="px-4 py-3 font-semibold text-slate-800">{f.name}</td>
                    <td className="px-4 py-3 text-slate-600 text-xs">{f.description || "—"}</td>
                    <td className="px-4 py-3 text-right">
                      {canEdit && (
                        <div className="flex justify-end gap-1">
                          <button data-testid={`finish-edit-${f.code}`} onClick={() => startEdit(f)} className="p-1.5 text-slate-500 hover:text-[#0052CC]">
                            <Pencil className="h-4 w-4" />
                          </button>
                          {user?.role === "admin" && (
                            <button data-testid={`finish-delete-${f.code}`} onClick={() => remove(f.id)} className="p-1.5 text-slate-500 hover:text-red-600">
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
        <DialogContent className="rounded-none max-w-md">
          <DialogHeader>
            <DialogTitle className="display font-bold tracking-tight">
              {editing ? "Edit Finish" : "New Finish"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Code *</Label>
              <Input
                data-testid="finish-form-code"
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                className="mt-1 rounded-none uppercase mono"
                placeholder="e.g. BRZ"
              />
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Name *</Label>
              <Input
                data-testid="finish-form-name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="mt-1 rounded-none"
                placeholder="e.g. Bronze"
              />
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Description</Label>
              <Textarea
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                className="mt-1 rounded-none"
                rows={3}
                placeholder="Optional notes — e.g. supplier, chemical process"
              />
            </div>
          </div>
          <DialogFooter>
            <Button data-testid="finish-form-save" onClick={save} className="rounded-none bg-[#0052CC] hover:bg-[#0043A6] w-full h-11">
              {editing ? "Save Changes" : "Create Finish"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
