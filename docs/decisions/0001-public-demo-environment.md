# 1. Guest access to a demo organization

- **Status:** Accepted
- **Date:** 2026-12-10
- **Decider:** Sebastian Aedo
- **Issue:** [#3, Guest access: let visitors explore KitchenOps without an account](https://github.com/Bysaedo/App1/issues/3)

## Context

Today the only way to see KitchenOps is to sign in. There is no sign-up page, and accounts are created by hand. That stops recruiters and reviewers from seeing the app at all.

The app has one deployment (Vercel) and one Supabase project, which holds the pilot venue's real business data: products, stock levels, suppliers and orders. Every table is protected by Row-Level Security scoped to `organization_id`, and every route requires a session.

We want anyone to be able to open the app and explore it in under a minute, without creating an account, while keeping the change small.

Constraints:

- The venue's data must stay invisible to visitors.
- Visitors should use the real app, not a copy of it, so the demo proves the real code works.
- Stock is a ledger. `products.current_stock` is a cache that a trigger refuses to let anyone write directly, and the ledger itself is append-only: triggers block every UPDATE and DELETE on `inventory_transactions`.

## Decision

Add **guest access to a demo organization** inside the existing project and deployment.

1. **A "Demo Kitchen" organization** in the existing Supabase project, filled with invented data by a dedicated demo seed script. The script never reads the real spreadsheets in `data/`, uses no real venue, product or supplier names, and sets stock through the `apply_count` function like the real seed script.
2. **One guest user** who is a member of Demo Kitchen only. RLS limits the guest to Demo Kitchen's rows, the same way it limits every user to their own organization.
3. **A "Continue as guest" button** on the login page that signs in as the guest. The guest's email and password come from public runtime config (`NUXT_PUBLIC_GUEST_EMAIL`, `NUXT_PUBLIC_GUEST_PASSWORD`) and are public on purpose. When they aren't set, the button doesn't appear and the login page looks exactly as before.
4. **A banner for the guest**, "You're exploring a demo with sample data", shown only while the guest is signed in. The app decides this by checking that the current organization is Demo Kitchen, not by the user's email, because a guest can change that email. The two mean the same thing as long as the guest is Demo Kitchen's only member, and the reset script refuses to run if anyone else is.
5. **Isolation is proven by a test:** an RLS test shows the guest cannot read or change any other organization's data.
6. **A reset script, run by hand.** It returns Demo Kitchen to its starting state within the append-only rule, and restores the guest user's email and password. It runs locally with the secret key from `.env`. The secret key never goes into GitHub, Vercel's public settings or the browser.

## Alternatives considered

| Option                                                                   | Why not                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A separate demo environment: its own Supabase project and Vercel project | Strongest isolation, because the demo couldn't reach real data even with a bug. But it means a second database and deployment to keep in sync, and more setup than this feature is worth while the app has one customer. Worth revisiting as the app grows. |
| Supabase anonymous sign-ins, with a fresh sandbox per visitor            | Visitors wouldn't see each other's changes, but it needs a function to create an organization for each visitor, cleanup of old anonymous users, and abuse protection.                                                                                       |
| Fake data in the frontend only                                           | The composables call Supabase directly, and the core logic (suggested orders, receiving, counts) lives in Postgres functions. Faking it would mean a second implementation that drifts away from the real app.                                              |
| Screenshots or a video only                                              | Nothing to click, and it doesn't show that the app works.                                                                                                                                                                                                   |

## Consequences

**Good**

- A small change: one organization, one user, one button, one banner. No new infrastructure.
- Visitors use the real app and the real database functions.
- The login page is unchanged wherever the guest settings aren't configured.

**Costs and risks**

- **The guest shares the production database.** Keeping the venue's data private depends on RLS. The isolation test, and the existing rule that every table has RLS, are what make that acceptable. If a policy is ever changed, the test must keep passing.
- **The guest login is public.** Anyone can sign in as the guest. That's the point, but it means anything the guest can do, anyone can do.
- **Guests can change or mess up demo data.** The reset script puts it back. Because the ledger is append-only, a reset adds new transactions rather than erasing old ones, so Demo Kitchen's history keeps growing. Products a guest adds and then moves stock on can't be deleted; the reset leaves them in place.
- **A guest could change the guest's own password or email** through the Supabase API, even though the app has no screen for it, and lock everyone else out. The reset script restores both, so if the guest button ever stops working, the reset is the fix.

## Follow-ups

- [x] Add a "Try it as a guest" note to the README.
- [ ] Add a "How I built this with AI" section to the README.
- [ ] Revisit a separate demo environment if the app gains more customers.
