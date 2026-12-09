-- CI-only fixture. Execute as bootstrap role inside dedicated disposable service.
\set ON_ERROR_STOP on
CREATE ROLE fmr_dbt_a LOGIN PASSWORD 'ci_only_dbt_a_password'
  NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT 3;
CREATE ROLE fmr_dbt_b LOGIN PASSWORD 'ci_only_dbt_b_password'
  NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT 3;
CREATE ROLE fmr_dbt_lock_a NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE ROLE fmr_dbt_lock_b NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE DATABASE fmr_dbt_a_test;
CREATE DATABASE fmr_dbt_b_test;
REVOKE ALL ON DATABASE postgres, template1, fmr_dbt_a_test, fmr_dbt_b_test FROM PUBLIC;
GRANT CONNECT ON DATABASE fmr_dbt_a_test TO fmr_dbt_a;
GRANT CONNECT ON DATABASE fmr_dbt_b_test TO fmr_dbt_b;
\connect fmr_dbt_a_test
\set tenant_id 1
\set locator 'locator-a'
\set endpoint 'endpoint-a'
\set runtime fmr_dbt_a
\set lock_owner fmr_dbt_lock_a
\ir dbt-03a-tenant-schema.sql
\connect fmr_dbt_b_test
\set tenant_id 2
\set locator 'locator-b'
\set endpoint 'endpoint-b'
\set runtime fmr_dbt_b
\set lock_owner fmr_dbt_lock_b
\ir dbt-03a-tenant-schema.sql
