-- CI-only scratch schema. Never use as an application migration.
BEGIN;
CREATE SCHEMA product03b;
REVOKE ALL ON SCHEMA product03b FROM PUBLIC;
CREATE TABLE product03b.organizations (
 organization_id bigint PRIMARY KEY CHECK (organization_id>0),
 status text NOT NULL CHECK(status IN ('pending','active','suspended','closed')),
 lock_marker boolean NOT NULL DEFAULT false
);
CREATE TABLE product03b.users (
 user_id integer PRIMARY KEY CHECK(user_id>0),
 status text NOT NULL CHECK(status IN ('pending','approved','rejected','deactivated')),
 lock_marker boolean NOT NULL DEFAULT false
);
CREATE TABLE product03b.memberships (
 organization_id bigint NOT NULL REFERENCES product03b.organizations,
 membership_id bigint NOT NULL CHECK(membership_id>0),
 user_id integer NOT NULL REFERENCES product03b.users,
 employee_id text CHECK(employee_id IS NULL OR (employee_id=btrim(employee_id) AND char_length(employee_id) BETWEEN 1 AND 128)),
 role text CHECK(role IN ('admin','Fleet Manager','Finance Manager','Driver')),
 status text NOT NULL CHECK(status IN ('pending','approved','rejected','deactivated')),
 PRIMARY KEY(organization_id,membership_id), UNIQUE(organization_id,user_id),
 UNIQUE(organization_id,employee_id), UNIQUE(organization_id,membership_id,user_id),
 CHECK(status<>'approved' OR (role IS NOT NULL AND employee_id IS NOT NULL))
);
CREATE TABLE product03b.sessions (
 id uuid PRIMARY KEY, user_id integer NOT NULL,
 organization_id bigint NOT NULL, membership_id bigint NOT NULL,
 credential_kind text NOT NULL CHECK(credential_kind IN ('legacy_jwt','opaque_v1')),
 expires_at timestamptz NOT NULL, last_activity_at timestamptz NOT NULL,
 revoked_at timestamptz, lock_marker boolean NOT NULL DEFAULT false,
 FOREIGN KEY(organization_id,membership_id,user_id) REFERENCES product03b.memberships(organization_id,membership_id,user_id)
);
CREATE TABLE product03b.decisions (
 organization_id bigint NOT NULL, target_membership_id bigint NOT NULL,
 actor_membership_id bigint NOT NULL, action text NOT NULL,
 previous_status text NOT NULL CHECK(previous_status='pending'),
 next_status text NOT NULL, previous_role text, next_role text,
 decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,target_membership_id),
 FOREIGN KEY(organization_id,target_membership_id) REFERENCES product03b.memberships,
 FOREIGN KEY(organization_id,actor_membership_id) REFERENCES product03b.memberships,
 CHECK(actor_membership_id<>target_membership_id),
 CHECK(previous_role IS NULL OR previous_role IN ('Driver','Fleet Manager','Finance Manager')),
 CHECK((action='approve' AND next_status='approved' AND next_role IS NOT NULL AND next_role IN ('Driver','Fleet Manager','Finance Manager'))
 OR (action='reject' AND next_status='rejected' AND next_role IS NOT DISTINCT FROM previous_role))
);
GRANT USAGE ON SCHEMA product03b TO fmr_product03b_fixture;
GRANT SELECT ON product03b.organizations,product03b.users,product03b.memberships,product03b.sessions,product03b.decisions TO fmr_product03b_fixture;
-- Row locks require UPDATE on a column. Markers are scratch-only and never used as authority.
GRANT UPDATE(lock_marker) ON product03b.organizations,product03b.users,product03b.sessions TO fmr_product03b_fixture;
GRANT UPDATE(status,role) ON product03b.memberships TO fmr_product03b_fixture;
GRANT INSERT(organization_id,target_membership_id,actor_membership_id,action,previous_status,next_status,previous_role,next_role) ON product03b.decisions TO fmr_product03b_fixture;
COMMIT;
