"""The owner's stored debts, for choosing where a lender's repayment schedule belongs."""

from typing import cast
from uuid import UUID

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import select

from paisa360_api.dependencies import AuthenticatedOwner, FinancialSession
from paisa360_api.modules.accounts.domain.entities import Currency
from paisa360_api.persistence.models import Debt

router = APIRouter(prefix="/debts")


class DebtSummary(BaseModel):
    id: UUID
    name: str
    currency: Currency


@router.get("", operation_id="listDebts")
async def list_debts(owner: AuthenticatedOwner, session: FinancialSession) -> list[DebtSummary]:
    rows = await session.scalars(
        select(Debt).where(Debt.owner_id == owner).order_by(Debt.name, Debt.id)
    )
    return [
        DebtSummary(id=row.id, name=row.name, currency=cast(Currency, row.currency)) for row in rows
    ]
