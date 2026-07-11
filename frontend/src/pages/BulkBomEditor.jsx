import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import api from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from "@/components/ui/dialog";
import {
  Table2, Search, Loader2, Save, Plus, X, ArrowDownToLine,
  AlertTriangle, CheckCircle2, ChevronDown, ChevronRight,
} from "lucide-react";
import { toast } from "sonner";

const CATEGORIES = [
  { key: "Hardware",  bucket: "bom",             accent: "bg-blue-600 hover:bg-blue-700" },
  { key: "Assembly",  bucket: "assembly_items",  accent: "bg-emerald-600 hover:bg-emerald-700" },
  { key: "Fasteners", bucket: "fasteners_items", accent: "bg-amber-600 hover:bg-amber-700" },
  { key: "Packaging", bucket: "packaging_items", accent: "bg-violet-600 hover:bg-violet-700" },
];

/**
 * BulkBomEditor — pivot-grid spreadsheet for editing many SKUs' BOM lines at
 * once for ONE component category at a time.
 *
 *   ┌─────────────────┬──────┬──────┬──────┬──── + Add column
 *   │ SKU ▼           │ C-A  │ C-B  │ C-C  │
 *   ├─────────────────┼──────┼──────┼──────┤
 *   │ SKU1 — finish A │ 2    │ —    │ 0.01 │
 *   │ SKU2 — finish B │ 1    │ 3    │ —    │
 *   └─────────────────┴──────┴──────┴──────┘
 *
 *  • Cells = qty_per_sku, blank shown as faded "—". Editing a "—" cell adds the
 *    line on save. Setting a cell to 0 (or clearing) removes the line on save.
 *  • "Pending changes" diff highlighted in yellow until user clicks Save All.
 *  • "Add component column" lets you bulk-add a component to all selected SKUs
 *    with a single qty value (cells start at that value).
 */
