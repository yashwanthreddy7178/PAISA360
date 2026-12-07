import csv
import json
from base64 import b64decode
from binascii import Error as Base64Error
from datetime import date
from decimal import Decimal
from hashlib import sha256
from io import BytesIO, StringIO
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException
from pydantic import Field, ValidationError, model_validator
from pypdf import PdfReader
from pypdf.errors import PdfReadError
from sqlalchemy import select

from paisa360_api.dependencies import AuthenticatedOwner, FinancialSession
from paisa360_api.manual_accounts import Amount
from paisa360_api.modules.accounts.domain.money import Currency
from paisa360_api.persistence.models import AmortizationSchedule, Debt
from paisa360_api.statement_imports import MAX_BYTES, MAX_ROWS, RowError
from paisa360_api.transaction_management import Input

router = APIRouter(prefix="/loan-schedule-imports")
HEADER = ["due_date", "currency", "emi", "principal", "interest"]
STRATEGY = "imported_lender_schedule"


class ScheduleInput(Input):
    debt_id: UUID
    filename: str = Field(max_length=255, pattern=r"(?i:\.(csv|pdf))$")
    csv_text: str | None = Field(default=None, max_length=MAX_BYTES)
    pdf_base64: str | None = Field(default=None, max_length=4 * ((MAX_BYTES + 2) // 3))

    @model_validator(mode="after")
    def match_file_type(self) -> ScheduleInput:
        is_pdf = self.filename.lower().endswith(".pdf")
        if (self.pdf_base64 is not None) != is_pdf or (self.csv_text is None) != is_pdf:
            raise ValueError("Submit one payload matching the filename extension.")
        return self


class ConfirmSchedule(ScheduleInput):
    fingerprint: str = Field(pattern=r"^[0-9a-f]{64}$")
    pdf_values_reviewed: bool = False


class ScheduleRow(Input):
    due_date: date
    currency: Currency
    emi: Amount
    principal: Amount
    interest: Amount


class SchedulePreview(Input):
    fingerprint: str
    rows: list[ScheduleRow]
    errors: list[RowError]
    duplicate: bool = False
    fields_to_review: list[str] = Field(default_factory=list)


def extract_schedule_pdf(payload: str) -> str:
    try:
        file = b64decode(payload, validate=True)
        if len(file) > MAX_BYTES:
            raise HTTPException(status_code=413)
        if not file.startswith(b"%PDF-"):
            raise ValueError
        reader = PdfReader(BytesIO(file), strict=True)
        if reader.is_encrypted or not 1 <= len(reader.pages) <= 20:
            raise ValueError
        lines = (line for page in reader.pages for line in page.extract_text().splitlines())
        output = StringIO(newline="")
        writer = csv.writer(output)
        header_written = False
        for line in lines:
            fields = line.split()
            if not fields:
                continue
            if [field.lower() for field in fields] == HEADER:
                if not header_written:
                    writer.writerow(HEADER)
                    header_written = True
                continue
            writer.writerow(fields)
        if not header_written:
            raise ValueError
        return output.getvalue()
    except (Base64Error, PdfReadError, ValueError, RecursionError) as error:
        raise HTTPException(status_code=422, detail="Unsupported text PDF schedule.") from error


def parse_schedule(text: str, currency: str) -> SchedulePreview:
    if len(text.encode("utf-8")) > MAX_BYTES:
        raise HTTPException(status_code=413)
    rows: list[ScheduleRow] = []
    errors: list[RowError] = []
    reader = csv.reader(StringIO(text.removeprefix("\ufeff"), newline=""), strict=True)
    expected_totals: tuple[Decimal, ...] | None = None
    try:
        if next(reader, None) != HEADER:
            raise HTTPException(status_code=422, detail="Invalid loan schedule CSV header.")
        for index, row in enumerate(reader, start=1):
            if index > MAX_ROWS + 1:
                raise HTTPException(status_code=413)
            try:
                if len(row) != len(HEADER) or expected_totals is not None:
                    raise ValueError
                is_total = row[0] == "TOTAL"
                if is_total:
                    row[0] = date.min.isoformat()
                item = ScheduleRow.model_validate(dict(zip(HEADER, row, strict=True)))
                amounts = tuple(
                    Decimal(value) for value in (item.emi, item.principal, item.interest)
                )
                emi, principal, interest = amounts
                if (
                    item.currency != currency
                    or min(amounts) < 0
                    or emi <= 0
                    or emi != principal + interest
                ):
                    raise ValueError
                if is_total:
                    expected_totals = amounts
                elif rows and item.due_date <= rows[-1].due_date:
                    raise ValueError
                else:
                    rows.append(item)
            except ValidationError, ValueError:
                errors.append(
                    RowError(
                        line=reader.line_num, message="Review date, currency or repayment amounts."
                    )
                )
    except csv.Error:
        errors.append(RowError(line=reader.line_num, message="Malformed CSV quoting."))
    totals = tuple(
        sum((Decimal(getattr(row, field)) for row in rows), Decimal(0))
        for field in ("emi", "principal", "interest")
    )
    if expected_totals is None or totals != expected_totals:
        errors.append(
            RowError(line=reader.line_num, message="Repayments do not match the source TOTAL row.")
        )
    canonical = [
        [
            row.due_date.isoformat(),
            row.currency,
            *(
                format(Decimal(getattr(row, field)).normalize(), "f")
                for field in ("emi", "principal", "interest")
            ),
        ]
        for row in rows
    ]
    fingerprint = sha256(json.dumps(canonical, separators=(",", ":")).encode()).hexdigest()
    return SchedulePreview(fingerprint=fingerprint, rows=rows, errors=errors)


async def schedule_for_owner(
    data: ScheduleInput, owner: UUID, session: FinancialSession, *, lock: bool
) -> SchedulePreview:
    # A closed debt keeps its schedules but takes no new ones.
    query = select(Debt).filter_by(id=data.debt_id, owner_id=owner, closed_on=None)
    debt = await session.scalar(query)
    if debt is None:
        raise HTTPException(status_code=404)
    if data.pdf_base64 is not None:
        preview = parse_schedule(extract_schedule_pdf(data.pdf_base64), debt.currency)
        preview.fields_to_review = list(HEADER)
    else:
        assert data.csv_text is not None
        preview = parse_schedule(data.csv_text, debt.currency)
    if lock and await session.scalar(query.with_for_update()) is None:
        raise HTTPException(status_code=404)
    existing = await session.scalar(
        select(AmortizationSchedule.id)
        .filter_by(owner_id=owner, debt_id=data.debt_id, strategy=STRATEGY)
        .where(AmortizationSchedule.inputs["fingerprint"].astext == preview.fingerprint)
    )
    preview.duplicate = existing is not None
    return preview


@router.post("/preview", operation_id="previewLoanScheduleImport")
async def preview_schedule(
    data: ScheduleInput, owner: AuthenticatedOwner, session: FinancialSession
) -> SchedulePreview:
    return await schedule_for_owner(data, owner, session, lock=False)


@router.post("/confirm", operation_id="confirmLoanScheduleImport")
async def confirm_schedule(
    data: ConfirmSchedule, owner: AuthenticatedOwner, session: FinancialSession
) -> int:
    preview = await schedule_for_owner(data, owner, session, lock=True)
    if preview.errors or not preview.rows or preview.fingerprint != data.fingerprint:
        raise HTTPException(status_code=422, detail="Confirm a valid loan schedule preview.")
    if preview.fields_to_review and not data.pdf_values_reviewed:
        raise HTTPException(status_code=422, detail="Review the extracted PDF values.")
    if preview.duplicate:
        return 0
    session.add(
        AmortizationSchedule(
            id=uuid4(),
            owner_id=owner,
            debt_id=data.debt_id,
            as_of=preview.rows[0].due_date,
            strategy=STRATEGY,
            inputs=preview.model_dump(mode="json", include={"rows", "fingerprint"}),
        )
    )
    return len(preview.rows)
