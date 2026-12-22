// Staff sign in with a short login ID such as "priya.kaapi" instead of an email address.
// Supabase Auth needs an email, so a login ID is stored as an address under the reserved
// .invalid domain, which can never receive mail. Real email addresses work as login IDs too.

export const LOGIN_DOMAIN = "users.shelves.invalid";
const ID = /^[a-z0-9][a-z0-9._-]{2,39}$/;

/** What the person typed → the address Supabase knows them by, or null if it can't be one. */
export function toAuthEmail(input: string): string | null {
  const v = input.trim().toLowerCase();
  if (v.includes("@")) return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : null;
  return ID.test(v) ? `${v}@${LOGIN_DOMAIN}` : null;
}

/** How to show someone's login to a person: the login ID, or their real email. */
export function displayLogin(email: string | null | undefined): string {
  if (!email) return "";
  return email.endsWith(`@${LOGIN_DOMAIN}`) ? email.slice(0, -(LOGIN_DOMAIN.length + 1)) : email;
}

export const LOGIN_ID_RULE = "3 to 40 characters: lowercase letters, numbers, dots, dashes or underscores, starting with a letter or number";
