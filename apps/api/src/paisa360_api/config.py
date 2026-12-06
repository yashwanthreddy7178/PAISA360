from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from urllib.parse import urlsplit

PLAID_ADVANCED_FLAGS = ("ENABLE_PLAID_LIABILITIES", "ENABLE_PLAID_INVESTMENTS")


def plaid_url(name: str, *, sandbox_localhost: bool = False) -> str | None:
    value = os.getenv(name)
    if not value:
        return None
    try:
        url = urlsplit(value)
        valid_port = url.port != 0
        valid_scheme = url.scheme == "https" or (
            sandbox_localhost and url.scheme == "http" and url.hostname == "localhost"
        )
        if (
            valid_port
            and valid_scheme
            and url.hostname
            and url.username is None
            and not re.search(r"[\s\x00-\x1f\x7f\\*?#]", value)
        ):
            return value
    except ValueError:
        pass
    raise ValueError(f"{name} must be a valid callback URL.")


@dataclass(frozen=True)
class Settings:
    app_env: str
    plaid_env: str
    enable_plaid_live: bool
    metrics_token: str | None = field(default=None, repr=False)
    plaid_client_id: str | None = field(default=None, repr=False)
    plaid_secret: str | None = field(default=None, repr=False)
    plaid_redirect_uri: str | None = None
    plaid_webhook_url: str | None = None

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
        for name in PLAID_ADVANCED_FLAGS:
            value = os.getenv(name, "false")
            if value not in {"true", "false"}:
                raise ValueError(f"{name} must be true or false.")
            if value == "true":
                raise ValueError(f"{name} requires an approved and implemented Plaid product.")
        metrics_token = os.getenv("METRICS_TOKEN")
        if metrics_token is not None and not re.fullmatch(r"[A-Za-z0-9_-]{32,128}", metrics_token):
            raise ValueError("METRICS_TOKEN must be 32 to 128 URL-safe characters.")
        client_id = os.getenv("PLAID_CLIENT_ID") or None
        secret = os.getenv("PLAID_SECRET") or None
        if (client_id is None) != (secret is None):
            raise ValueError("Set PLAID_CLIENT_ID and PLAID_SECRET together.")
        if any(value and not re.fullmatch(r"[A-Za-z0-9]+", value) for value in (client_id, secret)):
            raise ValueError("PLAID_CLIENT_ID and PLAID_SECRET must be alphanumeric.")
        return cls(
            app_env,
            plaid_env,
            live_enabled,
            metrics_token,
            client_id,
            secret,
            plaid_url("PLAID_REDIRECT_URI", sandbox_localhost=not production_provider),
            plaid_url("PLAID_WEBHOOK_URL"),
        )
