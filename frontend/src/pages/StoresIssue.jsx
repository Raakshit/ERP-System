import { useEffect, useMemo, useState } from "react";
import api from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  PackageMinus, Loader2, Search, FileDown, ChevronRight, X, ListChecks, Users,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";

const PURPOSES = ["Production", "Sample", "Rework", "Damage", "Other"];
const todayISO = () => new Date().toISOString().slice(0, 10);

/**
 * Stores Issue — daily handover register.
 *  • Top: quick issue form (component, qty, issued_to, purpose, optional SKU/notes).
 *  • Bottom: combined log (manual issues + production-driven consumption) for the
 *    selected date range, with totals, by-component + by-person rollups.
 *  • Print button → opens the printable register HTML for save-as-PDF.
 */
export default function StoresIssue() {
  const { user } = useAuth();
  const canIssue = ["admin", "supervisor"].includes(user?.role);
  const [components, setComponents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(null);

  // form
  const [form, setForm] = useState({
    component_id: "", qty: "", issued_to: "", purpose: "Production",
    sku_code: "", notes: "", effective_date: todayISO(),
  });
  const [saving, setSaving] = useState(false);
  const [compSearch, setCompSearch] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);

  // register filters
  const [range, setRange] = useState({ start: todayISO(), end: todayISO() });
  const [filterPerson, setFilterPerson] = useState("");
  const [includeProd, setIncludeProd] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const [c, r] = await Promise.all([
        api.get("/components"),
        api.get(`/inventory/issue-register?start=${range.start}&end=${range.end}&include_production=${includeProd}`),
      ]);
      setComponents(c.data.filter((x) => x.category !== "Hardware"));
      setData(r.data);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to load");
    } finally { setLoading(false); }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [range.start, range.end, includeProd]);

  const submit = async () => {
    if (!form.component_id) { toast.error("Pick a component"); return; }
    if (!Number(form.qty) || Number(form.qty) <= 0) { toast.error("Enter a qty > 0"); return; }
    if (!form.issued_to.trim()) { toast.error("Enter who you're issuing to"); return; }
    setSaving(true);
    try {
      await api.post("/inventory/issue", {
        ...form,
        qty: Number(form.qty),
      });
      toast.success("Issue recorded · stock drained from Global pool");
      setForm({
        component_id: "", qty: "", issued_to: form.issued_to, purpose: form.purpose,
        sku_code: "", notes: "", effective_date: todayISO(),
      });
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed");
    } finally { setSaving(false); }
  };

  const compById = useMemo(() => {
    const m = {};
    components.forEach((c) => { m[c.id] = c; });
    return m;
  }, [components]);

  const selectedComp = compById[form.component_id];

  const filteredCompList = useMemo(() => {
    const q = compSearch.trim().toLowerCase();
    if (!q) return components.slice(0, 250);
    return components.filter((c) => `${c.code} ${c.name} ${c.subtype || ""}`.toLowerCase().includes(q)).slice(0, 250);
  }, [components, compSearch]);

  const filteredRows = useMemo(() => {
    if (!data?.rows) return [];
    if (!filterPerson) return data.rows;
    const q = filterPerson.trim().toLowerCase();
    return data.rows.filter((r) => (r.issued_to || "").toLowerCase().includes(q));
  }, [data, filterPerson]);

  const openPrint = async () => {
    try {
      const base = api.defaults.baseURL || "";
      const url = `${base}/inventory/issue-register/print?start=${range.start}&end=${range.end}`;
      const res = await fetch(url, { credentials: "include" });
      const html = await res.text();
      const blob = new Blob([html], { type: "text/html" });
      window.open(URL.createObjectURL(blob), "_blank", "noopener,noreferrer");
    } catch (e) {
      toast.error("Failed to open print view");
    }
  };

  return (
    <div className="p-6 lg:p-10 space-y-6" data-testid="stores-issue-page">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="flex items-start gap-3">
          <div className="h-10 w-10 flex items-center justify-center bg-orange-50 border border-orange-300 text-orange-700">
            <PackageMinus className="h-5 w-5" strokeWidth={2} />
          </div>
          <div>
            <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Stores · Daily Operations</div>
            <h1 className="display font-bold tracking-tight text-2xl text-slate-900">Stores Issue Register</h1>
            <div className="mono text-[11px] text-slate-500 mt-1">
              Record material handovers to the floor · audit-friendly register · combines manual issues with SKU-driven consumption.
            </div>
          </div>
        </div>
        <Button onClick={openPrint} variant="outline" className="rounded-none" data-testid="issue-print">
          <FileDown className="h-4 w-4 mr-2" /> Print / PDF
        </Button>
      </div>

      {/* Issue form */}
      {canIssue && (
        <Card className="rounded-none border-slate-200 p-5" data-testid="issue-form">
          <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-4">── Record new issue</div>
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-4">
              <Label className="mono text-[10px] uppercase tracking-widest">Component *</Label>
              {selectedComp ? (
                <div className="mt-1 flex items-center justify-between border border-slate-300 px-3 h-10 bg-white">
                  <div className="flex-1 min-w-0">
                    <div className="mono font-bold text-slate-900 text-xs truncate">{selectedComp.code}</div>
                    <div className="text-[11px] text-slate-600 truncate">{selectedComp.name}</div>
                  </div>
                  <button onClick={() => setForm({ ...form, component_id: "" })} className="text-slate-400 hover:text-red-600 ml-2" data-testid="issue-comp-clear">
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ) : (
                <Button variant="outline" onClick={() => { setPickerOpen(true); setCompSearch(""); }} className="mt-1 w-full justify-start rounded-none h-10 mono text-xs" data-testid="issue-comp-pick">
                  <Search className="h-3.5 w-3.5 mr-2" /> Pick component…
                </Button>
              )}
            </div>
            <div className="md:col-span-2">
              <Label className="mono text-[10px] uppercase tracking-widest">Qty *</Label>
              <Input type="number" min="0" step="any" value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} className="mt-1 rounded-none mono" placeholder="0" data-testid="issue-qty" />
            </div>
            <div className="md:col-span-2">
              <Label className="mono text-[10px] uppercase tracking-widest">Issued To *</Label>
              <Input value={form.issued_to} onChange={(e) => setForm({ ...form, issued_to: e.target.value })} className="mt-1 rounded-none" placeholder="Person / dept" data-testid="issue-to" />
            </div>
            <div className="md:col-span-2">
              <Label className="mono text-[10px] uppercase tracking-widest">Purpose</Label>
              <select value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} className="mt-1 w-full h-10 border border-slate-300 px-2 text-sm bg-white rounded-none" data-testid="issue-purpose">
                {PURPOSES.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
            <div className="md:col-span-2">
              <Label className="mono text-[10px] uppercase tracking-widest">Date</Label>
              <Input type="date" value={form.effective_date} onChange={(e) => setForm({ ...form, effective_date: e.target.value })} className="mt-1 rounded-none mono" data-testid="issue-date" />
            </div>
            <div className="md:col-span-3">
              <Label className="mono text-[10px] uppercase tracking-widest">SKU (optional)</Label>
              <Input value={form.sku_code} onChange={(e) => setForm({ ...form, sku_code: e.target.value })} className="mt-1 rounded-none mono uppercase" placeholder="ARK032-BASE" data-testid="issue-sku" />
            </div>
            <div className="md:col-span-6">
              <Label className="mono text-[10px] uppercase tracking-widest">Notes</Label>
              <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="mt-1 rounded-none" placeholder="e.g. damaged in transit · QC sample · returned to vendor" data-testid="issue-notes" />
            </div>
            <div className="md:col-span-3">
              <Button onClick={submit} disabled={saving} className="w-full rounded-none bg-[#0052CC] hover:bg-[#0043A6] h-10" data-testid="issue-submit">
                {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <PackageMinus className="h-4 w-4 mr-2" />}
                Issue
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* Filters */}
      <Card className="rounded-none border-slate-200">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="mono text-[10px] uppercase tracking-widest text-slate-500">Window</span>
            <Input type="date" value={range.start} onChange={(e) => setRange({ ...range, start: e.target.value })} className="rounded-none h-8 mono text-xs w-36" data-testid="register-start" />
            <span className="mono text-slate-400">→</span>
            <Input type="date" value={range.end} onChange={(e) => setRange({ ...range, end: e.target.value })} className="rounded-none h-8 mono text-xs w-36" data-testid="register-end" />
            <button
              onClick={() => setIncludeProd((v) => !v)}
              className={`px-3 h-8 mono text-[10px] uppercase tracking-widest border ${includeProd ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-600 border-slate-300 hover:bg-slate-50"}`}
              data-testid="register-include-prod"
            >
              {includeProd ? "✓ " : ""}Include production
            </button>
          </div>
          <div className="relative w-72">
            <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <Input data-testid="register-search-person" placeholder="Filter by person / dept…" value={filterPerson} onChange={(e) => setFilterPerson(e.target.value)} className="rounded-none pl-8 h-8 text-xs" />
          </div>
        </div>

        {/* KPIs */}
        {data && (
          <div className="grid grid-cols-2 md:grid-cols-4 border-b border-slate-200">
            <Kpi label="Total Issues" value={data.totals.rows} />
            <Kpi label="Total Pieces" value={Math.round(data.totals.qty).toLocaleString()} />
            <Kpi label="Manual" value={data.totals.manual} accent="text-blue-700" />
            <Kpi label="Production-driven" value={data.totals.production} accent="text-emerald-700" />
          </div>
        )}

        {/* Combined log */}
        {loading ? (
          <div className="p-10 flex items-center justify-center text-slate-400 mono text-xs">
            <Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading…
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-400 mono">
            No issues in this window.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-white border-b border-slate-200">
                <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                  <th className="px-3 py-3">When</th>
                  <th className="px-3 py-3">Type</th>
                  <th className="px-3 py-3 min-w-[280px]">Component</th>
                  <th className="px-3 py-3 text-right">Qty</th>
                  <th className="px-3 py-3">Purpose</th>
                  <th className="px-3 py-3">Issued To</th>
                  <th className="px-3 py-3">SKU / PO</th>
                  <th className="px-3 py-3">By</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((r, i) => (
                  <tr key={i} className={`border-b border-slate-100 hover:bg-slate-50/60 ${r.kind === "manual" ? "" : ""}`} data-testid={`issue-row-${r.component_code}`}>
                    <td className="px-3 py-2.5 mono text-[11px] tabular-nums text-slate-600">{(r.at || "").slice(0, 16).replace("T", " ")}</td>
                    <td className="px-3 py-2.5">
                      <span className={`mono text-[10px] uppercase tracking-widest px-1.5 py-0.5 font-bold ${r.kind === "manual" ? "bg-blue-100 text-blue-800" : "bg-emerald-100 text-emerald-800"}`}>
                        {r.kind === "manual" ? "Manual" : "Prod"}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="mono font-bold text-slate-900 text-sm">{r.component_code}</div>
                      <div className="text-[12px] text-slate-700 leading-snug">{r.component_name}</div>
                      {r.notes && <div className="text-[11px] text-slate-500 italic">{r.notes}</div>}
                    </td>
                    <td className="px-3 py-2.5 text-right mono tabular-nums font-bold text-red-700">−{r.qty}</td>
                    <td className="px-3 py-2.5 mono text-[11px] text-slate-700">{r.purpose}</td>
                    <td className="px-3 py-2.5 text-slate-800">{r.issued_to}</td>
                    <td className="px-3 py-2.5 mono text-[11px] text-slate-700">{r.reference || r.sku_code || "—"}</td>
                    <td className="px-3 py-2.5 text-[11px] text-slate-500">{r.by}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Rollups */}
      {data && (data.by_component.length > 0 || data.by_person.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card className="rounded-none border-slate-200">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center gap-2">
              <ListChecks className="h-4 w-4 text-slate-500" />
              <span className="mono text-[10px] uppercase tracking-widest text-slate-600">Top Components Issued</span>
            </div>
            <table className="w-full text-xs">
              <tbody>
                {data.by_component.slice(0, 10).map((c) => (
                  <tr key={c.component_id} className="border-b border-slate-100">
                    <td className="px-4 py-2">
                      <div className="mono font-bold text-slate-900">{c.component_code}</div>
                      <div className="text-[11px] text-slate-600">{c.component_name}</div>
                    </td>
                    <td className="px-4 py-2 text-right mono tabular-nums font-bold">{Math.round(c.qty).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <Card className="rounded-none border-slate-200">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center gap-2">
              <Users className="h-4 w-4 text-slate-500" />
              <span className="mono text-[10px] uppercase tracking-widest text-slate-600">By Person / Dept</span>
            </div>
            <table className="w-full text-xs">
              <tbody>
                {data.by_person.slice(0, 10).map((p) => (
                  <tr key={p.issued_to} className="border-b border-slate-100">
                    <td className="px-4 py-2 text-slate-800">{p.issued_to}</td>
                    <td className="px-4 py-2 text-right mono tabular-nums text-slate-500">{p.count} rows</td>
                    <td className="px-4 py-2 text-right mono tabular-nums font-bold">{Math.round(p.qty).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* Component picker */}
      {pickerOpen && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center" onClick={() => setPickerOpen(false)}>
          <div className="bg-white w-full max-w-lg max-h-[80vh] overflow-hidden flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <div className="mono text-[10px] uppercase tracking-widest text-slate-500">Pick component</div>
              <button onClick={() => setPickerOpen(false)} className="text-slate-400 hover:text-slate-700"><X className="h-4 w-4" /></button>
            </div>
            <div className="p-3 border-b border-slate-200">
              <div className="relative">
                <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <Input autoFocus placeholder="Search…" value={compSearch} onChange={(e) => setCompSearch(e.target.value)} className="rounded-none pl-8 h-9 text-sm" data-testid="issue-comp-search" />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto">
              {filteredCompList.length === 0 ? (
                <div className="p-8 text-center mono text-[11px] text-slate-400">No matches.</div>
              ) : (
                filteredCompList.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => { setForm({ ...form, component_id: c.id }); setPickerOpen(false); }}
                    className="w-full text-left px-4 py-2 border-b border-slate-100 hover:bg-slate-50 flex items-center gap-3"
                    data-testid={`issue-comp-${c.code}`}
                  >
                    <ChevronRight className="h-3 w-3 text-slate-300" />
                    <div className="flex-1 min-w-0">
                      <div className="mono font-bold text-xs text-slate-900 truncate">{c.code}</div>
                      <div className="text-[11px] text-slate-700 truncate">{c.name}</div>
                    </div>
                    <span className="mono text-[9px] uppercase tracking-widest text-slate-500">{c.category}{c.subtype ? ` · ${c.subtype}` : ""}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Kpi({ label, value, accent = "text-slate-900" }) {
  return (
    <div className="px-4 py-3 border-r border-slate-200 last:border-r-0">
      <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">{label}</div>
      <div className={`display text-2xl font-black tracking-tighter tabular-nums mt-1 ${accent}`}>{value}</div>
    </div>
  );
}
