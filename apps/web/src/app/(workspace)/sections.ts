export const sections = {
  overview: "Overview",
  accounts: "Accounts",
  transactions: "Transactions",
  budgets: "Budgets",
  debts: "Debts",
  income: "Income",
  investments: "Investments",
  goals: "Goals",
  bills: "Bills",
  reports: "Reports",
  imports: "Documents",
  assistant: "AI Assistant",
  settings: "Settings",
} as const;

export type Section = keyof typeof sections;

export const sectionIds = Object.keys(sections) as Section[];
