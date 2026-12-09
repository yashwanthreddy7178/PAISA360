"""Verify signed Plaid webhooks before delivering owner-scoped sync jobs."""

import json
import re
import time
from collections.abc import Callable
from datetime import UTC, datetime
from functools import lru_cache
from hashlib import sha256
from hmac import compare_digest
from uuid import uuid5

import jwt
from fastapi import APIRouter, HTTPException, Request, Response
from plaid.api import plaid_api  # type: ignore[import-untyped]
from plaid.exceptions import ApiException  # type: ignore[import-untyped]
from plaid.model.webhook_verification_key_get_request import (  # type: ignore[import-untyped]
    WebhookVerificationKeyGetRequest,
)
from sqlalchemy import or_, select, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from starlette.concurrency import run_in_threadpool
from urllib3.exceptions import HTTPError

from paisa360_api.config import Settings
from paisa360_api.errors import problem_responses
from paisa360_api.modules.jobs.domain.job import PLAID_TRANSACTION_SYNC, Job
from paisa360_api.modules.jobs.infrastructure.outbox import SqlOutboxWriter
from paisa360_api.modules.plaid.client import plaid_client
from paisa360_api.persistence.models import ProviderConnection

router = APIRouter(prefix="/plaid")
MAX_BODY_BYTES = 65_536
MAX_SIGNATURE_AGE = 300
KEY_ID = re.compile(r"[A-Za-z0-9_-]{1,128}")
SHA256_HEX = re.compile(r"[0-9a-f]{64}")


class InvalidPlaidWebhook(ValueError):
    pass


