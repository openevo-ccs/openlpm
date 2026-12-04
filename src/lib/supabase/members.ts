import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './database.types'
import { logActivity } from './activity'
import { fillVisibleEmails, findUserByEmail } from './user-emails'

type Client = SupabaseClient<Database>

export type ProjectMemberRole = Database['public']['Tables']['project_members']['Row']['role']
export type InviteRow = Database['public']['Tables']['project_invites']['Row']

export interface MemberWithUser {
  id: string
  role: ProjectMemberRole
  user: { id: string; email: string; name: string; avatar_url: string | null }
  // source_federation_id (migration 083) isn't in the generated types yet.
  source_federation_id?: string | null
}

export async function listMembers(supabase: Client, projectId: string): Promise<MemberWithUser[]> {
  // Explicit FK hint required -- project_members has two FKs into users
  // (user_id and invited_by), so a bare `users(...)` embed is ambiguous.
  const { data } = await supabase
    .from('project_members')
    .select('id, role, source_federation_id, user:users!project_members_user_id_fkey(id, name, avatar_url)')
    .eq('project_id', projectId)
    .order('created_at', { ascending: true })
  // Addresses come separately: owners, maintainers and admins see them, other members see '' (migrations 260 and 261).
  return fillVisibleEmails(supabase, (data ?? []) as unknown as MemberWithUser[], (m) => m.user)
}

export async function listPendingInvites(supabase: Client, projectId: string): Promise<InviteRow[]> {
  const { data } = await supabase
    .from('project_invites')
    .select('*')
    .eq('project_id', projectId)
    .is('redeemed_at', null)
    .order('created_at', { ascending: false })
  return data ?? []
}

export interface InviteResult {
  email: string
  outcome: 'added' | 'invited' | 'already_member' | 'error'
  detail?: string
}

/**
 * Invites a batch of emails at once, one project owner/maintainer action
 * covering a whole class roster rather than one-at-a-time SQL by hand (the
 * only way this worked before). Each email resolves independently: if
 * someone with that email already has an account, they're added to
 * project_members immediately; otherwise a project_invites row waits for
 * them, auto-redeemed the moment they sign up (see migration 013's
 * extended handle_new_auth_user trigger) -- so an owner never needs to know
 * or care which of their invitees have signed up yet.
 */
export async function inviteMembers(
  supabase: Client,
  projectId: string,
  emails: string[],
  role: ProjectMemberRole
): Promise<InviteResult[]> {
  const {
    data: { user: currentUser },
  } = await supabase.auth.getUser()

  const results: InviteResult[] = []
  for (const raw of emails) {
    const email = raw.trim().toLowerCase()
    if (!email) continue

    const { user: existingUser, error: lookupError } = await findUserByEmail(supabase, email)
    if (lookupError) {
      results.push({ email, outcome: 'error', detail: lookupError.message })
      continue
    }

    if (existingUser) {
      const { error } = await supabase
        .from('project_members')
        .insert({ project_id: projectId, user_id: existingUser.id, role, invited_by: currentUser?.id ?? null })
      if (error) {
        results.push(
          error.code === '23505'
            ? { email, outcome: 'already_member' }
            : { email, outcome: 'error', detail: error.message }
        )
      } else {
        results.push({ email, outcome: 'added' })
        await logActivity(supabase, { projectId, actionType: 'member_added', details: { email, role } })
      }
    } else {
      const { error } = await supabase
        .from('project_invites')
        .insert({ project_id: projectId, email, role, invited_by: currentUser?.id ?? null })
      if (error) {
        results.push(
          error.code === '23505'
            ? { email, outcome: 'invited', detail: 'already invited' }
            : { email, outcome: 'error', detail: error.message }
        )
      } else {
        results.push({ email, outcome: 'invited' })
        await logActivity(supabase, { projectId, actionType: 'member_invited', details: { email, role } })
      }
    }
  }
  return results
}

export async function revokeInvite(supabase: Client, inviteId: string) {
  return supabase.from('project_invites').delete().eq('id', inviteId)
}

export async function removeMember(supabase: Client, memberId: string) {
  return supabase.from('project_members').delete().eq('id', memberId)
}

export async function updateMemberRole(supabase: Client, memberId: string, role: ProjectMemberRole) {
  return supabase.from('project_members').update({ role }).eq('id', memberId)
}

// ============================================================================
// Self-join rules (migration 035) -- the admin side of the feature.
// Complementary to invites above: an invite is a push (an owner names one
// person ahead of time); a rule is a pull (an owner declares WHO is
// eligible -- an exact email, or a whole domain like "uni-jena.de" -- and
// an eligible signed-in user joins themselves from the /join/:slug link or
// their own profile page). `project_join_rules` isn't in the generated
// Supabase types yet (it only exists once this migration is actually
// pushed) -- cast at the query boundary here rather than block the whole
// file on a type regen that has to happen after a real deploy anyway.
// ============================================================================

export type JoinRuleType = 'email' | 'domain'

export interface JoinRule {
  id: string
  project_id: string
  rule_type: JoinRuleType
  value: string
  role: ProjectMemberRole
  created_at: string
}

export async function listJoinRules(supabase: Client, projectId: string): Promise<JoinRule[]> {
  const { data } = await (supabase as any)
    .from('project_join_rules')
    .select('*')
    .eq('project_id', projectId)
    .order('created_at', { ascending: false })
  return (data ?? []) as JoinRule[]
}

/**
 * A domain rule's `value` is stored bare (no leading '@') so it can be used
 * directly in the RLS policy's `email LIKE '%@' || value` match -- strip
 * one off here if someone types "@uni-jena.de" out of habit.
 */
