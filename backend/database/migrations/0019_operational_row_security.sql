-- Defense in depth for tenant operational data. Migration owners retain bypass
-- for controlled backfill, legacy regression and maintenance. Runtime MUST be nonowner
-- and NOBYPASSRLS before production activation. Auth/bootstrap tables are not covered.
-- The transaction context is set only after live membership authorization by trusted code.
-- Missing/empty context denies all rows, including legacy rows with NULL ownership.
ALTER TABLE public.vehicles ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_boundary ON public.vehicles AS RESTRICTIVE FOR ALL TO PUBLIC
 USING (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint)
 WITH CHECK (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint);
CREATE POLICY tenant_operations ON public.vehicles AS PERMISSIVE FOR ALL TO PUBLIC
 USING (true) WITH CHECK (true);

ALTER TABLE public.vehicle_assignment_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_boundary ON public.vehicle_assignment_history AS RESTRICTIVE FOR ALL TO PUBLIC
 USING (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint)
 WITH CHECK (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint);
CREATE POLICY tenant_operations ON public.vehicle_assignment_history AS PERMISSIVE FOR ALL TO PUBLIC
 USING (true) WITH CHECK (true);

ALTER TABLE public.maintenance_records ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_boundary ON public.maintenance_records AS RESTRICTIVE FOR ALL TO PUBLIC
 USING (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint)
 WITH CHECK (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint);
CREATE POLICY tenant_operations ON public.maintenance_records AS PERMISSIVE FOR ALL TO PUBLIC
 USING (true) WITH CHECK (true);

ALTER TABLE public.fuel_budget_proposals ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_boundary ON public.fuel_budget_proposals AS RESTRICTIVE FOR ALL TO PUBLIC
 USING (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint)
 WITH CHECK (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint);
CREATE POLICY tenant_operations ON public.fuel_budget_proposals AS PERMISSIVE FOR ALL TO PUBLIC
 USING (true) WITH CHECK (true);

ALTER TABLE public.fuel_budget_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_boundary ON public.fuel_budget_items AS RESTRICTIVE FOR ALL TO PUBLIC
 USING (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint)
 WITH CHECK (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint);
CREATE POLICY tenant_operations ON public.fuel_budget_items AS PERMISSIVE FOR ALL TO PUBLIC
 USING (true) WITH CHECK (true);

ALTER TABLE public.vehicle_safety_withdrawals ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_boundary ON public.vehicle_safety_withdrawals AS RESTRICTIVE FOR ALL TO PUBLIC
 USING (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint)
 WITH CHECK (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint);
CREATE POLICY tenant_operations ON public.vehicle_safety_withdrawals AS PERMISSIVE FOR ALL TO PUBLIC
 USING (true) WITH CHECK (true);

ALTER TABLE public.maintenance_financial_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_boundary ON public.maintenance_financial_requests AS RESTRICTIVE FOR ALL TO PUBLIC
 USING (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint)
 WITH CHECK (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint);
CREATE POLICY tenant_operations ON public.maintenance_financial_requests AS PERMISSIVE FOR ALL TO PUBLIC
 USING (true) WITH CHECK (true);

ALTER TABLE public.maintenance_reconciliations ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_boundary ON public.maintenance_reconciliations AS RESTRICTIVE FOR ALL TO PUBLIC
 USING (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint)
 WITH CHECK (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint);
CREATE POLICY tenant_operations ON public.maintenance_reconciliations AS PERMISSIVE FOR ALL TO PUBLIC
 USING (true) WITH CHECK (true);

ALTER TABLE public.fuel_budget_submissions ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_boundary ON public.fuel_budget_submissions AS RESTRICTIVE FOR ALL TO PUBLIC
 USING (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint)
 WITH CHECK (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint);
CREATE POLICY tenant_operations ON public.fuel_budget_submissions AS PERMISSIVE FOR ALL TO PUBLIC
 USING (true) WITH CHECK (true);

ALTER TABLE public.fuel_budget_decisions ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_boundary ON public.fuel_budget_decisions AS RESTRICTIVE FOR ALL TO PUBLIC
 USING (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint)
 WITH CHECK (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint);
CREATE POLICY tenant_operations ON public.fuel_budget_decisions AS PERMISSIVE FOR ALL TO PUBLIC
 USING (true) WITH CHECK (true);

