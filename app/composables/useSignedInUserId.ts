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
 * The id is `sub`: useSupabaseUser() returns JWT claims, which have no `id`, and
 * their type allows any property, so the compiler won't catch a mistake.
 *
 * Shared state rather than a ref per caller, so a component that mounts during
 * the gap agrees with the rest of the page about who is signed in.
 */
export const useSignedInUserId = () => {
  const user = useSupabaseUser()
  const userId = useState<string | null>('signed-in-user-id', () => null)

  watch(
    () => user.value?.sub,
    (sub) => {
      if (sub) userId.value = sub
    },
    { immediate: true, flush: 'sync' }
  )

  return userId
}
