import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Wand2, Search, Loader2 } from "lucide-react";
import { toast } from "sonner";
import api from "@/lib/api";

/**
 * ApplyComponentDialog — mirrors the BOM-template apply dialog but operates on
 * a single component + qty_per_sku. Adds the chosen component into the matching
 * BOM bucket (derived from component.category) on each selected SKU.
 *
 * Modes are identical to template apply for consistency:
 *   • merge   — keep other items, overwrite qty if same component already there
 *   • replace — wipe the SKU's bucket and set it to just this one line
 */
export default function ApplyComponentDialog({ open, onOpenChange, component, skus, clients = [], onApplied }) {
  const [mode, setMode] = useState("merge");
  const [qtyPerSku, setQtyPerSku] = useState("1");
  const [search, setSearch] = useState("");
  const [filterClient, setFilterClient] = useState("");
  const [filterProdCat, setFilterProdCat] = useState("");
  const [filterProdType, setFilterProdType] = useState("");
  const [filterCollection, setFilterCollection] = useState("");
  const [filterSize, setFilterSize] = useState("");
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [applying, setApplying] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (open) {
      setMode("merge");
      setQtyPerSku("1");
      setSearch("");
      setFilterClient("");
      setFilterProdCat("");
      setFilterProdType("");
      setFilterCollection("");
      setFilterSize("");
      setSelectedIds(new Set());
      setResult(null);
    }
  }, [open]);

  if (!component) return null;

  const bucketLabel = ({
    Hardware: "Hardware (bom)",
    Assembly: "Assembly (assembly_items)",
    Fasteners: "Fasteners (fasteners_items)",
    Packaging: "Packaging (packaging_items)",
  })[component.category] || component.category;

  const filtered = skus.filter((s) => {
    const q = search.trim().toLowerCase();
    if (q && ![s.code, s.name, s.collection, s.production_category, s.product_type, s.client_code, s.client_name, s.size]
        .some((v) => (v || "").toString().toLowerCase().includes(q))) return false;
    if (filterClient && s.client_code !== filterClient) return false;
    if (filterProdCat && (s.production_category || "") !== filterProdCat) return false;
    if (filterProdType && (s.product_type || "") !== filterProdType) return false;
    if (filterCollection && (s.collection || "") !== filterCollection) return false;
    if (filterSize && (s.size || "") !== filterSize) return false;
    return true;
  });

  const toggle = (id) => setSelectedIds((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const selectAll = () => setSelectedIds(new Set(filtered.map((s) => s.id)));
  const clearAll = () => setSelectedIds(new Set());

  const uniq = (key) => [...new Set(skus.map((s) => s[key]).filter(Boolean))].sort();
  const clientOptions = [...new Set([
    ...clients.map((c) => c.code).filter(Boolean),
    ...skus.map((s) => s.client_code).filter(Boolean),
  ])].sort();
  const prodCats = uniq("production_category");
  const prodTypes = uniq("product_type");
  const collections = uniq("collection");
  const sizes = uniq("size");

  const activeFilterCount =
    (filterClient ? 1 : 0) + (filterProdCat ? 1 : 0) + (filterProdType ? 1 : 0) +
    (filterCollection ? 1 : 0) + (filterSize ? 1 : 0) + (search.trim() ? 1 : 0);
  const clearFilters = () => {
    setSearch(""); setFilterClient(""); setFilterProdCat(""); setFilterProdType(""); setFilterCollection(""); setFilterSize("");
  };

  const apply = async () => {
    if (selectedIds.size === 0) { toast.error("Select at least one SKU"); return; }
    const qty = parseFloat(qtyPerSku);
    if (!qty || qty <= 0) { toast.error("Enter a positive qty per SKU"); return; }
    setApplying(true);
    setResult(null);
    try {
      const { data } = await api.post(`/components/${component.id}/apply`, {
        sku_ids: [...selectedIds],
        qty_per_sku: qty,
        mode,
      });
      setResult(data);
      toast.success(`Applied to ${data.applied} SKU${data.applied === 1 ? "" : "s"}`);
      onApplied?.();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Apply failed");
    } finally {
      setApplying(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-none max-w-3xl max-h-[92vh] overflow-y-auto" data-testid="apply-component-dialog">
        <DialogHeader>
          <DialogTitle className="display font-bold tracking-tight">
            Apply &quot;{component.code}&quot; to SKUs
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="bg-slate-50 border border-slate-200 p-3 text-xs text-slate-700 mono leading-relaxed">
            <div>
              <span className="font-bold">{component.code}</span> · {component.name}
            </div>
            <div className="mt-1">
              Lands in each selected SKU&apos;s <span className="font-bold">{bucketLabel}</span> bucket.
            </div>
          </div>

          {/* Qty + Mode */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <Label className="mono text-[10px] uppercase tracking-widest mb-2 block">Qty per SKU</Label>
              <Input
                data-testid="apply-comp-qty"
                type="number" min="0.0001" step="any" value={qtyPerSku}
                onChange={(e) => setQtyPerSku(e.target.value)}
                className="rounded-none text-right h-11"
              />
              <div className="mono text-[9px] text-slate-500 mt-1">
                e.g. 2 for &quot;each SKU uses 2 of these&quot;. For Packaging boxes use 1/N (0.01 = 100 pcs/carton).
              </div>
            </div>
            <div className="md:col-span-2">
              <Label className="mono text-[10px] uppercase tracking-widest mb-2 block">Mode</Label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  data-testid="apply-comp-mode-merge"
                  onClick={() => setMode("merge")}
                  className={`text-left border p-3 transition-colors ${
                    mode === "merge"
                      ? "border-[#0052CC] bg-blue-50 ring-1 ring-[#0052CC]"
                      : "border-slate-200 hover:bg-slate-50"
                  }`}>
                  <div className="font-bold text-sm">Merge</div>
                  <div className="text-xs text-slate-600 mt-1">
                    Keep other items in the bucket. Overwrite qty if this component already there.
                  </div>
                </button>
                <button
                  data-testid="apply-comp-mode-replace"
                  onClick={() => setMode("replace")}
                  className={`text-left border p-3 transition-colors ${
                    mode === "replace"
                      ? "border-red-500 bg-red-50 ring-1 ring-red-500"
                      : "border-slate-200 hover:bg-slate-50"
                  }`}>
                  <div className="font-bold text-sm">Replace</div>
                  <div className="text-xs text-slate-600 mt-1">
                    Wipe the {component.category} bucket on each SKU and set it to just this one line. Destructive.
                  </div>
                </button>
              </div>
            </div>
          </div>

          {/* SKU picker — same filters as BOM Templates apply */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <Label className="mono text-[10px] uppercase tracking-widest">Target SKUs</Label>
              <div className="mono text-[10px] text-slate-600">
                <span className="font-bold text-slate-900">{selectedIds.size}</span> selected · {filtered.length} visible · {skus.length} total
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 mb-2">
              <div className="relative sm:col-span-2 lg:col-span-3">
                <Search className="h-3.5 w-3.5 absolute left-2.5 top-2.5 text-slate-400" />
                <Input data-testid="apply-comp-sku-search" placeholder="Search SKU code / name…" value={search}
                  onChange={(e) => setSearch(e.target.value)} className="rounded-none pl-8 h-9 text-sm" />
              </div>
              <FilterSelect testid="apply-comp-client-filter" label="Client" value={filterClient}
                onChange={setFilterClient} options={clientOptions} clientLookup={clients} />
              <FilterSelect testid="apply-comp-prodcat-filter" label="Production Category" value={filterProdCat}
                onChange={setFilterProdCat} options={prodCats} emptyHint="No SKU has production category set" />
              <FilterSelect testid="apply-comp-prodtype-filter" label="Product Type" value={filterProdType}
                onChange={setFilterProdType} options={prodTypes} emptyHint="No SKU has product type set" />
              <FilterSelect testid="apply-comp-collection-filter" label="Collection" value={filterCollection}
                onChange={setFilterCollection} options={collections} emptyHint="No SKU has collection set" />
              <FilterSelect testid="apply-comp-size-filter" label="Size" value={filterSize}
                onChange={setFilterSize} options={sizes} emptyHint="No SKU has size set" />
              <div className="flex items-end">
                <button type="button" data-testid="apply-comp-clear-filters" onClick={clearFilters}
                  disabled={activeFilterCount === 0}
                  className="w-full h-9 mono text-[10px] uppercase tracking-widest border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:text-slate-300 disabled:cursor-not-allowed disabled:hover:bg-transparent">
                  Clear filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
                </button>
              </div>
            </div>
            <div className="flex items-center gap-3 mb-2">
              <button data-testid="apply-comp-select-all" type="button" onClick={selectAll}
                className="mono text-[10px] uppercase tracking-widest text-[#0052CC] hover:underline">
                Select all visible ({filtered.length})
              </button>
              <button data-testid="apply-comp-clear-all" type="button" onClick={clearAll}
                className="mono text-[10px] uppercase tracking-widest text-slate-500 hover:underline">
                Clear
              </button>
            </div>
            <div className="border border-slate-200 max-h-72 overflow-y-auto" data-testid="apply-comp-sku-list">
              {filtered.length === 0 ? (
                <div className="p-6 text-center text-sm text-slate-400 mono">No SKUs match the filter.</div>
              ) : (
                filtered.map((s) => {
                  const checked = selectedIds.has(s.id);
                  return (
                    <label key={s.id} data-testid={`apply-comp-sku-row-${s.code}`}
                      className={`flex items-center gap-3 px-3 py-2 border-b border-slate-100 cursor-pointer hover:bg-slate-50 ${checked ? "bg-blue-50" : ""}`}>
                      <input type="checkbox" checked={checked} onChange={() => toggle(s.id)}
                        className="h-4 w-4 accent-[#0052CC]" />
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
                  );
                })
              )}
            </div>
          </div>

          {result && (
            <div className="border border-emerald-300 bg-emerald-50 p-3 text-xs text-slate-700 mono">
              ✓ Applied to <span className="font-bold text-emerald-700">{result.applied}</span> SKU{result.applied === 1 ? "" : "s"} ·
              {" "}{result.component_code} @ {result.qty_per_sku}/SKU into <span className="font-bold">{result.bucket}</span>
              {result.not_found?.length > 0 && (
                <div className="mt-1 text-amber-700">Not found: {result.not_found.length}</div>
              )}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button data-testid="apply-comp-confirm" onClick={apply}
            disabled={applying || selectedIds.size === 0}
            className="rounded-none bg-[#0052CC] hover:bg-[#0043A6] w-full h-11">
            {applying ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Wand2 className="h-4 w-4 mr-2" />}
            Apply {mode === "merge" ? "(Merge)" : "(Replace)"} to {selectedIds.size} SKU{selectedIds.size === 1 ? "" : "s"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function FilterSelect({ testid, label, value, onChange, options, clientLookup, emptyHint }) {
  const isEmpty = options.length === 0;
  const labelFor = (code) => {
    if (!clientLookup) return code;
    const c = clientLookup.find((x) => x.code === code);
    return c ? `${c.code} · ${c.name}` : code;
  };
  return (
    <div>
      <Label className="mono text-[9px] uppercase tracking-widest text-slate-500">{label}</Label>
      <select data-testid={testid} value={value} onChange={(e) => onChange(e.target.value)}
        disabled={isEmpty}
        className={`mt-0.5 h-9 w-full border rounded-none px-2 text-sm font-mono ${
          value ? "border-[#0052CC] bg-blue-50 text-slate-900" :
          isEmpty ? "border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed" :
          "border-slate-300 bg-white"
        }`}>
        <option value="">{isEmpty && emptyHint ? `— ${emptyHint} —` : "All"}</option>
        {options.map((o) => <option key={o} value={o}>{labelFor(o)}</option>)}
      </select>
    </div>
  );
}
