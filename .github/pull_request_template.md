## Description

<!--- Describe the behavior or documentation that changed. -->

## Motivation and context

<!--- Link the Jira issue and explain why the change is needed. -->

## How has this been tested?

<!--- List test IDs, the synthetic fixtures used, and the CI run or local results. -->

## Type of changes

Select all that apply.

- [ ] Bug fix
- [ ] New feature
- [ ] Breaking change
- [ ] Refactor or maintenance
- [ ] Documentation

## Checklist

Mark each applicable check and explain any items that do not apply.

- [ ] Use decimal arithmetic for money. Preserve original currency and FX rate provenance where relevant.
- [ ] Journal debits and credits balance. Transfers and credit card settlements leave expense totals unchanged. Corrections preserve the audit trail.
- [ ] Imports and sync are safe to retry. Commit the sync cursor with the corresponding data changes.
- [ ] Enforce owner scope on the server. Verify cross-owner reads and writes are denied.
- [ ] Keep secrets, provider tokens, and real financial data out of source, logs, fixtures, and review evidence.
- [ ] Validate API contract changes, regenerate client types, and review compatibility.
- [ ] Record any environment promotion and obtain owner approval before E3 deployment.
