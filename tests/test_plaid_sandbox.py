"""PFA1-52 coverage for Sandbox configuration and synthetic fixtures."""

import os
import unittest
from decimal import Decimal
from unittest.mock import Mock, patch

from plaid.exceptions import ApiException  # type: ignore[import-untyped]

from paisa360_api.config import Settings
from paisa360_api.modules.plaid_sandbox import (
    MockPlaidAdapter,
    SandboxFixtureError,
    SandboxPlaidAdapter,
)
from paisa360_api.persistence.plaid_initial_sync import PlaidAccounts
from paisa360_api.persistence.plaid_transaction_sync import (
    PaginationMutation,
    PlaidTransactions,
    SyncPage,
    fetch_pages,
)

CREDENTIALS = {"PLAID_CLIENT_ID": "syntheticClient", "PLAID_SECRET": "syntheticSecret"}


class PlaidSandboxTest(unittest.TestCase):
    def test_transaction_pagination_mutation_retries_are_bounded(self) -> None:
        pages = Mock(side_effect=PaginationMutation)
        with self.assertRaisesRegex(ValueError, "changed repeatedly"):
            fetch_pages(pages, "access-sandbox-synthetic", "original")
        self.assertEqual(pages.call_count, 3)
        self.assertTrue(all(call.args[1] == "original" for call in pages.call_args_list))

    def test_transaction_provider_maps_only_the_pagination_mutation_error(self) -> None:
        with (
            patch.dict(os.environ, CREDENTIALS, clear=True),
            patch("paisa360_api.persistence.plaid_transaction_sync.plaid_api.PlaidApi") as api,
        ):
            call = api.return_value.transactions_sync
            provider = PlaidTransactions(Settings.from_env())
            call.side_effect = ApiException(status=400)
            call.side_effect.body = '{"error_code":"TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION"}'
            with self.assertRaises(PaginationMutation):
                provider.page("access-sandbox-synthetic", "original")
            call.side_effect = None
            call.return_value = {
                "added": [],
                "modified": [],
                "removed": [],
                "next_cursor": "new",
                "has_more": False,
            }
            self.assertEqual(
                provider.page("access-sandbox-synthetic", "original"),
                SyncPage((), (), (), "new", False),
            )
            self.assertEqual(call.call_args.args[0]["cursor"], "original")

    def test_accounts_adapter_preserves_zero_and_skips_unsupported_currencies(self) -> None:
        with (
            patch.dict(os.environ, CREDENTIALS, clear=True),
            patch("paisa360_api.persistence.plaid_initial_sync.plaid_api.PlaidApi") as api,
        ):
            call = api.return_value.accounts_get
            call.return_value = {
                "accounts": [
                    {
                        "account_id": account_id,
                        "name": "Synthetic checking",
                        "type": "depository" if account_id == "zero" else "credit",
                        "balances": Mock(
                            to_dict=Mock(
                                return_value={"iso_currency_code": currency, "current": current}
                            )
                        ),
                    }
                    for account_id, currency, current in (
                        ("zero", "USD", 0.0),
                        ("missing", "USD", None),
                        ("unsupported", "EUR", 100),
                    )
                ]
            }
            accounts = PlaidAccounts(Settings.from_env()).fetch("access-sandbox-synthetic")
            self.assertEqual(
                [(account.external_id, account.current, account.kind) for account in accounts],
                [("zero", Decimal(0), "asset"), ("missing", None, "liability")],
            )
            self.assertEqual(call.call_args.args[0]["access_token"], "access-sandbox-synthetic")

    def test_mock_fixture_needs_no_credentials(self) -> None:
        with patch.dict(os.environ, {}, clear=True):
            with self.assertRaisesRegex(ValueError, "Set PLAID_CLIENT_ID and PLAID_SECRET"):
                SandboxPlaidAdapter(Settings.from_env())
            self.assertEqual(
                MockPlaidAdapter().create_public_token(), "public-mock-first-platypus-bank"
            )

    def test_credentials_are_validated_and_omitted_from_repr(self) -> None:
        for values in (
            {"PLAID_CLIENT_ID": "syntheticClient"},
            {"PLAID_SECRET": "syntheticSecret"},
            {**CREDENTIALS, "PLAID_SECRET": "invalid secret"},
        ):
            with (
                self.subTest(keys=tuple(values)),
                patch.dict(os.environ, values, clear=True),
                self.assertRaisesRegex(ValueError, "PLAID_CLIENT_ID and PLAID_SECRET"),
            ):
                Settings.from_env()

        with patch.dict(os.environ, CREDENTIALS, clear=True):
            settings = Settings.from_env()
            for credential in CREDENTIALS.values():
                self.assertNotIn(credential, repr(settings))

    def test_fixture_rejects_production_even_in_e3(self) -> None:
        with (
            patch.dict(
                os.environ,
                {
                    **CREDENTIALS,
                    "APP_ENV": "e3",
                    "PLAID_ENV": "production",
                    "ENABLE_PLAID_LIVE": "true",
                },
                clear=True,
            ),
            self.assertRaisesRegex(ValueError, "require Sandbox"),
        ):
            SandboxPlaidAdapter(Settings.from_env())

    def test_sandbox_adapter_uses_synthetic_institution_and_transactions(self) -> None:
        with (
            patch.dict(os.environ, CREDENTIALS, clear=True),
            patch("paisa360_api.modules.plaid_sandbox.plaid_api.PlaidApi") as api,
        ):
            call = api.return_value.sandbox_public_token_create
            call.return_value = {"public_token": "public-sandbox-synthetic"}
            self.assertEqual(
                SandboxPlaidAdapter(Settings.from_env()).create_public_token(),
                "public-sandbox-synthetic",
            )
            request = call.call_args.args[0].to_dict()
            self.assertEqual(request["institution_id"], "ins_109508")
            self.assertEqual(request["initial_products"], ["transactions"])

    def test_provider_error_omits_provider_details(self) -> None:
        with (
            patch.dict(os.environ, CREDENTIALS, clear=True),
            patch("paisa360_api.modules.plaid_sandbox.plaid_api.PlaidApi") as api,
        ):
            api.return_value.sandbox_public_token_create.side_effect = ApiException(
                status=400, reason="synthetic-sensitive-value"
            )
            with self.assertRaises(SandboxFixtureError) as error:
                SandboxPlaidAdapter(Settings.from_env()).create_public_token()
            self.assertNotIn("synthetic-sensitive-value", str(error.exception))

    @unittest.skipUnless(os.getenv("RUN_PLAID_SANDBOX_TEST") == "true", "Sandbox smoke is opt-in")
    def test_sandbox_fixture_with_provider(self) -> None:
        token = SandboxPlaidAdapter(Settings.from_env()).create_public_token()
        self.assertTrue(token.startswith("public-sandbox-"), "Expected a Sandbox public token.")
