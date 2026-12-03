-- Driver acknowledgement, operational completion and financial expense requests.
ALTER TABLE public.trips ADD CONSTRAINT trip_org_driver_unique UNIQUE(organization_id,trip_id,driver_membership_id);
ALTER TABLE public.trips DROP CONSTRAINT trips_status_check;
ALTER TABLE public.trips ADD CONSTRAINT trips_status_check CHECK(status IN ('planned','submitted','authorized','rejected','dispatched','in progress','return reported','completed','interrupted','cancelled'));
DROP INDEX public.trips_one_dispatched_vehicle;
DROP INDEX public.trips_one_dispatched_driver;
CREATE UNIQUE INDEX trips_one_active_vehicle ON public.trips(organization_id,vehicle_id) WHERE status IN ('dispatched','in progress','return reported');
CREATE UNIQUE INDEX trips_one_active_driver ON public.trips(organization_id,driver_membership_id) WHERE status IN ('dispatched','in progress','return reported');
CREATE TABLE public.trip_execution (
 trip_id BIGINT PRIMARY KEY, organization_id BIGINT NOT NULL, driver_membership_id BIGINT NOT NULL,
 acknowledged_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 returned_at TIMESTAMPTZ, final_odometer INTEGER CHECK(final_odometer>=0), return_note TEXT,
 completed_at TIMESTAMPTZ, completed_by_membership_id BIGINT, completion_note TEXT,
 FOREIGN KEY(organization_id,trip_id,driver_membership_id) REFERENCES public.trips(organization_id,trip_id,driver_membership_id),
 FOREIGN KEY(organization_id,completed_by_membership_id) REFERENCES public.organization_memberships(organization_id,membership_id),
 CHECK((returned_at IS NULL AND final_odometer IS NULL AND return_note IS NULL) OR (returned_at IS NOT NULL AND final_odometer IS NOT NULL AND return_note IS NOT NULL AND char_length(btrim(return_note)) BETWEEN 1 AND 2000)),
 CHECK((completed_at IS NULL AND completed_by_membership_id IS NULL AND completion_note IS NULL) OR (completed_at IS NOT NULL AND returned_at IS NOT NULL AND completed_by_membership_id IS NOT NULL AND completion_note IS NOT NULL AND char_length(btrim(completion_note)) BETWEEN 1 AND 2000))
);
CREATE TABLE public.trip_expense_requests (
 expense_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 organization_id BIGINT NOT NULL, trip_id BIGINT NOT NULL, driver_membership_id BIGINT NOT NULL,
 funding_mode TEXT NOT NULL CHECK(funding_mode IN ('advance','reimbursement')),
 category TEXT NOT NULL CHECK(category IN ('Accommodation','Breakfast','Lunch','Dinner','Fuel','Parking and tolls','Emergency expenses','Other')),
 expense_date DATE NOT NULL, requested_amount NUMERIC(14,2) NOT NULL CHECK(requested_amount>0),
 justification TEXT NOT NULL CHECK(char_length(btrim(justification)) BETWEEN 1 AND 2000),
 evidence_reference TEXT CHECK(evidence_reference IS NULL OR char_length(btrim(evidence_reference)) BETWEEN 1 AND 200),
 client_request_id UUID NOT NULL,
 status TEXT NOT NULL DEFAULT 'submitted' CHECK(status IN ('submitted','fleet endorsed','fleet rejected','approved','rejected')),
 submitted_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 fleet_reviewed_by BIGINT, fleet_reviewed_at TIMESTAMPTZ, fleet_note TEXT,
 finance_reviewed_by BIGINT, finance_reviewed_at TIMESTAMPTZ, finance_note TEXT, approved_amount NUMERIC(14,2),
 UNIQUE(organization_id,driver_membership_id,client_request_id),
 FOREIGN KEY(organization_id,trip_id,driver_membership_id) REFERENCES public.trips(organization_id,trip_id,driver_membership_id),
 FOREIGN KEY(organization_id,fleet_reviewed_by) REFERENCES public.organization_memberships(organization_id,membership_id),
 FOREIGN KEY(organization_id,finance_reviewed_by) REFERENCES public.organization_memberships(organization_id,membership_id),
 CHECK(funding_mode<>'reimbursement' OR evidence_reference IS NOT NULL),
 CHECK(fleet_reviewed_by IS NULL OR fleet_reviewed_by<>driver_membership_id),
 CHECK(finance_reviewed_by IS NULL OR (finance_reviewed_by<>driver_membership_id AND finance_reviewed_by<>fleet_reviewed_by)),
 CHECK((status='submitted' AND fleet_reviewed_by IS NULL AND fleet_reviewed_at IS NULL AND fleet_note IS NULL) OR
 (status<>'submitted' AND fleet_reviewed_by IS NOT NULL AND fleet_reviewed_at IS NOT NULL AND fleet_note IS NOT NULL AND char_length(btrim(fleet_note)) BETWEEN 1 AND 2000)),
 CHECK((status NOT IN ('approved','rejected') AND finance_reviewed_by IS NULL AND finance_reviewed_at IS NULL AND finance_note IS NULL AND approved_amount IS NULL) OR
 (status IN ('approved','rejected') AND finance_reviewed_by IS NOT NULL AND finance_reviewed_at IS NOT NULL AND finance_note IS NOT NULL AND char_length(btrim(finance_note)) BETWEEN 1 AND 2000 AND ((status='approved' AND approved_amount IS NOT NULL AND approved_amount>0 AND approved_amount<=requested_amount) OR (status='rejected' AND approved_amount IS NULL))))
);
CREATE INDEX trip_expenses_org_trip_idx ON public.trip_expense_requests(organization_id,trip_id,expense_id);
