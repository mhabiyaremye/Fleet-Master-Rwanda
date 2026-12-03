-- Organization-owned planned trips; no dispatch or spending authorization.
ALTER TABLE public.vehicle_assignment_history
 ADD CONSTRAINT assignment_org_vehicle_driver_record_unique UNIQUE (organization_id,vehicle_id,driver_membership_id,assignment_id);
CREATE TABLE public.trips (
 trip_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 organization_id BIGINT NOT NULL,
 vehicle_id INTEGER NOT NULL,
 driver_membership_id BIGINT NOT NULL,
 assignment_id BIGINT NOT NULL,
 planned_by_membership_id BIGINT NOT NULL,
 purpose TEXT NOT NULL CHECK (char_length(btrim(purpose)) BETWEEN 1 AND 200),
 origin TEXT NOT NULL CHECK (char_length(btrim(origin)) BETWEEN 1 AND 200),
 destination TEXT NOT NULL CHECK (char_length(btrim(destination)) BETWEEN 1 AND 200),
 departure_date DATE NOT NULL,
 return_date DATE NOT NULL CHECK (return_date>=departure_date),
 estimated_budget NUMERIC(14,2) NOT NULL CHECK (estimated_budget>=0),
 status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','cancelled')),
 planned_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 UNIQUE (organization_id,trip_id),
 FOREIGN KEY (organization_id,vehicle_id,driver_membership_id,assignment_id)
 REFERENCES public.vehicle_assignment_history(organization_id,vehicle_id,driver_membership_id,assignment_id),
 FOREIGN KEY (organization_id,planned_by_membership_id)
 REFERENCES public.organization_memberships(organization_id,membership_id)
);
CREATE INDEX trips_org_vehicle_dates_idx ON public.trips(organization_id,vehicle_id,departure_date,return_date) WHERE status='planned';
CREATE INDEX trips_org_driver_dates_idx ON public.trips(organization_id,driver_membership_id,departure_date,return_date) WHERE status='planned';
