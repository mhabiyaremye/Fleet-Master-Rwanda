-- Additive completion/readiness evidence for approval-bound maintenance.
-- Legacy records are preserved; activation requires a separate cutover.
ALTER TABLE public.maintenance_records
 ADD COLUMN completed_by_membership_id BIGINT,
 ADD COLUMN completion_note TEXT,
 ADD COLUMN invoice_reference TEXT,
 ADD COLUMN ready_by_membership_id BIGINT,
 ADD COLUMN readiness_note TEXT,
 ADD CONSTRAINT maintenance_completion_actor_fk FOREIGN KEY (organization_id,completed_by_membership_id)
 REFERENCES public.organization_memberships(organization_id,membership_id),
 ADD CONSTRAINT maintenance_ready_actor_fk FOREIGN KEY (organization_id,ready_by_membership_id)
 REFERENCES public.organization_memberships(organization_id,membership_id),
 ADD CONSTRAINT maintenance_completion_evidence_check CHECK (
 completed_by_membership_id IS NULL OR (
 financial_request_id IS NOT NULL AND status='completed' AND completed_at IS NOT NULL
 AND completion_note IS NOT NULL AND char_length(btrim(completion_note)) BETWEEN 1 AND 2000
 AND (cost=0 OR (invoice_reference IS NOT NULL AND char_length(btrim(invoice_reference)) BETWEEN 1 AND 200))
 )),
 ADD CONSTRAINT maintenance_readiness_evidence_check CHECK (
 ready_by_membership_id IS NULL OR (
 completed_by_membership_id IS NOT NULL AND ready_confirmed_at IS NOT NULL
 AND ready_confirmed_at>=completed_at AND readiness_note IS NOT NULL
 AND char_length(btrim(readiness_note)) BETWEEN 1 AND 2000
 ));
