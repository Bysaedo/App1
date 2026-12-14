import type { PostgrestError, PostgrestSingleResponse } from '@supabase/supabase-js'

/**
 * Shared plumbing for the entity composables.
 *
 * Every composable in this layer reads and writes the same way, and that
 * consistency is enforced here rather than left to whoever writes the next one.
 * Loading state, error shape and refetching all come from this file, so a new
 * entity gets them by construction instead of by remembering the idiom.
 */

/**
 * A single error type for everything the data layer can fail with.
 *
 * Supabase surfaces two very different failures — a PostgrestError object from
 * a query, and a thrown exception from the network — and the RPCs add a third,
 * where a RAISE in plpgsql arrives as a message the user should actually read
 * ("Only a placed order can be received"). Normalising them means UI code has
 * one thing to catch, and the database's own wording survives to the surface
 * instead of being flattened into "something went wrong".
 */
export class DataAccessError extends Error {
  readonly code?: string
  readonly details?: string
  readonly hint?: string

  constructor(message: string, source?: PostgrestError | null) {
    super(message)
    this.name = 'DataAccessError'
    this.code = source?.code
    this.details = source?.details ?? undefined
    this.hint = source?.hint ?? undefined
  }
}

/** Wraps whatever failed into a DataAccessError, keeping the useful message. */
export function toDataAccessError(cause: unknown, fallback: string): DataAccessError {
  if (cause instanceof DataAccessError) return cause

  if (cause && typeof cause === 'object' && 'message' in cause) {
    const pgError = cause as PostgrestError
    return new DataAccessError(pgError.message || fallback, pgError)
  }

  return new DataAccessError(fallback)
}

/**
 * Runs a query or RPC and returns its data, throwing DataAccessError on failure.
 *
 * Throwing rather than returning `{ data, error }` is deliberate: a caller that
 * ignores a thrown error gets a visible failure, whereas a caller that forgets
 * to check a returned error field gets a silent one. In a layer that moves
 * stock numbers, failing loudly is the safer default.
 *
 * Typed against Supabase's own PostgrestSingleResponse rather than a local
 * `{ data: T | null }` shape. That type is a discriminated union — success
 * carries data and a null error, failure the reverse — so once the error branch
 * has thrown, TypeScript knows the data is present. Flattening it to
 * `data: T | null` throws that knowledge away and makes every caller re-check a
 * null that cannot occur.
 */
export async function runMutation<T>(
  operation: () => PromiseLike<PostgrestSingleResponse<T>>,
  context: string
): Promise<T> {
  let result: PostgrestSingleResponse<T>

  try {
    result = await operation()
  } catch (cause) {
    // Network-level failures reject rather than resolving with an error field.
    throw toDataAccessError(cause, context)
  }

  if (result.error) throw new DataAccessError(result.error.message || context, result.error)
  return result.data
}

/**
 * The read pattern shared by every entity list.
 *
 * useAsyncData gives SSR payload transfer, so a list resolved on the server
 * arrives hydrated rather than being fetched twice.
 *
 * Watching the user id is what stops a signed-out empty list persisting after
 * sign-in — the same failure the organization composable guards against. It
 * watches the id rather than the user object so a token refresh, which swaps in
 * a new object for the same person, does not trigger a pointless refetch. The id
 * is `sub`, because useSupabaseUser() returns JWT claims, which have no `id`.
 */
export function useEntityList<T>(key: string, fetcher: () => Promise<T[]>) {
  const user = useSupabaseUser()

  const { data, status, error, refresh } = useAsyncData<T[]>(
    key,
    async () => {
      // Signed out: nothing is readable, and RLS would return an empty set
      // anyway. Returning early skips a round trip that can only be empty.
      if (!user.value) return []
      return await fetcher()
    },
    {
      default: () => [],
      watch: [() => user.value?.sub]
    }
  )

  return { data, status, error, refresh }
}
