"""Verify Plaid webhook authenticity with synthetic ES256 signatures."""

import json
import time
import unittest
from hashlib import sha256
from unittest.mock import AsyncMock, Mock

import jwt
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import async_sessionmaker

from paisa360_api.main import create_app
from paisa360_api.modules.plaid.webhook import MAX_BODY_BYTES, PlaidWebhook

URL = "/api/v1/plaid/webhook"
BODY = (
    b'{"webhook_type":"TRANSACTIONS","webhook_code":"SYNC_UPDATES_AVAILABLE","item_id":"synthetic"}'
)


class PlaidWebhookTest(unittest.TestCase):
    def setUp(self) -> None:
        self.private = ec.generate_private_key(ec.SECP256R1())
        key = json.loads(jwt.algorithms.ECAlgorithm.to_jwk(self.private.public_key()))
        key.update(kid="synthetic", alg="ES256", use="sig", expired_at=None)
        self.get_key = Mock(return_value=key)
        app = create_app()
        service = PlaidWebhook(async_sessionmaker(), self.get_key, environment="sandbox")
        self.enqueue = AsyncMock()
        service.enqueue = self.enqueue  # type: ignore[method-assign]
        app.state.plaid_webhook = service
        self.client = self.enterContext(TestClient(app))

    def sign(self, body: bytes, *, offset: int = 0, forged: bool = False) -> str:
        private = ec.generate_private_key(ec.SECP256R1()) if forged else self.private
        return jwt.encode(
            {"iat": int(time.time()) + offset, "request_body_sha256": sha256(body).hexdigest()},
            private,
            algorithm="ES256",
            headers={"kid": "synthetic"},
        )

    def send(self, token: str, body: bytes = BODY) -> int:
        return int(
            self.client.post(URL, headers={"Plaid-Verification": token}, content=body).status_code
        )

    def test_verified_raw_body_enqueues_and_unhandled_event_is_acknowledged(self) -> None:
        self.assertEqual(self.send(self.sign(BODY)), 204)
        self.enqueue.assert_awaited_once()
        call = self.enqueue.await_args
        assert call is not None
        self.assertEqual(call.args[0], "synthetic")
        ignored = b'{"webhook_type":"ITEM","webhook_code":"ERROR"}'
        self.assertEqual(self.send(self.sign(ignored), ignored), 204)
        self.enqueue.assert_awaited_once()

    def test_forged_altered_stale_and_future_deliveries_are_rejected(self) -> None:
        self.assertEqual(self.send(self.sign(BODY, forged=True)), 401)
        self.assertEqual(self.send(self.sign(BODY), BODY + b" "), 401)
        self.assertEqual(self.send(self.sign(BODY, offset=-301)), 401)
        self.assertEqual(self.send(self.sign(BODY, offset=30)), 401)
        self.enqueue.assert_not_awaited()

    def test_unsigned_malformed_or_oversized_requests_are_rejected(self) -> None:
        self.assertEqual(self.client.post(URL, content=BODY).status_code, 401)
        self.assertEqual(self.send(self.sign(b""), b"x" * (MAX_BODY_BYTES + 1)), 413)
        invalid_json = b"x"
        self.assertEqual(self.send(self.sign(invalid_json), invalid_json), 400)
        self.enqueue.assert_not_awaited()

    def test_other_algorithms_and_expired_keys_are_rejected(self) -> None:
        token = jwt.encode({}, "synthetic-signing-key-for-algorithm-rejection", algorithm="HS256")
        self.assertEqual(self.send(token), 401)
        self.get_key.assert_not_called()
        self.get_key.return_value["expired_at"] = int(time.time()) - 1
        self.assertEqual(self.send(self.sign(BODY)), 401)
        self.enqueue.assert_not_awaited()
