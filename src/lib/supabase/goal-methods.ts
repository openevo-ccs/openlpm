import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './database.types'
import type { MethodsBaseRecord } from './methodsbase'

type Client = SupabaseClient<Database>

// lernziel_method_suggestions and lernziel_misconceptions (migration 262) are not in the generated types yet -- cast at the query
// boundary, same convention as methodsbase.ts.

export type ReviewStatus = 'draft' | 'reviewed' | 'hidden'

export interface GoalMethodSuggestion {
  id: string
  lernziel_id: string
  kind: 'suggestion' | 'concept_link'
  position: number
  method_id: string
  fit: 'strong' | 'possible' | null
  why_de: string
  example_de: string | null
  watch_de: string | null
  concept_label_de: string | null
  review_status: ReviewStatus
}

export type MisconceptionBasis = 'evomentor_note' | 'basiskonzept_list' | 'theorybase' | 'literature' | 'expert_judgement'

export interface GoalMisconception {
  id: string
  lernziel_id: string
  position: number
  wrong_de: string
  right_de: string
  why_de: string | null
  basis_kind: MisconceptionBasis
  basis_ref: string | null
  needs_expert_check: boolean
  review_status: ReviewStatus
}

const PAGE = 1000

async function pagedByProject<T>(supabase: Client, table: string, columns: string, projectId: string, order: string): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await (supabase as any)
      .from(table)
      .select(columns)
      .eq('project_id', projectId)
      .neq('review_status', 'hidden')
      .order(order, { ascending: true })
      .order('position', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error || !data) break
    out.push(...(data as T[]))
    if (data.length < PAGE) break
  }
  return out
}

/** Every method suggestion of the project that is not hidden, one query for the whole project (about 1,700 rows). */
export function listGoalMethodSuggestions(supabase: Client, projectId: string): Promise<GoalMethodSuggestion[]> {
  return pagedByProject<GoalMethodSuggestion>(
    supabase, 'lernziel_method_suggestions',
    'id, lernziel_id, kind, position, method_id, fit, why_de, example_de, watch_de, concept_label_de, review_status',
    projectId, 'lernziel_id',
  )
}

/** Every misconception of the project that is not hidden (about 1,100 rows). */
export function listGoalMisconceptions(supabase: Client, projectId: string): Promise<GoalMisconception[]> {
  return pagedByProject<GoalMisconception>(
    supabase, 'lernziel_misconceptions',
    'id, lernziel_id, position, wrong_de, right_de, why_de, basis_kind, basis_ref, needs_expert_check, review_status',
    projectId, 'lernziel_id',
  )
}

/** The MethodsBase records the suggestions name, by id. The snapshot is readable by any signed-in user. */
export async function listMethodRecordsById(supabase: Client, ids: string[]): Promise<Map<string, MethodsBaseRecord>> {
  const map = new Map<string, MethodsBaseRecord>()
  const unique = Array.from(new Set(ids))
  for (let i = 0; i < unique.length; i += 60) {
    const chunk = unique.slice(i, i + 60)
    const { data } = await (supabase as any)
      .from('methodsbase_snapshot')
      .select('id, slug, label, method_class, description, when_to_use, discipline, status, review_status, data')
      .in('id', chunk)
    for (const row of data ?? []) map.set(row.id as string, row as MethodsBaseRecord)
  }
  return map
}

/** Groups rows by Lernziel, keeping the order the query returned them in. */
export function groupByLernziel<T extends { lernziel_id: string }>(rows: T[]): Map<string, T[]> {
  const m = new Map<string, T[]>()
  for (const r of rows) {
    const arr = m.get(r.lernziel_id) ?? []
    arr.push(r)
    m.set(r.lernziel_id, arr)
  }
  return m
}

/** The learning approaches (stored terms) a method carries. */
export function approachesOf(record: MethodsBaseRecord | undefined): string[] {
  const a = record?.data?.learningApproaches
  return Array.isArray(a) ? (a as unknown[]).map(String) : []
}
