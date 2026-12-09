from __future__ import annotations

import json
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from plaid.api import plaid_api  # type: ignore[import-untyped]
from plaid.exceptions import ApiException  # type: ignore[import-untyped]
from plaid.model.country_code import CountryCode  # type: ignore[import-untyped]
from plaid.model.item_get_request import ItemGetRequest  # type: ignore[import-untyped]
from plaid.model.item_public_token_exchange_request import (  # type: ignore[import-untyped]
    ItemPublicTokenExchangeRequest,
)
from plaid.model.item_remove_request import ItemRemoveRequest  # type: ignore[import-untyped]
from plaid.model.link_token_create_request import LinkTokenCreateRequest  # type: ignore[import-untyped]
from plaid.model.link_token_create_request_user import (  # type: ignore[import-untyped]
    LinkTokenCreateRequestUser,
)
from plaid.model.link_token_transactions import LinkTokenTransactions  # type: ignore[import-untyped]
from plaid.model.products import Products  # type: ignore[import-untyped]
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, SecretStr, ValidationError
from sqlalchemy.exc import SQLAlchemyError
from urllib3.exceptions import HTTPError

from paisa360_api.auth import NO_STORE
from paisa360_api.config import Settings
from paisa360_api.dependencies import AuthenticatedOwner
from paisa360_api.errors import problem_response, problem_responses
from paisa360_api.modules.plaid.client import plaid_client
from paisa360_api.modules.plaid.connections import (
    PlaidConnections,
    PlaidConnectionSummary,
    PlaidConnectionUnavailable,
    PlaidRepairIncomplete,
)
from paisa360_api.modules.plaid.exchange import (
    PlaidExchange,
    PlaidExchangeConflict,
    PlaidItem,
    PlaidItemExists,
)

router = APIRouter(prefix="/plaid")
# Transaction history to request when a bank is first linked: Plaid's maximum, two years. It
# can't be changed for an existing Item, and on the Trial plan linking a bank again to get
# more history would use up another Item (PFA1-135).
HISTORY_DAYS = 730
# Consented when a bank is first linked, and neither fetched nor billed until Paisa360 calls
# their endpoints. Unlike products, they don't hide banks that lack them, and they spare a
# re-consent in Link when the debts and investments pages start using Plaid (PFA1-135).
CONSENTED_LATER = ("investments", "liabilities")
logger = logging.getLogger(__name__)


class PlaidLinkToken(BaseModel):
    link_token: str = Field(min_length=1, repr=False)
    expiration: AwareDatetime


class PlaidCapabilities(BaseModel):
    transactions: bool
    liabilities: bool
    investments: bool


class PlaidExchangeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    public_token: SecretStr = Field(min_length=1, max_length=512)
    # The bank Link connected, from Link's onSuccess metadata. When the owner already has an
    # active connection to it, the token isn't exchanged, so no Plaid Item is used up.
    institution_id: str | None = Field(
        default=None, min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_]+$"
    )
    # The owner chose to connect that bank again, such as a second login at the same bank.
    link_again: bool = False


class PlaidExchangeResult(BaseModel):
    connection_id: UUID


@router.get(
    "/capabilities",
    operation_id="getPlaidCapabilities",
    responses=problem_responses(401),
)
def get_plaid_capabilities(
    _owner_id: AuthenticatedOwner, request: Request, response: Response
) -> PlaidCapabilities:
    response.headers.update(NO_STORE)
    return PlaidCapabilities(
        transactions=request.app.state.plaid_exchange is not None,
        liabilities=False,
        investments=False,
    )


