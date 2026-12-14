# KitchenOps

A simple inventory app for small bars and food-and-beverage venues. Track stock, get a suggested order grouped by supplier, place it, receive the delivery, and see what's running low.

Built with Nuxt 4, Vue 3, TypeScript, Tailwind CSS and Supabase.

## Try it as a guest

**Live demo: [app1-sable-seven.vercel.app](https://app1-sable-seven.vercel.app)**

You don't need an account. On the login page, choose **Continue as guest** to open Demo Kitchen, a made-up venue with invented products, suppliers and orders.

It's the real app, so you can change things: edit stock, place an order, receive a delivery. Other guests share the same demo and see your changes until it's next reset, so please don't enter anything private.

How guests are kept away from real venues' data is in [decision record 0001](docs/decisions/0001-public-demo-environment.md).

### Turning guest access on

The button appears only when `NUXT_PUBLIC_GUEST_EMAIL` and `NUXT_PUBLIC_GUEST_PASSWORD` are both set. Both are public on purpose; `.env.example` explains how to choose them. The app and the reset script must use the same values.

### Resetting the demo

The reset returns Demo Kitchen to its starting state and restores the guest's email and password. Run it when the demo gets messy, or when guests see "The demo is unavailable right now".

It runs by hand, from your own machine. The env file needs `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` and the two guest variables. The service key bypasses Row-Level Security, so keep it out of Git, GitHub Actions and Vercel.

```bash
# Dry run: shows what would change, writes nothing
npm run demo:reset

# Reset for real
npm run demo:reset -- --apply
```

These use `.env`. For the local database, use `npm run demo:reset:local`, which reads `.env.local`. Add `--create` the first time, when Demo Kitchen doesn't exist yet.

Stock history is append-only, so a reset corrects stock with new entries and never erases old ones. A product a guest added stays in the list at zero if it has stock history.

## How I built this with AI

I built KitchenOps with Claude Code, an AI coding agent. I treat it like a fast teammate whose work I review, not an autopilot: it writes most of the code and tests, and I decide what gets built, how it's built, and what ships.

### How a feature goes, using the guest demo as the example

1. **A ticket and a decision first.** Issue #3 sets the acceptance criteria. [Decision record 0001](docs/decisions/0001-public-demo-environment.md) compares a guest organization in the existing database with a separate demo environment, explains why I chose the simpler option, and writes down the risk it accepts.
2. **Rules the agent must follow.** `CLAUDE.md` sets hard rules: scripts never touch production, the stock ledger is append-only, and the secret key stays on my machine.
3. **A plan before any code.** The agent proposed a plan in plan mode. I reviewed it, with a second Claude conversation as a sounding board, and sent it back with four changes, including a bug in the order of the reset's steps.
4. **Small, reviewed commits.** One slice at a time. I read every diff before approving it, and a bug fix only counted if its test failed before the fix and passed after.
5. **An independent review.** A fresh agent session, with no memory of writing the code, reviewed each pull request.
6. **Production by hand.** I pushed the database migration and ran the first demo reset myself, with a dry run first.

### What the process caught

- **A security gap that predated the feature.** The guest isolation test found a database function that anyone could run, even signed out, because of a default Postgres permission. A migration fixed it, and I confirmed the fix in production with a signed-out request.
- **A bug the tests couldn't see.** The independent review found that the code identified users by a field the auth library doesn't provide (`id` instead of `sub`). The tests had replaced that code with a fake, so they missed it. The bug could have shown the demo banner over a real venue's data after an account switch.
- **A regression from the fix.** A second review caught that the fix lost unsaved typing when the user was briefly unknown. It was fixed before the pull request was merged.

### Known gaps

There's no CI yet, so the tests, including the guest isolation tests, run by hand before each merge.

## Setup

Make sure to install dependencies:

```bash
# npm
npm install

# pnpm
pnpm install

# yarn
yarn install

# bun
bun install
```

## Development Server

Start the development server on `http://localhost:3000`:

```bash
# npm
npm run dev

# pnpm
pnpm dev

# yarn
yarn dev

# bun
bun run dev
```

## Production

Build the application for production:

```bash
# npm
npm run build

# pnpm
pnpm build

# yarn
yarn build

# bun
bun run build
```

Locally preview production build:

```bash
# npm
npm run preview

# pnpm
pnpm preview

# yarn
yarn preview

# bun
bun run preview
```

Check out the [deployment documentation](https://nuxt.com/docs/getting-started/deployment) for more information.
