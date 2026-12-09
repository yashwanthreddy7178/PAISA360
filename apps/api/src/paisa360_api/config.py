from __future__ import annotations

import json
import os
import re
from collections.abc import Iterable
from dataclasses import dataclass, field
from urllib.parse import parse_qs, urlsplit

PLAID_ADVANCED_FLAGS = ("ENABLE_PLAID_LIABILITIES", "ENABLE_PLAID_INVESTMENTS")
HOSTED_ENVIRONMENTS = frozenset({"e2", "e3"})
# What a hosted API can't start without: its database, and the provider that signs the owner in.
HOSTED_API_SETTINGS = (
    "DATABASE_URL",
    "SUPABASE_URL",
    "SUPABASE_PUBLISHABLE_KEY",
    "PAISA360_OWNER_ID",
)
# The scheduled Plaid worker signs no one in, so it needs only the database.
HOSTED_WORKER_SETTINGS = ("DATABASE_URL",)
# E3 key IDs start with this, so a key ring copied from E2 is refused (TC-ENV-002).
E3_KEY_PREFIX = "e3-"
# With Plaid, E3 needs every one of these.
PLAID_SETTINGS = (
    "PLAID_CLIENT_ID",
    "PLAID_SECRET",
    "PLAID_TOKEN_ACTIVE_KEY",
    "PLAID_TOKEN_KEYS",
    "PLAID_REDIRECT_URI",
    "PLAID_WEBHOOK_URL",
)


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
        # TC-ENV-001: a live provider is refused below production.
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


def check_hosted_settings(settings: Settings, required: Iterable[str]) -> None:
    """Refuse to start E2 or E3 without the settings it needs (PFA1-91).

    Names every missing setting at once, and never a value. E3 also has to pass
    `check_production_settings`. E0 and E1 start with whatever is set.
    """
    if settings.app_env not in HOSTED_ENVIRONMENTS:
        return
    if missing := [name for name in required if not os.getenv(name)]:
        raise ValueError(f"APP_ENV={settings.app_env} can't start without {', '.join(missing)}.")
    if settings.app_env == "e3":
        check_production_settings(settings)


def check_production_settings(settings: Settings) -> None:
    """The extra rules for E3, which holds the owner's real financial data."""
    # Data reaches the database only over TLS that checks the server's certificate.
    query = parse_qs(urlsplit(os.environ["DATABASE_URL"]).query)
    if query.get("sslmode") != ["verify-full"] or not query.get("sslrootcert"):
        raise ValueError(
            "APP_ENV=e3 needs a DATABASE_URL that verifies TLS: add sslmode=verify-full "
            "and sslrootcert."
        )
    if not any(os.getenv(name) for name in PLAID_SETTINGS):
        return  # E3 without Plaid: manual accounts and statement imports.
    # Real accounts come from Plaid's Production environment, which the owner's Trial plan
    # opens. Sandbox items must never mix with them.
    if settings.plaid_env != "production":
        raise ValueError(
            "APP_ENV=e3 uses Plaid Production: set PLAID_ENV=production and ENABLE_PLAID_LIVE=true."
        )
    if missing := [name for name in PLAID_SETTINGS if not os.getenv(name)]:
        raise ValueError(f"APP_ENV=e3 with Plaid also needs {', '.join(missing)}.")
    try:
        keys = json.loads(os.environ["PLAID_TOKEN_KEYS"])
    except ValueError:
        keys = None
    key_ids = [*keys, os.environ["PLAID_TOKEN_ACTIVE_KEY"]] if isinstance(keys, dict) else []
    if not key_ids or not all(key_id.startswith(E3_KEY_PREFIX) for key_id in key_ids):
        raise ValueError(
            f"In APP_ENV=e3, PLAID_TOKEN_KEYS is a JSON object whose key IDs, and "
            f"PLAID_TOKEN_ACTIVE_KEY, start with {E3_KEY_PREFIX!r}. E3 shares no key with "
            "another environment."
        )
