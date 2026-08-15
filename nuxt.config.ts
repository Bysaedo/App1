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
    // redirect: false because there are no auth flows yet (Layer 1 is schema only).
    // Left on, the module would bounce every route to /login. Turn this back on
    // when auth lands, and set the redirect options then.
    redirect: false,

    // Types generated from the real schema by `npm run db:types`. This makes
    // useSupabaseClient() aware of every table and column, so a typo in a column
    // name is a compile error rather than a runtime surprise.
    //
    // `~~/` is the REPO ROOT. In Nuxt 4, `~/` points at app/, so `~/types/...`
    // would silently miss the file and fall back to `Database = unknown`.
    types: '~~/types/database.types.ts'
  }
})
