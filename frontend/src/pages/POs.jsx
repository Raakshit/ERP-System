import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api, { API_BASE } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter,
} from "@/components/ui/dialog";
import { Upload, FileSpreadsheet, Download, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";

export default function POs() {
  const { user } = useAuth();
  const [pos, setPos] = useState([]);
  const [clients, setClients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filterClientId, setFilterClientId] = useState("all");
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState(null);
  const [clientId, setClientId] = useState("");
  const [clientName, setClientName] = useState("");
  const [deliveryDate, setDeliveryDate] = useState("");
  const [uploading, setUploading] = useState(false);

  const canEdit = ["admin", "supervisor"].includes(user?.role);

  const load = async () => {
    setLoading(true);
    try {
      const [p, c] = await Promise.all([api.get("/pos"), api.get("/clients")]);
      setPos(p.data);
      setClients(c.data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const upload = async () => {
    if (!file) return;
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("client_id", clientId);
      form.append("client_name", clientName);
      form.append("delivery_date", deliveryDate);
      const { data } = await api.post("/pos/upload", form, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      toast.success(`Created ${data.created} PO(s) · ${data.skipped} skipped`);
      setOpen(false);
      setFile(null);
      setClientId("");
      setClientName("");
      setDeliveryDate("");
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const downloadTemplate = async () => {
    const res = await api.get("/pos/sample-template", { responseType: "blob" });
    const url = URL.createObjectURL(res.data);
    const a = document.createElement("a");
    a.href = url;
    a.download = "po_sample_template.xlsx";
    a.click();
    URL.revokeObjectURL(url);
  };

  const remove = async (id) => {
    if (!confirm("Delete this PO and all its entries?")) return;
    await api.delete(`/pos/${id}`);
    toast.success("PO deleted");
    load();
  };

  const statusBadge = (s) => {
    const map = {
      open: "bg-slate-100 text-slate-700",
      in_progress: "bg-blue-100 text-blue-700",
      completed: "bg-emerald-100 text-emerald-700",
    };
    return (
      <span className={`mono text-[10px] uppercase tracking-widest px-2 py-1 ${map[s] || map.open}`}>
        {s.replace("_", " ")}
      </span>
    );
  };

  return (
    <div data-testid="pos-page">
      <div className="px-6 lg:px-10 py-8 border-b border-slate-200 bg-white flex items-center justify-between">
        <div>
          <div className="mono text-[10px] uppercase tracking-[0.3em] text-slate-500">── Purchase Orders</div>
          <h1 className="display text-3xl lg:text-4xl font-black tracking-tighter text-slate-900 mt-2">PO Management</h1>
        </div>
        <div className="flex items-center gap-2">
          <Button
            data-testid="download-template-btn"
            onClick={downloadTemplate}
            variant="outline"
            className="rounded-none"
          >
            <Download className="h-4 w-4 mr-2" /> Template
          </Button>
          {canEdit && (
            <Dialog open={open} onOpenChange={setOpen}>
              <DialogTrigger asChild>
                <Button data-testid="upload-po-btn" className="rounded-none bg-[#0052CC] hover:bg-[#0043A6]">
                  <Upload className="h-4 w-4 mr-2" /> Upload Excel
                </Button>
              </DialogTrigger>
              <DialogContent className="rounded-none max-w-md">
                <DialogHeader>
                  <DialogTitle className="display font-bold tracking-tight">Upload PO Excel</DialogTitle>
                </DialogHeader>
                <div className="space-y-4">
                  <div>
                    <Label className="mono text-[10px] uppercase tracking-widest">Excel File (.xlsx)</Label>
                    <Input
                      data-testid="po-file-input"
                      type="file"
                      accept=".xlsx"
                      onChange={(e) => setFile(e.target.files?.[0] || null)}
                      className="mt-1 rounded-none"
                    />
                    <p className="text-xs text-slate-500 mt-1 mono">
                      Columns: PO Number, Collection Name, Product Code, Product Name, Size, Finish, PO Qty
                    </p>
                  </div>
                  <div>
                    <Label className="mono text-[10px] uppercase tracking-widest">Client</Label>
                    <select
                      data-testid="po-client-select"
                      value={clientId}
                      onChange={(e) => { setClientId(e.target.value); setClientName(""); }}
                      className="mt-1 w-full h-10 border border-slate-300 rounded-none bg-white px-2 text-sm font-mono"
                    >
                      <option value="">— Select client (or enter below) —</option>
                      {clients.map((c) => (
                        <option key={c.id} value={c.id}>{c.code} · {c.name}</option>
                      ))}
                    </select>
                    {!clientId && (
                      <Input
                        data-testid="po-client-input"
                        value={clientName}
                        onChange={(e) => setClientName(e.target.value)}
                        placeholder="Or type a one-off client name"
                        className="mt-2 rounded-none"
                      />
                    )}
                  </div>
                  <div>
                    <Label className="mono text-[10px] uppercase tracking-widest">Delivery Date</Label>
                    <Input
                      data-testid="po-delivery-input"
                      type="date"
                      value={deliveryDate}
                      onChange={(e) => setDeliveryDate(e.target.value)}
                      className="mt-1 rounded-none"
                    />
                  </div>
                </div>
                <DialogFooter>
                  <Button
                    data-testid="po-upload-submit"
                    onClick={upload}
                    disabled={!file || uploading}
                    className="rounded-none bg-[#0052CC] hover:bg-[#0043A6] w-full h-11"
                  >
                    {uploading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                    Upload & Create PO
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}
        </div>
      </div>

      <div className="p-6 lg:p-10">
        {/* Client filter */}
        {clients.length > 0 && (
          <div className="flex items-center gap-2 mb-5 flex-wrap">
            <span className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mr-1">Client:</span>
            <button
              data-testid="filter-client-all"
              onClick={() => setFilterClientId("all")}
              className={`mono text-[11px] uppercase tracking-widest px-3 py-2 border transition-colors ${
                filterClientId === "all"
                  ? "bg-[#0052CC] border-[#0052CC] text-white"
                  : "bg-white border-slate-300 text-slate-700 hover:bg-slate-50"
              }`}
            >
              All <span className="ml-1 tabular-nums opacity-75">{pos.length}</span>
            </button>
            {clients.map((c) => {
              const count = pos.filter((p) => p.client_id === c.id).length;
              if (count === 0) return null;
              const active = filterClientId === c.id;
              return (
                <button
                  key={c.id}
                  data-testid={`filter-client-${c.code}`}
                  onClick={() => setFilterClientId(c.id)}
                  className={`mono text-[11px] uppercase tracking-widest px-3 py-2 border transition-colors ${
                    active
                      ? "bg-[#0052CC] border-[#0052CC] text-white"
                      : "bg-white border-slate-300 text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {c.code} · {c.name} <span className="ml-1 tabular-nums opacity-75">{count}</span>
                </button>
              );
            })}
            {pos.some((p) => !p.client_id) && (
              <button
                data-testid="filter-client-none"
                onClick={() => setFilterClientId("none")}
                className={`mono text-[11px] uppercase tracking-widest px-3 py-2 border transition-colors ${
                  filterClientId === "none"
                    ? "bg-slate-700 border-slate-700 text-white"
                    : "bg-white border-slate-300 text-slate-700 hover:bg-slate-50"
                }`}
              >
                No Client <span className="ml-1 tabular-nums opacity-75">{pos.filter((p) => !p.client_id).length}</span>
              </button>
            )}
          </div>
        )}
        {(() => {
          const filteredPos = filterClientId === "all"
            ? pos
            : filterClientId === "none"
              ? pos.filter((p) => !p.client_id)
              : pos.filter((p) => p.client_id === filterClientId);
          if (loading) {
            return <div className="text-slate-500 mono text-xs uppercase tracking-widest">Loading…</div>;
          }
          if (filteredPos.length === 0) {
            return (
              <Card className="rounded-none border-slate-200 p-10 text-center">
                <FileSpreadsheet className="h-10 w-10 text-slate-400 mx-auto" />
                <div className="display text-lg font-bold mt-3 text-slate-900">
                  {pos.length === 0 ? "No POs yet" : "No POs for this client"}
                </div>
                <div className="text-sm text-slate-500 mt-1">
                  {pos.length === 0 ? "Upload your first production sheet to get started." : "Try a different client filter or upload a new PO."}
                </div>
              </Card>
            );
          }
          return (
          <Card className="rounded-none border-slate-200 overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                  <th className="px-4 py-3">PO Number</th>
                  <th className="px-4 py-3">Client</th>
                  <th className="px-4 py-3 text-right">Items</th>
                  <th className="px-4 py-3 text-right">Total Qty</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Delivery</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredPos.map((p, i) => {
                  const total = p.items.reduce((a, b) => a + b.qty, 0);
                  return (
                    <tr key={p.id} data-testid={`po-row-${p.po_number}`} className={`border-b border-slate-100 hover:bg-slate-50 ${i % 2 ? "bg-slate-50/30" : ""}`}>
                      <td className="px-4 py-3">
                        <Link to={`/pos/${p.id}`} className="display font-bold text-[#0052CC] hover:underline">
                          {p.po_number}
                        </Link>
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        {p.client_code ? (
                          <>
                            <span className="mono font-bold text-slate-900">{p.client_code}</span>
                            <span className="text-slate-500 ml-2">{p.client_name}</span>
                          </>
                        ) : (p.client_name || "—")}
                      </td>
                      <td className="px-4 py-3 text-right mono tabular-nums">{p.items.length}</td>
                      <td className="px-4 py-3 text-right mono tabular-nums font-bold">{total.toLocaleString()}</td>
                      <td className="px-4 py-3">{statusBadge(p.status)}</td>
                      <td className="px-4 py-3 mono text-xs text-slate-600">{p.delivery_date || "—"}</td>
                      <td className="px-4 py-3 text-right">
                        {user?.role === "admin" && (
                          <button
                            data-testid={`po-delete-${p.po_number}`}
                            onClick={() => remove(p.id)}
                            className="p-1.5 text-slate-400 hover:text-red-600"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
          );
        })()}
      </div>
    </div>
  );
}
