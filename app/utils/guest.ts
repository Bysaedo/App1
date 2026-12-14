export type GuestCredentials = { email: string; password: string }

/**
 * The guest login from public runtime config, or null when guest access is not
 * configured. Both values are needed: half a login is no login.
 *
 * Takes `unknown` because Nuxt parses environment variables, so a password made
 * only of digits arrives as a number despite its declared type. Values are
 * trimmed because the reset script trims them when it sets the guest's login,
 * and the two must agree.
 */
export function guestCredentials(config: {
  guestEmail?: unknown
  guestPassword?: unknown
}): GuestCredentials | null {
  const email = String(config.guestEmail ?? '').trim()
  const password = String(config.guestPassword ?? '').trim()
  return email && password ? { email, password } : null
}

/**
 * Whether an email is the configured guest login's.
 *
 * A fallback for when the organization isn't known. Prefer
 * `isDemoOrganization`, because a guest can change the login's email.
 */
export function isGuestEmail(
  email: string | null | undefined,
  credentials: GuestCredentials | null
): boolean {
  // Supabase stores emails in lower case, whatever the setting says.
  return !!email && email.toLowerCase() === credentials?.email.toLowerCase()
}
