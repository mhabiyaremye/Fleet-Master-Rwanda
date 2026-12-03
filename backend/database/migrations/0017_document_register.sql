-- Separate owner registries. Metadata only; no unscanned document bytes or public links.
CREATE TABLE public.fleet_documents (
 document_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 organization_id BIGINT NOT NULL,
 vehicle_id INTEGER,
 driver_membership_id BIGINT,
 document_type TEXT NOT NULL,
 document_reference TEXT NOT NULL CHECK(char_length(btrim(document_reference)) BETWEEN 1 AND 200),
 issued_date DATE,
 expiry_date DATE,
 submitted_by_membership_id BIGINT NOT NULL,
 submitted_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 status TEXT NOT NULL DEFAULT 'submitted' CHECK(status IN ('submitted','accepted','rejected')),
 reviewed_by_membership_id BIGINT,
 reviewed_at TIMESTAMPTZ,
 review_note TEXT,
 FOREIGN KEY(organization_id,vehicle_id) REFERENCES public.vehicles(organization_id,vehicle_id),
 FOREIGN KEY(organization_id,driver_membership_id) REFERENCES public.organization_memberships(organization_id,membership_id),
 FOREIGN KEY(organization_id,submitted_by_membership_id) REFERENCES public.organization_memberships(organization_id,membership_id),
 FOREIGN KEY(organization_id,reviewed_by_membership_id) REFERENCES public.organization_memberships(organization_id,membership_id),
 CHECK((vehicle_id IS NOT NULL AND driver_membership_id IS NULL AND document_type IN ('Vehicle registration (carte jaune)','Motor insurance','Technical inspection (Contrôle Technique)','Emissions inspection','Ownership or lease record','Other vehicle document')) OR
 (vehicle_id IS NULL AND driver_membership_id IS NOT NULL AND document_type IN ('Driving licence','National identity document (if required)','Professional driving certificate','Other required driver document'))),
 CHECK(expiry_date IS NULL OR issued_date IS NULL OR expiry_date>=issued_date),
 CHECK((status='submitted' AND reviewed_by_membership_id IS NULL AND reviewed_at IS NULL AND review_note IS NULL) OR
 (status IN ('accepted','rejected') AND reviewed_by_membership_id IS NOT NULL AND reviewed_at IS NOT NULL AND review_note IS NOT NULL AND char_length(btrim(review_note)) BETWEEN 1 AND 2000)),
 CHECK(reviewed_by_membership_id IS NULL OR reviewed_by_membership_id<>submitted_by_membership_id)
);
CREATE INDEX fleet_documents_vehicle_idx ON public.fleet_documents(organization_id,vehicle_id,document_id) WHERE vehicle_id IS NOT NULL;
CREATE INDEX fleet_documents_driver_idx ON public.fleet_documents(organization_id,driver_membership_id,document_id) WHERE driver_membership_id IS NOT NULL;
CREATE INDEX fleet_documents_expiry_idx ON public.fleet_documents(organization_id,expiry_date) WHERE status='accepted';
