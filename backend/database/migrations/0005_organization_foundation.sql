-- Additive organization and membership foundation. No legacy ownership inferred.
CREATE TABLE public.organizations (
    organization_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    display_name TEXT NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 1 AND 200),
    slug TEXT NOT NULL UNIQUE CHECK (char_length(slug) BETWEEN 1 AND 63 AND slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'suspended', 'closed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.organization_memberships (
    membership_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    organization_id BIGINT NOT NULL REFERENCES public.organizations(organization_id),
    user_id INTEGER NOT NULL REFERENCES public.users(id),
    employee_id TEXT CHECK (employee_id IS NULL OR (employee_id = btrim(employee_id) AND char_length(employee_id) BETWEEN 1 AND 128)),
    role TEXT CHECK (role IN ('admin', 'Fleet Manager', 'Finance Manager', 'Driver')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'deactivated')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (organization_id, user_id),
    UNIQUE (organization_id, employee_id),
    UNIQUE (organization_id, membership_id),
    CHECK (status <> 'approved' OR (role IS NOT NULL AND employee_id IS NOT NULL))
);
CREATE INDEX organization_memberships_user_idx ON public.organization_memberships(user_id);
