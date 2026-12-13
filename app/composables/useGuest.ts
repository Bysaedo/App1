/**
 * Whether this deployment offers guest access, and the login it uses.
 *
 * Deliberately does not say whether the current user IS a guest. That is
 * `isDemoOrganization(organizationId)`, and answering it here would make the
 * login page look up an organization before anyone has signed in.
 */
export const useGuest = () => {
  const credentials = guestCredentials(useRuntimeConfig().public)
  return { credentials, enabled: credentials !== null }
}
