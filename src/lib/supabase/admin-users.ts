import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './database.types'
import type { JoinRule, JoinRuleType, ProjectMemberRole } from './members'
import type { ProjectRow } from './projects'
import { fillVisibleEmails } from './user-emails'

type Client = SupabaseClient<Database>

// Everything here is the cross-project counterpart of src/lib/supabase/members.ts
// -- built for the system-wide admin page (lab_manager/docs/design-notes/
// openlpm-system-wide-admin-page-scoping-2026-09-30.md, feedback 908d1311).
// Role-change/remove/add-rule/remove-rule actions deliberately reuse members.ts's
// own functions rather than duplicating them -- migration 049's admin RLS
// policies are what actually let those same functions now also succeed for an
// admin acting on a project they don't otherwise belong to.
//
// project_members/project_join_rules/users.blocked_at reads below aren't in the
// generated Supabase types until migration 049 is pushed -- cast at the query
// boundary, same convention as members.ts's own join-rule functions.

export interface AdminUserRow {
  id: string
  email: string
  name: string
  avatar_url: string | null
  role: string | null
  blocked_at: string | null
  created_at: string
}

export async function listAllUsers(supabase: Client): Promise<AdminUserRow[]> {
  const { data } = await (supabase as any)
    .from('users')
    .select('id, name, avatar_url, role, blocked_at, created_at')
    .order('created_at', { ascending: true })
  // Admins see every address through visible_user_emails (migrations 260 and 261); the email column itself is hidden.
  return fillVisibleEmails(supabase, (data ?? []) as AdminUserRow[], (u) => u)
}

/** The full project row -- kept as its own name since this module's callers already import it this way. */
export type AdminProjectRow = ProjectRow

/**
 * Every project that exists -- the join-rule project picker, the admin
 * Projects section, and (2026-10-01) the admin's own "Your project spaces"
 * page, which shows every real project platform-wide for the admin account
 * specifically, not just the ones it happens to belong to (real need: "I
 * need to always be able to see all projects on the platform"). Full row
 * (not a narrow column list) so the switcher page can render it with the
 * exact same card it already uses for a real membership. Needs migration
 * 049's admin SELECT policy on projects to include ones the admin isn't a
 * member of.
 */
export async function listAllProjects(supabase: Client): Promise<AdminProjectRow[]> {
  const { data } = await supabase.from('projects').select('*').order('name', { ascending: true })
  return (data ?? []) as AdminProjectRow[]
}


export interface AdminMembershipRow {
  id: string
  user_id: string
  role: ProjectMemberRole
  project: { id: string; name: string; slug: string }
}

/** Every membership row across every project -- needs migration 049's admin SELECT policy on project_members and projects to see rows outside the admin's own projects. */
export async function listAllMemberships(supabase: Client): Promise<AdminMembershipRow[]> {
  const { data } = await (supabase as any)
    .from('project_members')
    .select('id, user_id, role, project:projects(id, name, slug)')
    .order('created_at', { ascending: true })
  return (data ?? []) as AdminMembershipRow[]
}

export interface AdminJoinRule extends JoinRule {
  project: { id: string; name: string; slug: string }
}

export async function listAllJoinRules(supabase: Client): Promise<AdminJoinRule[]> {
  const { data } = await (supabase as any)
    .from('project_join_rules')
    .select('*, project:projects(id, name, slug)')
    .order('created_at', { ascending: false })
  return (data ?? []) as AdminJoinRule[]
}

export async function addAdminJoinRule(
  supabase: Client,
  projectId: string,
  ruleType: JoinRuleType,
  rawValue: string,
  role: ProjectMemberRole
) {
  const value = ruleType === 'domain' ? rawValue.trim().toLowerCase().replace(/^@+/, '') : rawValue.trim().toLowerCase()
  if (!value) return { error: new Error('Enter a value') }

  const {
    data: { user },
  } = await supabase.auth.getUser()

  return (supabase as any)
    .from('project_join_rules')
    .insert({ project_id: projectId, rule_type: ruleType, value, role, created_by: user?.id ?? null })
}

export async function removeAdminJoinRule(supabase: Client, ruleId: string) {
  return (supabase as any).from('project_join_rules').delete().eq('id', ruleId)
}

