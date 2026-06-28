import { useEffect, useMemo, useState } from "react";
import api from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { FileText, Loader2, ChevronDown, ChevronRight, Send, PackageCheck, Trash2, XCircle, Search, Plus, Printer, FilePlus } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import CreatePRDialog from "@/components/CreatePRDialog";
import NewGRNDialog from "@/components/NewGRNDialog";

const STATUS_LABEL = {
  draft:    { label: "Draft",    cls: "bg-slate-200 text-slate-700" },
  sent:     { label: "Sent",     cls: "bg-blue-600 text-white" },
  partial:  { label: "Recd partial",  cls: "bg-amber-500 text-white" },
  received: { label: "Recd full", cls: "bg-emerald-600 text-white" },
  closed:   { label: "Closed",   cls: "bg-slate-500 text-white" },
};
const STATUS_FILTERS = ["all", "draft", "sent", "partial", "received", "closed"];
const CATEGORIES = ["Assembly", "Fasteners", "Packaging", "Tools & Consumables"];

export default function PurchaseRequisitions() {
  const { user } = useAuth();
  const canEdit = ["admin", "supervisor"].includes(user?.role);
  const [prs, setPrs] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState(null);

  // Additional filters
  const [filterSupplier, setFilterSupplier] = useState("");
  const [filterCategory, setFilterCategory] = useState("");
  const [filterSubtype, setFilterSubtype] = useState("");
  const [filterDateFrom, setFilterDateFrom] = useState("");
  const [filterDateTo, setFilterDateTo] = useState("");

  // Receive dialog state
  const [receivingPR, setReceivingPR] = useState(null);
  const [receiveLines, setReceiveLines] = useState({}); // line_id -> qty
  const [invoiceNo, setInvoiceNo] = useState("");
  const [challanNo, setChallanNo] = useState("");

  // GRNs cache by pr_id
  const [grnsByPr, setGrnsByPr] = useState({});

  // Create dialog
  const [createOpen, setCreateOpen] = useState(false);
  // New GRN dialog (multi-SPO)
  const [grnDialogOpen, setGrnDialogOpen] = useState(false);
  // Recent GRNs view
  const [recentGrns, setRecentGrns] = useState([]);
  const [showRecentGrns, setShowRecentGrns] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [pr, s] = await Promise.all([
        api.get("/purchase-requisitions"),
        api.get("/suppliers"),
      ]);
      setPrs(pr.data);
      setSuppliers(s.data);
      try {
        const g = await api.get("/grns");
        setRecentGrns(g.data);
      } catch { /* non-fatal */ }
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to load SPOs");
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  // Subtypes derived from PR line categories matching filterCategory
  const subtypesForCat = useMemo(() => {
    if (!filterCategory) return ["(all)"];
    const set = new Set();
    prs.forEach((p) => {
      (p.lines || []).forEach((l) => {
        if (l.category === filterCategory) set.add((l.subtype || "").trim());
      });
    });
    const present = Array.from(set);
    const named = present.filter(Boolean).sort();
    return ["(all)", ...named, ...(present.includes("") ? ["(no subtype)"] : [])];
  }, [prs, filterCategory]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return prs.filter((p) => {
      if (statusFilter !== "all" && p.status !== statusFilter) return false;
      if (filterSupplier && p.supplier_id !== filterSupplier) return false;
      if (filterDateFrom && (p.created_at || "") < `${filterDateFrom}T00:00:00`) return false;
      if (filterDateTo && (p.created_at || "") > `${filterDateTo}T23:59:59`) return false;
      if (filterCategory) {
        const has = (p.lines || []).some((l) => {
          if (l.category !== filterCategory) return false;
          if (filterSubtype && filterSubtype !== "(all)") {
            const s = (l.subtype || "").trim();
            return filterSubtype === "(no subtype)" ? s === "" : s === filterSubtype;
          }
          return true;
        });
        if (!has) return false;
      }
      if (q) {
        const hay = `${p.pr_number} ${p.supplier_code} ${p.supplier_name} ${(p.lines || []).map(l => l.component_code).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [prs, statusFilter, search, filterSupplier, filterCategory, filterSubtype, filterDateFrom, filterDateTo]);

  const anyFilterActive = filterSupplier || filterCategory || filterSubtype || filterDateFrom || filterDateTo;

  const counts = useMemo(() => {
    const map = { all: prs.length };
    STATUS_FILTERS.slice(1).forEach((s) => { map[s] = prs.filter((p) => p.status === s).length; });
    return map;
  }, [prs]);

  const sendPR = async (pr) => {
    if (!confirm(`Mark ${pr.pr_number} as Sent to supplier?`)) return;
    try {
      await api.post(`/purchase-requisitions/${pr.id}/send`);
      toast.success(`${pr.pr_number} sent`);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to send");
    }
  };

  const deletePR = async (pr) => {
    if (!confirm(`Delete draft ${pr.pr_number}?`)) return;
    try {
      await api.delete(`/purchase-requisitions/${pr.id}`);
      toast.success("Deleted");
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Delete failed");
    }
  };

  const closePR = async (pr) => {
    if (!confirm(`Close ${pr.pr_number}? This freezes the SPO.`)) return;
    try {
      await api.post(`/purchase-requisitions/${pr.id}/close`);
      toast.success("Closed");
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Close failed");
    }
  };

  const printPR = async (pr) => {
    try {
      const base = api.defaults.baseURL || "";
      const token = localStorage.getItem("pf_token") || "";
      const url = `${base}/purchase-requisitions/${pr.id}/print`;
      const res = await fetch(url, {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const html = await res.text();
      const blob = new Blob([html], { type: "text/html" });
      const blobUrl = URL.createObjectURL(blob);
      window.open(blobUrl, "_blank", "noopener,noreferrer");
    } catch (e) {
      toast.error("Failed to open print view");
    }
  };

  const openReceive = (pr) => {
    setReceivingPR(pr);
    const init = {};
    (pr.lines || []).forEach((l) => {
      const remaining = Math.max(0, (l.qty || 0) - (l.received_qty || 0));
      init[l.id] = remaining;
    });
    setReceiveLines(init);
    setInvoiceNo("");
    setChallanNo("");
  };

  const submitReceive = async () => {
    if (!receivingPR) return;
    const lines = Object.entries(receiveLines)
      .filter(([, q]) => Number(q) > 0)
      .map(([line_id, q]) => ({ line_id, qty_received: Number(q) }));
    if (lines.length === 0) { toast.error("Enter at least one receipt qty"); return; }
    try {
      const { data } = await api.post(`/purchase-requisitions/${receivingPR.id}/receive`, {
        lines, invoice_no: invoiceNo, challan_no: challanNo,
      });
      toast.success(`${data.grn?.grn_number || "Receipt"} recorded · inventory updated`);
      setReceivingPR(null);
      setGrnsByPr((prev) => ({ ...prev, [receivingPR.id]: undefined }));
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Receipt failed");
    }
  };

  const loadGrnsFor = async (prId) => {
    if (grnsByPr[prId]) return;
    try {
      const { data } = await api.get(`/purchase-requisitions/${prId}/grns`);
      setGrnsByPr((prev) => ({ ...prev, [prId]: data }));
    } catch (e) {
      console.warn("GRN load failed", e);
    }
  };

  const printGrn = async (grn) => {
    try {
      const base = api.defaults.baseURL || "";
      const token = localStorage.getItem("pf_token") || "";
      const url = `${base}/grns/${grn.id}/print`;
      const res = await fetch(url, { credentials: "include", headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const html = await res.text();
      const blob = new Blob([html], { type: "text/html" });
      window.open(URL.createObjectURL(blob), "_blank", "noopener,noreferrer");
    } catch (e) {
      toast.error("Failed to open GRN print view");
    }
  };

  return (
    <div className="p-6 lg:p-10 space-y-6" data-testid="prs-page">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="flex items-start gap-3">
          <div className="h-10 w-10 flex items-center justify-center bg-blue-50 border border-blue-300 text-blue-700">
            <FileText className="h-5 w-5" strokeWidth={2} />
          </div>
          <div>
            <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">MRP · Procurement</div>
            <h1 className="display font-bold tracking-tight text-2xl text-slate-900">Supplier Purchase Orders</h1>
            <div className="mono text-[11px] text-slate-500 mt-1">
              Vendor orders generated from MRP Shortages or created manually. Receipts auto-post to Global Inventory.
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {canEdit && (
            <Button onClick={() => setGrnDialogOpen(true)} className="rounded-none bg-emerald-600 hover:bg-emerald-700" data-testid="prs-new-grn-btn">
              <FilePlus className="h-4 w-4 mr-2" /> New GRN
            </Button>
          )}
          <Button onClick={() => setShowRecentGrns((v) => !v)} variant="outline" className="rounded-none" data-testid="prs-recent-grns-btn">
            <PackageCheck className="h-4 w-4 mr-2" /> {showRecentGrns ? "Hide" : "Recent"} GRNs ({recentGrns.length})
          </Button>
          {canEdit && (
            <Button onClick={() => setCreateOpen(true)} className="rounded-none bg-[#0052CC] hover:bg-[#0043A6]" data-testid="prs-new-btn">
              <Plus className="h-4 w-4 mr-2" /> New SPO
            </Button>
          )}
          <Button onClick={load} disabled={loading} variant="outline" className="rounded-none" data-testid="prs-refresh">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Refresh"}
          </Button>
        </div>
      </div>

      <Card className="rounded-none border-slate-200">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between flex-wrap gap-3">
          <div className="flex border border-slate-300 bg-white">
            {STATUS_FILTERS.map((s, i) => (
              <button key={s} onClick={() => setStatusFilter(s)}
                className={`px-3 py-1.5 mono text-[10px] uppercase tracking-widest ${statusFilter === s ? "bg-slate-900 text-white font-bold" : "text-slate-600 hover:bg-slate-50"} ${i > 0 ? "border-l border-slate-300" : ""}`}
                data-testid={`prs-filter-${s}`}>
                {s === "all" ? "All" : STATUS_LABEL[s]?.label || s}
                <span className="ml-1.5 opacity-70">({counts[s] || 0})</span>
              </button>
            ))}
          </div>
          <div className="relative w-72">
            <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <Input data-testid="prs-search" placeholder="Search SPO, supplier, component…" value={search} onChange={(e) => setSearch(e.target.value)} className="rounded-none pl-8 h-9 text-sm" />
          </div>
        </div>

        {/* Secondary filter bar */}
        <div className="px-4 py-3 border-b border-slate-200 bg-white flex items-center gap-3 flex-wrap">
          <span className="mono text-[10px] uppercase tracking-widest text-slate-500">Filter by</span>
          <select
            value={filterSupplier}
            onChange={(e) => setFilterSupplier(e.target.value)}
            className="h-8 border border-slate-300 px-2 text-xs bg-white rounded-none mono"
            data-testid="prs-filter-supplier"
          >
            <option value="">All suppliers</option>
            {suppliers.slice().sort((a, b) => (a.code || "").localeCompare(b.code || "")).map((s) => (
              <option key={s.id} value={s.id}>{s.code} · {s.name}</option>
            ))}
          </select>
          <div className="flex border border-slate-300">
            <button
              onClick={() => { setFilterCategory(""); setFilterSubtype(""); }}
              className={`px-3 h-8 mono text-[10px] uppercase tracking-widest ${filterCategory === "" ? "bg-slate-900 text-white font-bold" : "bg-white text-slate-600 hover:bg-slate-50"}`}
              data-testid="prs-filter-cat-all"
            >All categories</button>
            {CATEGORIES.map((c) => (
              <button
                key={c}
                onClick={() => { setFilterCategory(c); setFilterSubtype(""); }}
                className={`px-3 h-8 mono text-[10px] uppercase tracking-widest border-l border-slate-300 ${filterCategory === c ? "bg-slate-900 text-white font-bold" : "bg-white text-slate-600 hover:bg-slate-50"}`}
                data-testid={`prs-filter-cat-${c}`}
              >{c}</button>
            ))}
          </div>
          {filterCategory && (
            <select
              value={filterSubtype || "(all)"}
              onChange={(e) => setFilterSubtype(e.target.value === "(all)" ? "" : e.target.value)}
              className="h-8 border border-slate-300 px-2 text-xs bg-white rounded-none mono"
              data-testid="prs-filter-subtype"
            >
              {subtypesForCat.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          )}
          <div className="flex items-center gap-2 whitespace-nowrap">
            <span className="mono text-[10px] uppercase tracking-widest text-slate-500">Date</span>
            <Input type="date" value={filterDateFrom} onChange={(e) => setFilterDateFrom(e.target.value)} className="rounded-none h-8 mono text-xs w-[140px]" data-testid="prs-filter-from" />
            <span className="mono text-slate-400">→</span>
            <Input type="date" value={filterDateTo} onChange={(e) => setFilterDateTo(e.target.value)} className="rounded-none h-8 mono text-xs w-[140px]" data-testid="prs-filter-to" />
          </div>
          {anyFilterActive && (
            <button
              onClick={() => { setFilterSupplier(""); setFilterCategory(""); setFilterSubtype(""); setFilterDateFrom(""); setFilterDateTo(""); }}
              className="mono text-[10px] uppercase tracking-widest text-slate-500 hover:text-red-600 ml-auto"
              data-testid="prs-filter-clear"
            >✕ Clear filters</button>
          )}
        </div>

        {loading ? (
          <div className="p-10 flex items-center justify-center text-slate-400 mono text-xs">
            <Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading…
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-400 mono">
            No Supplier Purchase Orders match the filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-white border-b border-slate-200">
                <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                  <th className="px-3 py-3 w-8"></th>
                  <th className="px-3 py-3">SPO #</th>
                  <th className="px-3 py-3">Supplier</th>
                  <th className="px-3 py-3">Created</th>
                  <th className="px-3 py-3">Expected</th>
                  <th className="px-3 py-3 text-right">Lines</th>
                  <th className="px-3 py-3 text-right">Subtotal</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((pr) => (
                  <PRRow
                    key={pr.id}
                    pr={pr}
                    open={expanded === pr.id}
                    grns={grnsByPr[pr.id]}
                    onToggle={() => {
                      const next = expanded === pr.id ? null : pr.id;
                      setExpanded(next);
                      if (next) loadGrnsFor(pr.id);
                    }}
                    canEdit={canEdit}
                    onSend={() => sendPR(pr)}
                    onReceive={() => openReceive(pr)}
                    onDelete={() => deletePR(pr)}
                    onClose={() => closePR(pr)}
                    onPrint={() => printPR(pr)}
                    onPrintGrn={printGrn}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Receive dialog */}
      <Dialog open={!!receivingPR} onOpenChange={(v) => !v && setReceivingPR(null)}>
        <DialogContent className="rounded-none max-w-2xl max-h-[90vh] overflow-y-auto" data-testid="pr-receive-dialog">
          <DialogHeader>
            <DialogTitle className="display font-bold tracking-tight">
              Receive against {receivingPR?.pr_number}
            </DialogTitle>
          </DialogHeader>
          {receivingPR && (
            <div className="space-y-4">
              <div className="text-xs mono text-slate-600">
                Supplier: <span className="font-bold text-slate-900">{receivingPR.supplier_name}</span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="mono text-[10px] uppercase tracking-widest">Challan / DC No.</Label>
                  <Input data-testid="pr-receive-challan" value={challanNo} onChange={(e) => setChallanNo(e.target.value)} className="mt-1 rounded-none mono" placeholder="supplier's challan #" />
                </div>
                <div>
                  <Label className="mono text-[10px] uppercase tracking-widest">Invoice No.</Label>
                  <Input data-testid="pr-receive-invoice" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} className="mt-1 rounded-none mono" placeholder="optional" />
                </div>
              </div>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                    <th className="px-2 py-2">Component</th>
                    <th className="px-2 py-2 text-right">Ordered</th>
                    <th className="px-2 py-2 text-right">Already</th>
                    <th className="px-2 py-2 text-right">Remaining</th>
                    <th className="px-2 py-2 text-right">Receive now</th>
                  </tr>
                </thead>
                <tbody>
                  {receivingPR.lines.map((li) => {
                    const remaining = Math.max(0, (li.qty || 0) - (li.received_qty || 0));
                    return (
                      <tr key={li.id} className="border-b border-slate-100">
                        <td className="px-2 py-1.5">
                          <div className="mono font-bold text-slate-900">{li.component_code}</div>
                          <div className="text-[11px] text-slate-700">{li.component_name}</div>
                        </td>
                        <td className="px-2 py-1.5 text-right mono tabular-nums">{li.qty}</td>
                        <td className="px-2 py-1.5 text-right mono tabular-nums text-emerald-700">{li.received_qty || 0}</td>
                        <td className="px-2 py-1.5 text-right mono tabular-nums text-amber-700">{remaining}</td>
                        <td className="px-2 py-1.5 text-right">
                          <Input
                            type="number" min="0" max={remaining} step="any"
                            value={receiveLines[li.id] ?? ""}
                            onChange={(e) => setReceiveLines({ ...receiveLines, [li.id]: e.target.value })}
                            className="rounded-none h-8 text-right mono w-24 ml-auto"
                            data-testid={`pr-receive-qty-${li.component_code}`}
                            disabled={remaining <= 0}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <DialogFooter>
            <Button onClick={submitReceive} className="rounded-none bg-[#0052CC] hover:bg-[#0043A6] w-full h-11" data-testid="pr-receive-submit">
              <PackageCheck className="h-4 w-4 mr-2" /> Confirm Receipt
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {/* Recent GRNs panel */}
      {showRecentGrns && (
        <Card className="rounded-none border-slate-200" data-testid="recent-grns-panel">
          <div className="px-4 py-3 border-b border-slate-200 bg-emerald-50 flex items-center justify-between">
            <div className="mono text-[10px] uppercase tracking-widest text-emerald-900">Recent GRNs · across all SPOs</div>
            <div className="mono text-[10px] text-emerald-700">{recentGrns.length} total</div>
          </div>
          {recentGrns.length === 0 ? (
            <div className="p-6 text-center mono text-[11px] text-slate-400">No goods received yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-white border-b border-slate-200">
                  <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                    <th className="px-3 py-2">GRN #</th>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Supplier</th>
                    <th className="px-3 py-2">SPO(s)</th>
                    <th className="px-3 py-2">Challan #</th>
                    <th className="px-3 py-2">Invoice #</th>
                    <th className="px-3 py-2 text-right">Lines</th>
                    <th className="px-3 py-2 text-right">Total qty</th>
                    <th className="px-3 py-2">Received by</th>
                    <th className="px-3 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {recentGrns.slice(0, 50).map((g) => (
                    <tr key={g.id} className="border-b border-slate-100 hover:bg-slate-50/60" data-testid={`recent-grn-${g.grn_number}`}>
                      <td className="px-3 py-2 mono font-bold text-emerald-700">{g.grn_number}</td>
                      <td className="px-3 py-2 mono text-[11px] tabular-nums text-slate-600">{g.received_date || (g.created_at || "").slice(0,10)}</td>
                      <td className="px-3 py-2">
                        <div className="mono text-xs font-bold text-slate-900">{g.supplier_code}</div>
                        <div className="text-[11px] text-slate-700">{g.supplier_name}</div>
                      </td>
                      <td className="px-3 py-2 mono text-[11px] text-slate-700">{(g.pr_numbers || []).join(" · ")}</td>
                      <td className="px-3 py-2 mono text-[11px] text-slate-700">{g.challan_no || "—"}</td>
                      <td className="px-3 py-2 mono text-[11px] text-slate-700">{g.invoice_no || "—"}</td>
                      <td className="px-3 py-2 text-right mono tabular-nums">{(g.lines || []).length}</td>
                      <td className="px-3 py-2 text-right mono tabular-nums font-bold">{Math.round(g.total_qty || 0).toLocaleString()}</td>
                      <td className="px-3 py-2 text-[11px] text-slate-600">{g.created_by_name}</td>
                      <td className="px-3 py-2 text-right">
                        <button onClick={() => printGrn(g)} className="mono text-[10px] uppercase tracking-widest text-slate-500 hover:text-slate-900" data-testid={`recent-grn-print-${g.grn_number}`}>
                          Print
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* Create dialog */}
      <CreatePRDialog open={createOpen} onOpenChange={setCreateOpen} onCreated={load} />
      <NewGRNDialog open={grnDialogOpen} onOpenChange={setGrnDialogOpen} onCreated={() => { setGrnsByPr({}); load(); }} />
    </div>
  );
}

function PRRow({ pr, open, onToggle, canEdit, onSend, onReceive, onDelete, onClose, onPrint, grns, onPrintGrn }) {
  const st = STATUS_LABEL[pr.status] || { label: pr.status, cls: "bg-slate-200 text-slate-700" };
  const totalRecv = (pr.lines || []).reduce((s, l) => s + (l.received_qty || 0), 0);
  const totalOrd = (pr.lines || []).reduce((s, l) => s + (l.qty || 0), 0);
  return (
    <>
      <tr className="border-b border-slate-100 hover:bg-slate-50/50" data-testid={`pr-row-${pr.pr_number}`}>
        <td className="px-3 py-2.5 align-top">
          <button onClick={onToggle} className="text-slate-400 hover:text-slate-700" data-testid={`pr-expand-${pr.pr_number}`}>
            {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
        </td>
        <td className="px-3 py-2.5 mono font-bold text-slate-900">{pr.pr_number}</td>
        <td className="px-3 py-2.5">
          <div className="mono text-xs font-bold text-slate-900">{pr.supplier_code}</div>
          <div className="text-[11px] text-slate-700">{pr.supplier_name}</div>
        </td>
        <td className="px-3 py-2.5 mono text-[11px] tabular-nums text-slate-600">{(pr.created_at || "").slice(0, 10)}</td>
        <td className="px-3 py-2.5 mono text-[11px] tabular-nums text-slate-700">{pr.expected_date || "—"}</td>
        <td className="px-3 py-2.5 text-right mono tabular-nums text-slate-800">{(pr.lines || []).length}</td>
        <td className="px-3 py-2.5 text-right mono tabular-nums font-bold text-slate-900">{pr.subtotal ? `₹ ${pr.subtotal.toLocaleString()}` : "—"}</td>
        <td className="px-3 py-2.5">
          <span className={`mono text-[10px] uppercase tracking-widest px-1.5 py-0.5 font-bold ${st.cls}`}>{st.label}</span>
          {pr.status === "partial" && (
            <div className="mono text-[10px] text-slate-500 mt-0.5">{Math.round(totalRecv)}/{Math.round(totalOrd)}</div>
          )}
        </td>
        <td className="px-3 py-2.5 text-right">
          <div className="flex justify-end gap-1">
            <button onClick={onPrint} title="Print / PDF" className="p-1.5 text-slate-500 hover:text-slate-900" data-testid={`pr-print-${pr.pr_number}`}>
              <Printer className="h-4 w-4" />
            </button>
            {canEdit && pr.status === "draft" && (
              <button onClick={onSend} title="Send to supplier" className="p-1.5 text-blue-600 hover:text-blue-800" data-testid={`pr-send-${pr.pr_number}`}>
                <Send className="h-4 w-4" />
              </button>
            )}
            {canEdit && ["sent", "partial"].includes(pr.status) && (
              <button onClick={onReceive} title="Record receipt" className="p-1.5 text-emerald-700 hover:text-emerald-900" data-testid={`pr-receive-${pr.pr_number}`}>
                <PackageCheck className="h-4 w-4" />
              </button>
            )}
            {canEdit && pr.status === "draft" && (
              <button onClick={onDelete} title="Delete draft" className="p-1.5 text-slate-500 hover:text-red-600" data-testid={`pr-delete-${pr.pr_number}`}>
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            {canEdit && !["closed", "draft"].includes(pr.status) && (
              <button onClick={onClose} title="Close PR" className="p-1.5 text-slate-500 hover:text-slate-900" data-testid={`pr-close-${pr.pr_number}`}>
                <XCircle className="h-4 w-4" />
              </button>
            )}
          </div>
        </td>
      </tr>
      {open && (
        <tr className="border-b border-slate-100 bg-slate-50/50">
          <td></td>
          <td colSpan={8} className="px-3 py-3">
            <div className="mono text-[10px] uppercase tracking-widest text-slate-500 mb-2">Lines ({(pr.lines || []).length})</div>
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 mono text-[10px] uppercase tracking-widest border-b border-slate-200">
                  <th className="py-1 pr-3">Component</th>
                  <th className="py-1 pr-3">Cat · Subtype</th>
                  <th className="py-1 pr-3">Scope</th>
                  <th className="py-1 pr-3 text-right">Qty</th>
                  <th className="py-1 pr-3 text-right">Received</th>
                  <th className="py-1 pr-3 text-right">Rate</th>
                  <th className="py-1 pr-3 text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {(pr.lines || []).map((li) => (
                  <tr key={li.id} className="border-b border-slate-100">
                    <td className="py-1 pr-3">
                      <div className="mono font-bold text-slate-900">{li.component_code}</div>
                      <div className="text-[11px] text-slate-700">{li.component_name}</div>
                    </td>
                    <td className="py-1 pr-3 mono text-[10px] uppercase tracking-widest text-slate-600">{li.category}{li.subtype ? ` · ${li.subtype}` : ""}</td>
                    <td className="py-1 pr-3 mono text-[10px] text-slate-700">{li.scope}</td>
                    <td className="py-1 pr-3 text-right mono tabular-nums font-bold">{li.qty}</td>
                    <td className="py-1 pr-3 text-right mono tabular-nums text-emerald-700">{li.received_qty || 0}</td>
                    <td className="py-1 pr-3 text-right mono tabular-nums">{li.rate ? `₹ ${li.rate}` : "—"}</td>
                    <td className="py-1 pr-3 text-right mono tabular-nums font-bold">{li.amount ? `₹ ${li.amount.toLocaleString()}` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pr.notes && (
              <div className="mt-3 text-[11px] text-slate-600">
                <span className="mono uppercase tracking-widest text-slate-500">Notes: </span>{pr.notes}
              </div>
            )}

            {/* GRNs (Goods Receipt Notes) */}
            <div className="mt-6">
              <div className="flex items-center justify-between mb-2">
                <div className="mono text-[10px] uppercase tracking-widest text-slate-500">
                  Receipts · GRNs ({(grns || []).length})
                </div>
              </div>
              {!grns ? (
                <div className="mono text-[10px] text-slate-400 italic px-2 py-2">Loading…</div>
              ) : grns.length === 0 ? (
                <div className="mono text-[10px] text-slate-400 italic px-2 py-2">No goods received yet against this SPO.</div>
              ) : (
                <table className="w-full text-xs border-t border-slate-200">
                  <thead>
                    <tr className="text-left text-slate-500 mono text-[10px] uppercase tracking-widest border-b border-slate-200">
                      <th className="py-1 pr-3">GRN #</th>
                      <th className="py-1 pr-3">Date</th>
                      <th className="py-1 pr-3">Challan #</th>
                      <th className="py-1 pr-3">Invoice #</th>
                      <th className="py-1 pr-3 text-right">Lines</th>
                      <th className="py-1 pr-3 text-right">Total qty</th>
                      <th className="py-1 pr-3">Received by</th>
                      <th className="py-1 pr-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {grns.map((g) => (
                      <tr key={g.id} className="border-b border-slate-100 hover:bg-white" data-testid={`grn-row-${g.grn_number}`}>
                        <td className="py-1.5 pr-3 mono font-bold text-emerald-700">{g.grn_number}</td>
                        <td className="py-1.5 pr-3 mono text-[11px] tabular-nums text-slate-600">{g.received_date || (g.created_at || "").slice(0,10)}</td>
                        <td className="py-1.5 pr-3 mono text-[11px] text-slate-700">{g.challan_no || "—"}</td>
                        <td className="py-1.5 pr-3 mono text-[11px] text-slate-700">{g.invoice_no || "—"}</td>
                        <td className="py-1.5 pr-3 text-right mono tabular-nums text-slate-700">{(g.lines || []).filter((l) => l.pr_id === pr.id).length}</td>
                        <td className="py-1.5 pr-3 text-right mono tabular-nums font-bold text-slate-900">
                          {(g.lines || []).filter((l) => l.pr_id === pr.id).reduce((s, l) => s + (l.qty_received || 0), 0)}
                        </td>
                        <td className="py-1.5 pr-3 text-[11px] text-slate-600">{g.created_by_name || "—"}</td>
                        <td className="py-1.5 pr-3 text-right">
                          <button onClick={() => onPrintGrn(g)} className="mono text-[10px] uppercase tracking-widest text-slate-500 hover:text-slate-900" data-testid={`grn-print-${g.grn_number}`}>
                            Print
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
