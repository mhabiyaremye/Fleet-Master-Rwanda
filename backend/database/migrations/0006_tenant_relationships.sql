-- Transitional tenant references: no default ownership, no backfill.
-- Existing unscoped services are still legacy-only; do not activate tenancy.
ALTER TABLE public.vehicles
 ADD COLUMN organization_id BIGINT REFERENCES public.organizations(organization_id),
 ADD COLUMN assigned_membership_id BIGINT,
 ADD CONSTRAINT vehicles_org_id_unique UNIQUE (organization_id, vehicle_id),
 ADD CONSTRAINT vehicles_membership_requires_org CHECK (assigned_membership_id IS NULL OR organization_id IS NOT NULL),
 ADD CONSTRAINT vehicles_assigned_membership_fk FOREIGN KEY (organization_id, assigned_membership_id)
 REFERENCES public.organization_memberships(organization_id, membership_id);

ALTER TABLE public.vehicle_assignment_history
 ADD COLUMN organization_id BIGINT REFERENCES public.organizations(organization_id),
 ADD COLUMN driver_membership_id BIGINT,
 ADD CONSTRAINT assignment_membership_requires_org CHECK (driver_membership_id IS NULL OR organization_id IS NOT NULL),
 ADD CONSTRAINT assignment_org_vehicle_fk FOREIGN KEY (organization_id, vehicle_id)
 REFERENCES public.vehicles(organization_id, vehicle_id),
 ADD CONSTRAINT assignment_org_driver_fk FOREIGN KEY (organization_id, driver_membership_id)
 REFERENCES public.organization_memberships(organization_id, membership_id);

ALTER TABLE public.maintenance_records
 ADD COLUMN organization_id BIGINT REFERENCES public.organizations(organization_id),
 ADD CONSTRAINT maintenance_org_vehicle_fk FOREIGN KEY (organization_id, vehicle_id)
 REFERENCES public.vehicles(organization_id, vehicle_id);

ALTER TABLE public.fuel_budget_proposals
 ADD COLUMN organization_id BIGINT REFERENCES public.organizations(organization_id),
 ADD COLUMN creator_membership_id BIGINT,
 ADD CONSTRAINT fuel_proposals_org_id_unique UNIQUE (organization_id, proposal_id),
 ADD CONSTRAINT fuel_proposals_membership_requires_org CHECK (creator_membership_id IS NULL OR organization_id IS NOT NULL),
 ADD CONSTRAINT fuel_proposals_org_creator_fk FOREIGN KEY (organization_id, creator_membership_id)
 REFERENCES public.organization_memberships(organization_id, membership_id);

ALTER TABLE public.fuel_budget_items
 ADD COLUMN organization_id BIGINT REFERENCES public.organizations(organization_id),
 ADD CONSTRAINT fuel_items_org_proposal_fk FOREIGN KEY (organization_id, proposal_id)
 REFERENCES public.fuel_budget_proposals(organization_id, proposal_id),
 ADD CONSTRAINT fuel_items_org_vehicle_fk FOREIGN KEY (organization_id, vehicle_id)
 REFERENCES public.vehicles(organization_id, vehicle_id);

ALTER TABLE public.organization_memberships
 ADD CONSTRAINT membership_org_id_user_unique UNIQUE (organization_id, membership_id, user_id);

ALTER TABLE public.user_sessions
 ADD COLUMN organization_id BIGINT REFERENCES public.organizations(organization_id),
 ADD COLUMN membership_id BIGINT,
 ADD CONSTRAINT session_context_pair CHECK ((organization_id IS NULL) = (membership_id IS NULL)),
 ADD CONSTRAINT session_membership_identity_fk FOREIGN KEY (organization_id, membership_id, user_id)
 REFERENCES public.organization_memberships(organization_id, membership_id, user_id);

CREATE INDEX assignment_org_vehicle_idx ON public.vehicle_assignment_history(organization_id, vehicle_id);
CREATE INDEX maintenance_org_vehicle_idx ON public.maintenance_records(organization_id, vehicle_id);
CREATE INDEX fuel_items_org_proposal_idx ON public.fuel_budget_items(organization_id, proposal_id);
CREATE INDEX fuel_items_org_vehicle_idx ON public.fuel_budget_items(organization_id, vehicle_id);
CREATE INDEX sessions_org_membership_idx ON public.user_sessions(organization_id, membership_id);
