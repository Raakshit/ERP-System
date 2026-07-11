import { Link, NavLink, Outlet, useNavigate, useLocation } from "react-router-dom";
import { useState, useEffect } from "react";
import api from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import {
  LayoutDashboard,
  FileSpreadsheet,
  Package,
  Wrench,
  Building2,
  Palette,
  Layers,
  Users as UsersIcon,
  Camera,
  LogOut,
  Factory,
  ChevronDown,
  ChevronRight,
  Flame,
  Cog,
  Sparkles,
  Brush,
  Boxes,
  Package2,
  ClipboardCheck,
  History,
  AlertTriangle,
  Table2,
  Globe,
  Truck,
  FileText,
  TrendingDown,
  PackageMinus,
  Settings as SettingsIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";

const NAV_SECTIONS = [
  {
    label: null, // top-level (no heading)
    items: [
      { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true, roles: ["admin", "supervisor", "manager", "checker"] },
      { to: "/pos", label: "Purchase Orders", icon: FileSpreadsheet, roles: ["admin", "supervisor", "manager", "checker"] },
    ],
  },
  {
    label: "Master Data",
    items: [
      { to: "/clients", label: "Clients", icon: Building2, roles: ["admin", "supervisor", "manager"] },
      { to: "/skus", label: "SKU Master", icon: Package, roles: ["admin", "supervisor", "manager"] },
      { to: "/components", label: "Components", icon: Wrench, roles: ["admin", "supervisor", "manager"] },
      { to: "/bulk-bom-editor", label: "Bulk BOM Editor", icon: Table2, roles: ["admin", "supervisor"] },
      { to: "/finishes", label: "Finishes", icon: Palette, roles: ["admin", "supervisor", "manager"] },
    ],
  },
  {
    label: "Production WIP",
    items: [
      { to: "/wip/forging",         label: "Forging / Casting", icon: Flame,         roles: ["admin", "supervisor", "manager", "checker"] },
      { to: "/wip/machining",       label: "Machining",         icon: Cog,           roles: ["admin", "supervisor", "manager", "checker"] },
      { to: "/wip/polishing",       label: "Polishing",         icon: Sparkles,      roles: ["admin", "supervisor", "manager", "checker"] },
      { to: "/wip/finishing",       label: "Finishing",         icon: Brush,         roles: ["admin", "supervisor", "manager", "checker"] },
      { to: "/wip/assembly",        label: "Assembly",          icon: Boxes,         roles: ["admin", "supervisor", "manager", "checker"] },
      { to: "/wip/final-checking",  label: "Final Checking",    icon: ClipboardCheck, roles: ["admin", "supervisor", "manager", "checker"] },
      { to: "/wip/packing",         label: "Packing",           icon: Package2,      roles: ["admin", "supervisor", "manager", "checker"] },
      { to: "/wip/component-life",  label: "Component Life",    icon: History,       roles: ["admin", "supervisor", "manager"] },
      { to: "/wip/component-inventory", label: "Component Inventory", icon: Boxes,    roles: ["admin", "supervisor", "manager"] },
    ],
  },
  {
    label: "MRP · Planning",
    items: [
      { to: "/mrp/shortages", label: "Shortages", icon: AlertTriangle, roles: ["admin", "supervisor", "manager"] },
      { to: "/mrp/reorder-planning", label: "Reorder Planning", icon: TrendingDown, roles: ["admin", "supervisor", "manager"] },
      { to: "/inventory/global", label: "Global Inventory", icon: Globe, roles: ["admin", "supervisor", "manager"] },
      { to: "/stores/issue", label: "Stores Issue (Daily)", icon: PackageMinus, roles: ["admin", "supervisor", "manager"] },
      { to: "/mrp/suppliers", label: "Suppliers", icon: Truck, roles: ["admin", "supervisor", "manager"] },
      { to: "/mrp/purchase-requisitions", label: "Supplier Purchase Orders", icon: FileText, roles: ["admin", "supervisor", "manager"] },
    ],
  },
  {
    label: "Admin",
    items: [
      { to: "/users", label: "Users", icon: UsersIcon, roles: ["admin"] },
      { to: "/settings", label: "Company Settings", icon: SettingsIcon, roles: ["admin"] },
    ],
  },
];

export default function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const sections = NAV_SECTIONS
    .map((s) => ({ ...s, items: s.items.filter((n) => n.roles.includes(user?.role)) }))
    .filter((s) => s.items.length > 0);

  const [collapsed, setCollapsed] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("pf_nav_collapsed") || "{}");
    } catch { return {}; }
  });
  const toggleSection = (label) => {
    setCollapsed((prev) => {
      const next = { ...prev, [label]: !prev[label] };
      localStorage.setItem("pf_nav_collapsed", JSON.stringify(next));
      return next;
    });
  };

  // WIP handoff counts:
  //   handoffCounts   — pending-receipt items (amber, "incoming" queue)
  //   rejectedCounts  — unacknowledged rejections coming BACK from next stage (red)
  const [handoffCounts, setHandoffCounts] = useState({});
  const [rejectedCounts, setRejectedCounts] = useState({});
  const location = useLocation();
  useEffect(() => {
    let cancelled = false;
    const fetchCounts = async () => {
      try {
        const [inc, rej] = await Promise.all([
          api.get("/production-entries/incoming-counts"),
          api.get("/production-entries/rejected-counts"),
        ]);
        if (!cancelled) {
          setHandoffCounts(inc.data || {});
          setRejectedCounts(rej.data || {});
        }
      } catch {
        /* silent */
      }
    };
    fetchCounts();
    const t = setInterval(fetchCounts, 20000);
    return () => { cancelled = true; clearInterval(t); };
  }, [location.pathname]);
  const ROUTE_TO_STAGE = {
    "/wip/forging": "forging_check",
    "/wip/machining": "machining_check",
    "/wip/polishing": "polishing_check",
    "/wip/finishing": "finishing_check",
    "/wip/assembly": "assembly",
    "/wip/final-checking": "final_checking",
    "/wip/packing": "packing",
  };

  return (
    <div className="flex h-screen bg-slate-50">
      {/* Sidebar */}
      <aside className="hidden md:flex w-64 flex-col border-r border-slate-200 bg-white">
        <div className="px-6 py-6 border-b border-slate-200">
          <Link to="/" className="flex items-center gap-3" data-testid="sidebar-logo">
            <div className="h-10 w-10 bg-[#0052CC] flex items-center justify-center">
              <Factory className="h-6 w-6 text-white" strokeWidth={2.5} />
            </div>
            <div>
              <div className="display font-black text-lg leading-none tracking-tight text-slate-900">
                PRODFLOW
              </div>
              <div className="mono text-[10px] uppercase tracking-[0.2em] text-slate-500 mt-1">
                Factory Ops
              </div>
            </div>
          </Link>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-4 overflow-y-auto">
          {sections.map((sec, si) => {
            const isCollapsed = sec.label ? !!collapsed[sec.label] : false;
            return (
              <div key={si} className="space-y-1">
                {sec.label && (
                  <button
                    type="button"
                    onClick={() => toggleSection(sec.label)}
                    data-testid={`nav-section-toggle-${sec.label.toLowerCase().replace(/\s+/g, "-")}`}
                    className="w-full flex items-center justify-between px-3 pt-1 pb-1 mono text-[9px] uppercase tracking-[0.25em] text-slate-400 hover:text-slate-700 transition-colors"
                  >
                    <span>{sec.label}</span>
                    {isCollapsed ? (
                      <ChevronRight className="h-3 w-3" strokeWidth={2.5} />
                    ) : (
                      <ChevronDown className="h-3 w-3" strokeWidth={2.5} />
                    )}
                  </button>
                )}
                {!isCollapsed && sec.items.map((n) => {
                  const Icon = n.icon;
                  const stageKey = ROUTE_TO_STAGE[n.to];
                  const pendingCount = stageKey ? (handoffCounts[stageKey] || 0) : 0;
                  const rejectedCount = stageKey ? (rejectedCounts[stageKey] || 0) : 0;
                  return (
                    <NavLink
                      key={n.to}
                      to={n.to}
                      end={n.end}
                      data-testid={`nav-${n.label.toLowerCase().replace(/\s+/g, "-")}`}
                      className={({ isActive }) =>
                        `flex items-center gap-3 px-3 py-2.5 text-sm font-medium transition-colors ${
                          isActive
                            ? "bg-[#0052CC] text-white"
                            : "text-slate-700 hover:bg-slate-100"
                        }`
                      }
                    >
                      <Icon className="h-4 w-4" strokeWidth={2} />
                      <span className="flex-1">{n.label}</span>
                      {rejectedCount > 0 && (
                        <span
                          className="mono text-[10px] font-bold tabular-nums px-1.5 py-0.5 bg-red-600 text-white border border-red-700 min-w-[22px] text-center"
                          title={`${rejectedCount} rejected — resend correct qty`}
                          data-testid={`rejected-badge-${stageKey}`}
                        >
                          {rejectedCount}
                        </span>
                      )}
                      {pendingCount > 0 && (
                        <span
                          className="mono text-[10px] font-bold tabular-nums px-1.5 py-0.5 bg-amber-500 text-white border border-amber-600 min-w-[22px] text-center"
                          title={`${pendingCount} pending handoff${pendingCount === 1 ? "" : "s"}`}
                          data-testid={`handoff-badge-${stageKey}`}
                        >
                          {pendingCount}
                        </span>
                      )}
                    </NavLink>
                  );
                })}
              </div>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 space-y-2">
          <Button
            data-testid="open-scanner-btn"
            onClick={() => navigate("/scanner")}
            className="w-full justify-start gap-2 rounded-none bg-slate-900 hover:bg-slate-800 text-white"
          >
            <Camera className="h-4 w-4" strokeWidth={2.5} />
            Open Scanner
          </Button>
          <div className="flex items-center justify-between px-2 pt-2">
            <div className="flex flex-col">
              <span className="text-sm font-semibold text-slate-900">{user?.name}</span>
              <span className="mono text-[10px] uppercase tracking-widest text-slate-500">
                {user?.role}
              </span>
            </div>
            <button
              data-testid="logout-btn"
              onClick={async () => { await logout(); navigate("/login"); }}
              className="p-2 text-slate-500 hover:text-red-600 hover:bg-red-50"
              aria-label="Logout"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile top bar */}
      <div className="md:hidden fixed top-0 left-0 right-0 z-40 bg-white border-b border-slate-200 px-4 h-14 flex items-center justify-between">
        <Link to="/" className="display font-black text-slate-900 tracking-tight">
          PRODFLOW
        </Link>
        <div className="flex items-center gap-2">
          <button
            data-testid="mobile-scanner-btn"
            onClick={() => navigate("/scanner")}
            className="px-3 py-2 bg-slate-900 text-white text-xs font-bold uppercase tracking-wider"
          >
            <Camera className="h-4 w-4 inline mr-1" /> Scan
          </button>
          <button
            data-testid="mobile-logout-btn"
            onClick={async () => { await logout(); navigate("/login"); }}
            className="p-2 text-slate-500"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>

      <main className="flex-1 overflow-y-auto pt-14 md:pt-0">
        <Outlet />
      </main>
    </div>
  );
}
