## What and why

<!--- What changed, and why. Link the Jira issue. -->

## Checklist

- [ ] Money uses decimals and keeps its original currency and FX rate.
- [ ] Journals balance. Transfers and card payments don't count as spending, and corrections keep the original entries.
- [ ] The server scopes every read and write to the owner.
- [ ] Imports and syncs are safe to rerun.
- [ ] No secrets, provider tokens or real financial data in code, logs or fixtures.
- [ ] If the API changed, the contract is updated and the client regenerated.
- [ ] The checks in the README pass.
