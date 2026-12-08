"""Synthetic Plaid fixtures for local development and integration tests."""

import plaid  # type: ignore[import-untyped]
from plaid.api import plaid_api  # type: ignore[import-untyped]
from plaid.model.products import Products  # type: ignore[import-untyped]
from plaid.model.sandbox_public_token_create_request import (  # type: ignore[import-untyped]
    SandboxPublicTokenCreateRequest,
)
from urllib3.exceptions import HTTPError

from paisa360_api.config import Settings

FIRST_PLATYPUS_BANK = "ins_109508"


class SandboxFixtureError(RuntimeError):
    pass


def sandbox_client(settings: Settings) -> plaid.ApiClient:
    if settings.plaid_env != "sandbox" or settings.enable_plaid_live:
        raise ValueError("Plaid Sandbox operations require Sandbox.")
    if not settings.plaid_client_id or not settings.plaid_secret:
        raise ValueError("Set PLAID_CLIENT_ID and PLAID_SECRET for Sandbox.")
    config = plaid.Configuration(
        host=plaid.Environment.Sandbox,
        api_key={"clientId": settings.plaid_client_id, "secret": settings.plaid_secret},
    )
    return plaid.ApiClient(config)


class SandboxPlaidAdapter:
    def __init__(self, settings: Settings) -> None:
        self._client = plaid_api.PlaidApi(sandbox_client(settings))

    def create_public_token(self) -> str:
        request = SandboxPublicTokenCreateRequest(
            institution_id=FIRST_PLATYPUS_BANK,
            initial_products=[Products("transactions")],
        )
        try:
            return str(
                self._client.sandbox_public_token_create(request, _request_timeout=(3, 10))[
                    "public_token"
                ]
            )
        except plaid.ApiException, HTTPError:
            raise SandboxFixtureError("Plaid Sandbox could not create a fixture.") from None


class MockPlaidAdapter:
    def create_public_token(self) -> str:
        return "public-mock-first-platypus-bank"
