import "./App.css";
import CopyrightFooter from "./shared/components/CopyrightFooter.jsx";
import { lazy, Suspense } from "react";
import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import RouteErrorBoundary from "./shared/components/RouteErrorBoundary.jsx";
import RouteLoading from "./shared/components/RouteLoading.jsx";
import Login from "./features/auth/login/login";
import CreateAccount from "./features/auth/registration/create-account";
import ProtectedRoute from "./routes/ProtectedRoute";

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
              <Route path="/create-account" element={<CreateAccount />} />

              {/* Admin protected route */}
              <Route element={<ProtectedRoute allowedRoles={["admin"]} />}>
                <Route path="/admin" element={<AdminDashboard />} />
              </Route>

              {/* Fleet Manager protected route */}
              <Route element={<ProtectedRoute allowedRoles={["Fleet Manager"]} />}>
                <Route path="/fleet-manager" element={<FleetManager />} />
              </Route>
              <Route element={<ProtectedRoute allowedRoles={["Driver"]} />}>
                <Route path="/driver" element={<DriverDashboard />} />
              </Route>
              <Route element={<ProtectedRoute allowedRoles={["Finance Manager"]} />}>
                <Route path="/finance-manager" element={<FinanceDashboard />} />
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
