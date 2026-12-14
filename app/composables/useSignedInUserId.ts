/**
 * The id of the last user known to be signed in, or null if there has not been
 * one yet.
 *
 * Not simply `useSupabaseUser().value?.sub`, because that goes null whenever a
 * token check fails, including on a network blip, while the session is still
 * good. Anything that reloads on it would throw away the open page and whatever
 * was typed there. This keeps the id through such a gap and changes only when a
 * different user arrives. A session that has really ended is the layout's job:
 * it sends the person to login.
 *
 * The session's own token is read as well, because the gap can hide a change of
 * account: the session becomes someone else's and the check that would say so
 * fails. A new token for the same user changes nothing.
 *
 * The id is `sub`: useSupabaseUser() returns JWT claims, which have no `id`, and
 * their type allows any property, so the compiler won't catch a mistake.
 *
 * Shared state rather than a ref per caller, so a component that mounts during
 * the gap agrees with the rest of the page about who is signed in.
 */
export const useSignedInUserId = () => {
  const user = useSupabaseUser()
  const session = useSupabaseSession()
  const userId = useState<string | null>('signed-in-user-id', () => null)

  watch(
    [() => user.value?.sub, () => accessTokenClaims(session.value?.access_token)?.sub] as const,
    ([checked, inToken], [, previouslyInToken]) => {
      // A session that has just changed hands is newer than the user object,
      // which catches up only once its check succeeds. Otherwise the checked
      // user wins.
      const changedHands = inToken !== previouslyInToken
      const current = changedHands ? (inToken ?? checked) : (checked ?? inToken)
      if (current) userId.value = current
    },
    { immediate: true, flush: 'sync' }
  )

  return userId
}
