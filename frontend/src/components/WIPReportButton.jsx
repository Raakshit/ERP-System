import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { FileDown, Calendar, Loader2 } from "lucide-react";
import api from "@/lib/api";

/**
 * Shared "Export PDF" control for every WIP stage page.
 *   • Today's Working Report → 1-click open of today's report
 *   • Date Range Report      → date pickers + open
 * Opens the printable HTML report in a new tab; user uses browser's
 * "Save as PDF" (built-in print dialog) to produce the PDF.
 */
export default function WIPReportButton({ stage, poId = null, accentClass = "bg-slate-900 hover:bg-slate-800" }) {
  const [range, setRange] = useState({ start: todayISO(), end: todayISO() });
  const [opening, setOpening] = useState(false);

  const openReport = async (s, e) => {
    setOpening(true);
    try {
      const params = new URLSearchParams({ stage, start: s, end: e });
      if (poId) params.set("po_id", poId);
      const base = api.defaults.baseURL || "";
      const token = localStorage.getItem("auth_token") || "";
      // The /api/wip/report endpoint requires no auth (read-only HTML report).
      // We still fetch with credentials in case future builds add auth.
      const url = `${base}/wip/report?${params.toString()}`;
      // Fetch the HTML, then open it via blob so the browser keeps our Authorization
      const res = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const html = await res.text();
      const blob = new Blob([html], { type: "text/html" });
      const blobUrl = URL.createObjectURL(blob);
      window.open(blobUrl, "_blank", "noopener,noreferrer");
    } finally {
      setOpening(false);
    }
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          data-testid={`wip-report-btn-${stage}`}
          size="sm"
          className={`rounded-none h-9 mono text-[11px] uppercase tracking-widest ${accentClass}`}
        >
          {opening ? <Loader2 className="h-3 w-3 animate-spin mr-1.5" /> : <FileDown className="h-3 w-3 mr-1.5" />}
          Export PDF
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 rounded-none p-0">
        <div className="px-3 py-2 border-b border-slate-200 bg-slate-50">
          <div className="mono text-[10px] uppercase tracking-widest text-slate-500">Production Report</div>
          <div className="display font-bold text-sm text-slate-900">Export PDF</div>
        </div>

        <div className="p-3 space-y-3">
          <Button
            data-testid={`wip-report-today-${stage}`}
            onClick={() => openReport(todayISO(), todayISO())}
            disabled={opening}
            className="w-full rounded-none bg-slate-900 hover:bg-slate-800 mono text-[11px] uppercase tracking-widest"
          >
            <Calendar className="h-3 w-3 mr-1.5" /> Today&apos;s Working Report
          </Button>

          <div className="pt-2 border-t border-slate-200">
            <div className="mono text-[10px] uppercase tracking-widest text-slate-500 mb-2">Custom Date Range</div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mono text-[9px] uppercase tracking-widest text-slate-500 block mb-1">From</label>
                <Input
                  data-testid={`wip-report-start-${stage}`}
                  type="date"
                  value={range.start}
                  onChange={(e) => setRange((r) => ({ ...r, start: e.target.value }))}
                  className="rounded-none h-8 text-xs"
                />
              </div>
              <div>
                <label className="mono text-[9px] uppercase tracking-widest text-slate-500 block mb-1">To</label>
                <Input
                  data-testid={`wip-report-end-${stage}`}
                  type="date"
                  value={range.end}
                  onChange={(e) => setRange((r) => ({ ...r, end: e.target.value }))}
                  className="rounded-none h-8 text-xs"
                />
              </div>
            </div>
            <Button
              data-testid={`wip-report-range-${stage}`}
              onClick={() => openReport(range.start, range.end)}
              disabled={opening || !range.start || !range.end || range.end < range.start}
              size="sm"
              className="w-full rounded-none mt-2 bg-slate-700 hover:bg-slate-800 mono text-[11px] uppercase tracking-widest"
            >
              Export Range Report
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}
