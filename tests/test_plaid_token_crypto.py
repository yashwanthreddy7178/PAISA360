"""Synthetic checks for Plaid token authentication and key rollover."""

import base64
import json
import os
import unittest
from unittest.mock import patch
from uuid import UUID

from paisa360_api.modules.plaid.token_crypto import PlaidTokenCipher, PlaidTokenError

CONTEXT = {"owner_id": UUID(int=1), "connection_id": UUID(int=2)}
TOKEN = "access-sandbox-synthetic"
KEYS = {"old": bytes([1]) * 32, "new": bytes([2]) * 32}


class PlaidTokenCryptoTest(unittest.TestCase):
    def test_randomized_ciphertext_and_authenticated_context(self) -> None:
        cipher = PlaidTokenCipher("old", KEYS)
        envelope = cipher.encrypt(TOKEN, **CONTEXT)
        self.assertNotIn(TOKEN, envelope)
        self.assertNotEqual(envelope, cipher.encrypt(TOKEN, **CONTEXT))
        self.assertEqual(cipher.decrypt(envelope, **CONTEXT), TOKEN)
        for field in CONTEXT:
            with self.subTest(field=field), self.assertRaises(PlaidTokenError):
                cipher.decrypt(envelope, **{**CONTEXT, field: UUID(int=3)})

    def test_corruption_and_wrong_key_are_rejected(self) -> None:
        cipher = PlaidTokenCipher("old", KEYS)
        envelope = cipher.encrypt(TOKEN, **CONTEXT)
        version, key_id, payload = envelope.split(".")
        damaged = bytearray(base64.urlsafe_b64decode(payload))
        damaged[-1] ^= 1
        for candidate in (
            TOKEN,
            f"{version}.{key_id}.{base64.urlsafe_b64encode(damaged).decode()}",
            envelope.replace(".old.", ".new."),
        ):
            with self.assertRaises(PlaidTokenError) as error:
                cipher.decrypt(candidate, **CONTEXT)
            self.assertNotIn(TOKEN, str(error.exception))
        with self.assertRaises(PlaidTokenError):
            PlaidTokenCipher("old", {"old": KEYS["new"]}).decrypt(envelope, **CONTEXT)

    def test_rotation_is_readable_with_new_key_and_idempotent(self) -> None:
        envelope = PlaidTokenCipher("old", KEYS).encrypt(TOKEN, **CONTEXT)
        rollover = PlaidTokenCipher("new", KEYS)
        rotated = rollover.rotate(envelope, **CONTEXT)
        current = PlaidTokenCipher("new", {"new": KEYS["new"]})
        self.assertEqual(current.decrypt(rotated, **CONTEXT), TOKEN)
        self.assertEqual(current.rotate(rotated, **CONTEXT), rotated)
        with self.assertRaises(PlaidTokenError):
            current.decrypt(envelope, **CONTEXT)

    def test_key_ring_environment_is_validated_without_exposing_values(self) -> None:
        keys = json.dumps(
            {name: base64.urlsafe_b64encode(key).decode() for name, key in KEYS.items()}
        )
        config = {"PLAID_TOKEN_ACTIVE_KEY": "new", "PLAID_TOKEN_KEYS": keys}
        with patch.dict(os.environ, config, clear=True):
            cipher = PlaidTokenCipher.from_env()
            self.assertTrue(cipher.encrypt(TOKEN, **CONTEXT).startswith("v1.new."))
        with (
            patch.dict(
                os.environ, {**config, "PLAID_TOKEN_KEYS": "invalid-private-key"}, clear=True
            ),
            self.assertRaisesRegex(ValueError, "PLAID_TOKEN_KEYS") as error,
        ):
            PlaidTokenCipher.from_env()
        self.assertNotIn("invalid-private-key", str(error.exception))