export default function BulkBomEditor() {
  const [category, setCategory] = useState("Hardware");
  const [skus, setSkus] = useState([]);
  const [clients, setClients] = useState([]);
  const [components, setComponents] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);

  // SKU filters
  const [search, setSearch] = useState("");
  const [filterClient, setFilterClient] = useState("");
  const [filterProdCat, setFilterProdCat] = useState("");
  const [filterProdType, setFilterProdType] = useState("");
  const [filterCollection, setFilterCollection] = useState("");
  const [filterSize, setFilterSize] = useState("");
  const [selectedIds, setSelectedIds] = useState(() => new Set());

  // Grid state
  const [initialQty, setInitialQty] = useState(new Map()); // (skuId|cid) -> qty
  const [currentQty, setCurrentQty] = useState(new Map());
  const [extraColumns, setExtraColumns] = useState([]);    // component_ids added via Add Column
  const [columnOrder, setColumnOrder] = useState([]);      // component_ids in grid order
  const [saving, setSaving] = useState(false);
  const [addColOpen, setAddColOpen] = useState(false);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [s, c, comp, tpl] = await Promise.all([
        api.get("/skus"),
        api.get("/clients"),
        api.get("/components"),
        api.get("/bom-templates"),
      ]);
      setSkus(s.data || []);
      setClients(c.data || []);
      setComponents(comp.data || []);
      setTemplates(tpl.data || []);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to load data");
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { loadAll(); }, []);

  // When category or selection changes → rebuild the grid columns & initial qty map
  useEffect(() => {
    if (skus.length === 0) return;
    const cat = CATEGORIES.find((c) => c.key === category);
    if (!cat) return;
    const selectedSkus = skus.filter((s) => selectedIds.has(s.id));
    const cidOrder = [];
    const cidSet = new Set();
    const init = new Map();
    selectedSkus.forEach((s) => {
      (s[cat.bucket] || []).forEach((line) => {
        if (!line.component_id) return;
        const key = `${s.id}|${line.component_id}`;
        init.set(key, line.qty_per_sku);
        if (!cidSet.has(line.component_id)) {
          cidSet.add(line.component_id);
          cidOrder.push(line.component_id);
        }
      });
    });
    extraColumns.forEach((cid) => { if (!cidSet.has(cid)) { cidSet.add(cid); cidOrder.push(cid); } });
    setInitialQty(init);
    setCurrentQty(new Map(init));
    setColumnOrder(cidOrder);
  }, [category, selectedIds, skus, extraColumns]);

  // When category changes, reset added extra columns (different bucket)
  const prevCategory = useRef(category);
  useEffect(() => {
    if (prevCategory.current !== category) {
      setExtraColumns([]);
      prevCategory.current = category;
    }
  }, [category]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return skus.filter((s) => {
      if (q && ![s.code, s.name, s.collection, s.production_category, s.product_type, s.client_code, s.client_name, s.size]
          .some((v) => (v || "").toString().toLowerCase().includes(q))) return false;
      if (filterClient && s.client_code !== filterClient) return false;
      if (filterProdCat && (s.production_category || "") !== filterProdCat) return false;
      if (filterProdType && (s.product_type || "") !== filterProdType) return false;
      if (filterCollection && (s.collection || "") !== filterCollection) return false;
      if (filterSize && (s.size || "") !== filterSize) return false;
      return true;
    });
  }, [skus, search, filterClient, filterProdCat, filterProdType, filterCollection, filterSize]);

  const uniq = (key) => [...new Set(skus.map((s) => s[key]).filter(Boolean))].sort();

  const toggle = (id) => setSelectedIds((p) => {
    const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n;
  });
  const selectAllVisible = () => setSelectedIds(new Set(filtered.map((s) => s.id)));
  const clearAll = () => setSelectedIds(new Set());

  // BOM template picker — apply a template to the selected SKUs' current-category bucket.
  const templatesForCategory = useMemo(
    () => templates.filter((t) => t.category === category),
    [templates, category]
  );
  const [applyingTplId, setApplyingTplId] = useState(null);
  const [expandedTplId, setExpandedTplId] = useState(null);
  const applyTemplate = async (tpl, mode) => {
    if (selectedSkuList.length === 0) { toast.error("Select at least one SKU first (Step 1)"); return; }
    if (!window.confirm(`Apply template "${tpl.name}" (${tpl.items?.length || 0} items) to ${selectedSkuList.length} SKU${selectedSkuList.length === 1 ? "" : "s"} in ${mode.toUpperCase()} mode?`)) return;
    setApplyingTplId(tpl.id);
    try {
      await api.post(`/bom-templates/${tpl.id}/apply`, {
        sku_ids: selectedSkuList.map((s) => s.id),
        mode,
      });
      toast.success(`Applied to ${selectedSkuList.length} SKU${selectedSkuList.length === 1 ? "" : "s"}`);
      await loadAll();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Apply failed");
    } finally { setApplyingTplId(null); }
  };

  // Build comp metadata for the grid columns
  const componentsById = useMemo(() => Object.fromEntries(components.map((c) => [c.id, c])), [components]);
  const selectedSkuList = useMemo(() => skus.filter((s) => selectedIds.has(s.id)), [skus, selectedIds]);

  // Pending diff
  const pendingEdits = useMemo(() => {
    const edits = [];
    selectedSkuList.forEach((s) => {
      columnOrder.forEach((cid) => {
        const key = `${s.id}|${cid}`;
        const cur = currentQty.get(key);
        const init = initialQty.get(key);
        const curN = cur === "" || cur == null ? null : Number(cur);
        const initN = init == null ? null : Number(init);
        if (curN === initN) return;
        // If both blank → no change. If current is blank or 0 → removal (only if init existed). If different number → upsert.
        if (curN === null && initN !== null) {
          edits.push({ sku_id: s.id, component_id: cid, qty_per_sku: 0 });
        } else if (curN !== null && curN > 0 && curN !== initN) {
          edits.push({ sku_id: s.id, component_id: cid, qty_per_sku: curN });
        } else if (curN === 0 && initN !== null && initN > 0) {
          edits.push({ sku_id: s.id, component_id: cid, qty_per_sku: 0 });
        }
      });
    });
    return edits;
  }, [selectedSkuList, columnOrder, currentQty, initialQty]);

  const setCell = (skuId, cid, value) => {
    setCurrentQty((prev) => {
      const next = new Map(prev);
      const key = `${skuId}|${cid}`;
      if (value === "" || value == null) next.delete(key); else next.set(key, value);
      return next;
    });
  };

  const removeColumn = (cid) => {
    setExtraColumns((prev) => prev.filter((x) => x !== cid));
    // Mark all current values for this column as null → save will remove from DB
    setCurrentQty((prev) => {
      const next = new Map(prev);
      selectedSkuList.forEach((s) => next.delete(`${s.id}|${cid}`));
      return next;
    });
    setColumnOrder((prev) => prev.filter((x) => x !== cid));
  };

  const addColumn = (cid, initialValue) => {
    if (columnOrder.includes(cid)) {
      toast.info("That component is already a column in the grid");
      return;
    }
    setExtraColumns((prev) => [...prev, cid]);
    setColumnOrder((prev) => [...prev, cid]);
    if (initialValue && Number(initialValue) > 0) {
      setCurrentQty((prev) => {
        const next = new Map(prev);
        selectedSkuList.forEach((s) => next.set(`${s.id}|${cid}`, initialValue));
        return next;
      });
    }
    setAddColOpen(false);
  };

  const saveAll = async () => {
    if (pendingEdits.length === 0) { toast.info("No pending changes"); return; }
    setSaving(true);
    try {
      const { data } = await api.post("/skus/bulk-bom-edit", { category, edits: pendingEdits });
      toast.success(`Saved · ${data.updated_skus} SKU${data.updated_skus === 1 ? "" : "s"} · ${data.lines_upserted} upserted · ${data.lines_removed} removed`);
      await loadAll();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const catMeta = CATEGORIES.find((c) => c.key === category);

  return (
    <div className="p-6 lg:p-10 space-y-5" data-testid="bulk-bom-editor-page">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="flex items-start gap-3">
          <div className="h-10 w-10 flex items-center justify-center bg-slate-50 border border-slate-300 text-slate-700">
            <Table2 className="h-5 w-5" strokeWidth={2} />
          </div>
          <div>
            <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Master Data · Bulk Edit</div>
            <h1 className="display font-bold tracking-tight text-2xl text-slate-900">Bulk BOM Editor</h1>
            <div className="mono text-[11px] text-slate-500 mt-1">
              Spreadsheet view of (SKU × Component) qty for one category at a time. Edit inline, then Save all.
            </div>
          </div>
        </div>
      </div>

      {/* Step 1 — SKU picker */}
      <Card className="rounded-none border-slate-200">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between flex-wrap gap-3">
          <div>
            <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Step 1 · Pick SKUs to edit</div>
            <div className="display font-bold tracking-tight text-base text-slate-900">
              {selectedIds.size} selected · {filtered.length} visible · {skus.length} total
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button onClick={selectAllVisible} className="mono text-[10px] uppercase tracking-widest text-blue-700 font-bold hover:underline" data-testid="bbe-sku-select-all">Select all</button>
            <button onClick={clearAll} className="mono text-[10px] uppercase tracking-widest text-slate-500 hover:underline" data-testid="bbe-sku-clear">Clear</button>
          </div>
        </div>
        <div className="p-3 grid grid-cols-1 md:grid-cols-6 gap-2">
          <div className="relative md:col-span-6">
            <Search className="h-3.5 w-3.5 absolute left-2.5 top-2.5 text-slate-400" />
            <Input data-testid="bbe-sku-search" placeholder="Search SKU code / name…" value={search}
              onChange={(e) => setSearch(e.target.value)} className="rounded-none pl-8 h-9 text-sm" />
          </div>
          <FilterSelect testid="bbe-client" label="Client" value={filterClient} onChange={setFilterClient}
            options={[...new Set([...clients.map((c) => c.code).filter(Boolean), ...skus.map((s) => s.client_code).filter(Boolean)])].sort()}
            clientLookup={clients} />
          <FilterSelect testid="bbe-prodcat" label="Production Category" value={filterProdCat} onChange={setFilterProdCat} options={uniq("production_category")} />
          <FilterSelect testid="bbe-prodtype" label="Product Type" value={filterProdType} onChange={setFilterProdType} options={uniq("product_type")} />
          <FilterSelect testid="bbe-collection" label="Collection" value={filterCollection} onChange={setFilterCollection} options={uniq("collection")} />
          <FilterSelect testid="bbe-size" label="Size" value={filterSize} onChange={setFilterSize} options={uniq("size")} />
          <div>
            <Label className="mono text-[9px] uppercase tracking-widest text-slate-500 opacity-0 select-none">Reset</Label>
            <Button
              variant="outline"
              onClick={() => { setSearch(""); setFilterClient(""); setFilterProdCat(""); setFilterProdType(""); setFilterCollection(""); setFilterSize(""); }}
              className="mt-0.5 rounded-none h-9 w-full mono text-[10px] uppercase tracking-widest"
              data-testid="bbe-clear-filters"
            >
              Clear filters
            </Button>
          </div>
        </div>
        <div className="border-t border-slate-200 max-h-56 overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-400 mono">No SKUs match.</div>
          ) : (
            filtered.map((s) => (
              <label key={s.id} data-testid={`bbe-sku-${s.code}`}
                className={`flex items-center gap-3 px-3 py-1.5 border-b border-slate-100 cursor-pointer hover:bg-slate-50 ${selectedIds.has(s.id) ? "bg-blue-50" : ""}`}>
                <input type="checkbox" checked={selectedIds.has(s.id)} onChange={() => toggle(s.id)} className="h-4 w-4 accent-blue-600" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="mono font-bold text-sm text-slate-900">{s.code}</span>
                    <span className="text-[12px] text-slate-700 leading-snug truncate">{s.name}</span>
                  </div>
                  <div className="mono text-[9px] uppercase tracking-widest text-slate-400 mt-0.5">
                    {[s.client_code, s.production_category, s.product_type, s.collection, s.size].filter(Boolean).join(" · ")}
                  </div>
                </div>
              </label>
            ))
          )}
        </div>
      </Card>

      {/* Step 2 — Choose category */}
      <Card className="rounded-none border-slate-200 p-3" data-testid="bbe-category-step">
        <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mb-2">Step 2 · Choose category</div>
        <div className="flex items-center gap-2 flex-wrap">
          {CATEGORIES.map((c) => (
            <button key={c.key} onClick={() => setCategory(c.key)}
              data-testid={`bbe-cat-${c.key}`}
              className={`px-3 py-1.5 mono text-[10px] uppercase tracking-widest border ${
                category === c.key
                  ? `text-white border-transparent ${c.accent}`
                  : "border-slate-300 text-slate-700 hover:bg-slate-50 bg-white"
              }`}>
              {c.key}
            </button>
          ))}
        </div>
      </Card>

      {/* Step 3 — Choose predefined BOM template */}
      <Card className="rounded-none border-slate-200" data-testid="bbe-template-step">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between flex-wrap gap-3">
          <div>
            <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">Step 3 · Choose predefined BOM template</div>
            <div className="display font-bold tracking-tight text-base text-slate-900">
              {templatesForCategory.length} template{templatesForCategory.length === 1 ? "" : "s"} available for {category}
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {pendingEdits.length > 0 && (
              <div className="mono text-[11px] text-amber-700 flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5" /> {pendingEdits.length} unsaved
              </div>
            )}
            <Button onClick={saveAll} disabled={saving || pendingEdits.length === 0}
              className={`rounded-none h-9 ${catMeta?.accent || "bg-slate-900"}`} data-testid="bbe-save-all-step3">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4 mr-1.5" />}
              Save {pendingEdits.length || ""} change{pendingEdits.length === 1 ? "" : "s"}
            </Button>
            <Link
              to="/bom-templates"
              className="mono text-[10px] uppercase tracking-widest text-blue-700 hover:underline whitespace-nowrap"
              data-testid="bbe-manage-templates"
            >
              + Manage templates
            </Link>
          </div>
        </div>
        {templatesForCategory.length === 0 ? (
          <div className="p-6 text-center text-sm text-slate-400 mono">
            No templates for {category} yet. Click &ldquo;+ Manage templates&rdquo; to create one.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 p-3">
            {templatesForCategory.map((tpl) => {
              const isApplying = applyingTplId === tpl.id;
              const canApply = selectedSkuList.length > 0;
              const isExpanded = expandedTplId === tpl.id;
              return (
                <div key={tpl.id} className="border border-slate-200 bg-white p-3 flex flex-col gap-2" data-testid={`bbe-tpl-${tpl.name.replace(/\s+/g, "-")}`}>
                  <div>
                    <div className="mono font-bold text-slate-900 text-sm truncate">{tpl.name}</div>
                    {tpl.description && <div className="text-[11px] text-slate-600 mt-0.5 line-clamp-2">{tpl.description}</div>}
                    <button
                      onClick={() => setExpandedTplId(isExpanded ? null : tpl.id)}
                      className="mt-1 mono text-[10px] uppercase tracking-widest text-slate-500 hover:text-blue-700 inline-flex items-center gap-1"
                      data-testid={`bbe-tpl-details-${tpl.name.replace(/\s+/g, "-")}`}
                    >
                      {isExpanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                      {(tpl.items || []).length} item{(tpl.items || []).length === 1 ? "" : "s"}{isExpanded ? " · hide" : " · view details"}
                    </button>
                  </div>
                  {isExpanded && (
                    <div className="border border-slate-200 bg-slate-50 max-h-56 overflow-y-auto" data-testid={`bbe-tpl-items-${tpl.name.replace(/\s+/g, "-")}`}>
                      {(tpl.items || []).length === 0 ? (
                        <div className="p-3 mono text-[11px] text-slate-500 text-center">Template has no items yet.</div>
                      ) : (
                        <table className="w-full text-xs">
                          <thead className="bg-white border-b border-slate-200 sticky top-0">
                            <tr className="text-left mono text-[9px] uppercase tracking-widest text-slate-600">
                              <th className="px-2 py-1.5">Component</th>
                              <th className="px-2 py-1.5 text-right">Qty / SKU</th>
                            </tr>
                          </thead>
                          <tbody>
                            {(tpl.items || []).map((it, i) => {
                              const c = componentsById[it.component_id];
                              return (
                                <tr key={`${it.component_id}-${i}`} className="border-b border-slate-100">
                                  <td className="px-2 py-1">
                                    <div className="mono font-bold text-slate-900 truncate" title={c?.code || it.component_id}>{c?.code || it.component_code || it.component_id.slice(0, 8)}</div>
                                    <div className="text-[10px] text-slate-600 truncate" title={c?.name || ""}>{c?.name || it.component_name || ""}</div>
                                  </td>
                                  <td className="px-2 py-1 text-right mono tabular-nums font-bold">{it.qty_per_sku}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      )}
                    </div>
                  )}
                  <div className="flex gap-1.5">
                    <button
                      onClick={() => applyTemplate(tpl, "merge")}
                      disabled={!canApply || isApplying}
                      title={canApply ? "Add / overwrite matching lines, keep others" : "Select SKUs in Step 1 first"}
                      className={`flex-1 mono text-[10px] uppercase tracking-widest px-2 py-1.5 border ${canApply ? "border-blue-600 text-blue-700 hover:bg-blue-50" : "border-slate-200 text-slate-400 cursor-not-allowed"}`}
                      data-testid={`bbe-tpl-merge-${tpl.name.replace(/\s+/g, "-")}`}
                    >
                      {isApplying ? <Loader2 className="h-3 w-3 animate-spin inline" /> : "Merge"}
                    </button>
                    <button
                      onClick={() => applyTemplate(tpl, "replace")}
                      disabled={!canApply || isApplying}
                      title={canApply ? "Wipe the category bucket and use only these lines" : "Select SKUs in Step 1 first"}
                      className={`flex-1 mono text-[10px] uppercase tracking-widest px-2 py-1.5 border ${canApply ? "border-amber-600 text-amber-800 hover:bg-amber-50" : "border-slate-200 text-slate-400 cursor-not-allowed"}`}
                      data-testid={`bbe-tpl-replace-${tpl.name.replace(/\s+/g, "-")}`}
                    >
                      {isApplying ? <Loader2 className="h-3 w-3 animate-spin inline" /> : "Replace"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Step 4 — Grid */}
      <Card className="rounded-none border-slate-200">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between flex-wrap gap-3">
          <div>
            <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">
              Step 4 · Edit qty_per_sku · {category} bucket
            </div>
            <div className="display font-bold tracking-tight text-base text-slate-900">
              {selectedSkuList.length} SKU{selectedSkuList.length === 1 ? "" : "s"} × {columnOrder.length} component column{columnOrder.length === 1 ? "" : "s"}
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {pendingEdits.length > 0 && (
              <div className="mono text-[11px] text-amber-700 flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5" /> {pendingEdits.length} unsaved
              </div>
            )}
            <Button onClick={saveAll} disabled={saving || pendingEdits.length === 0}
              className={`rounded-none h-9 ${catMeta?.accent || "bg-slate-900"}`} data-testid="bbe-save-all-step4">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4 mr-1.5" />}
              Save {pendingEdits.length || ""} change{pendingEdits.length === 1 ? "" : "s"}
            </Button>
            <Button variant="outline" onClick={() => setAddColOpen(true)} disabled={selectedSkuList.length === 0}
              className="rounded-none h-9" data-testid="bbe-add-column">
              <Plus className="h-3.5 w-3.5 mr-1" /> Add component column
            </Button>
          </div>
        </div>

        {loading ? (
          <div className="p-10 flex items-center justify-center text-slate-400 mono text-xs">
            <Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading…
          </div>
        ) : selectedSkuList.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-400 mono">
            <ArrowDownToLine className="h-5 w-5 mx-auto mb-2 text-slate-300" />
            Select SKUs above to start editing.
          </div>
        ) : columnOrder.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-400 mono">
            None of the selected SKUs have any items in their {category} bucket yet. Use <span className="font-bold text-slate-700">+ Add component column</span> to add the first one.
          </div>
        ) : (
          <div className="overflow-auto max-h-[60vh]" data-testid="bbe-grid">
            <table className="text-sm border-collapse">
              <thead className="sticky top-0 z-10 bg-white">
                <tr>
                  <th className="sticky left-0 z-20 bg-white border-b border-r border-slate-200 px-3 py-2 text-left mono text-[10px] uppercase tracking-widest text-slate-600 min-w-[280px]">SKU</th>
                  {columnOrder.map((cid) => {
                    const c = componentsById[cid];
                    return (
                      <th key={cid} className="border-b border-slate-200 px-2 py-2 min-w-[110px]">
                        <div className="flex items-center gap-1 justify-between">
                          <div className="text-left flex-1 min-w-0">
                            <div className="mono font-bold text-[11px] text-slate-900 truncate" title={c?.code}>{c?.code || cid.slice(0, 8)}</div>
                            <div className="text-[10px] text-slate-500 truncate" title={c?.name}>{c?.name || ""}</div>
                          </div>
                          <button onClick={() => removeColumn(cid)} title="Remove column"
                            className="text-slate-300 hover:text-red-600 shrink-0" data-testid={`bbe-col-remove-${c?.code || cid}`}>
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {selectedSkuList.map((s, ri) => (
                  <tr key={s.id} className={ri % 2 === 0 ? "bg-white" : "bg-slate-50/50"} data-testid={`bbe-grid-row-${s.code}`}>
                    <td className="sticky left-0 bg-inherit border-b border-r border-slate-200 px-3 py-2 align-middle">
                      <div className="mono font-bold text-sm text-slate-900">{s.code}</div>
                      <div className="text-[12px] text-slate-700 leading-snug truncate max-w-[260px]">{s.name}</div>
                      <div className="mono text-[9px] uppercase tracking-widest text-slate-400 mt-0.5">
                        {[s.client_code, s.finish].filter(Boolean).join(" · ")}
                      </div>
                    </td>
                    {columnOrder.map((cid) => {
                      const key = `${s.id}|${cid}`;
                      const cur = currentQty.get(key);
                      const init = initialQty.get(key);
                      const isBlank = cur === undefined || cur === "" || cur === null;
                      const initN = init == null ? null : Number(init);
                      const curN = cur == null || cur === "" ? null : Number(cur);
                      const dirty = (initN !== curN);
                      return (
                        <td key={cid} className={`border-b border-slate-100 p-1 ${dirty ? "bg-yellow-50" : ""}`}>
                          <input
                            type="number" step="any" min="0"
                            value={cur ?? ""}
                            onChange={(e) => setCell(s.id, cid, e.target.value)}
                            placeholder={isBlank ? "—" : ""}
                            className={`w-full px-2 py-1.5 mono tabular-nums text-right text-sm border border-transparent focus:border-slate-400 focus:bg-white outline-none ${isBlank ? "text-slate-300" : "text-slate-900 font-bold"}`}
                            data-testid={`bbe-cell-${s.code}-${componentsById[cid]?.code || cid}`}
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <AddColumnDialog
        open={addColOpen}
        onClose={() => setAddColOpen(false)}
        components={components.filter((c) => c.category === category && !columnOrder.includes(c.id))}
        onPick={addColumn}
      />

      {/* Footer save reminder */}
      {pendingEdits.length > 0 && (
        <div className="sticky bottom-4 z-30 flex justify-end" data-testid="bbe-floating-save">
          <Button onClick={saveAll} disabled={saving} className={`rounded-none shadow-lg ${catMeta?.accent || "bg-slate-900"}`}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4 mr-1.5" />}
            Save {pendingEdits.length} change{pendingEdits.length === 1 ? "" : "s"}
          </Button>
        </div>
      )}
    </div>
  );
}

function FilterSelect({ testid, label, value, onChange, options, clientLookup }) {
  const isEmpty = options.length === 0;
  const labelFor = (code) => {
    if (!clientLookup) return code;
    const c = clientLookup.find((x) => x.code === code);
    return c ? `${c.code} · ${c.name}` : code;
  };
  return (
    <div>
      <Label className="mono text-[9px] uppercase tracking-widest text-slate-500">{label}</Label>
      <select data-testid={testid} value={value} onChange={(e) => onChange(e.target.value)} disabled={isEmpty}
        className={`mt-0.5 h-9 w-full border rounded-none px-2 text-sm font-mono ${value ? "border-blue-600 bg-blue-50" : "border-slate-300 bg-white"}`}>
        <option value="">All</option>
        {options.map((o) => <option key={o} value={o}>{labelFor(o)}</option>)}
      </select>
    </div>
  );
}

function AddColumnDialog({ open, onClose, components, onPick }) {
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState(null);
  const [qty, setQty] = useState("1");

  useEffect(() => { if (open) { setSearch(""); setPicked(null); setQty("1"); } }, [open]);

  const filtered = components.filter((c) =>
    !search.trim() || `${c.code} ${c.name} ${c.subtype || ""}`.toLowerCase().includes(search.trim().toLowerCase())
  );

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose?.(); }}>
      <DialogContent className="rounded-none max-w-lg" data-testid="bbe-add-col-dialog">
        <DialogHeader>
          <DialogTitle className="display tracking-tight">Add component column</DialogTitle>
          <DialogDescription className="text-xs text-slate-600">
            Adds a new column to the grid. Optionally seed all selected rows with a starting qty.
            Empty cells will not be saved — only cells with a positive qty get persisted on Save All.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="relative">
            <Search className="h-3.5 w-3.5 absolute left-2.5 top-2.5 text-slate-400" />
            <Input data-testid="bbe-addcol-search" placeholder="Search component code / name…" value={search}
              onChange={(e) => setSearch(e.target.value)} className="rounded-none pl-8 h-9 text-sm" autoFocus />
          </div>
          <div className="border border-slate-200 max-h-72 overflow-y-auto">
            {filtered.length === 0 ? (
              <div className="p-6 text-center text-sm text-slate-400 mono">No matching components in this category.</div>
            ) : filtered.map((c) => (
              <button key={c.id} onClick={() => setPicked(c)}
                data-testid={`bbe-addcol-pick-${c.code}`}
                className={`w-full text-left px-3 py-2 border-b border-slate-100 hover:bg-slate-50 ${picked?.id === c.id ? "bg-blue-50" : ""}`}>
                <div className="flex items-center gap-2">
                  <span className="mono font-bold text-sm text-slate-900">{c.code}</span>
                  <span className="text-[12px] text-slate-700 leading-snug">{c.name}</span>
                </div>
                {c.subtype && <div className="mono text-[9px] uppercase tracking-widest text-slate-400 mt-0.5">{c.subtype}</div>}
              </button>
            ))}
          </div>
          <div>
            <Label className="mono text-[10px] uppercase tracking-widest text-slate-500">Seed qty for all selected SKUs (optional)</Label>
            <Input type="number" min="0" step="any" value={qty} onChange={(e) => setQty(e.target.value)}
              className="rounded-none mt-1" data-testid="bbe-addcol-qty"
              placeholder="leave blank to add as empty column" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} className="rounded-none" data-testid="bbe-addcol-cancel">Cancel</Button>
          <Button onClick={() => picked && onPick(picked.id, qty)} disabled={!picked}
            className="rounded-none bg-blue-600 hover:bg-blue-700" data-testid="bbe-addcol-confirm">
            <Plus className="h-3.5 w-3.5 mr-1" /> Add column
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
