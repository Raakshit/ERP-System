import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid,
  LineChart, Line,
} from "recharts";
import { TrendingUp, Package, AlertTriangle, CheckCircle2, XCircle, RotateCcw, Activity } from "lucide-react";

const PageHeader = ({ title, sub }) => (
  <div className="px-6 lg:px-10 py-8 border-b border-slate-200 bg-white">
    <div className="mono text-[10px] uppercase tracking-[0.3em] text-slate-500">{sub}</div>
    <h1 className="display text-3xl lg:text-4xl font-black tracking-tighter text-slate-900 mt-2">{title}</h1>
  </div>
);

const StatLabel = ({ children }) => (
  <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500">{children}</div>
);

const Kpi = ({ label, value, sub, icon: Icon, accent = "text-slate-900", testid }) => (
  <div data-testid={testid} className="bg-white border border-slate-200 p-5 flex flex-col gap-2">
    <div className="flex items-start justify-between">
      <StatLabel>{label}</StatLabel>
      {Icon && <Icon className="h-4 w-4 text-slate-400" strokeWidth={2} />}
    </div>
    <div className={`display text-4xl font-black tracking-tighter mono tabular-nums ${accent}`}>{value}</div>
    {sub && <div className="text-xs text-slate-500 mono">{sub}</div>}
  </div>
);

