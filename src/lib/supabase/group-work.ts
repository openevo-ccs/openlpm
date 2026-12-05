import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './database.types'
import { JUDGMENT_SCALE } from './student-work'

type Client = SupabaseClient<Database>

// group_work_entries (migration 263) isn't in the generated types yet -- cast at the query boundary, same convention as student-work.ts.
// Work a whole group keeps together: Aufgabe 2 "Unterrichtsmethoden" (Susan Hanisch, 2026-12-05).

export type GroupWorkKind = 'method_judgment' | 'method_goal_note' | 'method_proposal' | 'reflection' | 'meta'

export interface GroupWorkEntry<P = Record<string, any>> {
  id: string
  project_id: string
  group_id: string
  kind: GroupWorkKind
  entry_key: string
  payload: P
  updated_by: string | null
  created_at: string
  updated_at: string
}

/** The three questions a group answers about each suggested method (Susan, 2026-12-05). Same four-step scale as Aufgabe 1. */
export const METHOD_CRITERIA = [
  { key: 'goal_relevance', label: 'Relevanz der Methode für das Lernziel', hint: 'Passt die Methode zu dem, was die Lernenden mit diesem Lernziel erreichen sollen?' },
  { key: 'unit_relevance', label: 'Relevanz für unsere Unterrichtseinheit', hint: 'Lässt sich die Methode in unserer geplanten Unterrichtseinheit sinnvoll einsetzen?' },
  { key: 'didactic_knowledge', label: 'Beitrag zu unserem fachdidaktischen Wissen', hint: 'Haben wir durch den Vorschlag etwas Neues über Möglichkeiten der Unterrichtsgestaltung gelernt?' },
] as const

export type MethodCriterionKey = (typeof METHOD_CRITERIA)[number]['key']

export const METHOD_SCALE = JUDGMENT_SCALE

export const METHOD_REFLECTION_PROMPTS = [
  { key: 'own_learning', label: 'Was habt ihr durch die Aufgabe über didaktische Möglichkeiten für die Umsetzung des Lehrplans gelernt?' },
  { key: 'suggestions_usefulness', label: 'Wie hilfreich waren die Methodenvorschläge von EvoMentor für eure Planung? Was fehlte, war unklar oder sollte verbessert werden?' },
] as const

/** Key of one method rating: the Lernziel, the method, and whether it is a normal suggestion or the one for conceptual learning. */
export function methodJudgmentKey(lernzielId: string, methodId: string, role: 'suggestion' | 'concept_link'): string {
  return `${lernzielId}|${methodId}|${role}`
}

export async function listGroupWorkEntries(supabase: Client, groupId: string): Promise<GroupWorkEntry[]> {
  const { data } = await (supabase as any).from('group_work_entries').select('*').eq('group_id', groupId).order('created_at', { ascending: true })
  return (data ?? []) as GroupWorkEntry[]
}

/** Creates or updates the one row identified by (group, kind, entry_key). Everyone in the group can do this. */
export async function saveGroupWorkEntry(supabase: Client, projectId: string, groupId: string, kind: GroupWorkKind, entryKey: string, payload: Record<string, any>) {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: new Error('Sign in required') }
  const { error } = await (supabase as any).from('group_work_entries').upsert(
    { project_id: projectId, group_id: groupId, kind, entry_key: entryKey, payload, updated_by: user.id, updated_at: new Date().toISOString() },
    { onConflict: 'group_id,kind,entry_key' },
  )
  return { error }
}

export async function deleteGroupWorkEntry(supabase: Client, groupId: string, kind: GroupWorkKind, entryKey: string) {
  const { error } = await (supabase as any).from('group_work_entries').delete().eq('group_id', groupId).eq('kind', kind).eq('entry_key', entryKey)
  return { error }
}
