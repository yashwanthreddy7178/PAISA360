"""PFA1-53 coverage for owner-scoped Link token creation."""

import base64
import os
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path
from secrets import token_hex, token_urlsafe
from tempfile import mkstemp
from unittest.mock import AsyncMock, Mock, patch
from uuid import UUID

from fastapi.testclient import TestClient
from plaid.exceptions import ApiException  # type: ignore[import-untyped]
from sqlalchemy.exc import IntegrityError

from paisa360_api.auth import OwnerAuth
from paisa360_api.config import Settings
from paisa360_api.main import create_app
from paisa360_api.modules.plaid.exchange import PlaidItemExists
from paisa360_api.modules.plaid.link import PlaidLink

OWNER = UUID("00000000-0000-4000-8000-000000000001")
URL = "/api/v1/plaid/link-token"
CONFIG = {
    "PLAID_CLIENT_ID": "syntheticClient",
    "PLAID_SECRET": token_hex(24),
    "PLAID_REDIRECT_URI": "http://localhost:3000/accounts/connect",
    "PLAID_WEBHOOK_URL": "https://hooks.example.test/plaid",
}


class PlaidLinkTest(unittest.TestCase):
    def setUp(self) -> None:
        self.link_token = f"link-sandbox-{token_urlsafe(24)}"
        self.access_token = f"access-sandbox-{token_urlsafe(24)}"
        descriptor, store = mkstemp(suffix=".sqlite3")
        os.close(descriptor)
        self.addCleanup(Path(store).unlink)
        auth = OwnerAuth("https://auth.example.test", "synthetic-key", OWNER, store)
        self.enterContext(patch.object(OwnerAuth, "from_env", return_value=auth))
        self.enterContext(patch.dict(os.environ, CONFIG, clear=True))
        api = self.enterContext(patch("paisa360_api.modules.plaid.link.plaid_api.PlaidApi"))
        self.create_token = api.return_value.link_token_create
        self.client = self.enterContext(TestClient(create_app()))
        self.headers = {"Authorization": f"Bearer {auth.issue(None).token}"}

    def test_requires_a_valid_owner_session(self) -> None:
        for headers in ({}, {"Authorization": f"Bearer {'x' * 43}", "X-Owner-ID": str(OWNER)}):
            with self.subTest(headers=headers):
                self.assertEqual(self.client.post(URL, headers=headers).status_code, 401)
        self.create_token.assert_not_called()

    def test_update_mode_uses_existing_access_token_without_products(self) -> None:
        self.create_token.return_value = {
            "link_token": self.link_token,
            "expiration": datetime.now(UTC) + timedelta(minutes=30),
        }
        provider = PlaidLink.from_settings(Settings.from_env())
        assert provider is not None
        result = provider.create_token(OWNER, self.access_token)
        payload = self.create_token.call_args.args[0].to_dict()
        self.assertEqual(result.link_token, self.link_token)
        self.assertEqual(payload["access_token"], self.access_token)
        self.assertNotIn("products", payload)
        # A repair keeps the Item, and its history setting and consents with it.
        self.assertNotIn("transactions", payload)
        self.assertNotIn("additional_consented_products", payload)

    def test_product_capabilities_are_owner_scoped_and_reflect_available_integration(self) -> None:
        url = "/api/v1/plaid/capabilities"
        self.assertEqual(self.client.get(url).status_code, 401)
        response = self.client.get(url, headers=self.headers)
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertEqual(
            response.json(), {"transactions": False, "liabilities": False, "investments": False}
        )

        app = create_app()
        app.state.plaid_exchange = object()
        with TestClient(app) as client:
            response = client.get(url, headers=self.headers)
        self.assertEqual(
            response.json(), {"transactions": True, "liabilities": False, "investments": False}
        )
        self.create_token.assert_not_called()

    def test_advanced_products_fail_closed_in_sandbox_and_production(self) -> None:
        for flag in ("ENABLE_PLAID_LIABILITIES", "ENABLE_PLAID_INVESTMENTS"):
            for provider_env in ("sandbox", "production"):
                env = {
                    "APP_ENV": "e3" if provider_env == "production" else "e0",
                    "PLAID_ENV": provider_env,
                    "ENABLE_PLAID_LIVE": "true" if provider_env == "production" else "false",
                }
                for value in ("true", "invalid-synthetic-value"):
                    with (
                        self.subTest(flag=flag, environment=provider_env, value=value),
                        patch.dict(os.environ, {**env, flag: value}, clear=True),
                        self.assertRaisesRegex(ValueError, flag) as error,
                    ):
                        create_app()
                    self.assertNotIn("invalid-synthetic-value", str(error.exception))
        self.create_token.assert_not_called()

    def test_exchange_requires_session_valid_body_and_storage(self) -> None:
        url = "/api/v1/plaid/exchange-public-token"
        self.assertEqual(self.client.post(url, json={"public_token": "synthetic"}).status_code, 401)
        self.assertEqual(
            self.client.post(url, headers=self.headers, json={"public_token": ""}).status_code, 422
        )
        self.assertEqual(
            self.client.post(
                url, headers=self.headers, json={"public_token": "synthetic"}
            ).status_code,
            503,
        )

    def test_an_invalid_key_ring_is_logged_without_its_values(self) -> None:
        # A bare key in place of the JSON key ring disables exchange. Say why in the logs.
        key = base64.b64encode(os.urandom(32)).decode()
        environment = {
            "DATABASE_URL": "postgresql://synthetic:synthetic@127.0.0.1:1/paisa360",
            "PLAID_TOKEN_ACTIVE_KEY": "e2-1",
            "PLAID_TOKEN_KEYS": key,
        }
        url = "/api/v1/plaid/exchange-public-token"
        with (
            patch.dict(os.environ, environment),
            self.assertLogs("paisa360_api.main", "WARNING") as logs,
            TestClient(create_app()) as client,
        ):
            response = client.post(url, headers=self.headers, json={"public_token": "synthetic"})
        self.assertEqual(response.status_code, 503)
        self.assertIn("PLAID_TOKEN_KEYS", logs.output[0])
        self.assertNotIn(key, "\n".join(logs.output))

    def test_a_failed_database_write_is_logged_by_type_without_its_message(self) -> None:
        class ForeignKeyViolation(Exception):
            sqlstate = "23503"

        error = IntegrityError(
            "INSERT", {}, ForeignKeyViolation("Key (owner_id)=(synthetic-owner) is not present")
        )
        exchange = Mock()
        exchange.exchange = AsyncMock(side_effect=error)
        app = create_app()
        url = "/api/v1/plaid/exchange-public-token"
        with (
            self.assertLogs("paisa360_api.modules.plaid.link", "WARNING") as logs,
            TestClient(app) as client,
        ):
            app.state.plaid_exchange = exchange
            response = client.post(url, headers=self.headers, json={"public_token": "synthetic"})
        self.assertEqual(response.status_code, 503)
        self.assertIn("IntegrityError (SQLSTATE 23503)", logs.output[0])
        self.assertNotIn("synthetic-owner", "\n".join(logs.output))

    def test_a_bank_already_connected_is_not_exchanged_unless_asked(self) -> None:
        # PFA1-135: exchanging creates the access token that uses up a Trial Item.
        url = "/api/v1/plaid/exchange-public-token"
        exchange = Mock()
        exchange.exchange = AsyncMock(side_effect=PlaidItemExists)
        app = create_app()
        with TestClient(app) as client:
            app.state.plaid_exchange = exchange
            body = {"public_token": "synthetic", "institution_id": "ins_109508"}
            response = client.post(url, headers=self.headers, json=body)
            self.assertEqual(response.status_code, 409)
            self.assertEqual(response.json()["code"], "PLAID_ITEM_EXISTS")
            self.assertEqual(response.headers["cache-control"], "no-store")
            exchange.exchange.assert_awaited_once_with(
                OWNER, "synthetic", bank_id="ins_109508", link_again=False
            )

            exchange.exchange = AsyncMock(return_value=OWNER)
            response = client.post(url, headers=self.headers, json={**body, "link_again": True})
            self.assertEqual(response.json(), {"connection_id": str(OWNER)})
            exchange.exchange.assert_awaited_once_with(
                OWNER, "synthetic", bank_id="ins_109508", link_again=True
            )

            for bad in ("", "ins 1", "ins/../1", "x" * 65):
                with self.subTest(institution_id=bad):
                    response = client.post(
                        url, headers=self.headers, json={**body, "institution_id": bad}
                    )
                    self.assertEqual(response.status_code, 422)
                    self.assertNotIn("ins/../1", response.text)

    def test_provider_exchange_uses_item_metadata_and_redacts_the_credential(self) -> None:
        with patch("paisa360_api.modules.plaid.link.plaid_api.PlaidApi") as factory:
            provider = factory.return_value
            provider.item_public_token_exchange.return_value = {
                "item_id": "item-synthetic",
                "access_token": self.access_token,
            }
            provider.item_get.return_value = {
                "item": Mock(
                    to_dict=Mock(
                        return_value={
                            "item_id": "item-synthetic",
                            "institution_id": "ins_synthetic",
                            "institution_name": "Synthetic bank",
                        }
                    )
                )
            }
            plaid = PlaidLink.from_settings(Settings.from_env())
            assert plaid is not None
            item = plaid.redeem_token("public-sandbox-synthetic")
        self.assertEqual(item.institution_id, "ins_synthetic")
        self.assertNotIn(self.access_token, repr(item))
        self.assertEqual(
            provider.item_public_token_exchange.call_args.args[0]["public_token"],
            "public-sandbox-synthetic",
        )
        self.assertEqual(provider.item_get.call_args.args[0]["access_token"], item.access_token)

    def test_creates_no_store_token_for_authenticated_owner(self) -> None:
        expiration = datetime.now(UTC) + timedelta(hours=4)
        self.create_token.return_value = {
            "link_token": self.link_token,
            "expiration": expiration,
            "request_id": "synthetic-provider-request",
        }
        response = self.client.post(URL, headers=self.headers, json={"owner_id": str(UUID(int=2))})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertEqual(
            response.json(),
            {
                "link_token": self.link_token,
                "expiration": expiration.isoformat().replace("+00:00", "Z"),
            },
        )
        payload = self.create_token.call_args.args[0].to_dict()
        self.assertEqual(payload["user"], {"client_user_id": str(OWNER)})
        self.assertEqual(payload["country_codes"], ["US"])
        # PFA1-135: a new Item asks for all the history Plaid allows, once, and consents to
        # investments and liabilities without fetching or billing them yet.
        self.assertEqual(payload["transactions"], {"days_requested": 730})
        self.assertEqual(payload["additional_consented_products"], ["investments", "liabilities"])
        self.assertEqual(payload["products"], ["transactions"])
        self.assertEqual(payload["redirect_uri"], CONFIG["PLAID_REDIRECT_URI"])
        self.assertEqual(payload["webhook"], CONFIG["PLAID_WEBHOOK_URL"])

    def test_incomplete_configuration_returns_service_unavailable(self) -> None:
        with patch.dict(os.environ, {"PLAID_WEBHOOK_URL": ""}), TestClient(create_app()) as client:
            self.assertEqual(client.post(URL, headers=self.headers).status_code, 503)
        self.create_token.assert_not_called()

    def test_invalid_callbacks_fail_without_echoing_values(self) -> None:
        for name, callback in (
            ("PLAID_REDIRECT_URI", "https://app.example.test?secret=synthetic"),
            ("PLAID_REDIRECT_URI", "https://[invalid"),
            ("PLAID_WEBHOOK_URL", "http://localhost:8000/synthetic"),
        ):
            with (
                self.subTest(name=name),
                patch.dict(os.environ, {name: callback}),
                self.assertRaisesRegex(ValueError, name) as error,
            ):
                Settings.from_env()
            self.assertNotIn(callback, str(error.exception))

    def test_provider_error_and_expired_grant_are_sanitized(self) -> None:
        self.create_token.side_effect = ApiException(status=400, reason="synthetic-private-error")
        response = self.client.post(URL, headers=self.headers)
        self.assertEqual(response.status_code, 502)
        self.assertNotIn("synthetic-private-error", response.text)

        self.create_token.side_effect = None
        self.create_token.return_value = {
            "link_token": self.link_token,
            "expiration": datetime.now(UTC) - timedelta(seconds=1),
        }
        response = self.client.post(URL, headers=self.headers)
        self.assertEqual(response.status_code, 502)
        self.assertNotIn(self.link_token, response.text)
