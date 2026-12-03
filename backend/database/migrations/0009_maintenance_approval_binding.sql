-- Bind a maintenance execution record to one approved request.
-- Existing records remain unchanged during the transitional migration.
ALTER TABLE public.maintenance_records
 ADD COLUMN financial_request_id BIGINT,
 ADD COLUMN started_by_membership_id BIGINT,
 ADD CONSTRAINT maintenance_request_once UNIQUE (financial_request_id),
 ADD CONSTRAINT maintenance_request_binding_pair CHECK ((financial_request_id IS NULL) = (started_by_membership_id IS NULL)),
 ADD CONSTRAINT maintenance_request_scope_required CHECK (financial_request_id IS NULL OR organization_id IS NOT NULL),
 ADD CONSTRAINT maintenance_request_scope_fk FOREIGN KEY (organization_id,vehicle_id,financial_request_id)
 REFERENCES public.maintenance_financial_requests(organization_id,vehicle_id,request_id),
 ADD CONSTRAINT maintenance_start_actor_fk FOREIGN KEY (organization_id,started_by_membership_id)
 REFERENCES public.organization_memberships(organization_id,membership_id);