class PlaidLink:
    def __init__(self, settings: Settings, *, redirect_uri: str, webhook_url: str) -> None:
        self._provider = plaid_api.PlaidApi(plaid_client(settings))
        self._redirect_uri = redirect_uri
        self._webhook_url = webhook_url

    @classmethod
    def from_settings(cls, settings: Settings) -> PlaidLink | None:
        if not (
            settings.plaid_client_id
            and settings.plaid_secret
            and settings.plaid_redirect_uri
            and settings.plaid_webhook_url
        ):
            return None
        return cls(
            settings,
            redirect_uri=settings.plaid_redirect_uri,
            webhook_url=settings.plaid_webhook_url,
        )

    def create_token(self, owner_id: UUID, access_token: str | None = None) -> PlaidLinkToken:
        payload = LinkTokenCreateRequest(
            client_name="Paisa360",
            language="en",
            country_codes=[CountryCode("US")],
            user=LinkTokenCreateRequestUser(client_user_id=str(owner_id)),
            redirect_uri=self._redirect_uri,
            webhook=self._webhook_url,
        )
        if access_token is None:
            payload.products = [Products("transactions")]
            payload.transactions = LinkTokenTransactions(days_requested=HISTORY_DAYS)
            payload.additional_consented_products = [
                Products(product) for product in CONSENTED_LATER
            ]
        else:
            payload.access_token = access_token
        result = self._provider.link_token_create(payload, _request_timeout=(3, 10))
        return PlaidLinkToken(link_token=result["link_token"], expiration=result["expiration"])

    def redeem_token(self, public_token: str) -> PlaidItem:
        result = self._provider.item_public_token_exchange(
            ItemPublicTokenExchangeRequest(public_token=public_token), _request_timeout=(3, 10)
        )
        access_token = result["access_token"]
        item_id = result["item_id"]
        if not isinstance(access_token, str) or not access_token or not isinstance(item_id, str):
            raise ValueError("Plaid exchange returned an invalid credential.")
        item = self._item(access_token)
        institution_id = item.get("institution_id")
        if (
            not item_id
            or item.get("item_id") != item_id
            or not isinstance(institution_id, str)
            or not institution_id
        ):
            raise ValueError("Plaid did not return the expected institution connection.")
        name = item.get("institution_name")
        return PlaidItem(
            item_id,
            access_token,
            institution_id,
            name if isinstance(name, str) and name else institution_id,
            self._expiry(item),
        )

    def _item(self, access_token: str) -> dict[str, object]:
        return dict(
            self._provider.item_get(
                ItemGetRequest(access_token=access_token), _request_timeout=(3, 10)
            )["item"].to_dict()
        )

    @staticmethod
    def _expiry(item: dict[str, object]) -> datetime | None:
        expiry = item.get("consent_expiration_time")
        if isinstance(expiry, datetime) and expiry.utcoffset() is not None:
            return expiry
        return None

    def check_item(self, access_token: str) -> tuple[bool, datetime | None]:
        item = self._item(access_token)
        return item.get("error") is None, self._expiry(item)

    def remove_item(self, access_token: str) -> None:
        try:
            self._provider.item_remove(
                ItemRemoveRequest(access_token=access_token), _request_timeout=(3, 10)
            )
        except ApiException as exc:
            try:
                body = json.loads(exc.body or "{}")
            except ValueError, TypeError:
                body = {}
            if not isinstance(body, dict) or body.get("error_code") != "ITEM_NOT_FOUND":
                raise


def connection_services(request: Request) -> tuple[PlaidConnections, PlaidLink]:
    service: PlaidConnections | None = request.app.state.plaid_connections
    provider: PlaidLink | None = request.app.state.plaid_link
    if service is None or provider is None:
        raise HTTPException(status_code=503)
    return service, provider


@asynccontextmanager
async def connection_errors() -> AsyncIterator[None]:
    try:
        yield
    except PlaidConnectionUnavailable:
        raise HTTPException(status_code=404) from None
    except PlaidRepairIncomplete:
        raise HTTPException(status_code=409) from None
    except ApiException, HTTPError, KeyError, ValueError:
        raise HTTPException(status_code=502) from None
    except SQLAlchemyError as error:
        log_database_error(error)
        raise HTTPException(status_code=503) from None


def log_database_error(error: SQLAlchemyError) -> None:
    # A missing owner row or grant also lands here, so name the database error. Log only its
    # class and SQLSTATE: the message can quote stored values.
    sqlstate = getattr(getattr(error, "orig", None), "sqlstate", None)
    logger.warning(
        "Plaid database write failed with %s (SQLSTATE %s).", type(error).__name__, sqlstate
    )


