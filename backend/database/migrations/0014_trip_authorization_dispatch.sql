-- Authorize and dispatch planned trips; completion and expenses are separate.
ALTER TABLE public.trips DROP CONSTRAINT trips_status_check;
ALTER TABLE public.trips ADD CONSTRAINT trips_status_check CHECK(status IN ('planned','submitted','authorized','rejected','dispatched','cancelled'));
CREATE TABLE public.trip_authorizations (
 trip_id BIGINT PRIMARY KEY,
 organization_id BIGINT NOT NULL,
 submitted_by_membership_id BIGINT NOT NULL,
 submitted_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 requested_amount NUMERIC(14,2) NOT NULL CHECK(requested_amount>=0),
 decided_by_membership_id BIGINT,
 decided_at TIMESTAMPTZ,
 decision TEXT CHECK(decision IN ('approved','rejected')),
 approved_amount NUMERIC(14,2),
 decision_note TEXT,
 FOREIGN KEY(organization_id,trip_id) REFERENCES public.trips(organization_id,trip_id),
 FOREIGN KEY(organization_id,submitted_by_membership_id) REFERENCES public.organization_memberships(organization_id,membership_id),
 FOREIGN KEY(organization_id,decided_by_membership_id) REFERENCES public.organization_memberships(organization_id,membership_id),
 CHECK(decided_by_membership_id IS NULL OR decided_by_membership_id<>submitted_by_membership_id),
 CHECK((decision IS NULL AND decided_by_membership_id IS NULL AND decided_at IS NULL AND approved_amount IS NULL AND decision_note IS NULL) OR
 (decision IS NOT NULL AND decided_by_membership_id IS NOT NULL AND decided_at IS NOT NULL AND decision_note IS NOT NULL AND char_length(btrim(decision_note)) BETWEEN 1 AND 2000 AND
 ((decision='approved' AND approved_amount IS NOT NULL AND approved_amount BETWEEN 0 AND requested_amount) OR (decision='rejected' AND approved_amount IS NULL))))
);
CREATE TABLE public.trip_dispatches (
 trip_id BIGINT PRIMARY KEY,
 organization_id BIGINT NOT NULL,
 dispatched_by_membership_id BIGINT NOT NULL,
 dispatched_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 starting_odometer INTEGER NOT NULL CHECK(starting_odometer>=0),
 readiness_note TEXT NOT NULL CHECK(char_length(btrim(readiness_note)) BETWEEN 1 AND 2000),
 FOREIGN KEY(organization_id,trip_id) REFERENCES public.trips(organization_id,trip_id),
 FOREIGN KEY(organization_id,dispatched_by_membership_id) REFERENCES public.organization_memberships(organization_id,membership_id)
);
CREATE UNIQUE INDEX trips_one_dispatched_vehicle ON public.trips(organization_id,vehicle_id) WHERE status='dispatched';
CREATE UNIQUE INDEX trips_one_dispatched_driver ON public.trips(organization_id,driver_membership_id) WHERE status='dispatched';
CREATE INDEX trips_active_vehicle_dates_idx ON public.trips(organization_id,vehicle_id,departure_date,return_date) WHERE status IN ('planned','submitted','authorized','dispatched');
CREATE INDEX trips_active_driver_dates_idx ON public.trips(organization_id,driver_membership_id,departure_date,return_date) WHERE status IN ('planned','submitted','authorized','dispatched');
