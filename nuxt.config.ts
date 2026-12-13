// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },
  modules: ['@nuxt/ui', '@nuxt/fonts', '@nuxt/eslint', '@nuxtjs/supabase'],
  css: ['~/assets/css/main.css'],
  app: {
    head: {
      htmlAttrs: { lang: 'en' }
    }
  },
  runtimeConfig: {
    public: {
      // Set with NUXT_PUBLIC_GUEST_EMAIL and NUXT_PUBLIC_GUEST_PASSWORD. Public on
      // purpose: anyone may sign in as the guest, and RLS limits the guest to
      // Demo Kitchen. While either is blank, guest access is off.
      guestEmail: '',
      guestPassword: ''
    }
  },
  fonts: {
    families: [{ name: 'Inter', provider: 'google', weights: [400, 500, 600, 700] }]
  },
  icon: {
    mode: 'svg' // inline SVG instead of the default CSS-mask mode, simplest for SSR
  },
  supabase: {
    // URL + key are read from SUPABASE_URL / SUPABASE_KEY in .env — never hardcoded.
    // The anon/publishable key is the only one the browser ever sees; RLS is what
    // actually protects the data.
    //
    // Global route protection. The module registers a route middleware that
    // redirects anyone without a session to `login`. It reads the session from
    // cookies, so it works during SSR as well as on the client.
    redirect: true,
    redirectOptions: {
      login: '/login',

      // Only used by magic-link / OAuth flows, which we don't use — sign-in is
      // email + password. Listed because the module auto-excludes this path
      // (alongside `login`) from protection, which is what prevents a redirect
      // loop on the login page itself.
      callback: '/confirm',

      // The component showcase is a development-only route that renders from
      // fabricated values, so it needs no session. The page itself throws a 404
      // when not in dev, which is what keeps it out of production.
      exclude: ['/_ui'],

      // Remember where the user was heading so sign-in returns them there
      // instead of always dumping them on the home page.
      saveRedirectToCookie: true
    },

    // Types generated from the real schema by `npm run db:types`. This makes
    // useSupabaseClient() aware of every table and column, so a typo in a column
    // name is a compile error rather than a runtime surprise.
    //
    // `~~/` is the REPO ROOT. In Nuxt 4, `~/` points at app/, so `~/types/...`
    // would silently miss the file and fall back to `Database = unknown`.
    types: '~~/types/database.types.ts'
  }
})
