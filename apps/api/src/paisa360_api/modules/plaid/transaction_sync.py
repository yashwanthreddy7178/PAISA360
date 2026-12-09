"""Run an owner-scoped Plaid Transactions Sync and atomically advance its cursor."""

import argparse
import asyncio
import json
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import date
from decimal import Decimal
from uuid import UUID

from plaid.api import plaid_api  # type: ignore[import-untyped]
from plaid.exceptions import ApiException  # type: ignore[import-untyped]
from plaid.model.transactions_sync_request import TransactionsSyncRequest  # type: ignore[import-untyped]
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from starlette.concurrency import run_in_threadpool
from urllib3.exceptions import HTTPError

from paisa360_api.config import Settings
from paisa360_api.modules.plaid.client import plaid_client
from paisa360_api.modules.plaid.credentials import PlaidCredentialStore
from paisa360_api.modules.plaid.token_crypto import PlaidTokenCipher
from paisa360_api.modules.transactions.application.reconciliation import reconcile_observations
from paisa360_api.modules.transactions.category_rules import classify
from paisa360_api.modules.transactions.domain.entities import Currency, Observation, SourceKey
from paisa360_api.modules.transactions.infrastructure.repository import SqlReconciliationRepository
from paisa360_api.persistence.database import runtime_engine, session_factory
from paisa360_api.persistence.models import Account, ProviderConnection, Transaction

MAX_PAGES = 200
MAX_SYNC_ATTEMPTS = 3


class PaginationMutation(Exception):
    """Plaid requires the entire page sequence to restart."""


@dataclass(frozen=True)
class PlaidTransaction:
    account_id: str
    transaction_id: str
    effective_date: date
    currency: Currency
    amount: Decimal
    pending: bool = False
    pending_id: str | None = None
    merchant: str | None = None


@dataclass(frozen=True)
class SyncPage:
    added: tuple[PlaidTransaction, ...]
    modified: tuple[PlaidTransaction, ...]
    removed: tuple[tuple[str, str], ...]
    next_cursor: str
    has_more: bool


class PlaidTransactions:
    def __init__(self, settings: Settings) -> None:
        self._provider = plaid_api.PlaidApi(plaid_client(settings))

    def page(self, token: str, cursor: str | None) -> SyncPage:
        request = TransactionsSyncRequest(access_token=token, count=500)
        if cursor is not None:
            request.cursor = cursor
        try:
            result = self._provider.transactions_sync(request, _request_timeout=(3, 10))
        except ApiException as error:
            try:
                payload = json.loads(error.body or "{}")
            except ValueError, TypeError:
                payload = {}
            if (
                isinstance(payload, dict)
                and payload.get("error_code") == "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION"
            ):
                raise PaginationMutation from None
            raise ValueError("Plaid transaction sync failed.") from None
        except HTTPError:
            raise ValueError("Plaid transaction sync failed.") from None

        def normalized(items: list[dict[str, object]]) -> tuple[PlaidTransaction, ...]:
            entries = []
            for item in items:
                currency = item["iso_currency_code"]
                if currency not in ("USD", "INR"):
                    continue
                account_id, transaction_id, effective_date = (
                    item["account_id"],
                    item["transaction_id"],
                    item["date"],
                )
                if (
                    not isinstance(account_id, str)
                    or not isinstance(transaction_id, str)
                    or not isinstance(effective_date, date)
                ):
                    raise TypeError("Plaid returned an invalid transaction.")
                pending_id = item.get("pending_transaction_id")
                merchant = item.get("merchant_name") or item.get("name")
                entries.append(
                    PlaidTransaction(
                        account_id,
                        transaction_id,
                        effective_date,
                        currency,
                        Decimal(str(item["amount"])).copy_negate(),
                        bool(item["pending"]),
                        pending_id if isinstance(pending_id, str) else None,
                        merchant.strip()[:200] or None if isinstance(merchant, str) else None,
                    )
                )
            return tuple(entries)

        return SyncPage(
            normalized([item.to_dict() for item in result["added"]]),
            normalized([item.to_dict() for item in result["modified"]]),
            tuple((item["account_id"], item["transaction_id"]) for item in result["removed"]),
            result["next_cursor"],
            result["has_more"],
        )


def fetch_pages(
    fetch: Callable[[str, str | None], SyncPage], token: str, original: str | None
) -> tuple[SyncPage, ...]:
    for _ in range(MAX_SYNC_ATTEMPTS):
        pages: list[SyncPage] = []
        cursor = original
        seen = {cursor}
        try:
            for _ in range(MAX_PAGES):
                page = fetch(token, cursor)
                pages.append(page)
                if not page.has_more:
                    return tuple(pages)
                if page.next_cursor in seen or not page.next_cursor:
                    raise ValueError("Plaid returned a non-advancing pagination cursor.")
                cursor = page.next_cursor
                seen.add(cursor)
        except PaginationMutation:
            continue
        raise ValueError("Plaid transaction sync exceeded its page limit.")
    raise ValueError("Plaid transaction pagination changed repeatedly. Retry later.")


