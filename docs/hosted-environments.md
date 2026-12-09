# Hosted environments (E2 and E3)

Paisa360 has a single owner, so hosting is sized for one user. The browser reaches Paisa360 through Vercel. The Next.js server calls FastAPI through its AWS Lambda function URL. Plaid Link communicates with Plaid during bank linking. Hosted compute uses Vercel and Lambda on demand.

| Layer | Service | Notes |
| --- | --- | --- |
| Web | Vercel, project root `apps/web` | `PAISA360_API_ORIGIN` and `PAISA360_WEB_ORIGIN` are set per environment |
| API | AWS Lambda in `us-west-2` | Runs the `web` target of [api.Dockerfile](../infrastructure/docker/api.Dockerfile) through the Lambda Web Adapter, behind a public HTTPS function URL |
| Plaid worker | AWS Lambda and EventBridge Scheduler | Runs the same image with `python -m paisa360_api.worker` every minute. It imports linked accounts and syncs transactions. It has no URL |
| Images | Amazon ECR `paisa360-api` | Immutable tags (one per commit) and a scan on every push |
| Database and Auth | Supabase, one project per environment | The API uses the transaction pooler. Migrations use the session pooler. Both verify TLS. |
| Infrastructure | Terraform in [infrastructure/terraform/aws](../infrastructure/terraform/aws) | Covers ECR, GitHub OIDC, deploy and execution roles, Lambda, logs and a budget alert |

