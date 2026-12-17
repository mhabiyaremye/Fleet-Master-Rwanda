import "./App.css";
import CopyrightFooter from "./shared/components/CopyrightFooter.jsx";
import { lazy, Suspense } from "react";
import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import RouteErrorBoundary from "./shared/components/RouteErrorBoundary.jsx";
import RouteLoading from "./shared/components/RouteLoading.jsx";
import Login from "./features/auth/login/login";
import CreateAccount from "./features/auth/registration/create-account";
import InvitedRegistration from "./features/auth/registration/InvitedRegistration.jsx";
import EmailVerification from "./features/auth/registration/EmailVerification.jsx";
import ProtectedRoute from "./routes/ProtectedRoute";
import { tenantMode } from "./services/api.js";
const TenantWorkspace=lazy(()=>import("./features/tenant/TenantWorkspace.jsx"));

const AdminDashboard = lazy(() => import("./features/administration/admin.jsx"));
const FleetManager = lazy(() => import("./features/fleet/fleet-manager.jsx"));
const DriverDashboard = lazy(() => import("./features/driver/DriverDashboard.jsx"));
const FinanceDashboard = lazy(() => import("./features/finance/FinanceDashboard.jsx"));

function App() {
  const { pathname } = useLocation();
  return (
    <div className="fmr-app-shell">
      <div className="fmr-app-content">
        <RouteErrorBoundary key={pathname}>
          <Suspense fallback={<RouteLoading />}>
            <Routes>
              {/* Public routes */}
              <Route path="/login" element={<Login />} />
              <Route path="/create-account" element={tenantMode?<InvitedRegistration/>:<CreateAccount />} />

              <Route path="/verify-account" element={tenantMode?<EmailVerification/>:<Navigate to="/login" replace/>} />

              {/* Admin protected route */}
              <Route element={<ProtectedRoute allowedRoles={["admin"]} />}>
                <Route path="/admin" element={tenantMode?<TenantWorkspace role="admin"/>:<AdminDashboard />} />
              </Route>

              {/* Fleet Manager protected route */}
              <Route element={<ProtectedRoute allowedRoles={["Fleet Manager"]} />}>
                <Route path="/fleet-manager" element={tenantMode?<TenantWorkspace role="Fleet Manager"/>:<FleetManager />} />
              </Route>
              <Route element={<ProtectedRoute allowedRoles={["Driver"]} />}>
                <Route path="/driver" element={tenantMode?<TenantWorkspace role="Driver"/>:<DriverDashboard />} />
              </Route>
              <Route element={<ProtectedRoute allowedRoles={["Finance Manager"]} />}>
                <Route path="/finance-manager" element={tenantMode?<TenantWorkspace role="Finance Manager"/>:<FinanceDashboard />} />
              </Route>
              <Route path="/" element={<Navigate to="/login" replace />} />
            </Routes>
          </Suspense>
        </RouteErrorBoundary>
      </div>
      <CopyrightFooter />
    </div>
  );
}

export default App;
