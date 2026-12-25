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
import {candidateUiRequested} from "./services/candidate-ui-session.js";
import {CandidateAuthentication,CandidateProtectedRoute} from "./features/auth/CandidateAuthentication.jsx";
const AccessRoute=candidateUiRequested?CandidateProtectedRoute:ProtectedRoute;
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
              <Route path="/login" element={candidateUiRequested?<CandidateAuthentication key="login"/>:<Login />} />
              <Route path="/create-account" element={candidateUiRequested?<CandidateAuthentication key="registration" kind="registration"/>:tenantMode?<InvitedRegistration/>:<CreateAccount />} />

              <Route path="/verify-account" element={candidateUiRequested?<CandidateAuthentication key="verification" kind="verification"/>:tenantMode?<EmailVerification/>:<Navigate to="/login" replace/>} />

              {candidateUiRequested&&<>
                <Route path="/recover-account" element={<CandidateAuthentication key="recovery" kind="recovery"/>}/>
                <Route path="/reset-password" element={<CandidateAuthentication key="reset" kind="reset"/>}/>
                <Route path="/secure-session" element={<CandidateAuthentication key="rotation" kind="rotation"/>}/>
              </>}
              {/* Admin protected route */}
              <Route element={<AccessRoute allowedRoles={["admin"]} />}>
                <Route path="/admin" element={tenantMode?<TenantWorkspace role="admin"/>:<AdminDashboard />} />
              </Route>

              {/* Fleet Manager protected route */}
              <Route element={<AccessRoute allowedRoles={["Fleet Manager"]} />}>
                <Route path="/fleet-manager" element={tenantMode?<TenantWorkspace role="Fleet Manager"/>:<FleetManager />} />
              </Route>
              <Route element={<AccessRoute allowedRoles={["Driver"]} />}>
                <Route path="/driver" element={tenantMode?<TenantWorkspace role="Driver"/>:<DriverDashboard />} />
              </Route>
              <Route element={<AccessRoute allowedRoles={["Finance Manager"]} />}>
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
