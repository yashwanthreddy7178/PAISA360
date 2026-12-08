"""The owner's accounts as the UI lists them: origin, connection and latest balance."""

from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Annotated, Literal, cast
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, ConfigDict, StringConstraints
from sqlalchemy import and_, select
from sqlalchemy import update as sql_update
from sqlalchemy.ext.asyncio import AsyncSession

from paisa360_api.decimals import DecimalText
from paisa360_api.dependencies import AuthenticatedOwner, FinancialSession
from paisa360_api.modules.accounts.domain.balances import BalanceStatus, reported_status
from paisa360_api.modules.accounts.domain.entities import Currency
from paisa360_api.modules.accounts.manual import balances
from paisa360_api.modules.plaid.connections import ConnectionStatus, connection_status
from paisa360_api.persistence.models import (
    Account,
    BalanceSnapshot,
    Institution,
    LedgerAccount,
    ProviderConnection,
)

router = APIRouter(prefix="/accounts")


class AccountBalance(BaseModel):
    """The latest balance.

    A manual account's balance is its ledger total today, so it has no report times. A
    linked account's is the latest reported balance, and is stale when the provider served
    a cached value or the report is older than two days.
    """

    amount: DecimalText | None
    source: str
    effective_at: datetime | None
    observed_at: datetime | None
    status: BalanceStatus


class AccountSummary(BaseModel):
    id: UUID
    name: str
    currency: Currency
    kind: Literal["asset", "liability"] | None
    source: Literal["manual", "plaid", "other"]
    institution: str | None
    connection_id: UUID | None
    connection_status: ConnectionStatus | None
    archived_on: date | None
    balance: AccountBalance


async def account_summaries(
    session: AsyncSession,
    owner: UUID,
    *,
    account_id: UUID | None = None,
    after: UUID | None = None,
    limit: int | None = None,
    include_archived: bool = False,
) -> list[AccountSummary]:
    """List the owner's accounts by ID. Archived accounts are left out unless requested."""
    query = (
        select(Account, LedgerAccount, ProviderConnection, Institution.name)
        .outerjoin(
            LedgerAccount,
            and_(
                LedgerAccount.owner_id == Account.owner_id, LedgerAccount.account_id == Account.id
            ),
        )
        .outerjoin(
            ProviderConnection,
            and_(
                ProviderConnection.owner_id == Account.owner_id,
                ProviderConnection.id == Account.connection_id,
            ),
        )
        .outerjoin(Institution, Institution.id == ProviderConnection.institution_id)
        .where(Account.owner_id == owner)
        .order_by(Account.id)
    )
    if account_id is not None:
        query = query.where(Account.id == account_id)
    if after is not None:
        query = query.where(Account.id > after)
    if not include_archived:
        query = query.where(Account.closed_on.is_(None))
    if limit is not None:
        query = query.limit(limit)
    rows = (await session.execute(query)).all()
    if not rows:
        return []

    now = datetime.now(UTC)
    ledger_totals = await balances(
        session, owner, [ledger.id for _, ledger, _, _ in rows if ledger is not None]
    )
    reported = await latest_reports(
        session,
        owner,
        [account.id for account, ledger, _, _ in rows if not manual(account, ledger)],
    )
    summaries = []
    for account, ledger, connection, institution in rows:
        kind = ledger.kind if ledger is not None else account.linked_kind
        if manual(account, ledger):
            assert ledger is not None
            amount = ledger_totals.get(ledger.id, Decimal(0))
            balance = AccountBalance(
                amount=amount.copy_negate() if kind == "liability" else amount,
                source="ledger",
                effective_at=None,
                observed_at=None,
                status="fresh",
            )
        elif snapshot := reported.get(account.id):
            balance = AccountBalance(
                amount=snapshot.balance,
                source=snapshot.source,
                effective_at=snapshot.effective_at,
                observed_at=snapshot.observed_at,
                status=reported_status(snapshot.source, snapshot.effective_at, now),
            )
        else:
            balance = AccountBalance(
                amount=None,
                source="missing_balance",
                effective_at=None,
                observed_at=None,
                status="missing",
            )
        summaries.append(
            AccountSummary(
                id=account.id,
                name=account.name,
                currency=cast(Currency, account.currency),
                kind=kind if kind in ("asset", "liability") else None,
                source=(
                    "manual"
                    if account.opened_on is not None
                    else "plaid"
                    if account.connection_id is not None
                    else "other"
                ),
                institution=institution,
                connection_id=account.connection_id,
                connection_status=connection_status(connection, now) if connection else None,
                archived_on=account.closed_on,
                balance=balance,
            )
        )
    return summaries


def manual(account: Account, ledger: LedgerAccount | None) -> bool:
    # A manual account's balance is its ledger total, as in reporting's net worth.
    return account.opened_on is not None and ledger is not None


async def latest_reports(
    session: AsyncSession, owner: UUID, account_ids: list[UUID]
) -> dict[UUID, BalanceSnapshot]:
    """Each account's latest reported balance, ordered as SqlBalanceRepository.latest orders."""
    if not account_ids:
        return {}
    now = datetime.now(UTC)
    rows = await session.scalars(
        select(BalanceSnapshot)
        .where(
            BalanceSnapshot.owner_id == owner,
            BalanceSnapshot.account_id.in_(account_ids),
            BalanceSnapshot.effective_at <= now,
            BalanceSnapshot.observed_at <= now,
        )
        .distinct(BalanceSnapshot.account_id)
        .order_by(
            BalanceSnapshot.account_id,
            BalanceSnapshot.effective_at.desc(),
            BalanceSnapshot.observed_at.desc(),
            BalanceSnapshot.id.desc(),
        )
    )
    return {row.account_id: row for row in rows}


class AccountUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


@router.get("", operation_id="listAccounts")
async def list_accounts(
    owner: AuthenticatedOwner,
    session: FinancialSession,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    after: UUID | None = None,
    include_archived: bool = False,
) -> list[AccountSummary]:
    return await account_summaries(
        session, owner, after=after, limit=limit, include_archived=include_archived
    )


@router.get("/{account_id}", operation_id="getAccount")
async def get_account(
    owner: AuthenticatedOwner, session: FinancialSession, account_id: UUID
) -> AccountSummary:
    found = await account_summaries(session, owner, account_id=account_id, include_archived=True)
    if not found:
        raise HTTPException(status_code=404)
    return found[0]


@router.patch("/{account_id}", operation_id="updateAccount")
async def update_account(
    owner: AuthenticatedOwner, session: FinancialSession, account_id: UUID, update: AccountUpdate
) -> AccountSummary:
    renamed = await session.scalar(
        sql_update(Account)
        .where(Account.owner_id == owner, Account.id == account_id)
        .values(name=update.name)
        .returning(Account.id)
    )
    if renamed is None:
        raise HTTPException(status_code=404)
    # Keep a manual account's ledger name in step, as the manual-account rename does.
    await session.execute(
        sql_update(LedgerAccount)
        .where(LedgerAccount.owner_id == owner, LedgerAccount.account_id == account_id)
        .values(name=update.name)
    )
    return await get_account(owner, session, account_id)
