export type Account = {
  id: string;
  name: string;
  currency: "USD" | "INR";
  balance: string | null;
  state: "manual" | "synced" | "sync-failed" | "disconnected";
  detail?: string;
  institution?: string;
};

export const sampleAccounts: Account[] = [
  {
    id: "checking",
    name: "Checking •• 4821",
    currency: "USD",
    balance: "4250.00",
    state: "synced",
    detail: "Plaid",
    institution: "demo-bank",
  },
  {
    id: "savings",
    name: "Savings •• 1162",
    currency: "USD",
    balance: "4200.00",
    state: "synced",
    detail: "Plaid",
    institution: "demo-bank",
  },
  {
    id: "credit",
    name: "Credit card •• 9134",
    currency: "USD",
    balance: "2500.00",
    state: "synced",
    detail: "Liability",
    institution: "demo-credit",
  },
  {
    id: "education",
    name: "Education loan",
    currency: "INR",
    balance: "850000.00",
    state: "manual",
    detail: "Manual · Last updated Nov 28",
  },
];
