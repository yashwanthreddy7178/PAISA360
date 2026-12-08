import unittest
from datetime import UTC, date, datetime
from decimal import Decimal
from uuid import uuid4

from paisa360_api.modules.bills.routes import BillView, bill_dashboard, due_dates


class BillRemindersTest(unittest.TestCase):
    def setUp(self) -> None:
        self.bill = BillView(
            id=uuid4(),
            name="Synthetic utility bill",
            currency="USD",
            amount=Decimal("12.50"),
            first_due_on=date(2028, 1, 31),
            recurrence="monthly",
            time_zone="America/Phoenix",
            reminder_days=1,
            reminders_enabled=True,
        )

    def test_month_end_clamps_and_restores_original_day(self) -> None:
        self.assertEqual(
            due_dates(self.bill, date(2028, 4, 30)),
            [date(2028, 1, 31), date(2028, 2, 29), date(2028, 3, 31), date(2028, 4, 30)],
        )

    def test_due_status_changes_at_local_midnight(self) -> None:
        for hour, status in [(6, "due"), (7, "overdue")]:
            with self.subTest(hour=hour):
                now = datetime(2028, 2, 1, hour, 59 if hour == 6 else 0, tzinfo=UTC)
                dashboard = bill_dashboard([self.bill], set(), now)
                first = dashboard.occurrences[0]
                self.assertEqual(first.status, status)
                self.assertEqual(first.reminder_on, date(2028, 1, 30))
                self.assertTrue(first.reminder_active)
                self.assertEqual(len({row.due_on for row in dashboard.occurrences}), 2)
                self.assertEqual(
                    dashboard.upcoming_by_currency,
                    {"USD": Decimal("25.00") if status == "due" else Decimal("12.50")},
                )
