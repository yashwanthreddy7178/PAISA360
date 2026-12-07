# Hosted environments (E2 and E3)

Paisa360 has a single owner, so hosting is sized for one user. The browser only talks to Vercel. The Next.js server calls FastAPI, which runs on AWS Lambda and is reached through a Lambda function URL. There is no load balancer and no always-on server.

| Layer | Service | Notes |
| --- | --- | --- |
| Web | Vercel, project root `apps/web` | `PAISA360_API_ORIGIN` and `PAISA360_WEB_ORIGIN` are set per environment |
| API | AWS Lambda in `us-west-2` | Runs the `web` target of [api.Dockerfile](../infrastructure/docker/api.Dockerfile) through the Lambda Web Adapter, behind a public HTTPS function URL |
| Plaid worker | AWS Lambda and EventBridge Scheduler | Runs the same image with `python -m paisa360_api.worker` every minute. It imports linked accounts and syncs transactions. It has no URL |
| Images | Amazon ECR `paisa360-api` | Immutable tags (one per commit) and a scan on every push |
| Database and Auth | Supabase, one project per environment | Connected through the session pooler with `verify-full` TLS |
| Infrastructure | Terraform in [infrastructure/terraform/aws](../infrastructure/terraform/aws) | Covers ECR, GitHub OIDC, deploy and execution roles, Lambda, logs and a budget alert |

E2 uses synthetic data and Plaid Sandbox only. The API refuses live Plaid settings outside E3.

## How a release reaches E2

1. A pull request into `release/**` runs the E1, database, contract, image and secret-scan checks.
2. After the merge, **Deploy E2 (PFA1-90)** runs [deploy_api_lambda.py](../scripts/deploy_api_lambda.py). The script:
   1. Builds the `web` target once and pushes it to ECR, tagged with the commit. A rerun reuses the image already pushed for that commit.
   2. Scans that digest with Trivy, and stops on any secret or a critical vulnerability that has a fix. Nothing has changed at this point. The SBOM and the scan report are kept with the log.
   3. Applies Alembic migrations from that same image. This runs on the Actions runner with `MIGRATION_DATABASE_URL`, so Lambda never receives the migration credential.
   4. Updates the function's environment from the GitHub environment `e2`, then points the function at the image digest.
   5. Smoke-tests the function URL. It expects readiness 200, an unknown session 401 and sign-out 204.
   6. Points the Plaid worker at the same digest, gives it only the database and Plaid settings, and runs it once. The run must succeed and report how many jobs it processed.
   7. Records the commit, image digest, scan result and migration revision in the job summary, and keeps the log, SBOM and scan report as artifacts.
3. E3 will reuse that digest without rebuilding (`--image-digest`) after an explicit approval. The promotion scans the digest again, because vulnerabilities are published after an image is built.

Pushes deploy automatically only when the repository variable `E2_DEPLOY_ENABLED` is `true`. You can run the workflow manually at any time.

## One-time setup

### 1. AWS account

1. Open **Billing and Cost Management > Credits** and note the expiry date and the eligible services. Unused credits are forfeited at expiry, and your card is charged after they run out.
2. Turn on MFA for the root user and do not create root access keys. For Terraform, use IAM Identity Center (`aws configure sso`) or an IAM admin user with MFA.
3. Install Terraform 1.10 or later and AWS CLI v2.

### 2. Supabase staging project

1. Create or choose the E2 project in `us-west-2`. Create the owner in **Authentication** and note the user ID for `PAISA360_OWNER_ID`.
2. In the SQL editor, create the runtime role with a long random password:

   ```sql
   CREATE ROLE paisa360_runtime LOGIN PASSWORD 'replace-with-a-long-random-password';
   ```

3. Under **Connect**, copy the pooler host. Build two connection strings. Migrations use the session pooler on port 5432. The API uses the transaction pooler on port 6543. Percent-encode special characters in passwords.

   ```text
   MIGRATION_DATABASE_URL=postgresql://postgres.<project-ref>:<password>@<pooler-host>:5432/postgres?sslmode=verify-full&sslrootcert=/app/certs/supabase-root-2021-ca.crt
   DATABASE_URL=postgresql://paisa360_runtime.<project-ref>:<password>@<pooler-host>:6543/postgres?sslmode=verify-full&sslrootcert=/app/certs/supabase-root-2021-ca.crt
   ```

   Each Lambda instance keeps its connections while idle. On small compute sizes, the session pooler admits only 15 clients, so a burst of instances fills it and requests fail. The transaction pooler shares server connections between clients. The API keeps no session state and doesn't prepare statements, so it works through the transaction pooler.

   The image includes Supabase's public root CA at that path. The deploy script rejects URLs that don't verify TLS, that share one role, or that send the API through the session pooler.

