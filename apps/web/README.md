# Paisa360 web app

The browser app, built with Next.js 16 (App Router) and React 19. It shows the owner's finances and sends their changes to the [API](../api/README.md). Financial rules and authorization live in the API, not here.

This Next.js version differs from older guides and tutorials. Before changing routing, data loading or server actions, read the guide for this version in `node_modules/next/dist/docs/`. See [AGENTS.md](AGENTS.md).

## How a page gets its data

```
Browser ──► Next.js server: proxy.ts ──► page.tsx or actions.ts ──► lib/finance-api.ts ──► API /api/v1/...
```

1. [src/proxy.ts](src/proxy.ts) runs before every request except the sign-in page and static files. If there's no valid session cookie, it redirects to `/signin`.
2. A page (`page.tsx`) loads its data on the server through [src/lib/finance-api.ts](src/lib/finance-api.ts). That file forwards the session cookie to the API.
3. Forms post to server actions (`actions.ts`), which call the API in the same way and then refresh the page.

Pages and server actions call the API from the Next.js server, so the API address and the session cookie stay on the server.

## Folder map

```
src/
├── proxy.ts                 Runs before each request: sends signed-out visitors to /signin
├── auth/session.ts          Session cookie name, API address, session check
├── lib/                     Helpers with no UI
│   ├── finance-api.ts       readFinance() and financeRequest(): every API call goes through here
│   ├── forms.ts             Form parsing and action results shared by every feature
│   ├── decimal.ts           Exact decimal maths and formatting for money (no floating point)
│   └── months.ts            Month keys such as 2026-12, and month labels
├── components/
│   ├── ui/                  Shared building blocks: Button, TextField, DateField, SelectField,
│   │                        DataTable, editor dialogs, loading/error/empty states, Money
│   └── plaid/               Plaid Link session and the "add manually" fallback (accounts, debts, investments)
└── app/                     Routes: each folder is a URL
    ├── layout.tsx           Root HTML, font and global styles
    ├── globals.css          Tailwind import and site-wide colours
    ├── manifest.ts, icons   Installable-app (PWA) details
    ├── signin/              /signin
    └── (workspace)/         Every signed-in page. The brackets keep "workspace" out of the URL.
        ├── layout.tsx       Sidebar and page frame around every workspace page
        ├── _shell/          Pieces of that frame: navigation, section list, month picker,
        │                    feature page header. The underscore keeps it out of routing.
        ├── (overview)/      / and /overview, with their own loading.tsx and error.tsx
        ├── accounts/        /accounts, and connect/ for /accounts/connect (Plaid)
        ├── transactions/    /transactions
        ├── budgets/         /budgets
        ├── bills/           /bills
        ├── income/          /income
        ├── debts/           /debts
        ├── investments/     /investments
        ├── goals/           /goals
        ├── imports/         /imports (statement and loan schedule files)
        ├── reports/         /reports, and export/ for the CSV download
        ├── settings/        /settings, and export/ for the full data export (CSV or JSON)
        └── assistant/       /assistant
```

Folder names in brackets, such as `(workspace)`, are route groups: they group pages without adding to the URL. Folders starting with `_`, such as `_shell`, are private folders, so Next.js never treats them as pages. The Next.js project structure guide (`01-app/01-getting-started/02-project-structure.md` in `node_modules/next/dist/docs/`) explains both.

## Inside a feature folder

Every feature folder uses the same file names. Transactions, for example:

| File | What it holds | Runs on |
| --- | --- | --- |
| `page.tsx` | The page. Loads data from the API and lays out the screen. | Server |
| `actions.ts` | Server actions (`"use server"`). Forms submit here, and they call the API. | Server |
| `transaction-view.ts` | Pure functions that turn API responses into what the page shows. | Either |
| `transaction-edit.ts` | Pure functions that check form input before it's sent. | Either |
| `transaction-editor.tsx` | The add or edit dialog (`"use client"`). | Browser |
| Other `.tsx` files | Parts of the page, such as `transaction-filters.tsx`. | Server, unless the file starts with `"use client"` |
| `.module.css` or `.css` | The page's styles. | Browser |

The `-view.ts` and `-edit.ts` files have no React in them, so [tests/web](../../tests/web) tests them directly.

## Styling

Styles are hand-written CSS today: CSS modules (`*.module.css`) for most pages, plus global `.css` files for the overview, accounts, transactions and the workspace frame. Tailwind CSS 4 is installed but barely used. PFA1-134 moves every component to [shadcn/ui](https://ui.shadcn.com/) and Tailwind. After that, `components/ui/` will hold only shadcn components, and Paisa360's own shared components will move to `components/`.

## Adding a page

1. Create `src/app/(workspace)/<name>/page.tsx`.
2. Add it to the sidebar in [_shell/sections.ts](<src/app/(workspace)/_shell/sections.ts>).
3. Read data with `readFinance()`, and write it through a server action in `actions.ts` that calls `financeRequest()`.
4. Put data shaping in `<name>-view.ts` and form checks in `<name>-edit.ts`, and test both in `tests/web/<name>.test.mjs`.
5. If the page needs a new API endpoint, add it in the API first, and to the [API contract](../../packages/contracts/README.md).

## Checks

From the repository root:

| Command | What it checks |
| --- | --- |
| `npm run check:web` | Lint, types and formatting |
| `npm run build` | Production build |
| `node --test tests/web/*.test.mjs` | Web tests, against the build. `frontend-foundation.test.mjs` needs `PAISA360_SERVER_CANARY` set at build time (see [local development](../../docs/local-development.md)). |
| `python scripts/e2e_stack.py` | End-to-end tests in a real browser (see [local development](../../docs/local-development.md#end-to-end-tests)) |
