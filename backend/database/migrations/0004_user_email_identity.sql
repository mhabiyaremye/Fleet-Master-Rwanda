-- Enforce normalized email uniqueness across user accounts.
-- Preserve existing stored email addresses.

CREATE UNIQUE INDEX users_normalized_email_key
ON public.users (LOWER(BTRIM(email)));
