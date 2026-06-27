import { useEffect, useMemo, useState } from "react";
import api from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Search, Loader2, History, Warehouse, ChevronDown, ChevronRight, RotateCcw } from "lucide-react";
import { toast } from "sonner";

/**
 * "Life of each Hardware component" — read-only board showing every component's
 * full journey across all 7 stages, plus the qty currently sitting in each
 * inter-stage store.
 *
 * View modes:
 *   - Global (no PO selected): aggregates across ALL POs
 *   - PO-scoped (client + PO chosen): every stage filtered to entries tagged to that PO,
 *     and the table lists every Hardware component required by the PO even if 0 entries yet.
 */
export default function ComponentLife() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");

  const [clients, setClients] = useState([]);
  const [pos, setPos] = useState([]);
  const [clientCode, setClientCode] = useState("");
  const [poId, setPoId] = useState("");

  // load clients + POs once
  useEffect(() => {
    (async () => {
      try {
        const [cl, p] = await Promise.all([api.get("/clients"), api.get("/pos")]);
        setClients(cl.data || []);
        setPos((p.data || []).filter((x) => (x.status || "open") !== "closed"));
      } catch (e) {
        toast.error(e.response?.data?.detail || "Failed to load");
      }
    })();
  }, []);

  // refetch life rows whenever poId changes (empty = global view)
  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const url = poId ? `/wip/component-life?po_id=${poId}` : "/wip/component-life";
        const { data } = await api.get(url);
        setRows(data || []);
      } catch (e) {
        toast.error(e.response?.data?.detail || "Failed to load");
      } finally {
        setLoading(false);
      }
    })();
  }, [poId]);

  const activeClients = useMemo(() => {
    const codes = new Set(pos.map((p) => p.client_code).filter(Boolean));
    return clients.filter((c) => codes.has(c.code));
  }, [clients, pos]);

  const clientPos = useMemo(
    () => pos.filter((p) => !clientCode || p.client_code === clientCode),
    [pos, clientCode],
  );

  const selectedPo = useMemo(() => pos.find((p) => p.id === poId), [pos, poId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [r.component_code, r.component_name, r.subtype, r.category]
        .some((v) => (v || "").toLowerCase().includes(q))
    );
  }, [rows, query]);

  // Aggregate totals across all components for the summary strip
  const totals = useMemo(() => {
    const t = { forged: 0, machined: 0, polished: 0, finished: 0, assembled: 0, final_checked: 0, packed: 0,
                machining_store: 0, polishing_store: 0, finishing_store: 0, assembly_store: 0, final_check_store: 0, packing_store: 0,
                rejections: 0 };
    for (const r of rows) {
      for (const k of Object.keys(t)) {
        if (k === "rejections") continue;
        t[k] += r[k] || 0;
      }
      t.rejections += (r.forged_ng || 0) + (r.machined_ng || 0) + (r.polished_ng || 0)
                    + (r.finished_ng || 0) + (r.assembled_ng || 0) + (r.final_checked_ng || 0) + (r.packed_ng || 0);
    }
    return t;
  }, [rows]);
  const totalInStores = totals.machining_store + totals.polishing_store + totals.finishing_store
                      + totals.assembly_store + totals.final_check_store + totals.packing_store;

  return (
    <div className="p-6 lg:p-10 space-y-6" data-testid="component-life-page">
      <div className="flex items-start gap-3">
        <div className="h-10 w-10 flex items-center justify-center bg-slate-50 border border-slate-300 text-slate-700">
          <History className="h-5 w-5" strokeWidth={2} />
        </div>
        <div>
          <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Production WIP · Traceability</div>
          <h1 className="display font-bold tracking-tight text-2xl text-slate-900">Component Life</h1>
          <div className="mono text-[11px] text-slate-500 mt-1">
            {poId
              ? <>Filtered to <span className="font-bold text-slate-700">PO {selectedPo?.po_number}</span> · {selectedPo?.client_code} {selectedPo?.client_name}.</>
              : <>Every Hardware component, end to end (across all POs).</>}
            <span className="inline-flex items-center gap-1 ml-2 text-amber-700"><RotateCcw className="h-3 w-3" />
              Finish/Assembly/FinalCheck/Packing store qty eventually re-enters the Polishing flow when reused.
            </span>
          </div>
        </div>
      </div>

      {/* Scope pickers */}
      <Card className="rounded-none border-slate-200">
        <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-1.5 block">Client Code (optional)</label>
            <Select
              value={clientCode || "__all__"}
              onValueChange={(v) => {
                if (v === "__all__") { setClientCode(""); setPoId(""); return; }
                setClientCode(v); setPoId("");
              }}
            >
              <SelectTrigger data-testid="life-client-select" className="rounded-none h-10">
                <SelectValue placeholder="All clients" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">All clients (global view)</SelectItem>
                {activeClients.map((c) => (
                  <SelectItem key={c.id} value={c.code} data-testid={`life-client-option-${c.code}`}>
                    <span className="mono font-bold">{c.code}</span> · {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <label className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-1.5 block">PO Number (optional)</label>
            <Select
              value={poId || "__all__"}
              onValueChange={(v) => setPoId(v === "__all__" ? "" : v)}
              disabled={!clientCode}
            >
              <SelectTrigger data-testid="life-po-select" className="rounded-none h-10">
                <SelectValue placeholder={!clientCode ? "Pick a client to scope to a PO…" : "All POs for this client"} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">All POs (client-wide)</SelectItem>
                {clientPos.map((p) => (
                  <SelectItem key={p.id} value={p.id} data-testid={`life-po-option-${p.po_number}`}>
                    <span className="mono font-bold">{p.po_number}</span>
                    <span className="text-slate-500 ml-2">· {(p.items || []).length} SKU{(p.items || []).length === 1 ? "" : "s"}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </Card>

      {/* Roll-up strip */}
      <Card className="rounded-none border-slate-200" data-testid="component-life-summary">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
          <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Across all components</div>
          <div className="display font-bold tracking-tight text-base text-slate-900">Pipeline Roll-up</div>
        </div>
        <div className="p-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-9 gap-3">
          <SummaryTile label="Forged" value={totals.forged} accent="text-slate-900" />
          <SummaryTile label="Machined" value={totals.machined} accent="text-slate-900" />
          <SummaryTile label="Polished" value={totals.polished} accent="text-slate-900" />
          <SummaryTile label="Finished" value={totals.finished} accent="text-slate-900" />
          <SummaryTile label="Assembled" value={totals.assembled} accent="text-slate-900" />
          <SummaryTile label="Final-Checked" value={totals.final_checked} accent="text-slate-900" />
          <SummaryTile label="Packed" value={totals.packed} accent="text-emerald-700" />
          <SummaryTile label="In Stores" value={totalInStores} accent="text-amber-700" icon={<Warehouse className="h-3 w-3" />} />
          <SummaryTile label="Total Rejections" value={totals.rejections} accent="text-red-700" />
        </div>
      </Card>

      {/* Table */}
      <Card className="rounded-none border-slate-200">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between flex-wrap gap-3">
          <div>
            <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">{filtered.length} component{filtered.length === 1 ? "" : "s"}</div>
            <div className="display font-bold tracking-tight text-base text-slate-900">Stage-by-Stage Journey</div>
          </div>
          <div className="relative w-72">
            <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <Input
              data-testid="component-life-search"
              placeholder="Search code, name, subtype…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="rounded-none pl-8 h-9 text-sm"
            />
          </div>
        </div>

        {loading ? (
          <div className="p-10 flex items-center justify-center text-slate-400 mono text-xs">
            <Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading…
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-400 mono">No components match.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-white border-b border-slate-200">
                <tr className="mono text-[10px] uppercase tracking-widest text-slate-600">
                  <th className="px-3 py-3 text-left w-8"></th>
                  <th className="px-3 py-3 text-left">Component</th>
                  {poId && <th className="px-3 py-3 text-right bg-slate-100">PO Req.</th>}
                  <th className="px-3 py-3 text-right">Forged</th>
                  <th className="px-2 py-3 text-center bg-amber-50/50">Mach. Store</th>
                  <th className="px-3 py-3 text-right">Machined</th>
                  <th className="px-2 py-3 text-center bg-amber-50/50">Pol. Store</th>
                  <th className="px-3 py-3 text-right">Polished</th>
                  <th className="px-2 py-3 text-center bg-amber-50/50">Fin. Store</th>
                  <th className="px-3 py-3 text-right">Finished</th>
                  <th className="px-2 py-3 text-center bg-amber-50/50">Asm. Store</th>
                  <th className="px-3 py-3 text-right">Assembled</th>
                  <th className="px-2 py-3 text-center bg-amber-50/50">FC Store</th>
                  <th className="px-3 py-3 text-right">Final-Checked</th>
                  <th className="px-2 py-3 text-center bg-amber-50/50">Pack. Store</th>
                  <th className="px-3 py-3 text-right">Packed</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => <LifeRow key={r.component_id} row={r} scoped={!!poId} />)}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function SummaryTile({ label, value, accent, icon }) {
  return (
    <div className="border border-slate-200 px-3 py-2">
      <div className="mono text-[9px] uppercase tracking-widest text-slate-500 inline-flex items-center gap-1">
        {icon}{label}
      </div>
      <div className={`mono tabular-nums font-bold text-lg ${accent || "text-slate-900"}`}>{value.toLocaleString()}</div>
    </div>
  );
}

function LifeRow({ row, scoped }) {
  const [open, setOpen] = useState(false);
  const totalInStores = row.machining_store + row.polishing_store + row.finishing_store
                      + row.assembly_store + row.final_check_store + row.packing_store;

  return (
    <>
      <tr className="border-b border-slate-100 hover:bg-slate-50" data-testid={`life-row-${row.component_code}`}>
        <td className="px-3 py-3 text-center">
          <button
            data-testid={`life-expand-${row.component_code}`}
            onClick={() => setOpen((v) => !v)}
            className="text-slate-400 hover:text-slate-700"
            aria-label="Toggle math"
          >
            {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
        </td>
        <td className="px-3 py-3">
          <div className="mono font-bold text-slate-900">{row.component_code}</div>
          <div className="text-[11px] text-slate-600">{row.component_name}</div>
          {row.subtype && (
            <div className="mono text-[9px] uppercase tracking-widest text-slate-400 mt-0.5">{row.subtype}</div>
          )}
        </td>
        {scoped && (
          <td className="px-3 py-3 text-right mono tabular-nums font-bold text-slate-900 bg-slate-50/60">
            {row.po_required ? row.po_required.toLocaleString() : "·"}
          </td>
        )}
        <StageCell qty={row.forged} ng={row.forged_ng} />
        <StoreCell qty={row.machining_store} label="Forged − Machined OK − Machined NG" />
        <StageCell qty={row.machined} ng={row.machined_ng} />
        <StoreCell qty={row.polishing_store} label="Machined − Polished OK − Polished NG" />
        <StageCell qty={row.polished} ng={row.polished_ng} />
        <StoreCell qty={row.finishing_store} label="Polished − Finished OK − Finished NG" />
        <StageCell qty={row.finished} ng={row.finished_ng} />
        <StoreCell qty={row.assembly_store} label="Finished − Assembled OK − Assembled NG" />
        <StageCell qty={row.assembled} ng={row.assembled_ng} />
        <StoreCell qty={row.final_check_store} label="Assembled − FC OK − FC NG" />
        <StageCell qty={row.final_checked} ng={row.final_checked_ng} />
        <StoreCell qty={row.packing_store} label="Final-Checked − Packed OK − Packed NG" />
        <StageCell qty={row.packed} ng={row.packed_ng} accent="text-emerald-700" />
      </tr>
      {open && (
        <tr className="bg-slate-50/50 border-b border-slate-100">
          <td></td>
          <td colSpan={scoped ? 15 : 14} className="px-6 py-3">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-6">
              <Math3
                title="Where qty got 'lost' between stages (incl. rejections)"
                rows={[
                  { label: "Machining Store",   math: `${row.forged.toLocaleString()} forged − ${row.machined.toLocaleString()} machined OK − ${row.machined_ng.toLocaleString()} rejected`, qty: row.machining_store },
                  { label: "Polishing Store",   math: `${row.machined.toLocaleString()} machined − ${row.polished.toLocaleString()} polished OK − ${row.polished_ng.toLocaleString()} rejected`, qty: row.polishing_store },
                  { label: "Finishing Store",   math: `${row.polished.toLocaleString()} polished − ${row.finished.toLocaleString()} finished OK − ${row.finished_ng.toLocaleString()} rejected`, qty: row.finishing_store },
                  { label: "Assembly Store",    math: `${row.finished.toLocaleString()} finished − ${row.assembled.toLocaleString()} assembled OK − ${row.assembled_ng.toLocaleString()} rejected`, qty: row.assembly_store },
                  { label: "Final-Check Store", math: `${row.assembled.toLocaleString()} assembled − ${row.final_checked.toLocaleString()} FC OK − ${row.final_checked_ng.toLocaleString()} rejected`, qty: row.final_check_store },
                  { label: "Packing Store",     math: `${row.final_checked.toLocaleString()} FC OK − ${row.packed.toLocaleString()} packed OK − ${row.packed_ng.toLocaleString()} rejected`, qty: row.packing_store },
                ]}
              />
              <div>
                <div className="mono text-[10px] uppercase tracking-widest text-slate-500 mb-2">Total in stores</div>
                <div className="inline-flex items-center gap-2 mono tabular-nums font-bold text-2xl text-amber-700">
                  <Warehouse className="h-5 w-5" /> {totalInStores.toLocaleString()}
                </div>
                <div className="mono text-[10px] text-slate-500 mt-2">
                  These pieces are still inside the factory but not yet shipped. The downstream-store qty re-enters Polishing when reused for a future PO.
                </div>
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function StoreCell({ qty, label }) {
  return (
    <td className="px-2 py-3 text-center bg-amber-50/50" title={label}>
      {qty > 0 ? (
        <div className="inline-flex items-center gap-1 mono tabular-nums font-bold text-amber-700">
          <Warehouse className="h-3 w-3" /> {qty.toLocaleString()}
        </div>
      ) : (
        <span className="mono text-slate-300">·</span>
      )}
    </td>
  );
}

function StageCell({ qty, ng = 0, accent = "text-slate-900" }) {
  return (
    <td className="px-3 py-3 text-right">
      {qty > 0 || ng > 0 ? (
        <>
          <div className={`mono tabular-nums font-bold ${accent}`}>{qty > 0 ? qty.toLocaleString() : "·"}</div>
          {ng > 0 && (
            <div className="mono tabular-nums text-[10px] text-red-700">−{ng.toLocaleString()} rej</div>
          )}
        </>
      ) : (
        <span className="mono text-slate-300">·</span>
      )}
    </td>
  );
}

function Math3({ title, rows }) {
  return (
    <div className="col-span-2 lg:col-span-3">
      <div className="mono text-[10px] uppercase tracking-widest text-slate-500 mb-2">{title}</div>
      <table className="text-xs w-full">
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-slate-200">
              <td className="py-1 pr-4 mono font-bold text-slate-800">{r.label}</td>
              <td className="py-1 pr-4 mono text-slate-500">{r.math}</td>
              <td className="py-1 text-right mono tabular-nums font-bold text-amber-700">{r.qty.toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
