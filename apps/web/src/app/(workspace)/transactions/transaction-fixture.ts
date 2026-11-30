export const months = [
  { id: "2026-11", label: "November 2026" },
  { id: "2026-10", label: "October 2026" },
] as const;

export const accounts = ["Checking", "Credit card"] as const;
export const categories = [
  "Income",
  "Groceries",
  "Housing",
  "Internal transfer",
  "Dining",
] as const;

const transactions = [
  {
    id: "payroll",
    name: "Payroll deposit",
    category: "Income",
    date: "2026-11-28",
    account: "Checking",
    amount: "2450.00",
  },
  {
    id: "groceries",
    name: "Grocery store",
    category: "Groceries",
    date: "2026-11-27",
    account: "Credit card",
    amount: "-82.40",
  },
  {
    id: "rent",
    name: "Rent",
    category: "Housing",
    date: "2026-11-25",
    account: "Checking",
    amount: "-1200.00",
  },
  {
    id: "repayment",
    name: "Card repayment",
    category: "Internal transfer",
    date: "2026-11-24",
    account: "Checking",
    destination: "Credit card",
    amount: "-250.00",
  },
  {
    id: "coffee",
    name: "Coffee shop",
    category: "Dining",
    date: "2026-11-23",
    account: "Credit card",
    amount: "-5.80",
  },
  {
    id: "october-rent",
    name: "Rent",
    category: "Housing",
    date: "2026-10-25",
    account: "Checking",
    amount: "-1200.00",
  },
] as const;

export const summaryByMonth = {
  "2026-11": { income: "4900", expenses: "3210", transfers: "640" },
  "2026-10": { income: "0", expenses: "1200", transfers: "0" },
} as const;

export function readFilters(search: string) {
  const params = new URLSearchParams(search);
  const month =
    months.find(({ id }) => id === params.get("month"))?.id ?? months[0].id;
  const account =
    accounts.find((value) => value === params.get("account")) ?? "";
  const category =
    categories.find((value) => value === params.get("category")) ?? "";
  const query = params.get("q") ?? "";
  return { month, account, category, q: query };
}

export function filterTransactions({
  month,
  account,
  category,
  q,
}: ReturnType<typeof readFilters>) {
  const query = q.trim().toLowerCase();
  return transactions.filter((transaction) => {
    const {
      name,
      date,
      category: entryCategory,
      account: source,
    } = transaction;
    const destination =
      "destination" in transaction ? transaction.destination : "";
    return (
      date.startsWith(month) &&
      (!account || account === source || account === destination) &&
      (!category || category === entryCategory) &&
      (!query ||
        `${name} ${entryCategory} ${source} ${destination}`
          .toLowerCase()
          .includes(query))
    );
  });
}
