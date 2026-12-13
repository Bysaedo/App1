/**
 * The Demo Kitchen organization, which guests explore.
 *
 * Shared by the app (the guest banner shows whenever the current organization
 * is this one) and by the demo seed/reset script (which refuses to touch any
 * organization but this one). That is why it imports nothing: the script runs
 * under plain Node, outside any Nuxt build.
 *
 * The id is fixed rather than looked up by name. A visitor cannot rename an
 * organization (there is no update policy on `organizations`), but the reset
 * should not depend on that: it checks the id AND the name, and stops if they
 * disagree.
 *
 * Not a secret. Organization ids are only useful to someone RLS already lets
 * see that organization.
 */
export const DEMO_ORG_ID = 'efa8ef2a-d557-4be4-a8d5-da6d7a826ae4'
export const DEMO_ORG_NAME = 'Demo Kitchen'

export function isDemoOrganization(organizationId: string | null | undefined): boolean {
  return organizationId === DEMO_ORG_ID
}