class PlaidVerificationKeys:
    def __init__(self, settings: Settings) -> None:
        self._client = plaid_api.PlaidApi(plaid_client(settings))
        self._cached = lru_cache(maxsize=32)(self._fetch)

    def _fetch(self, key_id: str, _minute: int) -> dict[str, object]:
        response = self._client.webhook_verification_key_get(
            WebhookVerificationKeyGetRequest(key_id=key_id), _request_timeout=(2, 5)
        )
        return dict(response["key"].to_dict())

    def get(self, key_id: str) -> dict[str, object]:
        return self._cached(key_id, int(time.time()) // 60)


class PlaidWebhook:
    def __init__(
        self,
        sessions: async_sessionmaker[AsyncSession],
        get_key: Callable[[str], dict[str, object]],
        *,
        environment: str,
    ) -> None:
        self._sessions = sessions
        self._get_key = get_key
        # The Plaid environment, "sandbox" or "production". Connections are stored under the
        # environment that created them, and each environment sees only its own.
        self.environment = environment

    def verify(self, signature: str, body: bytes) -> str:
        if not signature or len(signature) > 4096:
            raise InvalidPlaidWebhook
        try:
            header = jwt.get_unverified_header(signature)
            key_id = header.get("kid")
            if (
                header.get("alg") != "ES256"
                or not isinstance(key_id, str)
                or not KEY_ID.fullmatch(key_id)
            ):
                raise InvalidPlaidWebhook
            key = self._get_key(key_id)
            expires = key.get("expired_at")
            if (
                key.get("kid") != key_id
                or key.get("alg") != "ES256"
                or key.get("kty") != "EC"
                or key.get("crv") != "P-256"
                or key.get("use") != "sig"
                or expires is not None
            ):
                raise InvalidPlaidWebhook
            claims = jwt.decode(
                signature,
                jwt.PyJWK.from_dict(key, algorithm="ES256"),
                algorithms=["ES256"],
                options={"require": ["iat", "request_body_sha256"]},
            )
            issued = claims["iat"]
            digest = claims["request_body_sha256"]
            now = time.time()
            if (
                type(issued) is not int
                or not 0 <= now - issued <= MAX_SIGNATURE_AGE
                or not isinstance(digest, str)
                or not SHA256_HEX.fullmatch(digest)
                or not compare_digest(digest, sha256(body).hexdigest())
            ):
                raise InvalidPlaidWebhook
        except jwt.PyJWTError, ValueError, TypeError, KeyError:
            raise InvalidPlaidWebhook from None
        return f"{issued}:{digest}"

    async def enqueue(self, item_id: str, delivery: str) -> None:
        async with self._sessions.begin() as session:
            connection = (
                await session.scalars(
                    select(ProviderConnection).where(
                        ProviderConnection.provider == "plaid",
                        ProviderConnection.provider_environment == self.environment,
                        ProviderConnection.external_id == item_id,
                        ProviderConnection.disconnected_at.is_(None),
                    )
                )
            ).one_or_none()
            if connection is not None:
                await SqlOutboxWriter(session).enqueue(
                    Job(
                        uuid5(connection.id, f"plaid:webhook:{delivery}"),
                        connection.owner_id,
                        PLAID_TRANSACTION_SYNC,
                        connection.id,
                        datetime.now(UTC),
                    )
                )

    async def mark_repair_required(self, item_id: str, issued_at: datetime) -> None:
        async with self._sessions.begin() as session:
            await session.execute(
                update(ProviderConnection)
                .where(
                    ProviderConnection.provider == "plaid",
                    ProviderConnection.provider_environment == self.environment,
                    ProviderConnection.external_id == item_id,
                    ProviderConnection.disconnected_at.is_(None),
                    or_(
                        ProviderConnection.plaid_repair_checked_at.is_(None),
                        ProviderConnection.plaid_repair_checked_at < issued_at,
                    ),
                )
                .values(plaid_repair_required=True)
            )


@router.post(
    "/webhook",
    status_code=204,
    operation_id="receivePlaidWebhook",
    responses=problem_responses(400, 401, 413, 503),
)
async def receive_plaid_webhook(request: Request) -> Response:
    service: PlaidWebhook | None = request.app.state.plaid_webhook
    if service is None:
        raise HTTPException(status_code=503)
    signatures = request.headers.getlist("plaid-verification")
    if len(signatures) != 1:
        raise HTTPException(status_code=401)
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > MAX_BODY_BYTES:
            raise HTTPException(status_code=413)
        raw.extend(chunk)
    try:
        delivery = await run_in_threadpool(service.verify, signatures[0], bytes(raw))
    except InvalidPlaidWebhook:
        raise HTTPException(status_code=401) from None
    except ApiException as error:
        if error.status == 400:
            raise HTTPException(status_code=401) from None
        raise HTTPException(status_code=503) from None
    except HTTPError:
        raise HTTPException(status_code=503) from None

    try:
        event = json.loads(raw)
    except ValueError, UnicodeError:
        raise HTTPException(status_code=400) from None
    if not isinstance(event, dict):
        raise HTTPException(status_code=400)
    # Plaid names the environment that sent the event. Ignore events from another one.
    if event.get("environment", "sandbox") != service.environment:
        return Response(status_code=204)
    event_type, code, item_error = (
        event.get("webhook_type"),
        event.get("webhook_code"),
        event.get("error"),
    )
    sync = event_type == "TRANSACTIONS" and code == "SYNC_UPDATES_AVAILABLE"
    repair = event_type == "ITEM" and (
        code in ("PENDING_EXPIRATION", "PENDING_DISCONNECT")
        or (
            code == "ERROR"
            and isinstance(item_error, dict)
            and item_error.get("error_code") == "ITEM_LOGIN_REQUIRED"
        )
    )
    if sync or repair:
        item_id = event.get("item_id")
        if not isinstance(item_id, str) or not item_id or len(item_id) > 512:
            raise HTTPException(status_code=400)
        try:
            if sync:
                await service.enqueue(item_id, delivery)
            else:
                await service.mark_repair_required(
                    item_id, datetime.fromtimestamp(int(delivery.partition(":")[0]), UTC)
                )
        except SQLAlchemyError:
            raise HTTPException(status_code=503) from None
    return Response(status_code=204)