ALTER TABLE public.trips ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_boundary ON public.trips AS RESTRICTIVE FOR ALL TO PUBLIC
 USING (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint)
 WITH CHECK (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint);
CREATE POLICY tenant_operations ON public.trips AS PERMISSIVE FOR ALL TO PUBLIC
 USING (true) WITH CHECK (true);

ALTER TABLE public.trip_authorizations ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_boundary ON public.trip_authorizations AS RESTRICTIVE FOR ALL TO PUBLIC
 USING (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint)
 WITH CHECK (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint);
CREATE POLICY tenant_operations ON public.trip_authorizations AS PERMISSIVE FOR ALL TO PUBLIC
 USING (true) WITH CHECK (true);

ALTER TABLE public.trip_dispatches ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_boundary ON public.trip_dispatches AS RESTRICTIVE FOR ALL TO PUBLIC
 USING (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint)
 WITH CHECK (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint);
CREATE POLICY tenant_operations ON public.trip_dispatches AS PERMISSIVE FOR ALL TO PUBLIC
 USING (true) WITH CHECK (true);

ALTER TABLE public.trip_execution ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_boundary ON public.trip_execution AS RESTRICTIVE FOR ALL TO PUBLIC
 USING (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint)
 WITH CHECK (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint);
CREATE POLICY tenant_operations ON public.trip_execution AS PERMISSIVE FOR ALL TO PUBLIC
 USING (true) WITH CHECK (true);

ALTER TABLE public.trip_expense_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_boundary ON public.trip_expense_requests AS RESTRICTIVE FOR ALL TO PUBLIC
 USING (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint)
 WITH CHECK (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint);
CREATE POLICY tenant_operations ON public.trip_expense_requests AS PERMISSIVE FOR ALL TO PUBLIC
 USING (true) WITH CHECK (true);

ALTER TABLE public.trip_expense_payments ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_boundary ON public.trip_expense_payments AS RESTRICTIVE FOR ALL TO PUBLIC
 USING (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint)
 WITH CHECK (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint);
CREATE POLICY tenant_operations ON public.trip_expense_payments AS PERMISSIVE FOR ALL TO PUBLIC
 USING (true) WITH CHECK (true);

ALTER TABLE public.trip_advance_settlements ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_boundary ON public.trip_advance_settlements AS RESTRICTIVE FOR ALL TO PUBLIC
 USING (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint)
 WITH CHECK (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint);
CREATE POLICY tenant_operations ON public.trip_advance_settlements AS PERMISSIVE FOR ALL TO PUBLIC
 USING (true) WITH CHECK (true);

ALTER TABLE public.trip_expense_evidence_claims ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_boundary ON public.trip_expense_evidence_claims AS RESTRICTIVE FOR ALL TO PUBLIC
 USING (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint)
 WITH CHECK (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint);
CREATE POLICY tenant_operations ON public.trip_expense_evidence_claims AS PERMISSIVE FOR ALL TO PUBLIC
 USING (true) WITH CHECK (true);

ALTER TABLE public.fleet_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_boundary ON public.fleet_documents AS RESTRICTIVE FOR ALL TO PUBLIC
 USING (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint)
 WITH CHECK (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint);
CREATE POLICY tenant_operations ON public.fleet_documents AS PERMISSIVE FOR ALL TO PUBLIC
 USING (true) WITH CHECK (true);

ALTER TABLE public.fleet_document_files ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_boundary ON public.fleet_document_files AS RESTRICTIVE FOR ALL TO PUBLIC
 USING (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint)
 WITH CHECK (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint);
CREATE POLICY tenant_operations ON public.fleet_document_files AS PERMISSIVE FOR ALL TO PUBLIC
 USING (true) WITH CHECK (true);

ALTER TABLE public.fleet_document_access_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_boundary ON public.fleet_document_access_events AS RESTRICTIVE FOR ALL TO PUBLIC
 USING (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint)
 WITH CHECK (organization_id = NULLIF(current_setting('fmr.organization_id',true),'')::bigint);
CREATE POLICY tenant_operations ON public.fleet_document_access_events AS PERMISSIVE FOR ALL TO PUBLIC
 USING (true) WITH CHECK (true);
