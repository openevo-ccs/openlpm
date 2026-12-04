import type { SupabaseClient } from '@supabase/supabase-js'

// E-mail addresses are hidden from other accounts since migration 261 (2026-12-04): the users table no longer lets a
// signed-in account read the email column. Two database functions give out only what a person may see:
//   visible_user_emails(ids)  their own address, all of them for a site admin, the members and pending invitees of
//                             spaces they own or maintain, and the people they shared a portfolio with
//   find_user_by_email(addr)  one account by its exact address (id, name, avatar), for invite-by-address
// Never select `email` from users (directly or in an embed like users(name, email)): the whole query fails.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = SupabaseClient<any, any, any>

/** The addresses the signed-in person may see, by user id. Missing ids are hidden; an error returns an empty map. */
export async function loadVisibleEmails(supabase: AnyClient, userIds: (string | null | undefined)[]): Promise<Map<string, string>> {
  const ids = [...new Set(userIds.filter((x): x is string => typeof x === 'string' && x.length > 0))]
  const map = new Map<string, string>()
  if (ids.length === 0) return map
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc('visible_user_emails', { p_user_ids: ids })
  if (error || !Array.isArray(data)) return map
  for (const r of data as { user_id: string; email: string }[]) map.set(r.user_id, r.email)
  return map
}

/**
 * Sets `email` on each person object the picker returns: the visible address, or '' when it is hidden.
 * The picker returns the embedded person (with its id), or null when a row has none. Mutates and returns the rows.
 */
export async function fillVisibleEmails<T>(
  supabase: AnyClient,
  rows: T[],
  pick: (row: T) => { id?: string | null; email?: string | null } | null | undefined,
): Promise<T[]> {
  const people = rows.map(pick)
  const emails = await loadVisibleEmails(supabase, people.map((p) => p?.id))
  for (const p of people) if (p) p.email = (p.id && emails.get(p.id)) || ''
  return rows
}

export interface FoundUser {
  id: string
  name: string
  avatar_url: string | null
}

/** One account by its exact address. `error` is set when the lookup itself failed, so a caller never mistakes a failure for "no account". */
export async function findUserByEmail(supabase: AnyClient, email: string): Promise<{ user: FoundUser | null; error: { message: string } | null }> {
  const address = email.trim()
  if (address.length < 4) return { user: null, error: null }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc('find_user_by_email', { p_email: address })
  if (error) return { user: null, error: { message: error.message } }
  const row = Array.isArray(data) ? (data[0] as FoundUser | undefined) : undefined
  return { user: row ?? null, error: null }
}
