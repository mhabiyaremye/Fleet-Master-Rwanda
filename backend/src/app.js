

const express = require("express");
const { configureHttpSecurity } = require("./config/http-security.js");

// Load environment variables before importing application modules.
require("./config/environment.js");

// Business modules.
const authRoutes = require("./modules/auth/auth.routes.js");
const accountsRoutes = require("./modules/accounts/accounts.routes.js");
const vehicleRoutes = require("./modules/vehicles/vehicles.routes.js");
const maintenanceRoutes = require("./modules/maintenance/maintenance.routes.js");
const fuelPlanningRoutes = require("./modules/fuel-planning/fuel-planning.routes.js");

// Initialize Express application.
const app = express();

// Global middleware.
configureHttpSecurity(app);
app.use(express.json());

app.use(require("./modules/health/health.routes.js"));

const { configureStagingAccess } =
  require("./config/staging-access.js");

configureStagingAccess(app);

// Tenant-only mode never mounts global business routes. Mixed mode is test-only.
const {candidateEnabled}=require("./config/privileged-mfa-candidate.js");
const candidate=candidateEnabled();
const tenantOnly=process.env.TENANT_ONLY_MODE === "true";
const tenantIntegration=process.env.TENANT_INTEGRATION_ENABLED === "true";
if(tenantOnly || tenantIntegration) {
  if(process.env.NODE_ENV === "production") throw Error("Tenant integration is not ready for production");
  app.use("/api/tenant/auth",require("./modules/auth/tenant-auth.routes.js"));
  if(candidate)require("./config/candidate-onboarding.js").mountCandidateOnboarding(app);
  if(!candidate && process.env.PRODUCT03D_INTEGRATION==="true"){
    app.locals.membershipExecutor=require("./config/membership-integration-executor.js").createMembershipIntegrationExecutor();
  }
  if(!candidate && process.env.ADM05B_INTEGRATION==="true"){
    app.locals.auditReader=require("./config/audit-integration-reader.js").createAuditIntegrationReader();
  }
  if(!candidate && process.env.ONB04_INTEGRATION==="true"){
    app.locals.invitationExecutor=require("./config/invitation-integration-executor.cjs").createInvitationExecutor();
    if(process.env.ONB08_RENEWAL_INTEGRATION==="true"){
      const {randomBytes,randomUUID}=require("node:crypto");
      app.locals.invitationRenewalDelivery=Object.freeze({key:randomBytes(32),keyId:"ci-renewal-"+randomUUID()});
    }
  }
  if(!candidate && process.env.ONB05_INTEGRATION==="true"){
    app.locals.invitationAcceptanceExecutor=require("./config/invitation-acceptance-integration-executor.cjs").createInvitationAcceptanceExecutor();
  }
  if(!candidate && process.env.ONB06_REGISTRATION_INTEGRATION==="true"){
    app.locals.invitationRegistrationExecutor=require("./config/invitation-registration-integration-executor.cjs").createRegistrationExecutor();
    app.use("/api/tenant/onboarding/registration",require("./modules/accounts/tenant-invitation-register-http.cjs"));
  }
  if(!candidate && process.env.ONB07_VERIFICATION_INTEGRATION==="true"){
    app.locals.emailVerificationExecutor=require("./config/email-verification-integration-executor.cjs").createVerificationExecutor();
    app.use("/api/tenant/onboarding/verification",require("./modules/accounts/tenant-email-verification-http.cjs"));
  }
  app.use("/api/tenant",require("./modules/tenant/tenant.routes.js"));
  app.use("/api/tenant",(req,res)=>res.status(404).json({success:false,code:"NOT_FOUND"}));
}

// Authentication and account management.
if(!tenantOnly){
app.use("/", authRoutes);
app.use("/", accountsRoutes);

// Fleet operations.
app.use("/vehicles", vehicleRoutes);
app.use("/vehicles", maintenanceRoutes);
app.use("/fuel-planning", fuelPlanningRoutes);
}

// Serve the production frontend after API routes.
const { configureFrontendServing } =
  require("./config/frontend-serving.js");

configureFrontendServing(app);

module.exports = app;
