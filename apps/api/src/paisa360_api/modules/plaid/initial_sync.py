"""Consume pending Plaid account imports and transaction syncs from the outbox."""

import argparse
import asyncio
import logging
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID, uuid5

from plaid.api import plaid_api  # type: ignore[import-untyped]
from plaid.model.accounts_get_request import AccountsGetRequest  # type: ignore[import-untyped]
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from starlette.concurrency import run_in_threadpool

from paisa360_api.config import Settings
from paisa360_api.modules.accounts.application.balances import record_balance
from paisa360_api.modules.accounts.domain.balances import PLAID_CACHED_BALANCE_SOURCE, BalanceReport
from paisa360_api.modules.accounts.domain.entities import Currency
from paisa360_api.modules.accounts.infrastructure.balances import SqlBalanceRepository
from paisa360_api.modules.jobs.application.processing import MAX_ATTEMPTS, retry_delay
from paisa360_api.modules.jobs.domain.job import PLAID_INITIAL_SYNC, PLAID_TRANSACTION_SYNC, Job
from paisa360_api.modules.jobs.infrastructure.outbox import SqlOutboxWriter
from paisa360_api.modules.plaid.client import plaid_client
from paisa360_api.modules.plaid.credentials import PlaidCredentialStore
from paisa360_api.modules.plaid.token_crypto import PlaidTokenCipher
from paisa360_api.modules.plaid.transaction_sync import PlaidTransactions, PlaidTransactionSync
from paisa360_api.persistence.database import runtime_engine, session_factory
from paisa360_api.persistence.models import Account, OutboxMessage, ProviderConnection

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class PlaidAccount:
    external_id: str
    name: str
    currency: Currency
    current: Decimal | None
    effective_at: datetime | None
    kind: str | None = None


class PlaidAccounts:
    def __init__(self, settings: Settings) -> None:
        self._provider = plaid_api.PlaidApi(plaid_client(settings))

    def fetch(self, token: str) -> tuple[PlaidAccount, ...]:
        result = self._provider.accounts_get(
            AccountsGetRequest(access_token=token), _request_timeout=(3, 10)
        )
        accounts = []
        for account in result["accounts"]:
            balances = account["balances"].to_dict()
            currency = balances.get("iso_currency_code")
            if currency not in ("USD", "INR"):
                continue
            current = balances.get("current")
            effective_at = balances.get("last_updated_datetime")
            account_type = str(account.get("type"))
            kind = {
                "depository": "asset",
                "investment": "asset",
                "credit": "liability",
                "loan": "liability",
            }.get(account_type)
            accounts.append(
                PlaidAccount(
                    account["account_id"],
                    account["name"],
                    currency,
                    Decimal(str(current)) if current is not None else None,
                    effective_at if isinstance(effective_at, datetime) else None,
                    kind,
                )
            )
        return tuple(accounts)


