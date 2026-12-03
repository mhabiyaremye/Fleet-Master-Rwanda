-- Initial financial approval lifecycle. No automatic spending or live route activation.
CREATE TABLE public.maintenance_financial_requests (
 request_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 organization_id BIGINT NOT NULL,
 vehicle_id INTEGER NOT NULL,
 requested_by_membership_id BIGINT NOT NULL,
 requested_amount NUMERIC(12,2) NOT NULL CHECK (requested_amount > 0),
 justification TEXT NOT NULL CHECK (char_length(btrim(justification)) BETWEEN 1 AND 2000),
 status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','approved','rejected')),
 submitted_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 decided_by_membership_id BIGINT,
 decided_at TIMESTAMPTZ,
 approved_amount NUMERIC(12,2),
 decision_note TEXT CHECK (decision_note IS NULL OR char_length(btrim(decision_note)) BETWEEN 1 AND 2000),
 UNIQUE (organization_id,vehicle_id,request_id),
 FOREIGN KEY (organization_id,vehicle_id) REFERENCES public.vehicles(organization_id,vehicle_id),
 FOREIGN KEY (organization_id,requested_by_membership_id) REFERENCES public.organization_memberships(organization_id,membership_id),
 FOREIGN KEY (organization_id,decided_by_membership_id) REFERENCES public.organization_memberships(organization_id,membership_id),
 CHECK (decided_by_membership_id IS NULL OR decided_by_membership_id <> requested_by_membership_id),
 CHECK (
 (status='submitted' AND decided_by_membership_id IS NULL AND decided_at IS NULL AND approved_amount IS NULL AND decision_note IS NULL)
 OR (status='approved' AND decided_by_membership_id IS NOT NULL AND decided_at IS NOT NULL AND approved_amount IS NOT NULL AND approved_amount > 0 AND approved_amount <= requested_amount AND decision_note IS NOT NULL)
 OR (status='rejected' AND decided_by_membership_id IS NOT NULL AND decided_at IS NOT NULL AND approved_amount IS NULL AND decision_note IS NOT NULL)
 )
);
CREATE INDEX maintenance_financial_requests_org_idx ON public.maintenance_financial_requests(organization_id,request_id);
