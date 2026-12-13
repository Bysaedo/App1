# CLAUDE.md — [App Name] Inventory App

Standing context for building this app. Read this before making changes. Follow it unless the user explicitly overrides it in the current session.

---

## What this is

A dead-simple inventory tool for small bars and food-and-beverage venues. It replaces the spreadsheets and printed count sheets these places run on. Core loop: track stock → generate a supplier-grouped reorder → place it → receive the delivery → see what's low.

**First customer / pilot:** the Pine Hollow golf-course bar. **User 0:** the pilot venue's assistant bar manager, who does a weekly count on a laptop and occasionally checks stock on a phone. She is not a software power user — simplicity is the product.

**Builder:** solo developer, nights and weekends. Optimize for shipping small, working, deployable increments over big-bang perfection.

---

## Tech stack

- **Frontend:** Nuxt 4 + Vue 3 (Composition API, `<script setup>`), TypeScript, Tailwind CSS, Nuxt UI.
- **Backend / DB:** Supabase — Postgres, Auth, Row-Level Security, Storage, Edge Functions.
- **Hosting:** Vercel (app) + Supabase Cloud (backend).
- **Tooling:** Supabase CLI (migrations + type generation), ESLint + Prettier, Vitest (tests), Git.
- **PWA:** installable, responsive. **Desktop-first**, mobile-secondary (see tenets).

Do not introduce other frameworks, state libraries, or infrastructure without asking. Prefer boring, well-supported solutions.

---

## Known tradeoffs

Accepted deliberately. Don't "fix" these without a reason that has changed.

- **`AppIcon` inlines Lucide paths rather than using Nuxt Icon.** `<UIcon>` renders an empty `<svg>` during SSR in this version combination — re-verified in Layer 3, with `icon.mode: 'svg'` already set, and it still logs `failed to load icon`. `AppIcon` is not a stylistic preference; swapping it for `<UIcon>` brings back blank icons on first paint. Its name union is typed, so a mistyped icon fails the build.
- **~45KB of unused icon data ships.** `@nuxt/ui` pulls in `@nuxt/icon`, which bundles 43 icons for Nuxt UI's own components. Nothing in the app renders them. Trimmable via `ui.icons` in `app.config.ts` if it ever matters; not worth touching mid-build.
- **`@nuxt/ui` is carried mostly for theming.** Only `<UApp>` is used — the component vocabulary is hand-rolled in `app/components/ui/`. Nuxt UI also brings 17 tiptap packages as hard dependencies. Dropping it means re-pointing the `--ui-color-*` variables: contained, but a stack decision to take deliberately rather than incidentally.

---

## Architecture & conventions

- **Data access lives in composables, one per entity:** `useProducts`, `useSuppliers`, `useOrders`, `useInventory`, `useCounts`. Components never write raw Supabase queries — they call composables.
- **TypeScript everywhere.** Generate DB types with `supabase gen types typescript` and use them throughout. The app must be type-safe against the real schema.
- **Correctness-critical and atomic operations are Postgres RPC functions**, not client-side multi-step writes. Specifically: confirming a delivery (writes multiple ledger rows atomically) and any operation that must not be left half-done. Simple reads run client-side (RLS protects them).
- **Migrations only.** Every schema change is a migration file via the Supabase CLI, committed to Git. Never hand-edit tables in the dashboard and leave them unversioned.
- **Component naming:** PascalCase Vue components; camelCase composables (`useX`); snake_case DB tables/columns.
- **File layout (Nuxt 4 convention):** app code lives under `app/` — `app/pages/` (routes), `app/components/` (reusable UI), `app/composables/` (data + logic), `app/layouts/` (page shells). `server/` (edge functions / API) and `supabase/migrations/` (schema) stay at the repo root. `types/` (generated + shared types) is at the repo root too, referenced from `app/`.

---

## Data model

Core tables (all business tables carry `organization_id`):

