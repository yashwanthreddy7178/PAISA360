# Paisa360 repository instructions

- Do not commit anything to Git on the user's behalf.
- Keep browser code in `apps/web` and financial rules and authorization in `apps/api`.
- In `apps/api`, keep new features as plain modules. Don't add `domain/`, `application/`, `infrastructure/` or `presentation/` layers: they are frozen (see the [API code map](apps/api/README.md#layers)).
- Use synthetic data for local development, tests, and CI. Keep secrets and real financial data out of version control.
- Run the relevant checks in the [README](README.md) before handing off a change.