@router.get(
    "/connections",
    operation_id="listPlaidConnections",
    responses=problem_responses(401, 503),
)
async def list_plaid_connections(
    owner_id: AuthenticatedOwner, request: Request, response: Response
) -> list[PlaidConnectionSummary]:
    service, _ = connection_services(request)
    async with connection_errors():
        result = await service.list(owner_id)
    response.headers.update(NO_STORE)
    return result


@router.post(
    "/connections/{connection_id}/repair-token",
    operation_id="createPlaidRepairToken",
    responses=problem_responses(401, 404, 422, 502, 503),
)
async def create_plaid_repair_token(
    owner_id: AuthenticatedOwner, connection_id: UUID, request: Request, response: Response
) -> PlaidLinkToken:
    service, provider = connection_services(request)
    async with connection_errors():
        grant = await service.repair_token(owner_id, connection_id, provider.create_token)
    if grant.expiration <= datetime.now(UTC):
        raise HTTPException(status_code=502)
    response.headers.update(NO_STORE)
    return grant


@router.post(
    "/connections/{connection_id}/repair",
    operation_id="completePlaidRepair",
    status_code=204,
    responses=problem_responses(401, 404, 409, 422, 502, 503),
)
async def complete_plaid_repair(
    owner_id: AuthenticatedOwner, connection_id: UUID, request: Request
) -> Response:
    service, provider = connection_services(request)
    async with connection_errors():
        await service.complete_repair(owner_id, connection_id, provider.check_item)
    return Response(status_code=204, headers=NO_STORE)


@router.delete(
    "/connections/{connection_id}",
    operation_id="disconnectPlaidConnection",
    status_code=204,
    responses=problem_responses(401, 404, 422, 502, 503),
)
async def disconnect_plaid_connection(
    owner_id: AuthenticatedOwner, connection_id: UUID, request: Request
) -> Response:
    service, provider = connection_services(request)
    async with connection_errors():
        await service.disconnect(owner_id, connection_id, provider.remove_item)
    return Response(status_code=204, headers=NO_STORE)


@router.post(
    "/link-token",
    operation_id="createPlaidLinkToken",
    responses=problem_responses(401, 502, 503),
)
def create_plaid_link_token(
    owner_id: AuthenticatedOwner, request: Request, response: Response
) -> PlaidLinkToken:
    """Create a Link token for the authenticated owner session."""
    plaid_link: PlaidLink | None = request.app.state.plaid_link
    if plaid_link is None:
        raise HTTPException(status_code=503)
    try:
        grant = plaid_link.create_token(owner_id)
    except ApiException, HTTPError, ValidationError, KeyError:
        raise HTTPException(status_code=502) from None
    if grant.expiration <= datetime.now(UTC):
        raise HTTPException(status_code=502)
    response.headers.update(NO_STORE)
    return grant


@router.post(
    "/exchange-public-token",
    operation_id="exchangePlaidPublicToken",
    response_model=PlaidExchangeResult,
    responses=problem_responses(401, 409, 422, 502, 503),
)
async def exchange_plaid_public_token(
    payload: PlaidExchangeRequest,
    owner_id: AuthenticatedOwner,
    request: Request,
    response: Response,
) -> PlaidExchangeResult | JSONResponse:
    exchange: PlaidExchange | None = request.app.state.plaid_exchange
    if exchange is None:
        raise HTTPException(status_code=503)
    try:
        connection_id = await exchange.exchange(
            owner_id,
            payload.public_token.get_secret_value(),
            bank_id=payload.institution_id,
            link_again=payload.link_again,
        )
    except PlaidItemExists:
        # The web app asks the owner whether to connect this bank again.
        return problem_response(409, "PLAID_ITEM_EXISTS", NO_STORE)
    except PlaidExchangeConflict:
        raise HTTPException(status_code=409) from None
    except ApiException, HTTPError, KeyError, ValueError:
        raise HTTPException(status_code=502) from None
    except SQLAlchemyError as error:
        log_database_error(error)
        raise HTTPException(status_code=503) from None
    response.headers.update(NO_STORE)
    return PlaidExchangeResult(connection_id=connection_id)
