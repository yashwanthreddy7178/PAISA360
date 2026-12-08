from collections import defaultdict
from datetime import UTC, date, datetime
from decimal import Decimal, localcontext
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, model_validator
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from paisa360_api.debt_schedule import monthly_due_date
from paisa360_api.decimals import DecimalText
from paisa360_api.dependencies import AuthenticatedOwner, FinancialSession
from paisa360_api.financial import PRIVATE
from paisa360_api.manual_accounts import Amount, Name
from paisa360_api.modules.ledger.domain.entities import Currency
from paisa360_api.persistence.models import Goal, GoalContribution, User
from paisa360_api.transaction_management import Input

router = APIRouter(prefix="/goals")
GoalKind = Literal["custom", "emergency_fund", "debt_free"]


class GoalInput(Input):
    name: Name
    kind: GoalKind
    currency: Currency
    target_amount: Amount
    target_on: date
    monthly_assumption: Amount | None = None

    @model_validator(mode="after")
    def validate_target(self) -> GoalInput:
        if self.target_on < datetime.now(UTC).date() or Decimal(self.target_amount) <= 0:
            raise ValueError("Set a positive target amount and a current or future target date.")
        if self.monthly_assumption is not None and Decimal(self.monthly_assumption) <= 0:
            raise ValueError("The monthly assumption must be positive.")
        return self


class ContributionInput(Input):
    occurred_on: date
    amount: Amount

    @model_validator(mode="after")
    def validate_contribution(self) -> ContributionInput:
        if self.occurred_on > datetime.now(UTC).date() or Decimal(self.amount) <= 0:
            raise ValueError("Record a positive contribution on a current or past date.")
        return self


class GoalContributionView(BaseModel):
    id: UUID
    occurred_on: date
    amount: DecimalText


class GoalView(BaseModel):
    id: UUID
    name: str
    kind: GoalKind
    currency: Currency
    target_on: date | None
    target_amount: DecimalText
    monthly_assumption: DecimalText | None
    contributions: list[GoalContributionView]
    contributed: DecimalText
    progress_percent: DecimalText
    completed_on: date | None
    projected_on: date | None


def goal_view(goal: Goal, rows: list[GoalContribution], today: date) -> GoalView:
    contributed = Decimal(0)
    completed = None
    projected = None
    with localcontext() as context:
        context.prec = 50
        for row in rows:
            contributed += row.amount
            if completed is None and contributed >= goal.target_amount:
                completed = row.occurred_on
        if completed is None and goal.monthly_assumption is not None:
            remaining = goal.target_amount - contributed
            months, remainder = divmod(remaining, goal.monthly_assumption)
            installments = int(months) + bool(remainder)
            if installments <= (date.max.year - today.year) * 12 + 12 - today.month:
                projected = monthly_due_date(today, installments)
        percent = (contributed * 100 / goal.target_amount).quantize(Decimal("0.01"))
    return GoalView.model_validate(
        {
            "id": goal.id,
            "name": goal.name,
            "kind": goal.kind,
            "currency": goal.currency,
            "target_on": goal.target_on,
            "target_amount": goal.target_amount,
            "monthly_assumption": goal.monthly_assumption,
            "contributions": [
                GoalContributionView(id=row.id, occurred_on=row.occurred_on, amount=row.amount)
                for row in rows
            ],
            "contributed": contributed,
            "progress_percent": percent,
            "completed_on": completed,
            "projected_on": projected,
        }
    )


@router.get("", operation_id="listFinancialGoals")
async def list_goals(
    owner: AuthenticatedOwner, session: FinancialSession, response: Response
) -> list[GoalView]:
    goals = await session.scalars(
        select(Goal).where(Goal.owner_id == owner).order_by(Goal.name, Goal.id)
    )
    rows = await session.scalars(
        select(GoalContribution)
        .where(GoalContribution.owner_id == owner)
        .order_by(GoalContribution.occurred_on, GoalContribution.id)
    )
    contributions: dict[UUID, list[GoalContribution]] = defaultdict(list)
    for row in rows:
        contributions[row.goal_id].append(row)
    today = datetime.now(UTC).date()
    response.headers.update(PRIVATE)
    return [goal_view(goal, contributions[goal.id], today) for goal in goals]


@router.post("", status_code=201, operation_id="createFinancialGoal")
async def create_goal(
    owner: AuthenticatedOwner, session: FinancialSession, data: GoalInput, response: Response
) -> GoalView:
    await session.execute(insert(User).values(id=owner).on_conflict_do_nothing())
    goal = Goal(
        owner_id=owner,
        name=data.name,
        kind=data.kind,
        currency=data.currency,
        target_amount=Decimal(data.target_amount),
        target_on=data.target_on,
        monthly_assumption=Decimal(data.monthly_assumption) if data.monthly_assumption else None,
    )
    session.add(goal)
    await session.flush()
    response.headers.update(PRIVATE)
    return goal_view(goal, [], datetime.now(UTC).date())


@router.post("/{goal_id}/contributions", status_code=201, operation_id="recordGoalContribution")
async def contribute(
    goal_id: UUID,
    owner: AuthenticatedOwner,
    session: FinancialSession,
    data: ContributionInput,
    response: Response,
) -> GoalContributionView:
    if not await session.scalar(select(Goal.id).where(Goal.owner_id == owner, Goal.id == goal_id)):
        raise HTTPException(status_code=404)
    row = GoalContribution(
        owner_id=owner, goal_id=goal_id, occurred_on=data.occurred_on, amount=Decimal(data.amount)
    )
    session.add(row)
    await session.flush()
    response.headers.update(PRIVATE)
    return GoalContributionView(id=row.id, occurred_on=row.occurred_on, amount=row.amount)
