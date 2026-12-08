from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal, localcontext
from typing import Annotated, Literal
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from paisa360_api.debt_schedule import calendar_month, monthly_due_date
from paisa360_api.decimals import DecimalText
from paisa360_api.dependencies import AuthenticatedOwner, FinancialSession
from paisa360_api.financial import PRIVATE
from paisa360_api.manual_accounts import Amount, Name
from paisa360_api.modules.ledger.domain.entities import Currency
from paisa360_api.persistence.models import BillSchedule, BillSettlement, User
from paisa360_api.transaction_management import Input

router = APIRouter(prefix="/bills")
Recurrence = Literal["once", "weekly", "monthly"]
HORIZON = timedelta(days=30)


class BillInput(Input):
    name: Name
    amount: Amount
    currency: Currency
    first_due_on: date
    recurrence: Recurrence
    time_zone: Annotated[str, Field(min_length=1, max_length=128)]
    reminder_days: Annotated[int, Field(ge=0, le=30)]
    reminders_enabled: bool

    @model_validator(mode="after")
    def validate_bill(self) -> BillInput:
        try:
            ZoneInfo(self.time_zone)
        except (ValueError, ZoneInfoNotFoundError) as error:
            raise ValueError("Choose a valid IANA time zone.") from error
        if Decimal(self.amount) <= 0:
            raise ValueError("Set a positive amount.")
        return self


class BillView(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    name: str
    amount: DecimalText
    currency: Currency
    first_due_on: date
    recurrence: Recurrence
    time_zone: str
    reminder_days: int
    reminders_enabled: bool


class BillOccurrence(BaseModel):
    bill_id: UUID
    due_on: date
    status: Literal["upcoming", "due", "overdue", "paid"]
    reminder_on: date | None
    reminder_active: bool


class BillDashboard(BaseModel):
    schedules: list[BillView]
    occurrences: list[BillOccurrence]
    upcoming_by_currency: dict[Currency, DecimalText]
    overdue_by_currency: dict[Currency, DecimalText]


def due_dates(bill: BillView, end: date) -> list[date]:
    first = bill.first_due_on
    if first > end:
        return []
    if bill.recurrence == "once":
        return [first]
    if bill.recurrence == "weekly":
        return [first + timedelta(weeks=week) for week in range((end - first).days // 7 + 1)]
    return [
        due
        for month in range(calendar_month(end) - calendar_month(first) + 1)
        if (due := monthly_due_date(first, month)) <= end
    ]


def occurrence(bill: BillView, due: date, today: date, paid: bool) -> BillOccurrence:
    status: Literal["upcoming", "due", "overdue", "paid"]
    if paid:
        status = "paid"
    elif due < today:
        status = "overdue"
    elif due == today:
        status = "due"
    else:
        status = "upcoming"
    reminder_on = (
        date.fromordinal(max(1, due.toordinal() - bill.reminder_days))
        if bill.reminders_enabled
        else None
    )
    return BillOccurrence(
        bill_id=bill.id,
        due_on=due,
        status=status,
        reminder_on=reminder_on,
        reminder_active=not paid and reminder_on is not None and reminder_on <= today,
    )


def bill_dashboard(
    schedules: list[BillView], paid: set[tuple[UUID, date]], now: datetime
) -> BillDashboard:
    occurrences = []
    upcoming: dict[Currency, Decimal] = defaultdict(Decimal)
    overdue: dict[Currency, Decimal] = defaultdict(Decimal)
    with localcontext() as context:
        context.prec = 50
        for bill in schedules:
            today = now.astimezone(ZoneInfo(bill.time_zone)).date()
            for due in due_dates(bill, today + HORIZON):
                item = occurrence(bill, due, today, (bill.id, due) in paid)
                if item.status == "paid" and due < today - HORIZON:
                    continue
                occurrences.append(item)
                if item.status == "overdue":
                    overdue[bill.currency] += bill.amount
                elif item.status in ("due", "upcoming"):
                    upcoming[bill.currency] += bill.amount
    return BillDashboard(
        schedules=schedules,
        occurrences=sorted(occurrences, key=lambda item: (item.due_on, item.bill_id)),
        upcoming_by_currency=upcoming,
        overdue_by_currency=overdue,
    )


@router.get("", operation_id="listBillReminders")
async def list_bills(
    owner: AuthenticatedOwner, session: FinancialSession, response: Response
) -> BillDashboard:
    rows = await session.scalars(
        select(BillSchedule).where(BillSchedule.owner_id == owner).order_by(BillSchedule.name)
    )
    settlements = await session.execute(
        select(BillSettlement.bill_id, BillSettlement.due_on).where(
            BillSettlement.owner_id == owner
        )
    )
    response.headers.update(PRIVATE)
    return bill_dashboard(
        [BillView.model_validate(row) for row in rows],
        {(bill_id, due_on) for bill_id, due_on in settlements},
        datetime.now(UTC),
    )


async def add_bill(session: AsyncSession, owner: UUID, data: BillInput) -> BillView:
    """Store a bill schedule in the caller's transaction."""
    await session.execute(insert(User).values(id=owner).on_conflict_do_nothing())
    bill = BillSchedule(
        owner_id=owner, **data.model_dump(exclude={"amount"}), amount=Decimal(data.amount)
    )
    session.add(bill)
    await session.flush()
    return BillView.model_validate(bill)


@router.post("", status_code=201, operation_id="createBillReminder")
async def create_bill(
    owner: AuthenticatedOwner, session: FinancialSession, data: BillInput, response: Response
) -> BillView:
    bill = await add_bill(session, owner, data)
    response.headers.update(PRIVATE)
    return bill


@router.put("/{bill_id}/reminders", status_code=204, operation_id="updateBillReminderPreference")
async def update_reminders(
    bill_id: UUID, enabled: bool, owner: AuthenticatedOwner, session: FinancialSession
) -> Response:
    row = await session.scalar(
        select(BillSchedule).where(BillSchedule.owner_id == owner, BillSchedule.id == bill_id)
    )
    if row is None:
        raise HTTPException(status_code=404)
    row.reminders_enabled = enabled
    return Response(status_code=204, headers=PRIVATE)


@router.put("/{bill_id}/occurrences/{due_on}/paid", status_code=204, operation_id="recordBillPaid")
async def record_paid(
    bill_id: UUID, due_on: date, owner: AuthenticatedOwner, session: FinancialSession
) -> Response:
    row = await session.scalar(
        select(BillSchedule).where(BillSchedule.owner_id == owner, BillSchedule.id == bill_id)
    )
    if row is None:
        raise HTTPException(status_code=404)
    bill = BillView.model_validate(row)
    today = datetime.now(ZoneInfo(bill.time_zone)).date()
    if due_on > today + HORIZON or due_on not in due_dates(bill, due_on):
        raise HTTPException(status_code=404)
    await session.execute(
        insert(BillSettlement)
        .values(owner_id=owner, bill_id=bill_id, due_on=due_on)
        .on_conflict_do_nothing(index_elements=["owner_id", "bill_id", "due_on"])
    )
    return Response(status_code=204, headers=PRIVATE)
