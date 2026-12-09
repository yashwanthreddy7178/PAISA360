import logging
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import replace
from typing import Literal

from fastapi import APIRouter, FastAPI
from pydantic import BaseModel
from sqlalchemy import text

from paisa360_api.auth import OwnerAuth
from paisa360_api.auth import router as auth_router
from paisa360_api.config import HOSTED_API_SETTINGS, Settings, check_hosted_settings
from paisa360_api.dependencies import ApiDependencies
from paisa360_api.errors import register_exception_handlers
from paisa360_api.health import router as health_router
from paisa360_api.modules.accounts.manual import router as manual_accounts_router
from paisa360_api.modules.accounts.summaries import router as accounts_router
from paisa360_api.modules.bills.recurring import router as recurring_router
from paisa360_api.modules.bills.routes import router as bills_router
from paisa360_api.modules.budgets.routes import router as budgets_router
from paisa360_api.modules.debts.records import router as debt_records_router
from paisa360_api.modules.debts.scenarios import router as debt_router
from paisa360_api.modules.export.reader import export_reader, financial_record_reader
from paisa360_api.modules.export.routes import router as financial_router
from paisa360_api.modules.fx.routes import router as fx_router
from paisa360_api.modules.goals.routes import router as goals_router
from paisa360_api.modules.imports.loan_schedules import router as loan_schedule_import_router
from paisa360_api.modules.imports.statements import router as statement_import_router
from paisa360_api.modules.income.payroll import router as payroll_router
from paisa360_api.modules.investments.allocation import router as portfolio_router
from paisa360_api.modules.investments.holdings import router as holdings_router
from paisa360_api.modules.investments.returns import router as returns_router
from paisa360_api.modules.plaid.connections import PlaidConnections
from paisa360_api.modules.plaid.exchange import PlaidExchange
from paisa360_api.modules.plaid.link import PlaidLink
from paisa360_api.modules.plaid.link import router as plaid_link_router
from paisa360_api.modules.plaid.token_crypto import PlaidTokenCipher
from paisa360_api.modules.plaid.webhook import PlaidVerificationKeys, PlaidWebhook
from paisa360_api.modules.plaid.webhook import router as plaid_webhook_router
from paisa360_api.modules.reports.routes import router as reporting_router
from paisa360_api.modules.transactions.routes import router as transaction_router
from paisa360_api.persistence.database import runtime_engine, session_factory
from paisa360_api.persistence.unit_of_work import unit_of_work_factory

logger = logging.getLogger(__name__)


class Liveness(BaseModel):
    status: Literal["ok"]


def liveness() -> Liveness:
    return Liveness(status="ok")


@asynccontextmanager
async def database_lifespan(application: FastAPI) -> AsyncIterator[None]:
    if not os.environ.get("DATABASE_URL"):
        yield
        return

    engine = runtime_engine()
    sessions = session_factory(engine)

    async def check_database() -> bool:
        async with engine.connect() as connection:
            return bool(await connection.scalar(text("SELECT 1")))

    application.state.dependencies = replace(
        application.state.dependencies,
        unit_of_work_factory=unit_of_work_factory(sessions),
        check_database=check_database,
        read_export=export_reader(sessions),
        read_financial_record=financial_record_reader(sessions),
        financial_sessions=sessions,
    )
    try:
        plaid_link: PlaidLink | None = application.state.plaid_link
        if plaid_link is not None:
            settings: Settings = application.state.settings
            application.state.plaid_webhook = PlaidWebhook(
                sessions, PlaidVerificationKeys(settings).get, environment=settings.plaid_env
            )
            try:
                cipher = PlaidTokenCipher.from_env()
            except ValueError:
                # Production stops rather than run with Plaid half working.
                if settings.app_env == "e3":
                    raise
                # Exchange and connection routes answer 503 until the key ring is fixed.
                logger.warning(
                    "Plaid Link is configured, but PLAID_TOKEN_ACTIVE_KEY or PLAID_TOKEN_KEYS "
                    "is invalid, so accounts can't be linked."
                )
            else:
                application.state.plaid_connections = PlaidConnections(
                    sessions, cipher, environment=settings.plaid_env
                )
                application.state.plaid_exchange = PlaidExchange(
                    sessions, plaid_link.redeem_token, cipher, environment=settings.plaid_env
                )
        yield
    finally:
        application.state.plaid_exchange = None
        application.state.plaid_connections = None
        application.state.plaid_webhook = None
        auth: OwnerAuth | None = application.state.owner_auth
        if auth is not None:
            auth.engine.dispose()
        await engine.dispose()


def create_app(*, dependencies: ApiDependencies | None = None) -> FastAPI:
    settings = Settings.from_env()
    check_hosted_settings(settings, HOSTED_API_SETTINGS)
    application = FastAPI(
        title="Paisa360 API",
        version="1.0.0",
        lifespan=database_lifespan if dependencies is None else None,
    )
    application.state.settings = settings
    application.state.plaid_link = PlaidLink.from_settings(settings)
    application.state.plaid_exchange = None
    application.state.plaid_connections = None
    application.state.plaid_webhook = None
    auth = OwnerAuth.from_env()
    application.state.owner_auth = auth
    resolved_dependencies = dependencies if dependencies is not None else ApiDependencies()
    if auth is not None and resolved_dependencies.resolve_owner is None:
        resolved_dependencies = replace(resolved_dependencies, resolve_owner=auth.resolve_owner)
    application.state.dependencies = resolved_dependencies
    register_exception_handlers(application)

    application.get("/health/live", operation_id="getLiveness")(liveness)
    application.include_router(health_router)
    v1 = APIRouter(prefix="/api/v1")
    v1.get("/health/live", operation_id="getV1Liveness")(liveness)
    v1.include_router(auth_router)
    v1.include_router(accounts_router)
    v1.include_router(financial_router)
    v1.include_router(manual_accounts_router)
    v1.include_router(transaction_router)
    v1.include_router(payroll_router)
    v1.include_router(budgets_router)
    v1.include_router(debt_records_router)
    v1.include_router(debt_router)
    v1.include_router(recurring_router)
    v1.include_router(reporting_router)
    v1.include_router(fx_router)
    v1.include_router(holdings_router)
    v1.include_router(portfolio_router)
    v1.include_router(returns_router)
    v1.include_router(goals_router)
    v1.include_router(bills_router)
    v1.include_router(statement_import_router)
    v1.include_router(loan_schedule_import_router)
    v1.include_router(plaid_link_router)
    v1.include_router(plaid_webhook_router)
    application.include_router(v1)
    return application


app = create_app()
