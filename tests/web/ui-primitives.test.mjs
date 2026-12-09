import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup as render } from "react-dom/server";
import ts from "typescript";

// Load the web app's components as Next.js does: resolve the `@/` alias and imports
// without extensions, and compile TSX.
const src = new URL("../../apps/web/src/", import.meta.url);
const isFile = (url) =>
  statSync(fileURLToPath(url), { throwIfNoEntry: false })?.isFile();
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const local =
      specifier.startsWith("@/") ||
      (/^\.\.?\//.test(specifier) && context.parentURL?.startsWith(src.href));
    if (local) {
      const base = specifier.startsWith("@/")
        ? new URL(specifier.slice(2), src)
        : new URL(specifier, context.parentURL);
      for (const suffix of ["", ".tsx", ".ts", "/index.tsx", "/index.ts"]) {
        const candidate = new URL(base.href + suffix);
        if (isFile(candidate))
          return { url: candidate.href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (!url.startsWith(src.href) || !url.endsWith(".tsx")) {
      return nextLoad(url, context);
    }
    const { source } = nextLoad(url, { ...context, format: "module" });
    return {
      format: "module",
      source: ts.transpileModule(source.toString(), {
        compilerOptions: {
          jsx: ts.JsxEmit.ReactJSX,
          module: ts.ModuleKind.ESNext,
        },
      }).outputText,
    };
  },
});

const [{ Button }, { TextField }, { Money }, { DataTable }, feedback] =
  await Promise.all(
    [
      "components/ui/button",
      "components/fields",
      "components/money",
      "components/data-table",
      "components/feedback",
    ].map((name) => import(new URL(`${name}.tsx`, src).href)),
  );
hooks.deregister();

test("TC-FE-002 renders exact decimal amounts and distinguishes missing balances", () => {
  const cases = [
    [
      "9007199254740993.123456789",
      "USD",
      "$9,007,199,254,740,993.123456789 USD",
    ],
    ["1234567.500", "INR", "₹12,34,567.50 INR"],
    ["1234.56000000", "USD", "$1,234.56 USD"],
    ["0.12345678", "USD", "$0.12345678 USD"],
    ["-40.00000000", "USD", "-$40.00 USD"],
    ["-0.01", "USD", "-$0.01 USD"],
    ["0", "USD", "$0.00 USD"],
    ["0.5", "INR", "₹0.50 INR"],
    [null, "USD", "Unavailable"],
    [undefined, "INR", "Unavailable"],
    ["", "INR", "Unavailable"],
    ["1e3", "USD", "Unavailable"],
    // PFA1-132: older API responses wrote a stored zero as "0E-8".
    ["0E-8", "USD", "$0.00 USD"],
    ["1E+2", "INR", "₹100.00 INR"],
    ["12.00\n", "USD", "Unavailable"],
  ];
  for (const [amount, currency, expected] of cases) {
    assert.equal(
      render(h(Money, { amount, currency })),
      `<span class="tabular-nums">${expected}</span>`,
    );
  }
});

test("TC-FE-001 links form labels, hints, and errors to native controls", () => {
  const html = render(
    h(TextField, {
      id: "amount",
      name: "amount",
      label: "Amount",
      hint: "Use a decimal amount.",
      error: "Enter a valid amount.",
      "aria-describedby": "currency-note",
    }),
  );
  assert.match(html, /<label[^>]*for="amount"[^>]*>Amount<\/label>/);
  assert.match(html, /<input[^>]*id="amount"[^>]*aria-invalid="true"/);
  assert.match(
    html,
    /aria-describedby="currency-note amount-hint amount-error"/,
  );
  assert.match(html, /id="amount-hint"/);
  assert.match(html, /id="amount-error"/);
  assert.match(render(h(Button, null, "Retry")), /<button[^>]*type="button"/);
  assert.match(
    render(h(Button, { type: "submit" }, "Save")),
    /<button[^>]*type="submit"/,
  );

  const fields = render(
    h(
      "div",
      null,
      h(TextField, { label: "First" }),
      h(TextField, { label: "Second" }),
    ),
  );
  const ids = [...fields.matchAll(/<label[^>]*for="([^"]+)"/g)].map(
    (match) => match[1],
  );
  assert.equal(new Set(ids).size, 2);
  for (const id of ids) assert.ok(fields.includes(`id="${id}"`));
});

test("TC-FE-001 gives tables a caption, scoped headers, and a focusable scroll region", () => {
  const html = render(
    h(DataTable, {
      caption: "Synthetic balances",
      rows: [{ id: "checking", name: "Checking", amount: "40.00" }],
      rowKey: (row) => row.id,
      columns: [
        { key: "name", header: "Account", cell: (row) => row.name },
        {
          key: "amount",
          header: "Balance",
          align: "end",
          cell: (row) => h(Money, { amount: row.amount, currency: "USD" }),
        },
      ],
    }),
  );
  const captionId = html.match(
    /<caption[^>]*id="([^"]+)"[^>]*>Synthetic balances<\/caption>/,
  )?.[1];
  assert.ok(captionId);
  assert.ok(
    html.includes(`role="region" aria-labelledby="${captionId}" tabindex="0"`),
  );
  assert.match(
    html,
    /<th[^>]*scope="col"[^>]*data-align="end"[^>]*>Balance<\/th>/,
  );
  assert.match(html, /\$40\.00 USD/);
});

test("feedback states expose status, error, and empty messages with native actions", () => {
  const props = {
    title: "Balances unavailable",
    message: "Try again later.",
    action: h(Button, null, "Retry"),
  };
  assert.match(render(h(feedback.LoadingState)), /role="status">Loading…/);
  assert.match(
    render(h(feedback.ErrorState, props)),
    /role="alert"[^>]*>.*<h2[^>]*>Balances unavailable<\/h2>/,
  );
  assert.match(
    render(h(feedback.EmptyState, { ...props, title: "No balances" })),
    /<h2[^>]*>No balances<\/h2>.*<button[^>]*>Retry<\/button>/,
  );
});
