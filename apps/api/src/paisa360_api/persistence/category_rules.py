from datetime import date
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from paisa360_api.persistence.models import Category, Rule


def merchant_key(merchant: str) -> str:
    return " ".join(merchant.split()).casefold()


async def classify(
    session: AsyncSession,
    owner: UUID,
    merchant: str,
    kind: str,
    effective_date: date,
) -> UUID | None:
    matched = await session.scalar(
        select(Rule.category_id)
        .join(Category, (Category.owner_id == Rule.owner_id) & (Category.id == Rule.category_id))
        .where(
            Rule.owner_id == owner,
            Category.kind == kind,
            Rule.criteria["merchant"].astext == merchant_key(merchant),
            Rule.effective_from <= effective_date,
            or_(Rule.effective_to.is_(None), Rule.effective_to > effective_date),
        )
        .order_by(Rule.priority.desc(), Rule.effective_from.desc(), Rule.id)
        .limit(1)
    )
    return matched
