-- Private one-to-one operational correspondence, no broadcast or attachment support.
CREATE TABLE public.tenant_messages (
 message_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 organization_id BIGINT NOT NULL,
 sender_membership_id BIGINT NOT NULL,
 recipient_membership_id BIGINT NOT NULL,
 client_request_id UUID NOT NULL,
 subject TEXT NOT NULL CHECK(char_length(btrim(subject)) BETWEEN 1 AND 160),
 body TEXT NOT NULL CHECK(char_length(btrim(body)) BETWEEN 1 AND 4000),
 sent_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 read_at TIMESTAMPTZ,
 CHECK(sender_membership_id<>recipient_membership_id),
 CHECK(read_at IS NULL OR read_at>=sent_at),
 UNIQUE(organization_id,sender_membership_id,client_request_id),
 FOREIGN KEY(organization_id,sender_membership_id) REFERENCES public.organization_memberships(organization_id,membership_id),
 FOREIGN KEY(organization_id,recipient_membership_id) REFERENCES public.organization_memberships(organization_id,membership_id)
);
CREATE INDEX tenant_messages_inbox ON public.tenant_messages(organization_id,recipient_membership_id,message_id DESC);
CREATE INDEX tenant_messages_sent ON public.tenant_messages(organization_id,sender_membership_id,message_id DESC);
ALTER TABLE public.tenant_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_boundary ON public.tenant_messages AS RESTRICTIVE FOR ALL TO PUBLIC
 USING(organization_id=NULLIF(current_setting('fmr.organization_id',true),'')::bigint AND NULLIF(current_setting('fmr.membership_id',true),'')::bigint IN(sender_membership_id,recipient_membership_id))
 WITH CHECK(organization_id=NULLIF(current_setting('fmr.organization_id',true),'')::bigint AND NULLIF(current_setting('fmr.membership_id',true),'')::bigint IN(sender_membership_id,recipient_membership_id));
CREATE POLICY message_read ON public.tenant_messages FOR SELECT USING(true);
CREATE POLICY message_send ON public.tenant_messages FOR INSERT WITH CHECK(sender_membership_id=NULLIF(current_setting('fmr.membership_id',true),'')::bigint AND read_at IS NULL);
CREATE POLICY message_acknowledge ON public.tenant_messages FOR UPDATE USING(recipient_membership_id=NULLIF(current_setting('fmr.membership_id',true),'')::bigint) WITH CHECK(recipient_membership_id=NULLIF(current_setting('fmr.membership_id',true),'')::bigint AND read_at IS NOT NULL);
