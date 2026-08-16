/**
 * Keeps signed-in users off the login page.
 *
 * The module's global redirect middleware handles the opposite direction
 * (no session → /login) and deliberately excludes /login from that check, so
 * this is the one case it leaves open: an already-authenticated user landing
 * on /login would otherwise be shown a sign-in form they don't need.
 *
 * Named, not global — it applies only where it is opted into via definePageMeta.
 */
export default defineNuxtRouteMiddleware(() => {
  const user = useSupabaseUser()

  if (user.value) {
    return navigateTo('/')
  }
})
