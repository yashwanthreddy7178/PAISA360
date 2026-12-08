import unittest
from base64 import b64encode
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from io import BytesIO
from uuid import uuid4

from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

from paisa360_api.modules.accounts.domain.money import Currency
from paisa360_api.modules.fx.rates import ManualRateProvider, Rate, refresh_rate
from paisa360_api.modules.imports.loan_schedules import extract_schedule_pdf, parse_schedule
from paisa360_api.modules.imports.statements import StatementInput, parse_statement
from paisa360_api.persistence.models import Account

NOW = datetime(2026, 1, 2, tzinfo=UTC)


class MemoryRates:
    def __init__(self) -> None:
        self.rate: Rate | None = None

    async def save(self, rate: Rate) -> None:
        self.rate = rate

    async def latest(self, base: Currency, quote: Currency, as_of: datetime) -> Rate | None:
        return self.rate


class FxTests(unittest.IsolatedAsyncioTestCase):
    async def test_manual_rate_and_transient_failure_fallback(self) -> None:
        rate = Rate("USD", "INR", Decimal("80.125"), "synthetic", NOW)
        store = MemoryRates()
        missing = await refresh_rate(ManualRateProvider(()), store, "USD", "INR", NOW)
        self.assertIsNone(missing.rate)
        fresh = await refresh_rate(ManualRateProvider((rate,)), store, "USD", "INR", NOW)
        self.assertEqual(fresh.rate, rate)
        self.assertFalse(fresh.stale)
        fallback = await refresh_rate(ManualRateProvider(()), store, "USD", "INR", NOW)
        self.assertTrue(fallback.stale)
        self.assertEqual(fallback.rate, rate)
        old = await refresh_rate(
            ManualRateProvider((rate,)), store, "USD", "INR", NOW + timedelta(days=3)
        )
        self.assertTrue(old.stale)

    def test_manual_rate_validates_database_precision_and_timestamp(self) -> None:
        for value in ("0", "NaN", "0.0000000000001", "10000000000000000"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                Rate("USD", "INR", Decimal(value), "synthetic", NOW)
        with self.assertRaises(ValueError):
            Rate("USD", "INR", Decimal(80), "synthetic", NOW.replace(tzinfo=None))


class ImportTests(unittest.TestCase):
    def test_statement_preview_reports_malformed_rows_and_preserves_precision(self) -> None:
        account = Account(id=uuid4(), currency="INR", opened_on=date(2025, 1, 1))
        data = StatementInput(
            account_id=account.id,
            filename="statement.csv",
            csv_text=(
                "date,amount,currency,kind,merchant\n"
                "2025-01-02,1.23000001,INR,expense,Synthetic shop\n"
                "2025-01-03,1.23,USD,expense,Synthetic wrong currency\n"
                "2025-01-03,-1.23,INR,expense,Synthetic negative amount\n"
                "2025-01-04,2.00\n"
            ),
        )
        preview = parse_statement(data, account)
        self.assertEqual([item.line for item in preview.errors], [3, 4, 5])
        self.assertEqual(preview.rows[0].transaction.amount, "1.23000001")
        self.assertEqual(preview.fingerprint, parse_statement(data, account).fingerprint)

    def test_schedule_validation_and_equivalent_format_deduplication(self) -> None:
        csv = "due_date,currency,emi,principal,interest\n2026-03-01,INR,100,75,25\nTOTAL,INR,100,75,25\n"
        preview = parse_schedule(csv, "INR")
        self.assertFalse(preview.errors)
        self.assertEqual(preview.rows[0].currency, "INR")
        self.assertEqual(
            preview.fingerprint, parse_schedule(csv.replace(",100,", ",100.00,"), "INR").fingerprint
        )
        self.assertTrue(
            parse_schedule(csv.replace("TOTAL,INR,100,75,25", "TOTAL,INR,90,65,25"), "INR").errors
        )

    def test_synthetic_text_pdf_schedule(self) -> None:
        pdf = PdfWriter()
        page = pdf.add_blank_page(width=600, height=800)
        font = DictionaryObject(
            {
                NameObject("/Subtype"): NameObject("/Type1"),
                NameObject("/BaseFont"): NameObject("/Helvetica"),
            }
        )
        page[NameObject("/Resources")] = DictionaryObject(
            {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})}
        )
        stream = DecodedStreamObject()
        stream.set_data(
            b"BT /F1 12 Tf 20 700 Td (due_date currency emi principal interest) Tj "
            b"0 -18 Td (2026-03-01 INR 100 75 25) Tj 0 -18 Td (TOTAL INR 100 75 25) Tj ET"
        )
        page[NameObject("/Contents")] = stream
        buffer = BytesIO()
        pdf.write(buffer)
        result = parse_schedule(extract_schedule_pdf(b64encode(buffer.getvalue()).decode()), "INR")
        self.assertFalse(result.errors)
        self.assertEqual(result.rows[0].interest, "25")
