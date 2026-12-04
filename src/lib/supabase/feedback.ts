import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './database.types'
import { fillVisibleEmails } from './user-emails'

type Client = SupabaseClient<Database>
type FeedbackRow = Database['public']['Tables']['feedback']['Row']

export interface FeedbackItem extends FeedbackRow {
  submitter: { name: string; email: string } | null
  project: { name: string; slug: string } | null
}

// Admin-only per RLS (migration 033) -- a non-admin gets an empty array
// back, not an error, since the policy just excludes every row.
export async function listFeedback(supabase: Client): Promise<FeedbackItem[]> {
  const { data } = await supabase
    .from('feedback')
    .select('*, submitter:users(id, name), project:projects(name, slug)')
    .order('created_at', { ascending: false })
  // Admins see every submitter's address through visible_user_emails (migrations 260 and 261).
  return fillVisibleEmails(supabase, (data ?? []) as unknown as FeedbackItem[], (f) => f.submitter as { id?: string; email?: string | null } | null)
}

export async function setFeedbackStatus(supabase: Client, id: string, status: 'open' | 'resolved') {
  return supabase.from('feedback').update({ status }).eq('id', id)
}

// Screenshots live in a private bucket -- a signed URL is the only way to
// actually view one, and (per migration 033) only resolves for an admin.
export async function getScreenshotUrl(supabase: Client, path: string): Promise<string | null> {
  const { data } = await supabase.storage.from('feedback-screenshots').createSignedUrl(path, 3600)
  return data?.signedUrl ?? null
}
