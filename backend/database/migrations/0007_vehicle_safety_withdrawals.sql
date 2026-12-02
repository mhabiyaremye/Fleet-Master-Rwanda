-- Additive safety event records. No financial authorization and no tenant activation.
ALTER TABLE public.vehicle_assignment_history ADD CONSTRAINT assignment_org_vehicle_id_unique UNIQUE (organization_id,vehicle_id,assignment_id);
CREATE TABLE public.vehicle_safety_withdrawals (
 withdrawal_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 organization_id BIGINT NOT NULL,
 vehicle_id INTEGER NOT NULL,
 recorded_by_membership_id BIGINT NOT NULL,
 reason TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 2000),
 previous_status VARCHAR(20) NOT NULL CHECK (previous_status IN ('available','in use')),
 closed_assignment_id BIGINT,
 FOREIGN KEY (organization_id,vehicle_id,closed_assignment_id) REFERENCES public.vehicle_assignment_history(organization_id,vehicle_id,assignment_id),
 withdrawn_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY (organization_id,vehicle_id) REFERENCES public.vehicles(organization_id,vehicle_id),
 FOREIGN KEY (organization_id,recorded_by_membership_id) REFERENCES public.organization_memberships(organization_id,membership_id)
);
CREATE INDEX safety_withdrawals_org_vehicle_idx ON public.vehicle_safety_withdrawals(organization_id,vehicle_id,withdrawal_id DESC);