E2 uses synthetic data and Plaid Sandbox only. The API refuses live Plaid settings outside E3. E3, production, is defined in [E3 production](#e3-production) but not deployed.

## Release status as of December 9, 2026

| Work | Status and evidence |
| --- | --- |
| E2 staging and API image | Done in Jira. [PFA1-90](https://yashwanth91007178.atlassian.net/browse/PFA1-90) · [PFA1-98](https://yashwanth91007178.atlassian.net/browse/PFA1-98) |
| E3 configuration | Done in Jira. Synthetic tests cover mandatory settings, TLS and the promotion gate. E3 deployment remains an owner-approved step. [PFA1-91](https://yashwanth91007178.atlassian.net/browse/PFA1-91) |
| Browser acceptance | All 12 Playwright tests passed locally against a disposable stack. The hosted login smoke and Plaid Sandbox acceptance for Overview, Accounts and Transactions are still open. [PFA1-105](https://yashwanth91007178.atlassian.net/browse/PFA1-105) · [Overview](https://yashwanth91007178.atlassian.net/browse/PFA1-120) · [Accounts](https://yashwanth91007178.atlassian.net/browse/PFA1-121) · [Transactions](https://yashwanth91007178.atlassian.net/browse/PFA1-122) |
| Production release gates | Environment promotion, backup and restore, and production readiness review remain open. Live Plaid also needs the E2 OAuth return rehearsal and live-bank verification during approved go-live. [Promotion](https://yashwanth91007178.atlassian.net/browse/PFA1-99) · [Restore](https://yashwanth91007178.atlassian.net/browse/PFA1-116) · [Readiness](https://yashwanth91007178.atlassian.net/browse/PFA1-117) · [Plaid](https://yashwanth91007178.atlassian.net/browse/PFA1-135) |

In E2 and E3, the API refuses to start without `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `PAISA360_OWNER_ID`, and the Plaid worker without `DATABASE_URL`. The error names every missing setting, and never a value.

## How a release reaches E2

1. A pull request into `release/**` runs the database, contract, image and secret-scan checks.
2. After the merge, **Deploy E2 (PFA1-90)** runs [deploy_api_lambda.py](../scripts/deploy_api_lambda.py). The script:
   1. Builds the `web` target once and pushes it to ECR, tagged with the commit. A rerun reuses the image already pushed for that commit.
   2. Scans that digest with Trivy, and stops on any secret or a critical vulnerability that has a fix. Nothing has changed at this point. The SBOM and the scan report are kept with the log.
   3. Applies Alembic migrations from that same image. This runs on the Actions runner with `MIGRATION_DATABASE_URL`, so Lambda never receives the migration credential.
   4. Updates the function's environment from the GitHub environment `e2`, then points the function at the image digest.
   5. Smoke-tests the function URL. It expects readiness 200, an unknown session 401 and sign-out 204.
   6. Points the Plaid worker at the same digest, gives it only the database and Plaid settings, and runs it once. The run must succeed and report how many jobs it processed.
   7. Records the commit, image digest, scan result and migration revision in the job summary, and keeps the log, SBOM and scan report as artifacts.
3. E3 reuses that digest without rebuilding (`--image-digest`) when you promote it by hand. See [Promoting a release](#promoting-a-release). The promotion scans the digest again, because vulnerabilities are published after an image is built.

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

To test a bank that signs in on its own site, as Chase and other OAuth banks do in E3, connect **Platypus OAuth Bank** with the same Sandbox credentials. Link opens the bank in a pop-up, or a new tab on a phone. When a browser can't open pop-ups, as in some in-app browsers, the bank sends you back to `/accounts/connect`, and the page resumes Link with the link token it kept in local storage. The token is deleted once Link finishes, and ignored after 30 minutes.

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

## E3 production

E3 holds the owner's real financial data. It's defined here, but nothing creates it or deploys to it until the owner works through the [go-live checklist](#go-live-checklist). Terraform provisions only E2 by default, there is no E3 workflow, and the deploy script refuses E3 unless `E3_DEPLOY_ENABLED` is `true`.

### How E3 differs from E2

| | E2 | E3 |
| --- | --- | --- |
| Data | Synthetic | The owner's real accounts and transactions |
| Plaid | Sandbox | Optional. Plaid's free [Trial plan](#providers-and-costs), through Plaid's Production environment. Without Plaid, E3 has manual accounts and statement imports |
| Image | Built from the release branch | The digest E2 tested, promoted with `--image-digest`. E3's deploy role can pull images but not push them |
| Database TLS | `verify-full`, checked by the deploy script | `verify-full`, checked by the deploy script and again by the API at startup |
| Backups | Restore rehearsals use synthetic data | Scheduled encrypted backups and a restore rehearsal are pending under [PFA1-116](https://yashwanth91007178.atlassian.net/browse/PFA1-116). |
| Deployment | Automatic on merge once `E2_DEPLOY_ENABLED` is `true` | By hand, one digest at a time, after it passes E2 |

### Settings

Store these in a GitHub environment named `e3`. Never copy a value from `e2`: E3 has its own Supabase project, database roles, passwords, owner ID and deploy role.

| Type | Name | Value | Checked by |
| --- | --- | --- | --- |
| Variable | `AWS_DEPLOY_ROLE_ARN` | `deploy_role_arns["e3"]` from `terraform output` | AWS: the role trusts only jobs in the `e3` environment |
| Variable | `SUPABASE_URL` | The production project URL | API: must be HTTPS |
| Variable | `SUPABASE_PUBLISHABLE_KEY` | The production `sb_publishable_` key | API |
| Secret | `DATABASE_URL` | Runtime role, transaction pooler on port 6543, `sslmode=verify-full&sslrootcert=/app/certs/supabase-root-2021-ca.crt` | API and deploy script: refused without `verify-full` and `sslrootcert` |
| Secret | `MIGRATION_DATABASE_URL` | Migration role, session pooler on port 5432, same TLS settings | Deploy script: must use a different role |
| Secret | `PAISA360_OWNER_ID` | The owner's user ID in the production project | API |
| Secret | `METRICS_TOKEN` | Optional | API |

The script sets `APP_ENV=e3` itself.

#### Plaid in E3

E3 runs with or without Plaid. To connect real banks, add all of these, or none:

| Type | Name | Value |
| --- | --- | --- |
| Variable | `PLAID_ENV` | `production` |
| Variable | `ENABLE_PLAID_LIVE` | `true` |
| Secret | `PLAID_CLIENT_ID` | Client ID from the [Plaid Dashboard](https://dashboard.plaid.com/developers/keys) |
| Secret | `PLAID_SECRET` | The **Production** secret, which the Trial plan provides |
| Secret | `PLAID_TOKEN_ACTIVE_KEY` | `e3-1` |
| Secret | `PLAID_TOKEN_KEYS` | A new key ring whose key IDs start with `e3-`, such as `{"e3-1": "<44-character key>"}` |
| Variable | `PLAID_REDIRECT_URI` | `https://<E3 web origin>/accounts/connect`. Add it under **Allowed redirect URIs** in the Plaid Dashboard |
| Variable | `PLAID_WEBHOOK_URL` | E3's function URL followed by `/api/v1/plaid/webhook` |

Generate the key ring with:

```powershell
python -c "import base64, json, os; print(json.dumps({'e3-1': base64.b64encode(os.urandom(32)).decode()}))"
```

Never copy E2's key ring. The API refuses to start, and the deploy script stops before changing anything, if E3 has Sandbox Plaid settings, a partial set, or a key ID that doesn't start with `e3-` (TC-ENV-002). If the key ring is malformed, the API stops at startup in E3, where lower environments only disable Plaid.

E3's connections are stored as Plaid Production connections, so they never mix with Sandbox ones.

#### Protecting the Trial's 10 Items

On the Trial plan, an Item is used when Paisa360 exchanges Link's public token for an access token, and removing it later doesn't give the slot back. Paisa360 avoids using one by mistake:

- **Already-connected banks are caught before the exchange.** When Link connects a bank that already has an active connection, the API answers `409 PLAID_ITEM_EXISTS` without exchanging the token, so no Item is used. The page then offers **Repair** on the existing connection, or **Connect anyway** for a second login at the same bank. Some banks, such as Chase, end the older connection when you sign in again.
- **Repair keeps its Item.** Fixing a broken connection uses Plaid's update mode, which never creates an Item. Use it instead of disconnecting and linking again: a disconnected bank linked again is a new Item.
- **A failed save is retried with the same token.** **Retry saving** reuses Link's public token, and the API recognises a token it has already stored, so a retry never uses a second Item. **Start again** opens Link afresh.
- **History is requested once.** A new connection asks Plaid for two years of transactions, the most Plaid allows. History can't be extended later without linking again.
- **Test in E2.** Sandbox Items are free and unlimited. Try new flows there, including **Platypus OAuth Bank**, before E3.

One case still uses an Item without a connection. If Plaid exchanges the token but the database write fails straight after, the access token is lost. The page says the connection couldn't be saved, and linking again uses another Item. To see how many Items remain, check the Plaid Dashboard.

The owner runs the deploy script by hand. [PFA1-99](https://yashwanth91007178.atlassian.net/browse/PFA1-99) tracks formal promotion. Set `E3_DEPLOY_ENABLED=true` only after working through the [go-live checklist](#go-live-checklist). The script checks that flag before reading the other E3 settings.

### TLS

Every hop is encrypted, and the certificates are checked:

- **Browser to web app:** HTTPS with Vercel's certificate. The session cookie is `__Host-` prefixed and `Secure`.
- **Web app to API:** the Lambda function URL accepts HTTPS only. Set `PAISA360_API_ORIGIN` to its `https://` address.
- **API to Supabase Auth:** `SUPABASE_URL` must be HTTPS outside E0.
- **API to PostgreSQL:** `verify-full` against Supabase's root CA, which the image carries. In E3 the API refuses to start without it.

### Managed secrets

- Secrets live only in the GitHub environment `e3`. The deploy script copies an allowlist of them into the Lambda environment, which AWS encrypts at rest. The migration credential stays on the Actions runner.
- E3 shares nothing with E2 (TC-ENV-002). Terraform gives each environment its own deploy role, trusted only from its own GitHub environment, its own execution role, and its own functions and log groups. Supabase gives E3 its own project.
- To rotate a database password: change it in Supabase, update the GitHub secret, and promote the same digest again.

### Backups

The planned E3 Supabase Free project requires independently managed backups. [PFA1-116](https://yashwanth91007178.atlassian.net/browse/PFA1-116) tracks scheduling encrypted backups, restricting access, and rehearsing a restore into an isolated database with synthetic data. Verify the first backup before adding real data. [Supabase database backups](https://supabase.com/docs/guides/platform/backups)

Before promoting a release that includes a migration, check that a recent backup exists: migrations only move forward.

### Promoting a release

After go-live, each release reaches E3 like this:

1. Merge into the release branch and check that **Deploy E2** passed. Copy the image digest from its job summary.
2. If the release includes a migration, check that a recent [backup](#backups) exists.
3. With the `e3` settings and `E3_DEPLOY_ENABLED=true` in the environment, run `python scripts/deploy_api_lambda.py --environment e3 --image-digest sha256:<digest>`. It scans the digest again, migrates, deploys and smoke-tests.
4. Check that the Vercel production deployment runs the same commit.

A Free project also pauses after 7 days of low activity. While it's paused, the app can't sign in or load data. Restore it from the Supabase dashboard within 90 days; after that, it can't be restored there.

### Go-live checklist

Nothing on this list happens automatically.

1. Check that the plans and limits in [Providers and costs](#providers-and-costs) still fit.
2. Create the production Supabase project on the Free plan in `us-west-2`, with the owner and the runtime role, as in [Supabase staging project](#2-supabase-staging-project). Don't reuse the E2 project.
3. Create the GitHub environment `e3` with the [settings](#settings) above. Limit deployment branches to `release/*`, and add the owner as a required reviewer if the repository's plan allows it.
4. Add `e3` to `environments` in `terraform.tfvars`. Check that `terraform plan` adds only E3's deploy role, execution role and log groups, then apply it.
5. Promote the digest that passed E2, with the `e3` settings in the environment:

   ```powershell
   python scripts/deploy_api_lambda.py --environment e3 --image-digest sha256:<digest>
   ```

   The first run scans the digest, migrates the database, and stops because the function doesn't exist yet. It prints the image reference.
6. In the production project's SQL editor, grant the runtime role and register the owner, as in [First deployment](#5-first-deployment).
7. Add the image reference to `api_image_uri` as `e3`, and apply Terraform. It creates the API function and its URL. E3 gets no Plaid worker until step 11.
8. Promote the same digest again. It finishes after the smoke test.
9. Set up the Vercel production deployment with the E3 origins, as in [Vercel](#6-vercel).
10. Run the backup from PFA1-116 once, and check it, before adding real accounts.
11. Optional, to connect real banks: add the [Plaid settings](#plaid-in-e3), add `e3` to `plaid_environments` in `terraform.tfvars`, and apply Terraform. It creates E3's Plaid worker and its schedule. Promote the same digest again, which updates the worker and runs it once. Then connect one bank from **Accounts > Connect account**.

### Providers and costs

The owner chose free plans on 2026-12-09. Prices and limits were checked that day.

| Provider | Plan | Monthly cost | Limits that matter |
| --- | --- | --- | --- |
| Vercel | Hobby | $0 | Personal, non-commercial use, which a single-owner app is. Pro is $20 a month if that changes |
| Supabase | Free | $0 | Independent backups are planned under PFA1-116. Pauses after 7 days of low activity. Pro, at $25 a month, would add daily backups and never pause |
| AWS: Lambda, ECR, CloudWatch, EventBridge | Pay as you go | Cents. Lambda stays within its free tier for one user | The $10 budget alert reports spend before credits |
| Plaid | Trial | $0 | Real bank data through Plaid's Production environment, including OAuth banks such as Chase. Up to 10 Items in total, one per bank sign-in: removing an Item doesn't free its slot. Includes Transactions. More Items need a paid plan |
| **Total** | | **Cents a month** | |

Because the Trial plan counts every Item ever created, fix a broken connection with **Repair**, which keeps its Item, instead of disconnecting and linking the bank again. Each bank you link uses one Item, so test the flow in E2 with Sandbox, not with real banks in E3.

## Cost

For one user, Lambda requests stay within the Lambda free tier, and ECR storage and logs cost cents a month. The worker runs about 43,000 times a month. A run with nothing to do takes well under a second, so it also stays within the free tier. The function has 2048 MB of memory because Lambda allocates CPU in proportion to memory. With a full vCPU, the API starts in about half the time it takes at 1024 MB, so the first request after an idle period is faster. The budget alert reports spend before credits, so a runaway cost shows up even while credits pay for it.

## Security notes

- The function URL is public. FastAPI authenticates every request, and the browser never calls it directly.
- GitHub assumes the deploy role through OIDC. No long-lived AWS keys are stored in GitHub.
- Only the migration step on the runner receives the migration credential. The Lambda environment comes from an allowlist in the deploy script.
- The Lambda execution role can only write the API's and the worker's logs.
- The worker has no function URL. Only its schedule and the deploy role can invoke it, and it receives no Supabase Auth or owner settings.