### 3. Terraform

```powershell
cd infrastructure/terraform/aws
Copy-Item terraform.tfvars.example terraform.tfvars   # set the repository, its two GitHub IDs and budget_email
terraform init
terraform apply
```

GitHub's OIDC subject for repositories created after mid-2026 includes immutable IDs, for example `repo:owner@123/name@456:environment:e2`. The deploy roles trust that exact subject, so a deleted and recreated repository with the same name cannot deploy. Set `github_owner_id` and `github_repository_id` from `gh api repos/OWNER/REPO --jq '.owner.id, .id'`. If a deploy fails with `Not authorized to perform sts:AssumeRoleWithWebIdentity`, the CloudTrail event for that attempt shows the subject GitHub sent.

The first apply creates the following. The Lambda functions are created after the first image exists (step 5).

- the ECR repository
- the GitHub OIDC provider
- the E2 deploy role, assumable only by jobs in the `e2` GitHub environment of this repository
- the E2 execution role and the API and worker log groups
- the E2 scheduler role, which can only invoke the worker
- a $10 budget that measures spend before credits

If the account already has a GitHub OIDC provider, import it first:

```powershell
terraform import aws_iam_openid_connect_provider.github <provider ARN>
```

Terraform state stays in this folder and Git ignores it. Back it up.

### 4. GitHub environment `e2`

Under **Settings > Environments**, create `e2` and limit deployment branches to `release/*`. Then add these values:

| Type | Name | Value |
| --- | --- | --- |
| Variable | `AWS_DEPLOY_ROLE_ARN` | `deploy_role_arns["e2"]` from `terraform output` |
| Variable | `SUPABASE_URL` | Staging project URL |
| Variable | `SUPABASE_PUBLISHABLE_KEY` | Staging `sb_publishable_` key |
| Secret | `DATABASE_URL` | Runtime connection string |
| Secret | `MIGRATION_DATABASE_URL` | Migration connection string |
| Secret | `PAISA360_OWNER_ID` | Owner user ID |

Optional values, when the matching feature is enabled:

- Secrets: `METRICS_TOKEN`, `PLAID_CLIENT_ID`, `PLAID_SECRET`, `PLAID_TOKEN_ACTIVE_KEY`, `PLAID_TOKEN_KEYS`
- Variables: `PLAID_REDIRECT_URI`, `PLAID_WEBHOOK_URL`

#### Plaid Sandbox

E2 links Plaid Sandbox items only. Set all of these, or none:

