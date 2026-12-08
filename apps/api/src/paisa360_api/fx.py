from dataclasses import dataclass
from datetime import datetime, timedelta
from decimal import Context, Decimal
from typing import Protocol

from paisa360_api.decimals import DecimalText
from paisa360_api.modules.accounts.domain.money import Currency, Money


@dataclass(frozen=True, slots=True)
class Rate:
    base_currency: Currency
    quote_currency: Currency
    rate: DecimalText
    source: str
    effective_at: datetime

    def __post_init__(self) -> None:
        Money(Decimal(0), self.base_currency)
        Money(Decimal(0), self.quote_currency)
        if self.base_currency == self.quote_currency:
            raise ValueError("An FX rate requires two different currencies.")
        if not self.source.strip() or self.effective_at.utcoffset() is None:
            raise ValueError("An FX rate requires a source and a time zone.")
        if (
            not isinstance(self.rate, Decimal)
            or not self.rate.is_finite()
            or not 0 < self.rate < Decimal("1e16")
            or self.rate != Context(prec=32).quantize(self.rate, Decimal("1e-12"))
        ):
            raise ValueError("An FX rate must be positive and fit NUMERIC(28,12).")


class ProviderUnavailable(Exception):
    """A transient failure retrieving exchange rates."""


class RateProvider(Protocol):
    async def fetch(self, base: Currency, quote: Currency, as_of: datetime) -> Rate: ...


class ManualRateProvider:
    def __init__(self, rates: tuple[Rate, ...]) -> None:
        self.rates = rates

    async def fetch(self, base: Currency, quote: Currency, as_of: datetime) -> Rate:
        candidates = (
            rate
            for rate in self.rates
            if (rate.base_currency, rate.quote_currency) == (base, quote)
            and rate.effective_at <= as_of
        )
        rate = max(candidates, key=lambda item: item.effective_at, default=None)
        if rate is None:
            raise ProviderUnavailable("No manual rate is available for this currency pair.")
        return rate


class RateStore(Protocol):
    async def save(self, rate: Rate) -> None: ...

    async def latest(self, base: Currency, quote: Currency, as_of: datetime) -> Rate | None: ...


@dataclass(frozen=True, slots=True)
class RateResult:
    rate: Rate | None
    stale: bool


async def refresh_rate(
    provider: RateProvider,
    store: RateStore,
    base: Currency,
    quote: Currency,
    as_of: datetime,
    max_age: timedelta = timedelta(days=2),
) -> RateResult:
    if as_of.utcoffset() is None or max_age < timedelta(0):
        raise ValueError("FX lookup requires a time zone and nonnegative freshness window.")
    for _ in range(2):
        try:
            rate = await provider.fetch(base, quote, as_of)
        except ProviderUnavailable:
            continue
        if (rate.base_currency, rate.quote_currency) != (base, quote) or rate.effective_at > as_of:
            raise ValueError("Provider supplied an ineligible rate.")
        await store.save(rate)
        latest = await store.latest(base, quote, as_of)
        return RateResult(latest, latest is not None and as_of - latest.effective_at > max_age)
    fallback = await store.latest(base, quote, as_of)
    return RateResult(fallback, fallback is not None)
