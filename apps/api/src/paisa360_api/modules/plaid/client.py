"""The Plaid API client for this environment (PFA1-135).

E0, E1 and E2 talk to Plaid's Sandbox. E3 talks to Plaid's Production environment, which the
owner's Trial plan opens to real banks. `Settings` already refuses Production anywhere but
E3, and this checks again, so a mistake in one place can't send real credentials elsewhere.
"""

import plaid  # type: ignore[import-untyped]

from paisa360_api.config import Settings


def plaid_client(settings: Settings) -> plaid.ApiClient:
    if not settings.plaid_client_id or not settings.plaid_secret:
        raise ValueError("Set PLAID_CLIENT_ID and PLAID_SECRET.")
    if settings.plaid_env == "production":
        if settings.app_env != "e3" or not settings.enable_plaid_live:
            raise ValueError("Plaid Production requires APP_ENV=e3 and ENABLE_PLAID_LIVE=true.")
        host = plaid.Environment.Production
    elif settings.enable_plaid_live:
        raise ValueError("ENABLE_PLAID_LIVE=true requires PLAID_ENV=production.")
    else:
        host = plaid.Environment.Sandbox
    config = plaid.Configuration(
        host=host,
        api_key={"clientId": settings.plaid_client_id, "secret": settings.plaid_secret},
    )
    return plaid.ApiClient(config)
