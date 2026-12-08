from datetime import date
from decimal import Decimal
from typing import Annotated, cast
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select

from paisa360_api.api_types import Amount, Input, Name
from paisa360_api.decimals import DecimalText
from paisa360_api.dependencies import AuthenticatedOwner, FinancialSession
from paisa360_api.modules.accounts.manual import manual_accounts
from paisa360_api.modules.ledger.domain.entities import Currency
from paisa360_api.modules.transactions.routes import ManualTransaction, record_activity
from paisa360_api.persistence.models import Account, Income

router = APIRouter(prefix="/payroll")


class Deduction(Input):
    name: Name
    amount: Amount


class PayrollCreate(Input):
    account_id: UUID
    period_start: date
    period_end: date
    expected_on: date
    gross: Amount
    deductions: Annotated[list[Deduction], Field(max_length=50)]
    net: Amount


class Receipt(Input):
    received_on: date


class PayrollView(BaseModel):
    id: UUID
    account_id: UUID
    period_start: date
    period_end: date
    expected_on: date
    received_on: date | None
    gross: DecimalText
    deductions: list[Deduction]
    net: DecimalText
    currency: Currency


def payroll_view(row: Income) -> PayrollView:
    assert (
        row.account_id is not None and row.period_start is not None and row.period_end is not None
    )
    assert row.gross is not None and row.deductions is not None
    return PayrollView(
        id=row.id,
        account_id=row.account_id,
        period_start=row.period_start,
        period_end=row.period_end,
        expected_on=row.expected_on,
        received_on=row.received_on,
        gross=row.gross,
        deductions=[Deduction.model_validate(item) for item in row.deductions],
        net=row.expected_amount,
        currency=cast(Currency, row.currency),
    )


@router.post("", status_code=201, operation_id="createPayroll")
async def create_payroll(
    owner: AuthenticatedOwner,
    session: FinancialSession,
    data: PayrollCreate,
) -> PayrollView:
    gross, net = Decimal(data.gross), Decimal(data.net)
    deductions = [Decimal(item.amount) for item in data.deductions]
    if (
        data.period_start > data.period_end
        or net <= 0
        or any(amount < 0 for amount in deductions)
        or gross - sum(deductions) != net
    ):
        raise HTTPException(status_code=422)
    result = (
        await session.execute(
            manual_accounts(owner).where(Account.id == data.account_id).with_for_update(of=Account),
        )
    ).one_or_none()
    if result is None:
        raise HTTPException(status_code=404)
    account, ledger = result
    if ledger.kind != "asset" or account.closed_on is not None:
        raise HTTPException(status_code=422)
    row = Income(
        id=uuid4(),
        owner_id=owner,
        currency=account.currency,
        expected_amount=net,
        expected_on=data.expected_on,
        account_id=account.id,
        period_start=data.period_start,
        period_end=data.period_end,
        gross=gross,
        deductions=[item.model_dump() for item in data.deductions],
    )
    session.add(row)
    return payroll_view(row)


@router.get("", operation_id="listPayroll")
async def list_payroll(owner: AuthenticatedOwner, session: FinancialSession) -> list[PayrollView]:
    rows = await session.scalars(
        select(Income)
        .where(
            Income.owner_id == owner,
            Income.account_id.is_not(None),
        )
        .order_by(Income.expected_on.desc(), Income.id)
    )
    return [payroll_view(row) for row in rows]


@router.put("/{payroll_id}/receipt", operation_id="receivePayroll")
async def receive_payroll(
    owner: AuthenticatedOwner,
    session: FinancialSession,
    payroll_id: UUID,
    data: Receipt,
) -> PayrollView:
    row = await session.scalar(
        select(Income)
        .where(
            Income.owner_id == owner,
            Income.id == payroll_id,
            Income.account_id.is_not(None),
        )
        .with_for_update()
    )
    if row is None:
        raise HTTPException(status_code=404)
    if row.received_on is not None:
        if row.received_on != data.received_on:
            raise HTTPException(status_code=409)
        return payroll_view(row)
    assert row.account_id is not None
    _, row.entry_id = await record_activity(
        session,
        owner,
        ManualTransaction(
            account_id=row.account_id,
            effective_date=data.received_on,
            kind="income",
            amount=format(row.expected_amount, "f"),
            merchant="Payroll",
        ),
    )
    row.received_on = data.received_on
    return payroll_view(row)