- `organizations` — the paying account (e.g. Pine Hollow). One subscription, one inventory.
- `users` / membership — users belong to an organization. **Single user for v1**, but the schema is multi-user-ready.
- `suppliers` — id, organization_id, name, contact, order_method (phone/email/rep). Vendor-agnostic: just names the user types in.
- `categories` — id, organization_id, name, sort_order. Top-level: Drinks, Food, Dry storage; with sub-groups.
- `products` — id, organization_id, category_id, supplier_id, name, `stock_unit` (each/bottle/can/bag/box/case/tub/loaf), `pack_size` (nullable, e.g. 8 for "bag of 8"), `bottle_size_ml` + `pour_size_oz` (nullable, liquor only), `par_min`, `par_max`, `current_stock` (cached).
- `inventory_transactions` — **the ledger.** id, organization_id, product_id, `type` (received / used / adjusted / counted; `sold` added in Phase 2), signed `quantity`, `occurred_at`, `source`, (`user_id` added in Phase 1.5).
- `purchase_orders` — id, organization_id, supplier_id, `status` (suggested / placed / received), created_at.
- `purchase_order_lines` — id, purchase_order_id, product_id, `suggested_qty`, `ordered_qty`, `received_qty`.
- `counts` — id, organization_id, product_id, counted_qty, counted_at (weekly count reconciliation).

**Critical rule — stock is a ledger, not a number.** Current stock is the sum of a product's `inventory_transactions`. The `current_stock` column on `products` is a cache maintained by a trigger/RPC on every new transaction — the ledger is the source of truth. Never overwrite stock directly; always write a transaction. This gives auditability and safely absorbs out-of-order events (Square, later).

**Units of measure:** products are bought/stocked/sold in different units. Store `stock_unit` and optional `pack_size` per product; liquor also stores bottle size + pour size. Keep quantities as `numeric` (fractional bottles are real). This model is expected to be refined once the pilot's spreadsheet is organized — keep the unit fields flexible and easy to change.

---

## Design system

Encode the brand guide in `tailwind.config` and Nuxt UI's theme. Font: **Inter**.

Brand palette (use as named theme tokens, not scattered hex):

- **Primary (Harbor Blue):** `#10618C` · dark `#0C4D70` · tint `#E7F1F7`
- **Secondary (Teal):** `#0E8B84` · dark `#0A6E68` · tint `#E4F4F2`
- **Success / in stock:** `#2F8F5B` · tint `#E4F3EA`
- **Warning / low stock:** `#C67C12` · tint `#FBF0DD`
- **Danger / out / destructive:** `#C13B31` · tint `#FBE7E5`
- **Neutrals:** ink `#17262F` · body `#37474F` · muted `#5E6F79` · disabled `#9BA8AF` · border `#DCE3E7` · hairline `#EAEFF1` · surface `#FFFFFF` · page bg `#F5F8FA`

Rules:

- **Status colors are reserved for stock state only** — never decorative. Amber = low, red = out/destructive, green = in stock, blue = on order.
- **Never color alone** — pair every status color with a text label/badge (accessibility + sunlight readability).
- One primary (Harbor Blue) action per screen; secondary actions use teal or outline.
- Sentence case everywhere. Meet WCAG 2.1 AA contrast.
- **Desktop-first layouts** (sidebar nav, data tables, right-aligned numbers) that collapse responsively to stacked cards on mobile.
- Base components to build and reuse: button variants (primary/secondary/outline/destructive), status badges, form fields, the app shell (sidebar + responsive layout).

---

## Design tenets (hard rules)

1. **Vendor-agnostic, always.** Suppliers are names the user types in. Never tie ordering to partnered distributors; never ship a master catalog of products the venue doesn't carry.
2. **Suggest, don't automate.** The app builds the order; the user always places it and can edit any quantity. Never auto-send an order.
3. **Show only what they stock.** A product exists only because the user added it.
4. **One role until proven otherwise.** v1 has a single account and asks no "what's your role?" question.
5. **Every element earns its place.** If it doesn't help the user decide or act, cut it. Keep screens sparse.
6. **Desktop-first, mobile-secondary.** Real work happens on a laptop; the phone is for quick look-ups.

---

## Security

- **RLS on every table, scoped by `organization_id`**, from the first migration. One org must never read another's data. Write RLS tests to prove it.
- **Secrets never reach the frontend or Git.** API keys live in Supabase/Vercel secret managers and edge functions only. Anything shipped to the browser is public.
- **No customer payment data in this system, ever.** Card data stays in Square (Phase 2). The app holds only business data (stock, suppliers, orders).
- Auth via Supabase Auth; protect every route with middleware.

