-- Submission snapshot and terminal decision, independent of legacy proposals.
CREATE TABLE public.fuel_budget_submissions (
 proposal_id INTEGER PRIMARY KEY,
 organization_id BIGINT NOT NULL,
 submitted_by_membership_id BIGINT NOT NULL,
 submitted_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 submitted_total NUMERIC(14,2) NOT NULL CHECK (submitted_total>0),
 snapshot JSONB NOT NULL CHECK (jsonb_typeof(snapshot)='object'),
 UNIQUE(organization_id,proposal_id),
 FOREIGN KEY (organization_id,proposal_id) REFERENCES public.fuel_budget_proposals(organization_id,proposal_id),
 FOREIGN KEY (organization_id,submitted_by_membership_id) REFERENCES public.organization_memberships(organization_id,membership_id)
);
CREATE TABLE public.fuel_budget_decisions (
 proposal_id INTEGER PRIMARY KEY,
 organization_id BIGINT NOT NULL,
 decided_by_membership_id BIGINT NOT NULL,
 decided_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 decision TEXT NOT NULL CHECK (decision IN ('approved','rejected')),
 decision_note TEXT NOT NULL CHECK (char_length(btrim(decision_note)) BETWEEN 1 AND 2000),
 FOREIGN KEY (organization_id,proposal_id) REFERENCES public.fuel_budget_submissions(organization_id,proposal_id),
 FOREIGN KEY (organization_id,decided_by_membership_id) REFERENCES public.organization_memberships(organization_id,membership_id)
);
