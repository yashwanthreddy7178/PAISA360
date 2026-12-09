"use client";

import Form from "next/form";
import type { ChangeEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  NativeSelect,
  NativeSelectOptGroup,
} from "@/components/ui/native-select";
import type { Category, Filters } from "./transaction-view";

type Option = { id: string; name: string };

// A GET form, so the filters live in the URL and the page renders on the server.
// Choosing a value applies it; the button applies the form without JavaScript.
export function TransactionFilters({
  filters,
  months,
  accounts,
  categories,
}: {
  filters: Filters;
  months: { month: string; label: string }[];
  accounts: Option[];
  categories: Category[];
}) {
  const apply = (event: ChangeEvent<HTMLSelectElement>) =>
    event.currentTarget.form?.requestSubmit();
  const groups = [
    {
      label: "Income",
      items: categories.filter(({ kind }) => kind === "income"),
    },
    {
      label: "Spending",
      items: categories.filter(({ kind }) => kind === "expense"),
    },
  ];

  return (
    <Form
      // Remount when the URL changes, so each select shows the applied filter.
      key={`${filters.month}:${filters.account}:${filters.category}`}
      action="/transactions"
      scroll={false}
      className="transactions-filters"
      aria-label="Filter transactions"
    >
      <NativeSelect
        name="account"
        aria-label="Account"
        defaultValue={filters.account}
        onChange={apply}
      >
        <option value="">All accounts</option>
        {accounts.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </NativeSelect>
      <NativeSelect
        name="month"
        aria-label="Month"
        defaultValue={filters.month}
        onChange={apply}
      >
        {months.map(({ month, label }) => (
          <option key={month} value={month}>
            {label}
          </option>
        ))}
      </NativeSelect>
      <NativeSelect
        name="category"
        aria-label="Category"
        defaultValue={filters.category}
        onChange={apply}
      >
        <option value="">All categories</option>
        {groups.map(
          ({ label, items }) =>
            items.length > 0 && (
              <NativeSelectOptGroup key={label} label={label}>
                {items.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </NativeSelectOptGroup>
            ),
        )}
      </NativeSelect>
      <Button type="submit" className="transactions-apply">
        Apply
      </Button>
    </Form>
  );
}
