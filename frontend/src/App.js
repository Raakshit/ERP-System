import "@/App.css";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { Toaster } from "sonner";

import { AuthProvider } from "@/context/AuthContext";
import ProtectedRoute from "@/components/ProtectedRoute";
import Layout from "@/components/Layout";

import Login from "@/pages/Login";
import Dashboard from "@/pages/Dashboard";
import POs from "@/pages/POs";
import PODetail from "@/pages/PODetail";
import SKUs from "@/pages/SKUs";
import Components from "@/pages/Components";
import Clients from "@/pages/Clients";
import Finishes from "@/pages/Finishes";
import BOMTemplates from "@/pages/BOMTemplates";
import WIPForging from "@/pages/WIPForging";
import WIPMachining from "@/pages/WIPMachining";
import WIPPolishing from "@/pages/WIPPolishing";
import WIPFinishing from "@/pages/WIPFinishing";
import WIPAssembly from "@/pages/WIPAssembly";
import WIPFinalChecking from "@/pages/WIPFinalChecking";
import WIPPacking from "@/pages/WIPPacking";
import ComponentLife from "@/pages/ComponentLife";
import ComponentInventory from "@/pages/ComponentInventory";
import StoresIssue from "@/pages/StoresIssue";
import GlobalInventory from "@/pages/GlobalInventory";
import MRPShortages from "@/pages/MRPShortages";
import Suppliers from "@/pages/Suppliers";
import PurchaseRequisitions from "@/pages/PurchaseRequisitions";
import ReorderPlanning from "@/pages/ReorderPlanning";
import BulkBomEditor from "@/pages/BulkBomEditor";
import Users from "@/pages/Users";
import Settings from "@/pages/Settings";
import Scanner from "@/pages/Scanner";

function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Toaster position="top-right" richColors />
        <Routes>
          <Route path="/login" element={<Login />} />

          {/* Mobile scanner — its own dark full-screen route, no sidebar */}
          <Route
            path="/scanner"
            element={
              <ProtectedRoute>
                <Scanner />
              </ProtectedRoute>
            }
          />

          {/* Desktop / management area */}
          <Route
            path="/"
            element={
              <ProtectedRoute>
                <Layout />
              </ProtectedRoute>
            }
          >
            <Route index element={<Dashboard />} />
            <Route path="pos" element={<POs />} />
            <Route path="pos/:poId" element={<PODetail />} />
            <Route path="skus" element={<SKUs />} />
            <Route path="components" element={<Components />} />
            <Route path="clients" element={<Clients />} />
            <Route path="finishes" element={<Finishes />} />
            <Route path="bom-templates" element={<BOMTemplates />} />
            {/* Production WIP — one page per stage */}
            <Route path="wip/forging" element={<WIPForging />} />
            <Route path="wip/machining" element={<WIPMachining />} />
            <Route path="wip/polishing" element={<WIPPolishing />} />
            <Route path="wip/finishing" element={<WIPFinishing />} />
            <Route path="wip/assembly" element={<WIPAssembly />} />
            <Route path="wip/packing" element={<WIPPacking />} />
            <Route path="wip/component-life" element={<ComponentLife />} />
            <Route path="wip/component-inventory" element={<ComponentInventory />} />
            <Route path="stores/issue" element={<StoresIssue />} />
            <Route path="inventory/global" element={<GlobalInventory />} />
            <Route path="wip/final-checking" element={<WIPFinalChecking />} />
            <Route path="mrp/shortages" element={<MRPShortages />} />
            <Route path="mrp/suppliers" element={<Suppliers />} />
            <Route path="mrp/purchase-requisitions" element={<PurchaseRequisitions />} />
            <Route path="mrp/reorder-planning" element={<ReorderPlanning />} />
            <Route path="bulk-bom-editor" element={<BulkBomEditor />} />
            <Route
              path="users"
              element={
                <ProtectedRoute roles={["admin"]}>
                  <Users />
                </ProtectedRoute>
              }
            />
            <Route
              path="settings"
              element={
                <ProtectedRoute roles={["admin"]}>
                  <Settings />
                </ProtectedRoute>
              }
            />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
