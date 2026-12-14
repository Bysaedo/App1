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
