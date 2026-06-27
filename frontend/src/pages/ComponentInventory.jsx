import { useEffect, useMemo, useState } from "react";
import api from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Boxes, Search, Loader2, Save, RotateCcw } from "lucide-react";
import { toast } from "sonner";

/**
 * Component Inventory — per-client live store for every Hardware component used
 * by that client's SKUs. Polish Store on this page is augmented: it absorbs
 * downstream-of-Polishing buffers (Finish / Assembly / Final-Check / Packing
 * stores) because those pieces eventually re-enter the Polishing flow.
 *
 * Per-component opening balances (Machine + Polish) can be seeded with a date.
 */
export default function ComponentInventory() {
  const [clients, setClients] = useState([]);
  const [clientCode, setClientCode] = useState("");
  const [rows, setRows] = useState([]);
  const [loadingClients, setLoadingClients] = useState(true);
  const [loadingRows, setLoadingRows] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    (async () => {
      setLoadingClients(true);
      try {
        const { data } = await api.get("/clients");
        setClients(data || []);
      } catch (e) {
        toast.error(e.response?.data?.detail || "Failed to load clients");
      } finally {
        setLoadingClients(false);
      }
    })();
  }, []);

  const refresh = async (cc) => {
    if (!cc) { setRows([]); return; }
    setLoadingRows(true);
    try {
      const { data } = await api.get(`/wip/component-inventory?client_code=${encodeURIComponent(cc)}`);
      setRows(data || []);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to load inventory");
    } finally {
      setLoadingRows(false);
    }
  };
  useEffect(() => { refresh(clientCode); }, [clientCode]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [r.component_code, r.component_name, r.subtype].some((v) => (v || "").toLowerCase().includes(q))
    );
  }, [rows, query]);

  const totals = useMemo(() => rows.reduce((t, r) => ({
    machine: t.machine + (r.machine_store || 0),
    polish:  t.polish  + (r.polish_store  || 0),
  }), { machine: 0, polish: 0 }), [rows]);

  return (
    <div className="p-6 lg:p-10 space-y-6" data-testid="component-inventory-page">
      <div className="flex items-start gap-3">
        <div className="h-10 w-10 flex items-center justify-center bg-slate-50 border border-slate-300 text-slate-700">
          <Boxes className="h-5 w-5" strokeWidth={2} />
        </div>
        <div>
          <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Production WIP · Inventory</div>
          <h1 className="display font-bold tracking-tight text-2xl text-slate-900">Component Inventory</h1>
          <div className="mono text-[11px] text-slate-500 mt-1">
            Live Machine &amp; Polish store per Hardware component used by the chosen client.
            <span className="inline-flex items-center gap-1 ml-2 text-amber-700"><RotateCcw className="h-3 w-3" />
              Polish store also includes Finish / Assembly / Final-Check / Packing buffers (re-polish pool).
            </span>
          </div>
        </div>
      </div>

      {/* Client picker */}
      <Card className="rounded-none border-slate-200">
        <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-1.5 block">Client Code</label>
            <Select
              value={clientCode || undefined}
              onValueChange={setClientCode}
              disabled={loadingClients}
            >
              <SelectTrigger data-testid="inv-client-select" className="rounded-none h-10">
                <SelectValue placeholder={loadingClients ? "Loading…" : "Select client…"} />
              </SelectTrigger>
              <SelectContent>
                {clients.map((c) => (
                  <SelectItem key={c.id} value={c.code} data-testid={`inv-client-option-${c.code}`}>
                    <span className="mono font-bold">{c.code}</span> · {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </Card>

      {/* Summary */}
      {clientCode && (
        <Card className="rounded-none border-slate-200">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between flex-wrap gap-3">
            <div>
              <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">{rows.length} component{rows.length === 1 ? "" : "s"} for client {clientCode}</div>
              <div className="display font-bold tracking-tight text-base text-slate-900">Live Store Snapshot</div>
            </div>
            <div className="flex items-center gap-6">
              <div className="text-right">
                <div className="mono text-[9px] uppercase tracking-widest text-slate-500">Total Machine Store</div>
                <div className="mono tabular-nums font-bold text-lg text-slate-900">{totals.machine.toLocaleString()}</div>
              </div>
              <div className="text-right">
                <div className="mono text-[9px] uppercase tracking-widest text-slate-500">Total Polish Store</div>
                <div className="mono tabular-nums font-bold text-lg text-emerald-700">{totals.polish.toLocaleString()}</div>
              </div>
              <div className="relative w-64">
                <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <Input data-testid="inv-search" placeholder="Search code, name, subtype…" value={query} onChange={(e) => setQuery(e.target.value)} className="rounded-none pl-8 h-9 text-sm" />
              </div>
            </div>
          </div>

          {loadingRows ? (
            <div className="p-10 flex items-center justify-center text-slate-400 mono text-xs">
              <Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading…
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-400 mono">No hardware components found for this client.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-white border-b border-slate-200">
                  <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-600">
                    <th className="px-3 py-3">Component</th>
                    <th className="px-3 py-3 text-center" colSpan={3}>Opening Balance (starting entry)</th>
                    <th className="px-3 py-3 text-right border-l border-slate-200">Machine Store</th>
                    <th className="px-3 py-3 text-right">Polish Store</th>
                  </tr>
                  <tr className="text-left mono text-[9px] uppercase tracking-widest text-slate-500 border-b border-slate-200">
                    <th></th>
                    <th className="px-3 py-2 text-center">Machine Opening</th>
                    <th className="px-3 py-2 text-center">Polish Opening</th>
                    <th className="px-3 py-2 text-center">Effective Date</th>
                    <th className="border-l border-slate-200"></th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((r) => (
                    <InventoryRow key={r.component_id} row={r} clientCode={clientCode} onSaved={() => refresh(clientCode)} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

function InventoryRow({ row, clientCode, onSaved }) {
  const [openMachine, setOpenMachine] = useState(row.opening_machine ?? 0);
  const [openPolish, setOpenPolish] = useState(row.opening_polish ?? 0);
  const [date, setDate] = useState(row.effective_date || new Date().toISOString().slice(0, 10));
  const [saving, setSaving] = useState(false);

  const dirty =
    Number(openMachine || 0) !== Number(row.opening_machine || 0) ||
    Number(openPolish  || 0) !== Number(row.opening_polish  || 0) ||
    (date || "") !== (row.effective_date || "");

  const save = async () => {
    setSaving(true);
    try {
      await api.post("/wip/component-inventory/opening", {
        client_code: clientCode,
        component_id: row.component_id,
        opening_machine: parseFloat(openMachine) || 0,
        opening_polish:  parseFloat(openPolish)  || 0,
        effective_date:  date,
      });
      toast.success(`Opening saved for ${row.component_code}`);
      onSaved?.();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Save failed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <tr className="border-b border-slate-100 hover:bg-slate-50" data-testid={`inv-row-${row.component_code}`}>
      <td className="px-3 py-3">
        <div className="mono font-bold text-slate-900">{row.component_code}</div>
        <div className="text-[11px] text-slate-600">{row.component_name}</div>
        {row.subtype && (
          <div className="mono text-[9px] uppercase tracking-widest text-slate-400 mt-0.5">{row.subtype}</div>
        )}
      </td>
      <td className="px-3 py-3 text-center">
        <Input
          data-testid={`inv-open-machine-${row.component_code}`}
          type="number" min="0" step="1"
          value={openMachine}
          onChange={(e) => setOpenMachine(e.target.value)}
          className="w-28 mx-auto rounded-none text-right h-9"
        />
      </td>
      <td className="px-3 py-3 text-center">
        <Input
          data-testid={`inv-open-polish-${row.component_code}`}
          type="number" min="0" step="1"
          value={openPolish}
          onChange={(e) => setOpenPolish(e.target.value)}
          className="w-28 mx-auto rounded-none text-right h-9"
        />
      </td>
      <td className="px-3 py-3 text-center">
        <div className="flex items-center justify-center gap-2">
          <Input
            data-testid={`inv-open-date-${row.component_code}`}
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="w-40 rounded-none text-xs h-9"
          />
          <Button
            data-testid={`inv-save-${row.component_code}`}
            size="sm"
            onClick={save}
            disabled={saving || !dirty}
            className="rounded-none bg-slate-900 hover:bg-slate-800 h-9"
          >
            {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
          </Button>
        </div>
      </td>
      <td className="px-3 py-3 text-right border-l border-slate-200">
        <div className="mono tabular-nums font-bold text-slate-900">{row.machine_store.toLocaleString()}</div>
        <div className="mono text-[9px] uppercase tracking-widest text-slate-400">
          opening {(row.opening_machine || 0).toLocaleString()} + {row.raw_machine_store.toLocaleString()} live
        </div>
      </td>
      <td className="px-3 py-3 text-right">
        <div className="mono tabular-nums font-bold text-emerald-700">{row.polish_store.toLocaleString()}</div>
        <div className="mono text-[9px] text-slate-400 leading-tight">
          opening {(row.opening_polish || 0).toLocaleString()} + raw {row.raw_polish_store.toLocaleString()} +
          fin {row.finish_store.toLocaleString()} + asm {row.assembly_store.toLocaleString()} +
          fc {row.final_check_store.toLocaleString()} + pack {row.packing_store.toLocaleString()}
        </div>
      </td>
    </tr>
  );
}
