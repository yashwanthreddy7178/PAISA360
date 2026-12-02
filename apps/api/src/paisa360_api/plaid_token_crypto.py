"""Authenticated encryption for server-side Plaid access tokens."""

from __future__ import annotations

import base64
import json
import os
import re
from uuid import UUID

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

KEY_ID = re.compile(r"[a-zA-Z0-9_-]{1,32}")
NONCE_SIZE = 12


class PlaidTokenError(ValueError):
    """A stored Plaid credential could not be authenticated."""


class PlaidTokenCipher:
    def __init__(self, active_key: str, keys: dict[str, bytes]) -> None:
        if active_key not in keys or any(
            not KEY_ID.fullmatch(key_id) or len(key) != 32 for key_id, key in keys.items()
        ):
            raise ValueError("Invalid Plaid token encryption key ring.")
        self._active_key = active_key
        self._keys = {key_id: AESGCM(key) for key_id, key in keys.items()}

    @classmethod
    def from_env(cls) -> PlaidTokenCipher:
        try:
            active_key = os.environ["PLAID_TOKEN_ACTIVE_KEY"]
            encoded_keys = json.loads(os.environ["PLAID_TOKEN_KEYS"])
            if not isinstance(encoded_keys, dict):
                raise TypeError
            keys = {
                key_id: base64.b64decode(key, altchars=b"-_", validate=True)
                for key_id, key in encoded_keys.items()
            }
            return cls(active_key, keys)
        except KeyError, ValueError, TypeError:
            raise ValueError("Invalid PLAID_TOKEN_ACTIVE_KEY or PLAID_TOKEN_KEYS.") from None

    @staticmethod
    def _context(key_id: str, owner_id: UUID, connection_id: UUID) -> bytes:
        return b"paisa360:plaid-access:v1:" + owner_id.bytes + connection_id.bytes + key_id.encode()

    def encrypt(self, token: str, *, owner_id: UUID, connection_id: UUID) -> str:
        if not token:
            raise ValueError("A Plaid access token is required.")
        key_id = self._active_key
        nonce = os.urandom(NONCE_SIZE)
        ciphertext = self._keys[key_id].encrypt(
            nonce, token.encode(), self._context(key_id, owner_id, connection_id)
        )
        return f"v1.{key_id}.{base64.urlsafe_b64encode(nonce + ciphertext).decode('ascii')}"

    def decrypt(self, envelope: str, *, owner_id: UUID, connection_id: UUID) -> str:
        try:
            version, key_id, encoded = envelope.split(".", maxsplit=2)
            if version != "v1":
                raise ValueError
            sealed = base64.b64decode(encoded, altchars=b"-_", validate=True)
            token = self._keys[key_id].decrypt(
                sealed[:NONCE_SIZE],
                sealed[NONCE_SIZE:],
                self._context(key_id, owner_id, connection_id),
            )
            return token.decode()
        except ValueError, KeyError, InvalidTag:
            raise PlaidTokenError("Unable to authenticate the stored Plaid access token.") from None

    def rotate(self, envelope: str, *, owner_id: UUID, connection_id: UUID) -> str:
        token = self.decrypt(envelope, owner_id=owner_id, connection_id=connection_id)
        if envelope.split(".", maxsplit=2)[1] == self._active_key:
            return envelope
        return self.encrypt(token, owner_id=owner_id, connection_id=connection_id)
