import { useEffect, useState } from "react";
import api from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Plus, Trash2, UserPlus } from "lucide-react";
import { toast } from "sonner";

const ROLES = ["admin", "supervisor", "manager", "checker"];
const empty = { email: "", password: "", name: "", role: "checker" };

export default function Users() {
  const [users, setUsers] = useState([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(empty);

  const load = async () => {
    const { data } = await api.get("/users");
    setUsers(data);
  };
  useEffect(() => { load(); }, []);

  const create = async () => {
    try {
      await api.post("/users", form);
      toast.success("User created");
      setOpen(false);
      setForm(empty);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed");
    }
  };

  const remove = async (id) => {
    if (!confirm("Delete this user?")) return;
    await api.delete(`/users/${id}`);
    load();
  };

  const roleBadge = (r) => {
    const cls = {
      admin: "bg-red-100 text-red-700",
      supervisor: "bg-blue-100 text-blue-700",
      manager: "bg-purple-100 text-purple-700",
      checker: "bg-amber-100 text-amber-700",
    }[r] || "bg-slate-100 text-slate-700";
    return <span className={`mono text-[10px] uppercase tracking-widest px-2 py-1 ${cls}`}>{r}</span>;
  };

  return (
    <div data-testid="users-page">
      <div className="px-6 lg:px-10 py-8 border-b border-slate-200 bg-white flex items-center justify-between">
        <div>
          <div className="mono text-[10px] uppercase tracking-[0.3em] text-slate-500">── Admin</div>
          <h1 className="display text-3xl lg:text-4xl font-black tracking-tighter text-slate-900 mt-2">Users & Roles</h1>
        </div>
        <Button data-testid="add-user-btn" onClick={() => { setForm(empty); setOpen(true); }} className="rounded-none bg-[#0052CC] hover:bg-[#0043A6]">
          <UserPlus className="h-4 w-4 mr-2" /> New User
        </Button>
      </div>

      <div className="p-6 lg:p-10">
        <Card className="rounded-none border-slate-200 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Created</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u, i) => (
                <tr key={u.id} className={`border-b border-slate-100 ${i % 2 ? "bg-slate-50/30" : ""}`}>
                  <td className="px-4 py-3 font-semibold text-slate-900">{u.name}</td>
                  <td className="px-4 py-3 mono text-xs text-slate-700">{u.email}</td>
                  <td className="px-4 py-3">{roleBadge(u.role)}</td>
                  <td className="px-4 py-3 mono text-[11px] text-slate-500">
                    {u.created_at ? new Date(u.created_at).toLocaleDateString() : "—"}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button data-testid={`user-delete-${u.email}`} onClick={() => remove(u.id)} className="p-1.5 text-slate-400 hover:text-red-600">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="rounded-none max-w-md">
          <DialogHeader>
            <DialogTitle className="display font-bold tracking-tight">New User</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Full Name</Label>
              <Input data-testid="user-form-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="mt-1 rounded-none" />
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Email</Label>
              <Input data-testid="user-form-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="mt-1 rounded-none" />
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Password</Label>
              <Input data-testid="user-form-password" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className="mt-1 rounded-none" />
            </div>
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest">Role</Label>
              <select
                data-testid="user-form-role"
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value })}
                className="mt-1 w-full h-10 border border-slate-300 rounded-none bg-white px-2 text-sm font-mono uppercase"
              >
                {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
          </div>
          <DialogFooter>
            <Button data-testid="user-form-save" onClick={create} className="rounded-none bg-[#0052CC] hover:bg-[#0043A6] w-full h-11">
              Create User
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
