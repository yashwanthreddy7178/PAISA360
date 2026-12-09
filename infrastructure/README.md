# Infrastructure

Keep local service definitions and environment deployment manifests here. Load credentials from the environment or an approved secrets store.

- `docker/` contains development and hosted API images plus local PostgreSQL initialization and authentication settings.
- `terraform/aws/` defines ECR, Lambda, the Plaid worker schedule, and the AWS deployment and runtime roles used by the hosted environments.
- `certs/` holds the public CA used for hosted PostgreSQL TLS verification.

See the [local development guide](../docs/local-development.md) and [hosted runbook](../docs/hosted-environments.md) for setup and acceptance checks.
