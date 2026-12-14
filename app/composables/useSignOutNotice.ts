/**
 * Tells this browser's other tabs that a session is being signed out on purpose.
 *
 * To them it otherwise looks the same as a session that expired: it is simply
 * gone. They would explain it and save their page, and the next person to sign
 * in would land there.
 *
 * The message names the session, so it can't be mistaken for one that expires
 * later. Only the session's id is sent, never the token.
 */
export const useSignOutNotice = () => {
  let channel: BroadcastChannel | null = null
  let announced: string | null = null

  const sessionId = (token: string | undefined) => accessTokenClaims(token)?.sessionId ?? null

  // On mount rather than in setup, so that the server never opens one.
  onMounted(() => {
    // Without it, the other tabs just explain the sign-out as before.
    if (typeof BroadcastChannel === 'undefined') return
    channel = new BroadcastChannel('kitchenops-sign-out')
    channel.onmessage = (event: MessageEvent) => {
      announced = event.data
    }
  })
  onBeforeUnmount(() => channel?.close())

  return {
    /** Call before signing out: the other tabs must hear this first. */
    announce: (token: string | undefined) => {
      const id = sessionId(token)
      if (id) channel?.postMessage(id)
    },
    /** Whether another tab signed out of this session on purpose. */
    wasAnnounced: (token: string | undefined) => {
      const id = sessionId(token)
      return id !== null && id === announced
    }
  }
}
