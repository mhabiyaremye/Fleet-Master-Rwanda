-- Financial review is independent of vehicle readiness and does not book payment.
ALTER TABLE public.maintenance_records
 ADD CONSTRAINT maintenance_org_vehicle_record_request_unique UNIQUE (organization_id,vehicle_id,maintenance_id,financial_request_id);
CREATE TABLE public.maintenance_reconciliations (
 reconciliation_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 organization_id BIGINT NOT NULL,
 vehicle_id INTEGER NOT NULL,
 maintenance_id INTEGER NOT NULL UNIQUE,
 financial_request_id BIGINT NOT NULL UNIQUE,
 reviewed_by_membership_id BIGINT NOT NULL,
 approved_amount NUMERIC(12,2) NOT NULL CHECK (approved_amount > 0),
 declared_cost NUMERIC(12,2) NOT NULL CHECK (declared_cost >= 0 AND declared_cost <= approved_amount),
 remaining_amount NUMERIC(12,2) GENERATED ALWAYS AS (approved_amount-declared_cost) STORED,
 decision TEXT NOT NULL CHECK (decision IN ('accepted','disputed')),
 review_note TEXT NOT NULL CHECK (char_length(btrim(review_note)) BETWEEN 1 AND 2000),
 invoice_reference TEXT,
 reviewed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY (organization_id,vehicle_id,maintenance_id,financial_request_id)
 REFERENCES public.maintenance_records(organization_id,vehicle_id,maintenance_id,financial_request_id),
 FOREIGN KEY (organization_id,reviewed_by_membership_id) REFERENCES public.organization_memberships(organization_id,membership_id),
 CHECK (declared_cost=0 OR (invoice_reference IS NOT NULL AND char_length(btrim(invoice_reference)) BETWEEN 1 AND 200))
);
CREATE INDEX maintenance_reconciliation_org_idx ON public.maintenance_reconciliations(organization_id,reconciliation_id);
