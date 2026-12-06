-- Synthetic prerequisites for the E0 database only.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
-- Alembic revision 0018_api_role grants paisa360_api the API's table access.
CREATE ROLE paisa360_api NOLOGIN;
CREATE ROLE e0_api LOGIN IN ROLE paisa360_api;
