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
import { Plus, Trash2, Pencil, Building2 } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";

const empty = { code: "", name: "", contact_person: "", email: "", phone: "", address: "", notes: "" };

export default function Clients() {
  const { user } = useAuth();
  const canEdit = ["admin", "supervisor"].includes(user?.role);
  const [clients, setClients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(empty);

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await api.get("/clients");
      setClients(data);
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const startCreate = () => { setEditing(null); setForm(empty); setOpen(true); };
  const startEdit = (c) => {
    setEditing(c);
    setForm({
      code: c.code, name: c.name,
      contact_person: c.contact_person || "", email: c.email || "",
      phone: c.phone || "", address: c.address || "", notes: c.notes || "",
    });
    setOpen(true);
  };

  const save = async () => {
    try {
      if (!form.code || !form.name) { toast.error("Code and name required"); return; }
      if (editing) {
        await api.put(`/clients/${editing.id}`, form);
        toast.success("Client updated");
      } else {
        await api.post("/clients", form);
        toast.success("Client created");
      }
      setOpen(false);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Save failed");
    }
  };

  const remove = async (id) => {
    if (!confirm("Delete this client?")) return;
    try {
      await api.delete(`/clients/${id}`);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Delete failed");
    }
  };

  return (
    <div data-testid="clients-page">
      <div className="px-6 lg:px-10 py-8 border-b border-slate-200 bg-white flex items-center justify-between">
        <div>
          <div className="mono text-[10px] uppercase tracking-[0.3em] text-slate-500">── Master Data</div>
          <h1 className="display text-3xl lg:text-4xl font-black tracking-tighter text-slate-900 mt-2">Client Master</h1>
          <p className="text-sm text-slate-600 mt-1">Manage clients & link them to incoming purchase orders.</p>
        </div>
        {canEdit && (
          <Button onClick={startCreate} data-testid="add-client-btn" className="rounded-none bg-[#0052CC] hover:bg-[#0043A6]">
            <Plus className="h-4 w-4 mr-2" /> New Client
          </Button>
        )}
      </div>

      <div className="p-6 lg:p-10">
        {loading ? (
          <div className="text-slate-500 mono text-xs uppercase tracking-widest">Loading…</div>
        ) : clients.length === 0 ? (
          <Card className="rounded-none border-slate-200 p-10 text-center">
            <Building2 className="h-10 w-10 text-slate-400 mx-auto" />
            <div className="display text-lg font-bold mt-3 text-slate-900">No clients yet</div>
            <div className="text-sm text-slate-500 mt-1">Add your first client to start linking POs.</div>
          </Card>
        ) : (
          <Card className="rounded-none border-slate-200 overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                  <th className="px-4 py-3">Code</th>
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Contact</th>
                  <th className="px-4 py-3">Email</th>
                  <th className="px-4 py-3">Phone</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {clients.map((c, i) => (
                  <tr key={c.id} data-testid={`client-row-${c.code}`} className={`border-b border-slate-100 hover:bg-slate-50 ${i % 2 ? "bg-slate-50/30" : ""}`}>
                    <td className="px-4 py-3 mono font-bold text-slate-900">{c.code}</td>
                    <td className="px-4 py-3 font-semibold text-slate-800">{c.name}</td>
                    <td className="px-4 py-3 text-slate-700">{c.contact_person || "—"}</td>
                    <td className="px-4 py-3 mono text-xs text-slate-600">{c.email || "—"}</td>
                    <td className="px-4 py-3 mono text-xs text-slate-600">{c.phone || "—"}</td>
                    <td className="px-4 py-3 text-right">
                      {canEdit && (
                        <div className="flex justify-end gap-1">
                          <button data-testid={`client-edit-${c.code}`} onClick={() => startEdit(c)} className="p-1.5 text-slate-500 hover:text-[#0052CC]">
                            <Pencil className="h-4 w-4" />
                          </button>
                          {user?.role === "admin" && (
                            <button data-testid={`client-delete-${c.code}`} onClick={() => remove(c.id)} className="p-1.5 text-slate-500 hover:text-red-600">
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
        <DialogContent className="rounded-none max-w-lg">
          <DialogHeader>
            <DialogTitle className="display font-bold tracking-tight">
              {editing ? "Edit Client" : "New Client"}
            </DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Code *</Label>
              <Input data-testid="client-form-code" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} className="mt-1 rounded-none uppercase mono" placeholder="e.g. HHC" />
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Name *</Label>
              <Input data-testid="client-form-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="mt-1 rounded-none" placeholder="Heritage Hardware Co." />
            </div>
            <div className="col-span-2">
              <Label className="mono text-[10px] uppercase tracking-widest">Contact Person</Label>
              <Input value={form.contact_person} onChange={(e) => setForm({ ...form, contact_person: e.target.value })} className="mt-1 rounded-none" />
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Email</Label>
              <Input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="mt-1 rounded-none" />
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Phone</Label>
              <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="mt-1 rounded-none" />
            </div>
            <div className="col-span-2">
              <Label className="mono text-[10px] uppercase tracking-widest">Address</Label>
              <Textarea value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="mt-1 rounded-none" rows={2} />
            </div>
            <div className="col-span-2">
              <Label className="mono text-[10px] uppercase tracking-widest">Notes</Label>
              <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="mt-1 rounded-none" rows={2} />
            </div>
          </div>
          <DialogFooter>
            <Button data-testid="client-form-save" onClick={save} className="rounded-none bg-[#0052CC] hover:bg-[#0043A6] w-full h-11">
              {editing ? "Save Changes" : "Create Client"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
