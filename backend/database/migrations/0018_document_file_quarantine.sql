-- Bounded private database-backed quarantine; no public URLs or filesystem paths.
ALTER TABLE public.fleet_documents ADD CONSTRAINT fleet_documents_org_document_unique UNIQUE(organization_id,document_id);
CREATE TABLE public.fleet_document_files (
 document_id BIGINT PRIMARY KEY,
 organization_id BIGINT NOT NULL,
 content_type TEXT NOT NULL CHECK(content_type IN ('application/pdf','image/jpeg','image/png')),
 content_bytes BYTEA NOT NULL CHECK(octet_length(content_bytes) BETWEEN 1 AND 10485760),
 sha256 TEXT NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
 uploaded_by_membership_id BIGINT NOT NULL,
 uploaded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 scan_status TEXT NOT NULL DEFAULT 'pending' CHECK(scan_status IN ('pending','clean','blocked')),
 scanned_at TIMESTAMPTZ,
 scanner_reference TEXT,
 FOREIGN KEY(organization_id,document_id) REFERENCES public.fleet_documents(organization_id,document_id),
 FOREIGN KEY(organization_id,uploaded_by_membership_id) REFERENCES public.organization_memberships(organization_id,membership_id),
 CHECK((scan_status='pending' AND scanned_at IS NULL AND scanner_reference IS NULL) OR
 (scan_status IN ('clean','blocked') AND scanned_at IS NOT NULL AND scanner_reference IS NOT NULL AND char_length(btrim(scanner_reference)) BETWEEN 1 AND 200))
);
CREATE TABLE public.fleet_document_access_events (
 event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 organization_id BIGINT NOT NULL,
 document_id BIGINT NOT NULL,
 accessed_by_membership_id BIGINT NOT NULL,
 accessed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 action TEXT NOT NULL CHECK(action IN ('download authorized')),
 FOREIGN KEY(organization_id,document_id) REFERENCES public.fleet_documents(organization_id,document_id),
 FOREIGN KEY(organization_id,accessed_by_membership_id) REFERENCES public.organization_memberships(organization_id,membership_id)
);
CREATE INDEX fleet_document_access_idx ON public.fleet_document_access_events(organization_id,document_id,event_id);