---

## Guest demo

Visitors can explore the app as a guest, inside a "Demo Kitchen" organization with invented data. The design and the reasons behind it are in `docs/decisions/0001-public-demo-environment.md`. Read it before working on anything guest-related.

Hard rules:

- **One deployment, one database.** Demo Kitchen lives in the existing Supabase project. The guest user is a member of Demo Kitchen only, and RLS is what keeps the venue's data invisible to them.
- **Isolation is tested.** Include a database test proving the guest cannot read or change any other organization's rows. It must keep passing whenever a policy changes.
- **The guest button is off unless configured.** "Continue as guest" appears only when `NUXT_PUBLIC_GUEST_EMAIL` and `NUXT_PUBLIC_GUEST_PASSWORD` are set. Read them through Nuxt runtime config (`runtimeConfig.public`), not `process.env` in components. With them unset, the login page must look exactly as it does today. Include a test for that.
- **The banner is for the guest only.** "You're exploring a demo with sample data" shows only while the guest is signed in.
- **Demo data is invented.** The demo seed never reads `data/` and never uses the pilot venue's name, products, suppliers or quantities. Make it realistic but fake: a bar's usual drinks, food and dry goods, with invented supplier names.
- **Stock goes through the ledger.** Like `scripts/seed.ts`, the demo seed sets stock with the `apply_count` RPC, never by writing `products.current_stock` (a trigger refuses that).
- **The ledger is append-only, for the demo too.** Triggers block every UPDATE and DELETE on `inventory_transactions`, so a reset cannot erase history. It has to return Demo Kitchen to its starting state within that rule, for example by restoring stock with new counted transactions. Never disable or drop a trigger to make a reset easier. If you think it's necessary, stop and ask.
- **The reset touches Demo Kitchen and nothing else.** The demo seed/reset script is re-runnable, finds Demo Kitchen explicitly, and refuses to change any other organization. It also restores the guest user's email and password through the admin API.
- **The secret key stays local.** The reset runs by hand with the secret key from `.env`. Never put it in GitHub Actions, in a `NUXT_PUBLIC_*` variable, or in browser code. The guest's credentials are public by design; the secret key never is.

---

## Scope — build this, defer that

**In scope (v1 / Phase 1):** product tracking by category, min/max + supplier per product, weekly count, supplier-grouped suggested orders (editable), receiving (incl. short shipments), a lean dashboard. All three inventory areas (Drinks, Food, Dry storage) and all products are tracked from the start.

**Also in scope:** guest access to a demo organization (see the Guest demo section and decision record 0001).

**Explicitly deferred — do NOT build until asked:**

- Square / POS integration and auto-deduction (Phase 2)
- Recipe/ingredient decomposition — "burger = bun + patty + cheese" (Phase 2)
- Pour-level variance / over-pour reporting (Phase 3)
- Multi-user, invitations, "who did what" attribution, roles (Phase 1.5 — but keep `organization_id` groundwork in place now)
- Multiple venues, per-item pricing

Don't build ahead of scope. If a task seems to require a deferred feature, flag it rather than silently implementing it.

---

## Testing priorities

Pragmatic, not exhaustive — this is a solo internal tool. Test what corrupts the product if wrong:

1. **Must test (Vitest):** suggested-order math, unit conversions, and stock-from-ledger calculation. Bugs here silently corrupt inventory — the exact failure this app exists to prevent.
2. **Must test:** RLS policies — prove one org cannot access another's data.
3. **Nice to have:** component tests on the trickier interactive pieces (order stepper, receiving flow).
4. **Skip:** exhaustive UI coverage — manual use by User 0 is the real test.

---

## Workflow

- Feature branches; small, focused commits with clear messages; PRs into `main`.
- Vercel auto-deploys `main`; branches get preview deploys.
- Build vertically: one complete, deployable feature slice at a time, in this order — inventory CRUD → suggested orders → receiving → dashboard → suppliers.
- **Ask before destructive or irreversible actions** (dropping tables, deleting data, force-pushing). Show diffs; let the user review.
- Deploy early and often; keep the app in a runnable, deployable state.