class PlaidInitialSync:
    def __init__(
        self,
        sessions: async_sessionmaker[AsyncSession],
        fetch: Callable[[str], Sequence[PlaidAccount]],
        cipher: PlaidTokenCipher,
        sync_transactions: Callable[[UUID, UUID], Awaitable[None]] | None = None,
        *,
        environment: str,
    ) -> None:
        self._sessions = sessions
        self._fetch = fetch
        self._cipher = cipher
        self._sync_transactions = sync_transactions
        # The Plaid environment, "sandbox" or "production". Connections are stored under the
        # environment that created them, and each environment sees only its own.
        self._environment = environment

    async def run_next(self, now: datetime, *, job_id: UUID | None = None) -> bool:
        async with self._sessions.begin() as session:
            kinds = [PLAID_INITIAL_SYNC]
            if self._sync_transactions is not None:
                kinds.append(PLAID_TRANSACTION_SYNC)
            query = (
                select(OutboxMessage)
                .where(
                    OutboxMessage.kind.in_(kinds),
                    OutboxMessage.payload["status"].astext == "pending",
                    OutboxMessage.available_at <= now,
                )
                .order_by(OutboxMessage.available_at, OutboxMessage.id)
                .limit(1)
                .with_for_update(skip_locked=True)
            )
            if job_id is not None:
                query = query.where(OutboxMessage.id == job_id)
            job = (await session.scalars(query)).one_or_none()
            if job is None:
                return False

            attempts = int(job.payload["attempts"]) + 1
            try:
                async with session.begin_nested():
                    connection_id = UUID(job.payload["resource_id"])
                    if job.kind == PLAID_INITIAL_SYNC:
                        await self._import(session, job.owner_id, connection_id)
                    elif self._sync_transactions is not None:
                        await self._sync_transactions(job.owner_id, connection_id)
            except Exception as error:  # noqa: BLE001 - isolate provider and persistence errors at the job boundary
                # Log only the error type. Messages can carry provider responses or SQL parameters.
                logger.warning(
                    "Plaid job %s (%s) failed with %s on attempt %d.",
                    job.id,
                    job.kind,
                    type(error).__name__,
                    attempts,
                )
                job.payload = {
                    **job.payload,
                    "status": "dead_letter" if attempts >= MAX_ATTEMPTS else "pending",
                    "attempts": attempts,
                    "failure_code": "HANDLER_FAILED",
                }
                job.available_at = now + retry_delay(attempts)
            else:
                job.payload = {
                    **job.payload,
                    "status": "succeeded",
                    "attempts": attempts,
                    "failure_code": None,
                }
            return True

    async def _import(self, session: AsyncSession, owner_id: UUID, connection_id: UUID) -> None:
        query = select(ProviderConnection.id).where(
            ProviderConnection.owner_id == owner_id,
            ProviderConnection.id == connection_id,
            ProviderConnection.provider == "plaid",
            ProviderConnection.provider_environment == self._environment,
            ProviderConnection.disconnected_at.is_(None),
        )
        if (await session.scalars(query)).one_or_none() is None:
            return
        token = await PlaidCredentialStore(session, self._cipher).read(owner_id, connection_id)
        if token is None:
            raise ValueError("Active Plaid credential is unavailable.")
        accounts = await run_in_threadpool(self._fetch, token)
        observed = datetime.now(UTC)
        if (await session.scalars(query.with_for_update())).one_or_none() is None:
            return
        for account in accounts:
            statement = insert(Account).values(
                owner_id=owner_id,
                connection_id=connection_id,
                external_id=account.external_id,
                name=account.name,
                currency=account.currency,
                linked_kind=account.kind,
            )
            account_id = (
                await session.scalars(
                    statement.on_conflict_do_update(
                        index_elements=[
                            Account.owner_id,
                            Account.connection_id,
                            Account.external_id,
                        ],
                        set_={
                            "name": statement.excluded.name,
                            "linked_kind": statement.excluded.linked_kind,
                        },
                        where=Account.currency == statement.excluded.currency,
                    ).returning(Account.id)
                )
            ).one_or_none()
            if account_id is not None and account.current is not None:
                effective = account.effective_at
                dated = (
                    effective is not None
                    and effective.utcoffset() is not None
                    and effective <= observed
                )
                await record_balance(
                    SqlBalanceRepository(session),
                    BalanceReport(
                        owner_id,
                        account_id,
                        account.currency,
                        account.current,
                        effective if effective is not None and dated else observed,
                        observed,
                        "plaid" if dated else PLAID_CACHED_BALANCE_SOURCE,
                    ),
                )
        await SqlOutboxWriter(session).enqueue(
            Job(
                uuid5(connection_id, "plaid:initial-transaction-sync"),
                owner_id,
                PLAID_TRANSACTION_SYNC,
                connection_id,
                observed,
            )
        )


async def drain(limit: int) -> int:
    settings = Settings.from_env()
    provider = PlaidAccounts(settings)
    transactions = PlaidTransactions(settings)
    cipher = PlaidTokenCipher.from_env()
    engine = runtime_engine()
    try:
        sessions = session_factory(engine)
        worker = PlaidInitialSync(
            sessions,
            provider.fetch,
            cipher,
            PlaidTransactionSync(
                sessions, transactions.page, cipher, environment=settings.plaid_env
            ).sync,
            environment=settings.plaid_env,
        )
        processed = 0
        while processed < limit and await worker.run_next(datetime.now(UTC)):
            processed += 1
        return processed
    finally:
        await engine.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Process pending Plaid account and transaction syncs."
    )
    parser.add_argument("--limit", type=int, default=20)
    args = parser.parse_args()
    if args.limit < 1:
        parser.error("--limit must be positive.")
    try:
        processed = asyncio.run(drain(args.limit), loop_factory=asyncio.SelectorEventLoop)
    except ValueError, SQLAlchemyError:
        parser.exit(1, "Plaid initial sync could not run. Check backend configuration.\n")
    print(f"Processed {processed} Plaid sync jobs.")


if __name__ == "__main__":
    main()
