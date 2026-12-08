-- Explicit installation only on isolated migrated database.
-- Administrator creates NOLOGIN NOINHERIT NOBYPASSRLS role, no memberships,
-- grants runtime SET TRUE, INHERIT FALSE, ADMIN FALSE. No write/sequence grants.
BEGIN;
GRANT USAGE ON SCHEMA public TO fleet_master_operations_read;
GRANT SELECT (id,employee_id,firstname,lastname,status) ON public.users TO fleet_master_operations_read;
GRANT SELECT ON public.organization_memberships TO fleet_master_operations_read;
GRANT SELECT ON public.vehicles,public.vehicle_assignment_history,public.maintenance_records,
 public.fuel_budget_proposals,public.fuel_budget_items,public.vehicle_safety_withdrawals,
 public.maintenance_financial_requests,public.maintenance_reconciliations,public.fuel_budget_submissions,
 public.fuel_budget_decisions,public.trips,public.trip_authorizations,public.trip_dispatches,
 public.trip_execution,public.trip_expense_requests,public.trip_expense_payments,
 public.trip_advance_settlements,public.trip_expense_evidence_claims,public.fleet_documents,
 public.fleet_document_access_events,public.tenant_messages TO fleet_master_operations_read;
-- Raw document bytes require reviewed clean-only retrieval and atomic access audit.
-- Intentionally no fleet_document_files grant and no audit INSERT exception yet.
COMMIT;