export default function Dashboard() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const { data } = await api.get("/dashboard/overview");
        setData(data);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  if (loading) {
    return (
      <div className="p-10 text-slate-500 mono text-xs uppercase tracking-widest">Loading…</div>
    );
  }
  if (!data) return null;

  const { kpis, stage_breakdown, bottleneck, daily_output, checker_stats } = data;

  return (
    <div data-testid="dashboard-page">
      <PageHeader sub="── Management View" title="Production Dashboard" />

      <div className="p-6 lg:p-10 space-y-8">
        {/* KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <Kpi testid="kpi-total-pos" label="Active POs" value={kpis.in_progress + kpis.open_pos} sub={`${kpis.total_pos} total`} icon={Package} />
          <Kpi testid="kpi-accepted" label="Accepted" value={kpis.total_accepted.toLocaleString()} sub={`${kpis.acceptance_rate}% of checked`} accent="text-emerald-700" icon={CheckCircle2} />
          <Kpi testid="kpi-rejected" label="Rejected" value={kpis.total_rejected.toLocaleString()} sub="Across all stages" accent="text-red-700" icon={XCircle} />
          <Kpi testid="kpi-rework" label="Rework" value={kpis.total_rework.toLocaleString()} accent="text-amber-700" icon={RotateCcw} />
        </div>

        {/* Bottleneck */}
        {bottleneck && (
          <div data-testid="bottleneck-card" className="bg-slate-900 text-white p-6 flex items-center gap-6">
            <div className="h-14 w-14 bg-[#FF4500] flex items-center justify-center">
              <AlertTriangle className="h-7 w-7" strokeWidth={2.5} />
            </div>
            <div className="flex-1">
              <div className="mono text-[10px] uppercase tracking-[0.3em] text-[#FF4500]">Bottleneck Stage</div>
              <div className="display text-2xl font-black tracking-tight mt-1">{bottleneck.label}</div>
              <div className="mono text-xs text-slate-300 mt-1">
                {bottleneck.accepted} accepted · {bottleneck.checked} checked · {bottleneck.rejected} rejected
              </div>
            </div>
          </div>
        )}

        {/* Stage breakdown */}
        <Card className="rounded-none border-slate-200">
          <div className="p-6 border-b border-slate-200">
            <StatLabel>Department-Wise Output</StatLabel>
            <h2 className="display text-xl font-bold mt-1 text-slate-900">Stage Throughput</h2>
          </div>
          <div className="p-6">
            <ResponsiveContainer width="100%" height={300}>
              <BarChart data={stage_breakdown} barSize={28}>
                <CartesianGrid strokeDasharray="2 4" stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fontFamily: "IBM Plex Mono" }} stroke="#94a3b8" />
                <YAxis tick={{ fontSize: 11, fontFamily: "IBM Plex Mono" }} stroke="#94a3b8" />
                <Tooltip contentStyle={{ borderRadius: 0, fontFamily: "IBM Plex Mono", fontSize: 12 }} />
                <Bar dataKey="accepted" fill="#059669" name="Accepted" />
                <Bar dataKey="rejected" fill="#DC2626" name="Rejected" />
                <Bar dataKey="rework" fill="#D97706" name="Rework" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Daily output */}
          <Card className="rounded-none border-slate-200">
            <div className="p-6 border-b border-slate-200">
              <StatLabel>Last 7 Days</StatLabel>
              <h2 className="display text-xl font-bold mt-1 text-slate-900">Daily Accepted Qty</h2>
            </div>
            <div className="p-6">
              {daily_output.length === 0 ? (
                <div className="text-sm text-slate-500 mono py-10 text-center">No production entries yet.</div>
              ) : (
                <ResponsiveContainer width="100%" height={240}>
                  <LineChart data={daily_output}>
                    <CartesianGrid strokeDasharray="2 4" stroke="#e2e8f0" />
                    <XAxis dataKey="date" tick={{ fontSize: 10, fontFamily: "IBM Plex Mono" }} stroke="#94a3b8" />
                    <YAxis tick={{ fontSize: 11, fontFamily: "IBM Plex Mono" }} stroke="#94a3b8" />
                    <Tooltip contentStyle={{ borderRadius: 0, fontFamily: "IBM Plex Mono", fontSize: 12 }} />
                    <Line type="monotone" dataKey="accepted" stroke="#0052CC" strokeWidth={2.5} dot={{ r: 4 }} />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>
          </Card>

          {/* Checker stats */}
          <Card className="rounded-none border-slate-200">
            <div className="p-6 border-b border-slate-200">
              <StatLabel>Activity</StatLabel>
              <h2 className="display text-xl font-bold mt-1 text-slate-900">Checker Performance</h2>
            </div>
            <div className="p-2">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left mono text-[10px] uppercase tracking-widest text-slate-500">
                    <th className="px-4 py-2">Checker</th>
                    <th className="px-4 py-2 text-right">Entries</th>
                    <th className="px-4 py-2 text-right">Accepted</th>
                    <th className="px-4 py-2 text-right">Rejected</th>
                  </tr>
                </thead>
                <tbody>
                  {checker_stats.length === 0 ? (
                    <tr><td colSpan={4} className="text-center text-sm text-slate-500 mono py-8">No checker activity yet.</td></tr>
                  ) : (
                    checker_stats.map((c, i) => (
                      <tr key={c.checker} className={i % 2 ? "bg-slate-50" : ""}>
                        <td className="px-4 py-2 font-semibold text-slate-800">{c.checker}</td>
                        <td className="px-4 py-2 text-right mono tabular-nums">{c.entries}</td>
                        <td className="px-4 py-2 text-right mono tabular-nums text-emerald-700">{c.accepted}</td>
                        <td className="px-4 py-2 text-right mono tabular-nums text-red-700">{c.rejected}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>

        {/* Quick links */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Link to="/pos" className="group">
            <Card className="rounded-none border-slate-200 p-6 flex items-center gap-4 hover:bg-slate-100 transition-colors">
              <Activity className="h-8 w-8 text-[#0052CC]" strokeWidth={2} />
              <div>
                <div className="display font-bold text-slate-900">Purchase Orders</div>
                <div className="text-xs text-slate-500 mono">Upload Excel · Track completion</div>
              </div>
            </Card>
          </Link>
          <Link to="/scanner" className="group">
            <Card className="rounded-none border-slate-200 p-6 flex items-center gap-4 bg-slate-900 hover:bg-slate-800 text-white transition-colors">
              <TrendingUp className="h-8 w-8 text-[#FF4500]" strokeWidth={2.5} />
              <div>
                <div className="display font-bold">Open Mobile Scanner</div>
                <div className="text-xs text-slate-300 mono">AI-assisted component check</div>
              </div>
            </Card>
          </Link>
        </div>
      </div>
    </div>
  );
}