export async function addJoinRule(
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

  const { error } = await (supabase as any)
    .from('project_join_rules')
    .insert({ project_id: projectId, rule_type: ruleType, value, role, created_by: user?.id ?? null })

  if (!error) {
    await logActivity(supabase, { projectId, actionType: 'join_rule_added', details: { rule_type: ruleType, value, role } })
  }
  return { error }
}

export async function removeJoinRule(supabase: Client, rule: JoinRule) {
  const { error } = await (supabase as any).from('project_join_rules').delete().eq('id', rule.id)
  if (!error) {
    await logActivity(supabase, {
      projectId: rule.project_id,
      actionType: 'join_rule_removed',
      details: { rule_type: rule.rule_type, value: rule.value },
    })
  }
  return { error }
}

// ============================================================================
// Member requests (migration 107) -- real feedback 092405e2 (2026-10-04):
// adding someone findable by name who then has to accept, rather than
// inviteMembers()'s immediate silent add for anyone who already has an
// account. That stays as-is for its own use case (a known class roster);
// this is the separate, consent-gated path for approaching one specific
// person. `project_member_requests` isn't in the generated Supabase types
// yet (same reason as project_join_rules above) -- cast at the query
// boundary rather than block on a type regen that needs the real push first.
// ============================================================================

export interface UserSearchResult {
  id: string
  name: string
  email: string
  avatar_url: string | null
}

/**
 * Search for the "search by name" add-member flow: part of a name across every OpenLPM account, or an exact address
 * (addresses are hidden since migration 261, so a partial address finds nobody). Excludes anyone already a member of
 * this project or already asked. `email` is filled only when the person typed that exact address.
 */
export async function searchUsersToInvite(supabase: Client, projectId: string, query: string): Promise<UserSearchResult[]> {
  const trimmed = query.trim()
  if (trimmed.length < 2) return []
  const isAddress = trimmed.includes('@')
  const pattern = `%${trimmed.replace(/[%_\\]/g, (c) => `\\${c}`)}%`

  const [byName, byAddress, { data: members }, { data: pending }] = await Promise.all([
    isAddress ? Promise.resolve({ data: [] as { id: string; name: string; avatar_url: string | null }[] }) : supabase.from('users').select('id, name, avatar_url').ilike('name', pattern).limit(10),
    isAddress ? findUserByEmail(supabase, trimmed) : Promise.resolve({ user: null, error: null }),
    supabase.from('project_members').select('user_id').eq('project_id', projectId),
    (supabase as any).from('project_member_requests').select('user_id').eq('project_id', projectId).eq('status', 'pending'),
  ])

  const found: UserSearchResult[] = byAddress.user
    ? [{ ...byAddress.user, email: trimmed }]
    : ((byName.data ?? []) as { id: string; name: string; avatar_url: string | null }[]).map((u) => ({ ...u, email: '' }))
  const exclude = new Set([...(members ?? []).map((m) => m.user_id), ...((pending ?? []) as { user_id: string }[]).map((p) => p.user_id)])
  return found.filter((u) => !exclude.has(u.id))
}

export interface MemberRequestRow {
  id: string
  project_id: string
  user_id: string
  role: ProjectMemberRole
  requested_by: string | null
  status: 'pending' | 'accepted' | 'declined'
  created_at: string
  responded_at: string | null
}

export async function createMemberRequest(supabase: Client, projectId: string, userId: string, role: ProjectMemberRole) {
  const {
    data: { user: currentUser },
  } = await supabase.auth.getUser()
  const { error } = await (supabase as any)
    .from('project_member_requests')
    .insert({ project_id: projectId, user_id: userId, role, requested_by: currentUser?.id ?? null })
  if (!error) {
    await logActivity(supabase, { projectId, actionType: 'member_requested', details: { user_id: userId, role } })
  }
  return { error }
}

export interface PendingRequestForUser extends MemberRequestRow {
  project: { id: string; name: string; slug: string }
  requester: { name: string } | null
}

/** Requests waiting on the SIGNED-IN user's own response -- shown on the project switcher page, the real post-login landing spot. */
export async function listMyPendingRequests(supabase: Client): Promise<PendingRequestForUser[]> {
  const {
    data: { user: currentUser },
  } = await supabase.auth.getUser()
  if (!currentUser) return []
  const { data } = await (supabase as any)
    .from('project_member_requests')
    .select('*, project:projects(id, name, slug), requester:users!project_member_requests_requested_by_fkey(name)')
    .eq('user_id', currentUser.id)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
  return (data ?? []) as PendingRequestForUser[]
}

/** Requests a project's owner/maintainer has sent that are still waiting -- shown in that project's own Settings, alongside email invites. */
export async function listPendingRequestsSent(supabase: Client, projectId: string): Promise<(MemberRequestRow & { user: UserSearchResult })[]> {
  const { data } = await (supabase as any)
    .from('project_member_requests')
    .select('*, user:users!project_member_requests_user_id_fkey(id, name, avatar_url)')
    .eq('project_id', projectId)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
  return fillVisibleEmails(supabase, (data ?? []) as (MemberRequestRow & { user: UserSearchResult })[], (r) => r.user)
}

export async function respondToMemberRequest(supabase: Client, requestId: string, status: 'accepted' | 'declined') {
  return (supabase as any).from('project_member_requests').update({ status }).eq('id', requestId)
}

export async function cancelMemberRequest(supabase: Client, requestId: string) {
  return (supabase as any).from('project_member_requests').delete().eq('id', requestId)
}
