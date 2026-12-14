/**
 * Set when the session ended without the person signing out in this tab, so the
 * login page can say why they are there. The login page clears it.
 */
export const useSessionEnded = () => useState('session-ended', () => false)