class PlaidTransactionSync:
    def __init__(
        self,
        sessions: async_sessionmaker[AsyncSession],
        fetch: Callable[[str, str | None], SyncPage],
        cipher: PlaidTokenCipher,
        *,
        environment: str,
    ) -> None:
        self._sessions = sessions
        self._fetch = fetch
        self._cipher = cipher
        # The Plaid environment, "sandbox" or "production". Connections are stored under the
        # environment that created them, and each environment sees only its own.
        self._environment = environment

    async def sync(self, owner_id: UUID, connection_id: UUID) -> None:
        query = select(ProviderConnection).where(
            ProviderConnection.owner_id == owner_id,
            ProviderConnection.id == connection_id,
            ProviderConnection.provider == "plaid",
            ProviderConnection.provider_environment == self._environment,
        )
        for _ in range(MAX_SYNC_ATTEMPTS):
            async with self._sessions() as session:
                connection = (await session.scalars(query)).one_or_none()
                if connection is None:
                    raise ValueError("Active Plaid connection is unavailable.")
                if connection.disconnected_at is not None:
                    return
                original = connection.plaid_sync_cursor
                token = await PlaidCredentialStore(session, self._cipher).read(
                    owner_id, connection_id
                )
                if token is None:
                    raise ValueError("Active Plaid credential is unavailable.")

            pages = await run_in_threadpool(fetch_pages, self._fetch, token, original)
            async with self._sessions.begin() as session:
                connection = (await session.scalars(query.with_for_update())).one_or_none()
                if connection is None:
                    raise ValueError("Active Plaid connection is unavailable.")
                if connection.disconnected_at is not None:
                    return
                if connection.plaid_sync_cursor != original:
                    continue
                await self._apply(session, owner_id, connection_id, pages)
                connection.plaid_sync_cursor = pages[-1].next_cursor or original
                return
        raise ValueError("Plaid transaction sync changed concurrently. Retry later.")

    @staticmethod
    async def _apply(
        session: AsyncSession, owner_id: UUID, connection_id: UUID, pages: tuple[SyncPage, ...]
    ) -> None:
        rows = await session.scalars(
            select(Account).where(
                Account.owner_id == owner_id, Account.connection_id == connection_id
            )
        )
        accounts = {row.external_id: row for row in rows}
        repository = SqlReconciliationRepository(session)
        await repository.lock_owner(owner_id)
        changes: dict[SourceKey, tuple[Observation, bool]] = {}
        merchants: dict[SourceKey, str] = {}
        removals: set[SourceKey] = set()
        for page in pages:
            for items, modified in ((page.added, False), (page.modified, True)):
                for item in items:
                    account = accounts.get(item.account_id)
                    if account is None or account.currency != item.currency:
                        raise ValueError(
                            "Import the linked account before syncing its transactions."
                        )
                    key = SourceKey(account.id, item.transaction_id)
                    merchants.pop(key, None)
                    if item.amount == 0:
                        changes.pop(key, None)
                        removals.add(key)
                        continue
                    removals.discard(key)
                    if item.merchant:
                        merchants[key] = item.merchant
                    changes[key] = (
                        Observation(
                            key,
                            item.effective_date,
                            item.currency,
                            item.amount,
                            "pending" if item.pending else "posted",
                            pending_external_id=None if item.pending else item.pending_id,
                        ),
                        modified,
                    )
            removals.update(
                SourceKey(account.id, transaction_id)
                for external_account_id, transaction_id in page.removed
                if (account := accounts.get(external_account_id)) is not None
            )

        for observation, modified in changes.values():
            if modified:
                await repository.amend_provider_observation(owner_id, observation)
        if changes:
            await reconcile_observations(
                repository,
                owner_id=owner_id,
                observations=[observation for observation, _ in changes.values()],
            )
        for key, merchant in merchants.items():
            stored = await repository.get(owner_id, key)
            if stored is None or stored.canonical_id is None or stored.review_reason is not None:
                continue
            row = await session.scalar(
                select(Transaction)
                .where(
                    Transaction.owner_id == owner_id,
                    Transaction.id == stored.canonical_id,
                    Transaction.observation_id == stored.id,
                    Transaction.merchant.is_(None),
                )
                .with_for_update()
            )
            if row is None:
                continue
            row.merchant = merchant
            if (
                row.kind in ("income", "expense")
                and row.category_id is None
                and not row.category_overridden
            ):
                row.category_id = await classify(
                    session, owner_id, merchant, row.kind, row.effective_date
                )
        for key in removals:
            stored = await repository.get(owner_id, key)
            if stored is not None:
                await repository.record(
                    owner_id, replace(stored.source, status="removed", pending_external_id=None)
                )


async def sync_connection(owner_id: UUID, connection_id: UUID) -> None:
    settings = Settings.from_env()
    provider = PlaidTransactions(settings)
    cipher = PlaidTokenCipher.from_env()
    engine = runtime_engine()
    try:
        await PlaidTransactionSync(
            session_factory(engine), provider.page, cipher, environment=settings.plaid_env
        ).sync(owner_id, connection_id)
    finally:
        await engine.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(description="Sync Plaid transactions for one connection.")
    parser.add_argument("--owner", required=True, type=UUID)
    parser.add_argument("--connection", required=True, type=UUID)
    args = parser.parse_args()
    try:
        asyncio.run(
            sync_connection(args.owner, args.connection), loop_factory=asyncio.SelectorEventLoop
        )
    except ValueError, TypeError, LookupError, ArithmeticError, SQLAlchemyError:
        parser.exit(1, "Plaid transaction sync failed. Check configuration and account import.\n")
    print("Plaid transaction sync finished.")


if __name__ == "__main__":
    main()
