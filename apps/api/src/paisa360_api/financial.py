import csv
import io
import json
from datetime import UTC, datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.encoders import jsonable_encoder

from paisa360_api.decimals import fixed_point
from paisa360_api.dependencies import (
    ApiDependencies,
    AuthenticatedOwner,
    FinancialRecord,
)

router = APIRouter()
PRIVATE = {"Cache-Control": "private, no-store"}


async def read_owned_record(
    request: Request, response: Response, resource: FinancialRecord, owner: UUID, record_id: UUID
) -> dict[str, object]:
    dependencies: ApiDependencies = request.app.state.dependencies
    if dependencies.read_financial_record is None:
        raise HTTPException(status_code=503)
    record = await dependencies.read_financial_record(resource, owner, record_id)
    if record is None:
        raise HTTPException(status_code=404)
    response.headers.update(PRIVATE)
    # Untyped records skip DecimalText, so amounts are formatted here.
    return {
        key: fixed_point(value) if isinstance(value, Decimal) else value
        for key, value in record.items()
    }


@router.get("/imports/{import_id}", operation_id="getImport")
async def get_import(
    owner: AuthenticatedOwner, request: Request, response: Response, import_id: UUID
) -> dict[str, object]:
    return await read_owned_record(request, response, "imports", owner, import_id)


@router.get("/connections/{connection_id}", operation_id="getConnection")
async def get_connection(
    owner: AuthenticatedOwner, request: Request, response: Response, connection_id: UUID
) -> dict[str, object]:
    return await read_owned_record(request, response, "provider_connections", owner, connection_id)


def csv_cell(value: object) -> object:
    if isinstance(value, Decimal):
        return fixed_point(value)
    if isinstance(value, (list, dict)):
        return json.dumps(jsonable_encoder(value), ensure_ascii=False)
    if isinstance(value, str) and (
        value.startswith(("\t", "\r", "\n"))
        or value.lstrip().startswith(("=", "+", "-", "@", "＝", "＋", "－", "＠"))
    ):
        return "'" + value
    return jsonable_encoder(value)


def serialize_csv(records: dict[str, list[dict[str, object]]], exported_at: str) -> str:
    output = io.StringIO(newline="")
    fields = sorted({field for rows in records.values() for row in rows for field in row})
    writer = csv.DictWriter(output, fieldnames=["record_type", "exported_at", *fields])
    writer.writeheader()
    for name, rows in records.items():
        for row in rows:
            writer.writerow(
                {
                    "record_type": name,
                    "exported_at": exported_at,
                    **{field: csv_cell(value) for field, value in row.items()},
                }
            )
    return output.getvalue()


@router.get("/exports/financial", operation_id="exportFinancialData")
async def export_financial_data(
    owner: AuthenticatedOwner, request: Request, format: Literal["csv", "json"] = "json"
) -> Response:
    dependencies: ApiDependencies = request.app.state.dependencies
    if dependencies.read_export is None:
        raise HTTPException(status_code=503)
    records = await dependencies.read_export(owner)
    exported_at = datetime.now(UTC).isoformat()
    if format == "csv":
        content = serialize_csv(records, exported_at)
        media_type = "text/csv"
    else:
        content = json.dumps(
            jsonable_encoder(
                {"schema_version": 1, "exported_at": exported_at, "records": records},
                custom_encoder={Decimal: fixed_point},
            ),
            ensure_ascii=False,
        )
        media_type = "application/json"
    return Response(
        content,
        media_type=media_type,
        headers={
            **PRIVATE,
            "Content-Disposition": f'attachment; filename="paisa360-financial.{format}"',
            "X-Content-Type-Options": "nosniff",
        },
    )
