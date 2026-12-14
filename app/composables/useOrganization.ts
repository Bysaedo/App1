import type { Database } from '~~/types/database.types'

export type CurrentOrganization = Pick<
  Database['public']['Tables']['organizations']['Row'],
  'id' | 'name'
>

/**
 * Resolves the organization the signed-in user belongs to.
 *
 * Every business query is scoped by organization_id, so essentially the whole
 * app depends on this answer being available and correct.
 *
 * WHY THIS QUERIES `organizations` DIRECTLY RATHER THAN JOINING `memberships`:
 * the RLS policy on organizations is `id in (select user_organization_ids())`,
 * and that helper reads the memberships table server-side. So a plain select
 * already returns exactly the organizations this user is a member of, and
 * nothing else. Joining through memberships from the client would re-implement,
 * in less trustworthy code, a scoping rule the database already enforces.
 *
 * The four states below are exhaustive on purpose. Callers switch on `state`
 * rather than poking at the raw refs, so "signed in but not a member of
 * anything" cannot be silently rendered as "no data".
 */
export const useOrganization = () => {
  const user = useSupabaseUser()
  const supabase = useSupabaseClient<Database>()

  const {
    data: organization,
    status,
    error,
    refresh
  } = useAsyncData<CurrentOrganization | null>(
    'current-organization',
    async () => {
      // Signed out: nothing to resolve. The route middleware will already be
      // redirecting, but returning null keeps this safe to call from anywhere.
      if (!user.value) return null

      const { data, error: queryError } = await supabase
        .from('organizations')
        .select('id, name')
        // Deterministic pick if a user is ever in more than one org. v1 is
        // single-org; multi-org is Phase 1.5 and will need a real org switcher.
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle()

      if (queryError) throw queryError
      return data
    },
    {
      default: () => null,
      // Refetch when the signed-in user actually changes. Without this, the
      // null resolved while signed out would persist after sign-in and every
      // page would render the "no organization" state for a valid user.
      //
      // Watching the user's id rather than `user` avoids pointless refetches
      // when the module swaps in a new user object on token refresh. The id is
      // `sub`: useSupabaseUser() returns JWT claims, which have no `id`, and
      // their type allows any property, so the compiler won't catch a mistake.
      watch: [() => user.value?.sub]
    }
  )

  /**
   * 'loading' — still resolving; render nothing decisive yet. That includes not
   *             knowing the user: just after sign-in the session arrives before
   *             the claims, and a lookup made in that gap finds nothing.
   * 'ready'   — organization is known and usable.
   * 'none'    — signed in, but a member of no organization. Not an error, and
   *             specifically not a reason to bounce back to login.
   * 'error'   — the lookup itself failed (offline, RLS misconfigured). Callers
   *             should offer a retry rather than pretend there is no org.
   */
  const state = computed<'loading' | 'ready' | 'none' | 'error'>(() => {
    if (status.value === 'idle' || status.value === 'pending') return 'loading'
    if (error.value) return 'error'
    if (!user.value) return 'loading'
    if (organization.value) return 'ready'
    return 'none'
  })

  return {
    organization,
    organizationId: computed(() => organization.value?.id ?? null),
    state,
    error,
    refresh
  }
}
