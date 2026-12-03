-- Run as schema owner after migrations, after an administrator creates the
-- NOLOGIN NOBYPASSRLS fleet_master_operations role and grants it to the runtime login.
-- This file is separate from migrations so legacy and hosted databases are not changed implicitly.
BEGIN;
GRANT USAGE ON SCHEMA public TO fleet_master_operations;
GRANT SELECT (id,employee_id,firstname,lastname,status) ON public.users TO fleet_master_operations;
GRANT SELECT ON public.organization_memberships TO fleet_master_operations;
-- PostgreSQL SELECT FOR SHARE requires UPDATE privilege on at least one column.
-- Transitional narrow column grants; do not expose arbitrary SQL or auth mutations.
GRANT UPDATE (firstname) ON public.users TO fleet_master_operations;
GRANT UPDATE (employee_id) ON public.organization_memberships TO fleet_master_operations;
GRANT SELECT,INSERT,UPDATE ON public.vehicles,public.vehicle_assignment_history,public.trips,public.trip_authorizations,public.trip_execution,public.trip_expense_requests TO fleet_master_operations;
GRANT SELECT,INSERT ON public.trip_dispatches,public.trip_expense_payments,public.trip_advance_settlements,public.trip_expense_evidence_claims TO fleet_master_operations;
GRANT SELECT,INSERT,UPDATE ON public.maintenance_records,public.maintenance_financial_requests,public.fuel_budget_proposals TO fleet_master_operations;
GRANT SELECT,INSERT ON public.vehicle_safety_withdrawals,public.maintenance_reconciliations,public.fuel_budget_decisions TO fleet_master_operations;
GRANT SELECT,INSERT ON public.fuel_budget_items,public.fuel_budget_submissions TO fleet_master_operations;
GRANT UPDATE (is_included) ON public.fuel_budget_items TO fleet_master_operations;
GRANT UPDATE (submitted_at) ON public.fuel_budget_submissions TO fleet_master_operations;
GRANT USAGE ON SEQUENCE public.maintenance_records_maintenance_id_seq,public.maintenance_financial_requests_request_id_seq,public.vehicle_safety_withdrawals_withdrawal_id_seq,public.maintenance_reconciliations_reconciliation_id_seq,public.fuel_budget_proposals_proposal_id_seq,public.fuel_budget_items_item_id_seq TO fleet_master_operations;
GRANT USAGE ON SEQUENCE public.vehicles_vehicle_id_seq,public.vehicle_assignment_history_assignment_id_seq,public.trips_trip_id_seq,public.trip_expense_requests_expense_id_seq TO fleet_master_operations;
GRANT SELECT,INSERT,UPDATE ON public.fleet_documents TO fleet_master_operations;
GRANT SELECT,INSERT ON public.fleet_document_files TO fleet_master_operations;
-- FOR SHARE requires column UPDATE privilege; grant only a non-verdict column.
GRANT UPDATE (content_type) ON public.fleet_document_files TO fleet_master_operations;
GRANT SELECT,INSERT ON public.fleet_document_access_events TO fleet_master_operations;
GRANT USAGE ON SEQUENCE public.fleet_documents_document_id_seq,public.fleet_document_access_events_event_id_seq TO fleet_master_operations;
GRANT SELECT,INSERT ON public.tenant_messages TO fleet_master_operations;
GRANT UPDATE (read_at) ON public.tenant_messages TO fleet_master_operations;
GRANT USAGE ON SEQUENCE public.tenant_messages_message_id_seq TO fleet_master_operations;
COMMIT;
