-- Additive opaque session storage; existing JWT sessions remain legacy.
-- Do not issue opaque sessions until the paired middleware and grants are ready.
ALTER TABLE public.user_sessions
 ADD COLUMN credential_kind TEXT NOT NULL DEFAULT 'legacy_jwt',
 ADD COLUMN token_digest BYTEA,
 ADD COLUMN session_version UUID,
 ADD CONSTRAINT user_sessions_credential_shape CHECK (
   (credential_kind = 'legacy_jwt' AND token_digest IS NULL AND session_version IS NULL)
   OR
   (credential_kind = 'opaque_v1' AND token_digest IS NOT NULL
     AND octet_length(token_digest) = 32 AND session_version IS NOT NULL)
 ),
 ADD CONSTRAINT user_sessions_opaque_lifetime CHECK (
   credential_kind <> 'opaque_v1'
   OR (
     isfinite(created_at) AND isfinite(expires_at) AND isfinite(last_activity_at)
     AND expires_at = created_at + INTERVAL '8 hours'
     AND last_activity_at >= created_at AND last_activity_at < expires_at
   )
 );

CREATE UNIQUE INDEX user_sessions_token_digest_key
 ON public.user_sessions(token_digest) WHERE token_digest IS NOT NULL;
CREATE UNIQUE INDEX user_sessions_session_version_key
 ON public.user_sessions(session_version) WHERE session_version IS NOT NULL;
