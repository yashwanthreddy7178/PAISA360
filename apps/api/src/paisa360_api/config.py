from __future__ import annotations

import os
import re
from dataclasses import dataclass, field


@dataclass(frozen=True)
class Settings:
    app_env: str
    plaid_env: str
    enable_plaid_live: bool
    metrics_token: str | None = field(default=None, repr=False)

    @classmethod
    def from_env(cls) -> Settings:
        app_env = os.getenv("APP_ENV", "e0")
        plaid_env = os.getenv("PLAID_ENV", "sandbox")
        enable_plaid_live = os.getenv("ENABLE_PLAID_LIVE", "false")

        if app_env not in {"e0", "e1", "e2", "e3"}:
            raise ValueError("APP_ENV must be e0, e1, e2, or e3.")
        if plaid_env not in {"sandbox", "production"}:
            raise ValueError("PLAID_ENV must be sandbox or production.")
        if enable_plaid_live not in {"true", "false"}:
            raise ValueError("ENABLE_PLAID_LIVE must be true or false.")

        live_enabled = enable_plaid_live == "true"
        production_provider = plaid_env == "production"
        if app_env != "e3" and (production_provider or live_enabled):
            raise ValueError("Live Plaid configuration requires APP_ENV=e3.")
        if production_provider != live_enabled:
            raise ValueError(
                "PLAID_ENV=production and ENABLE_PLAID_LIVE=true must be set together."
            )
        metrics_token = os.getenv("METRICS_TOKEN")
        if metrics_token is not None and not re.fullmatch(r"[A-Za-z0-9_-]{32,128}", metrics_token):
            raise ValueError("METRICS_TOKEN must be 32 to 128 URL-safe characters.")
        return cls(app_env, plaid_env, live_enabled, metrics_token)
