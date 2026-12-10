-- Dedicated disposable PostgreSQL service only. Independent data directory,
-- distinct database and synthetic credentials; reuse the monotonic SQL contract.
\set ON_ERROR_STOP on
CREATE ROLE fmr_dbt_registry_reader LOGIN PASSWORD 'ci_only_witness_reader_password'
 NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT 3;
CREATE ROLE fmr_dbt_registry_writer LOGIN PASSWORD 'ci_only_witness_writer_password'
 NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT 3;
CREATE ROLE fmr_dbt_registry_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE DATABASE fmr_dbt_witness_test;
REVOKE ALL ON DATABASE postgres, template1, fmr_dbt_witness_test FROM PUBLIC;
GRANT CONNECT ON DATABASE fmr_dbt_witness_test TO fmr_dbt_registry_reader, fmr_dbt_registry_writer;
\connect fmr_dbt_witness_test
\ir dbt-g2-03c-registry.sql
