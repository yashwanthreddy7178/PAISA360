import csv
from datetime import UTC, datetime
from decimal import Decimal
from hashlib import sha256
from io import StringIO
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException
from pydantic import Field, ValidationError
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from paisa360_api.api_types import Input
from paisa360_api.dependencies import AuthenticatedOwner, FinancialSession
from paisa360_api.modules.accounts.domain.money import Currency
from paisa360_api.modules.accounts.manual import manual_accounts
from paisa360_api.modules.transactions.routes import ManualTransaction, record_activity
from paisa360_api.persistence.models import Account, StatementImport

router = APIRouter(prefix="/statement-imports")
HEADER = ["date", "amount", "currency", "kind", "merchant"]
MAX_BYTES = 256_000
MAX_ROWS = 1000


class StatementInput(Input):
    account_id: UUID
    filename: str = Field(max_length=255, pattern=r"(?i:\.csv)$")
    csv_text: str = Field(max_length=MAX_BYTES)


class ConfirmStatement(StatementInput):
    fingerprint: str = Field(pattern=r"^[0-9a-f]{64}$")


class StatementRow(Input):
    line: int
    currency: Currency
    transaction: ManualTransaction


class RowError(Input):
    line: int
    message: str


class Preview(Input):
    fingerprint: str
    rows: list[StatementRow]
    errors: list[RowError]
    duplicate: bool = False


def parse_statement(data: StatementInput, account: Account) -> Preview:
    content = data.csv_text.encode("utf-8")
    if len(content) > MAX_BYTES:
        raise HTTPException(status_code=413)
    result = Preview(fingerprint=sha256(content).hexdigest(), rows=[], errors=[])
    reader = csv.reader(StringIO(data.csv_text.removeprefix("\ufeff"), newline=""), strict=True)
    try:
        if next(reader, None) != HEADER:
            raise HTTPException(status_code=422, detail="Invalid statement CSV header.")
        for index, row in enumerate(reader, start=1):
            if index > MAX_ROWS:
                raise HTTPException(status_code=413)
            line = reader.line_num
            if len(row) != len(HEADER) or "\x00" in "".join(row):
                result.errors.append(RowError(line=line, message="Invalid CSV row."))
                continue
            day, amount, currency, kind, merchant = row
            try:
                parsed = StatementRow.model_validate(
                    {
                        "line": line,
                        "currency": currency,
                        "transaction": {
                            "account_id": data.account_id,
                            "effective_date": day,
                            "amount": amount,
                            "kind": kind,
                            "merchant": merchant,
                        },
                    }
                )
            except ValidationError:
                result.errors.append(RowError(line=line, message="Invalid transaction fields."))
                continue
            if (
                parsed.currency != account.currency
                or Decimal(parsed.transaction.amount) <= 0
                or account.opened_on is None
                or not account.opened_on
                <= parsed.transaction.effective_date
                <= datetime.now(UTC).date()
            ):
                result.errors.append(
                    RowError(line=line, message="Invalid account currency, amount or date.")
                )
                continue
            result.rows.append(parsed)
    except csv.Error:
        result.errors.append(RowError(line=reader.line_num, message="Malformed CSV quoting."))
    return result


async def parse_for_owner(data: StatementInput, owner: UUID, session: FinancialSession) -> Preview:
    query = manual_accounts(owner).where(Account.id == data.account_id, Account.closed_on.is_(None))
    account = await session.scalar(query)
    if account is None:
        raise HTTPException(status_code=404)
    return parse_statement(data, account)


@router.post("/preview", operation_id="previewStatementImport")
async def preview_statement(
    data: StatementInput, owner: AuthenticatedOwner, session: FinancialSession
) -> Preview:
    preview = await parse_for_owner(data, owner, session)
    preview.duplicate = (
        await session.scalar(
            select(StatementImport.id).filter_by(
                owner_id=owner, account_id=data.account_id, content_fingerprint=preview.fingerprint
            )
        )
        is not None
    )
    return preview


@router.post("/confirm", operation_id="confirmStatementImport")
async def confirm_statement(
    data: ConfirmStatement, owner: AuthenticatedOwner, session: FinancialSession
) -> int:
    preview = await parse_for_owner(data, owner, session)
    if preview.errors or not preview.rows or data.fingerprint != preview.fingerprint:
        raise HTTPException(status_code=422, detail="Confirm a valid statement preview.")
    account = await session.scalar(
        manual_accounts(owner)
        .where(Account.id == data.account_id, Account.closed_on.is_(None))
        .with_for_update(of=Account)
    )
    if account is None:
        raise HTTPException(status_code=404)
    import_id = await session.scalar(
        insert(StatementImport)
        .values(
            id=uuid4(),
            owner_id=owner,
            account_id=data.account_id,
            content_fingerprint=preview.fingerprint,
            status="committed",
        )
        .on_conflict_do_nothing(index_elements=["owner_id", "account_id", "content_fingerprint"])
        .returning(StatementImport.id)
    )
    if import_id is None:
        return 0
    for row in preview.rows:
        await record_activity(session, owner, row.transaction, import_id=import_id)
    return len(preview.rows)
