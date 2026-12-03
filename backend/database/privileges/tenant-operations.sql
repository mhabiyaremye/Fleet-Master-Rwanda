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
GRANT SELECT ON public.maintenance_records TO fleet_master_operations;
GRANT USAGE ON SEQUENCE public.vehicles_vehicle_id_seq,public.vehicle_assignment_history_assignment_id_seq,public.trips_trip_id_seq,public.trip_expense_requests_expense_id_seq TO fleet_master_operations;
COMMIT;
