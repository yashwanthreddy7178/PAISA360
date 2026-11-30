from collections import defaultdict
from decimal import ROUND_HALF_EVEN, Decimal, localcontext

from paisa360_api.modules.ledger.domain.entities import Currency, JournalEntry

MAX_AMOUNT = Decimal(10000000000000000)
POSTING_QUANTUM = Decimal("0.00000001")


class InvalidJournal(ValueError):
    """The proposed journal violates a ledger invariant."""


def _posting_units(amount: Decimal) -> int:
    if not amount.is_finite() or not 0 < amount.copy_abs() < MAX_AMOUNT:
        raise InvalidJournal("Posting amount must be nonzero and fit NUMERIC(24,8).")
    with localcontext() as context:
        context.prec = 32
        if amount != amount.quantize(POSTING_QUANTUM):
            raise InvalidJournal("Posting amount must fit eight decimal places.")
        return int(amount.scaleb(8))


def validate_journal(entry: JournalEntry) -> None:
    if len(entry.postings) < 2:
        raise InvalidJournal("A journal requires at least two postings.")
    balances: dict[Currency, int] = defaultdict(int)
    for posting in entry.postings:
        if posting.currency not in ("USD", "INR"):
            raise InvalidJournal("Unsupported posting currency.")
        balances[posting.currency] += _posting_units(posting.amount)
    if any(balances.values()):
        raise InvalidJournal("Postings must balance independently in each currency.")
    if len(balances) > 1 and entry.fx_rate_id is None:
        raise InvalidJournal("A multi-currency journal requires a historical FX quote.")


def convert_amount(amount: Decimal, rate: Decimal) -> Decimal:
    if _posting_units(amount) < 0:
        raise InvalidJournal("FX amount must be positive.")
    with localcontext() as context:
        context.prec = 64
        return (amount * rate).quantize(Decimal("0.01"), rounding=ROUND_HALF_EVEN)