/** Reversible sign-in lock (migration 049's users.blocked_at). Not a delete -- the account and everything it made stays exactly as-is. */
export async function setUserBlocked(supabase: Client, userId: string, blocked: boolean) {
  return (supabase as any)
    .from('users')
    .update({ blocked_at: blocked ? new Date().toISOString() : null })
    .eq('id', userId)
}

/**
 * Platform-wide admin (users.role = 'admin', migration 001/049/is_admin()) -- real
 * feedback b4b7c28c (Dustin, 2026-10-10): "Admin panel needs to allow me to enable
 * others as Admin." Migration 049's "Admins can update any user" policy already
 * let an admin do this via a raw API call; this is the actual UI control for it.
 * Demoting resets to 'contributor' (the universal signup default) -- platform role
 * has no notion of "the role before admin," and contributor is the correct
 * baseline for someone no longer meant to see every project/account on the
 * platform. Never affects a user's per-project membership roles.
 */
export async function setUserPlatformAdmin(supabase: Client, userId: string, admin: boolean) {
  return (supabase as any)
    .from('users')
    .update({ role: admin ? 'admin' : 'contributor' })
    .eq('id', userId)
}

// ---------------------------------------------------------------------------
// Bulk account tools (2026-11-10, migration 239). Confirmation state and last
// sign-in live in Supabase's own auth tables, so they come through admin-only
// database functions. Sending emails uses the ordinary sign-up and password-reset
// calls, which work from the browser for any address.
// ---------------------------------------------------------------------------

export interface AdminAccountStatus {
  account_id: string
  email_confirmed_at: string | null
  confirmation_sent_at: string | null
  last_sign_in_at: string | null
}

/** Null when the database functions from migration 239 are not there yet. */
export async function listAccountStatus(supabase: Client): Promise<Map<string, AdminAccountStatus> | null> {
  const { data, error } = await (supabase as any).rpc('admin_account_status')
  if (error || !data) return null
  return new Map((data as AdminAccountStatus[]).map((r) => [r.account_id, r]))
}

/** Marks emails as confirmed by hand. Returns how many accounts changed. */
export async function confirmEmailsByHand(supabase: Client, userIds: string[]): Promise<{ changed: number; error?: string }> {
  const { data, error } = await (supabase as any).rpc('admin_confirm_emails', { account_ids: userIds })
  if (error) return { changed: 0, error: error.message }
  return { changed: Number(data ?? 0) }
}

export interface RemoveAccountResult {
  account_id: string
  outcome: 'removed' | 'skipped'
  detail: string
}

/** Removes accounts for good. The database skips admins, your own account, open deletion requests and accounts with feedback screenshots, and says why. */
export async function removeAccounts(supabase: Client, userIds: string[]): Promise<{ results: RemoveAccountResult[]; error?: string }> {
  const { data, error } = await (supabase as any).rpc('admin_remove_accounts', { account_ids: userIds })
  if (error) return { results: [], error: error.message }
  return { results: (data ?? []) as RemoveAccountResult[] }
}

export interface EmailSendResult {
  email: string
  error?: string
}

async function sendEach(emails: string[], send: (email: string) => Promise<{ error: { message: string } | null }>): Promise<EmailSendResult[]> {
  const out: EmailSendResult[] = []
  for (const email of emails) {
    const { error } = await send(email)
    out.push({ email, error: error?.message })
  }
  return out
}

/** Sends the sign-up confirmation email again. Only works for accounts that are not confirmed yet. */
export function resendConfirmationEmails(supabase: Client, emails: string[]) {
  return sendEach(emails, (email) =>
    supabase.auth.resend({
      type: 'signup',
      email,
      options: { emailRedirectTo: window.location.origin + import.meta.env.BASE_URL },
    })
  )
}

/** Sends the "set a new password" email. Also the quickest way back in for someone who forgot the password they chose. */
export function sendPasswordResetEmails(supabase: Client, emails: string[]) {
  return sendEach(emails, (email) =>
    supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin + import.meta.env.BASE_URL })
  )
}

export async function setUsersBlocked(supabase: Client, userIds: string[], blocked: boolean) {
  return (supabase as any)
    .from('users')
    .update({ blocked_at: blocked ? new Date().toISOString() : null })
    .in('id', userIds)
}
