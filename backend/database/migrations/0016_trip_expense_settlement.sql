-- Records of externally executed payments and returned advances, not payment instructions.
ALTER TABLE public.trip_expense_requests ADD CONSTRAINT expense_org_trip_id_unique UNIQUE(organization_id,trip_id,expense_id);
CREATE TABLE public.trip_expense_payments (
 expense_id BIGINT PRIMARY KEY, organization_id BIGINT NOT NULL, trip_id BIGINT NOT NULL,
 amount NUMERIC(14,2) NOT NULL CHECK(amount>0),
 payment_reference TEXT NOT NULL CHECK(char_length(btrim(payment_reference)) BETWEEN 1 AND 200),
 recorded_by_membership_id BIGINT NOT NULL, recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organization_id,trip_id,expense_id),
 FOREIGN KEY(organization_id,trip_id,expense_id) REFERENCES public.trip_expense_requests(organization_id,trip_id,expense_id),
 FOREIGN KEY(organization_id,recorded_by_membership_id) REFERENCES public.organization_memberships(organization_id,membership_id)
);
CREATE UNIQUE INDEX trip_payment_reference_unique ON public.trip_expense_payments(organization_id,lower(btrim(payment_reference)));
CREATE TABLE public.trip_advance_settlements (
 expense_id BIGINT PRIMARY KEY, organization_id BIGINT NOT NULL, trip_id BIGINT NOT NULL,
 advance_amount NUMERIC(14,2) NOT NULL CHECK(advance_amount>0),
 accounted_amount NUMERIC(14,2) NOT NULL CHECK(accounted_amount>=0),
 returned_amount NUMERIC(14,2) NOT NULL CHECK(returned_amount>=0),
 evidence_reference TEXT, return_reference TEXT,
 settlement_note TEXT NOT NULL CHECK(char_length(btrim(settlement_note)) BETWEEN 1 AND 2000),
 recorded_by_membership_id BIGINT NOT NULL, recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(organization_id,trip_id,expense_id) REFERENCES public.trip_expense_payments(organization_id,trip_id,expense_id),
 FOREIGN KEY(organization_id,recorded_by_membership_id) REFERENCES public.organization_memberships(organization_id,membership_id),
 CHECK(accounted_amount+returned_amount=advance_amount),
 CHECK((accounted_amount=0 AND evidence_reference IS NULL) OR (accounted_amount>0 AND evidence_reference IS NOT NULL AND char_length(btrim(evidence_reference)) BETWEEN 1 AND 200)),
 CHECK((returned_amount=0 AND return_reference IS NULL) OR (returned_amount>0 AND return_reference IS NOT NULL AND char_length(btrim(return_reference)) BETWEEN 1 AND 200))
);
CREATE UNIQUE INDEX trip_advance_return_reference_unique ON public.trip_advance_settlements(organization_id,lower(btrim(return_reference))) WHERE return_reference IS NOT NULL;
-- Registry prevents the same declared receipt reference being used for two compensated expenses.
-- This is reference-level deduplication, not proof of receipt authenticity.
CREATE TABLE public.trip_expense_evidence_claims (
 organization_id BIGINT NOT NULL, trip_id BIGINT NOT NULL, expense_id BIGINT NOT NULL,
 normalized_reference TEXT NOT NULL CHECK(char_length(normalized_reference) BETWEEN 1 AND 200 AND normalized_reference=lower(btrim(normalized_reference))),
 PRIMARY KEY(organization_id,normalized_reference),
 UNIQUE(organization_id,trip_id,expense_id),
 FOREIGN KEY(organization_id,trip_id,expense_id) REFERENCES public.trip_expense_requests(organization_id,trip_id,expense_id)
);