| Type | Name | Value |
| --- | --- | --- |
| Secret | `PLAID_CLIENT_ID` | Client ID from the [Plaid Dashboard](https://dashboard.plaid.com/developers/keys) |
| Secret | `PLAID_SECRET` | The Sandbox secret |
| Secret | `PLAID_TOKEN_ACTIVE_KEY` | The key ID used to encrypt new Plaid credentials, such as `e2-1` |
| Secret | `PLAID_TOKEN_KEYS` | A JSON object that maps each key ID to a base64-encoded 32-byte key, such as `{"e2-1": "<44-character key>"}` |
| Variable | `PLAID_REDIRECT_URI` | `https://<web origin>/accounts/connect`. Add the same URI under **Allowed redirect URIs** in the Plaid Dashboard |
| Variable | `PLAID_WEBHOOK_URL` | The function URL followed by `/api/v1/plaid/webhook` |

`PLAID_TOKEN_KEYS` is a JSON object, not a bare key. Generate one with:

```powershell
python -c "import base64, json, os; print(json.dumps({'e2-1': base64.b64encode(os.urandom(32)).decode()}))"
```

To rotate the key, add a new key ID to the object and make it the active key. Keep the old keys, because they decrypt the credentials already stored. The deploy script rejects a partial Plaid configuration or a malformed key ring before it deploys anything. Without a valid key ring, Link opens but the API can't store the connection.

To test, connect **First Platypus Bank** and sign in with `user_good` and `pass_good`. It doesn't use OAuth, so Link finishes without leaving the page. The page reports that the account import is pending. The worker imports the accounts within about a minute, and then starts the transaction sync.

### 5. First deployment

1. Run **Actions > Deploy E2 (PFA1-90) > Run workflow** on the release branch. It pushes the image and migrates the database. It then stops because the function does not exist yet, and prints the image reference.
2. In the Supabase SQL editor, give the runtime role the API's database access, and register the owner. Use the user ID from step 2.1, the same value as `PAISA360_OWNER_ID`:

   ```sql
   GRANT paisa360_api TO paisa360_runtime;
   INSERT INTO paisa360.users (id) VALUES ('<owner user ID>') ON CONFLICT DO NOTHING;
   ```

   Every financial record belongs to the owner's row in `paisa360.users`. Without it, the owner can sign in, but saving anything fails. For example, saving a Plaid connection returns 503, and the API logs `IntegrityError (SQLSTATE 23503)`.

   The migrations create `paisa360_api`. It can read and write the application tables and the session store, and only append to the audit log. Every table keeps RLS on and stays closed to the Data API roles (`anon`, `authenticated`, `service_role`). New tables get the same grant and policy in their migration, and the database checks fail if one is missing.

3. Add `api_image_uri = { e2 = "<image reference>" }` to `terraform.tfvars` and run `terraform apply`. It creates the API function and its URL, and the Plaid worker and its schedule. Note `function_urls["e2"]`.
4. Run **Deploy E2** again. It finishes after the API smoke test and the worker run pass.
5. Set the repository variable `E2_DEPLOY_ENABLED` to `true` so merges into `release/**` deploy automatically.

### Add the Plaid worker to an existing environment

An environment created before the worker existed needs these steps once:

1. Deploy a commit that includes `paisa360_api.worker`. The deploy says the worker doesn't exist yet and finishes.
2. Set `api_image_uri` in `terraform.tfvars` to that deploy's image reference. Terraform creates the worker from this image, and the image must contain the worker module. Terraform doesn't change the image of a function that already exists.
3. Run `terraform plan`, check that it only adds the worker, its log group, schedule, scheduler role and permissions, and updates the deploy and execution role policies. Then run `terraform apply`.
4. Run **Deploy E2** right away. Until it sets the worker's environment, scheduled runs fail with a configuration error.

The worker processes up to 20 due jobs per run. Concurrent runs skip jobs that another run has locked. A failed job is retried on a later run, up to four attempts. The worker logs each failure with the job ID and the error type, without the error message, because messages can include provider responses. To see recent runs, open the `/aws/lambda/paisa360-e2-worker` log group.

### 6. Vercel

Set the project root to `apps/web`. Vercel takes the Node.js major version (24) from `engines` in `apps/web/package.json`. Set the install command to `cd ../.. && npm ci --no-audit --no-fund`, the same lockfile install CI runs. Vercel's default runs `npm install` inside `apps/web`, which installs only that workspace and leaves `@paisa360/api-client` from `packages/` unlinked. For the staging deployment:

- set the production branch to the release branch, so the staging domain serves the code that E2's API runs
- set the function region to Portland (`pdx1`), next to Lambda and Supabase in `us-west-2`, because the Next.js server calls the API on every request
- set `PAISA360_API_ORIGIN` to the function URL without the trailing slash
- set `PAISA360_WEB_ORIGIN` to the exact staging web origin
- leave `NEXT_PUBLIC_API_ORIGIN` unset, because the browser never calls the API directly

## Rollback

Redeploy an earlier digest from the job summary. Use the same environment variables as the workflow:

```powershell
python scripts/deploy_api_lambda.py --environment e2 --image-digest sha256:<digest>
```

The script scans the digest first, so Trivy must be on `PATH`. Install the version pinned in [setup-trivy](../.github/actions/setup-trivy/action.yml) from Trivy's GitHub release, and check the download against the release's checksums file. An older digest can fail the scan if a fixable critical vulnerability has been published since it was built. Then fix forward with a new build instead.

Migrations only move forward. If a release included a migration, fix forward instead of returning to code that expects the old schema.

## Cost

For one user, Lambda requests stay within the Lambda free tier, and ECR storage and logs cost cents a month. The worker runs about 43,000 times a month. A run with nothing to do takes well under a second, so it also stays within the free tier. The function has 2048 MB of memory because Lambda allocates CPU in proportion to memory. With a full vCPU, the API starts in about half the time it takes at 1024 MB, so the first request after an idle period is faster. The budget alert reports spend before credits, so a runaway cost shows up even while credits pay for it.

## Security notes

- The function URL is public. FastAPI authenticates every request, and the browser never calls it directly.
- GitHub assumes the deploy role through OIDC. No long-lived AWS keys are stored in GitHub.
- Only the migration step on the runner receives the migration credential. The Lambda environment comes from an allowlist in the deploy script.
- The Lambda execution role can only write the API's and the worker's logs.
- The worker has no function URL. Only its schedule and the deploy role can invoke it, and it receives no Supabase Auth or owner settings.
