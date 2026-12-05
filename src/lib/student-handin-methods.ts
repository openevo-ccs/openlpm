import { METHOD_CRITERIA, METHOD_REFLECTION_PROMPTS, METHOD_SCALE, type GroupWorkEntry } from './supabase/group-work'

// The hand-in of Aufgabe 2 "Unterrichtsmethoden" (Susan Hanisch, 2026-12-05): one file for the whole group, built from the group's
// shared answers. It follows Aufgabe 1's hand-in (student-handin.ts): a plain data object that the Word file, the PDF file and the
// copy-as-text fallback are all written from, so the three cannot disagree.

export interface MethodsHandInMethod {
  method_id: string
  name: string
  role: 'suggestion' | 'concept_link'
  fit: 'strong' | 'possible' | null
  ratings: { goal_relevance: number | null; unit_relevance: number | null; didactic_knowledge: number | null }
}

export interface MethodsHandInGoal {
  lernziel_id: string
  title: string
  grade_band: string | null
  thema: string | null
  unterthema: string | null
  methods: MethodsHandInMethod[]
  note: string
}

export interface MethodsHandIn {
  exported_at: string
  tool: { app: 'OpenLPM'; space: string; sandbox: boolean }
  task: { course: string; name: string }
  group_name: string
  member_names: string
  goals: MethodsHandInGoal[]
  proposals: { lernziel_title: string | null; method: string; description: string }[]
  reflections: { prompt_key: string; prompt: string; text: string }[]
  counts: { goals: number; methods: number; rated: number; reflections: number }
}

export interface MethodsHandInInput {
  projectSlug: string
  sandbox: boolean
  groupName: string
  memberNames: string
  entries: GroupWorkEntry[]
  goals: {
    lernziel: { id: string; title: string; grade_band: string | null; thema: string | null; unterthema: string | null }
    methods: { method_id: string; name: string; role: 'suggestion' | 'concept_link'; fit: 'strong' | 'possible' | null; key: string }[]
  }[]
  now?: Date
}

const num = (v: unknown) => (typeof v === 'number' ? v : null)

export function buildMethodsHandIn(input: MethodsHandInInput): MethodsHandIn {
  const byKey = new Map(input.entries.map((e) => [`${e.kind}::${e.entry_key}`, e]))
  const goals: MethodsHandInGoal[] = input.goals.map((g) => ({
    lernziel_id: g.lernziel.id,
    title: g.lernziel.title,
    grade_band: g.lernziel.grade_band,
    thema: g.lernziel.thema,
    unterthema: g.lernziel.unterthema,
    methods: g.methods.map((m) => {
      const p = byKey.get(`method_judgment::${m.key}`)?.payload ?? {}
      return { method_id: m.method_id, name: m.name, role: m.role, fit: m.fit, ratings: { goal_relevance: num(p.goal_relevance), unit_relevance: num(p.unit_relevance), didactic_knowledge: num(p.didactic_knowledge) } }
    }),
    note: ((byKey.get(`method_goal_note::${g.lernziel.id}`)?.payload.note as string | undefined) ?? '').trim(),
  }))
  const titleOf = new Map(input.goals.map((g) => [g.lernziel.id, g.lernziel.title]))
  const proposals = input.entries
    .filter((e) => e.kind === 'method_proposal')
    .map((e) => ({
      lernziel_title: e.payload.lernziel_id ? titleOf.get(e.payload.lernziel_id as string) ?? null : null,
      method: ((e.payload.method as string | undefined) ?? '').trim(),
      description: ((e.payload.description as string | undefined) ?? '').trim(),
    }))
  const reflections = METHOD_REFLECTION_PROMPTS.map((r) => ({
    prompt_key: r.key,
    prompt: r.label,
    text: ((byKey.get(`reflection::${r.key}`)?.payload.text as string | undefined) ?? '').trim(),
  }))
  const methods = goals.flatMap((g) => g.methods)
  return {
    exported_at: (input.now ?? new Date()).toISOString(),
    tool: { app: 'OpenLPM', space: input.projectSlug, sandbox: input.sandbox },
    task: { course: 'Allgemeine Fachdidaktik Biologie, Universität Jena, WS 2026/27', name: 'Aufgabe 2: Unterrichtsmethoden' },
    group_name: input.groupName,
    member_names: input.memberNames.trim(),
    goals,
    proposals,
    reflections,
    counts: {
      goals: goals.length,
      methods: methods.length,
      rated: methods.filter((m) => METHOD_CRITERIA.every((c) => m.ratings[c.key] != null)).length,
      reflections: reflections.filter((r) => r.text).length,
    },
  }
}

export function describeMethodsHandIn(h: MethodsHandIn): { label: string; value: string }[] {
  return [
    { label: 'Gruppe', value: h.group_name || 'noch keine Gruppe gewählt' },
    { label: 'Namen in der Datei', value: h.member_names || 'noch nicht eingetragen' },
    { label: 'Gemerkte Lernziele der Gruppe', value: String(h.counts.goals) },
    { label: 'Bewertete Methoden (alle drei Kriterien)', value: `${h.counts.rated} von ${h.counts.methods}` },
    { label: 'Ergänzte Methoden', value: String(h.proposals.length) },
    { label: 'Ausgefüllte Reflexionsfragen', value: `${h.counts.reflections} von ${METHOD_REFLECTION_PROMPTS.length}` },
  ]
}

export function methodsHandInFileBase(h: MethodsHandIn): string {
  const date = h.exported_at.slice(0, 10)
  const folded = (s: string) =>
    s.replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/Ä/g, 'Ae').replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue').replace(/ß/g, 'ss')
      .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  const group = folded(h.group_name)
  return `${h.tool.sandbox ? 'SANDBOX_' : ''}EvoMentor_Aufgabe2_Unterrichtsmethoden_${group || 'ohne_Gruppe'}_${date}`
}

const SCALE_LABEL = new Map(METHOD_SCALE.map((s) => [s.value, s.label]))
export const ratingText = (v: number | null) => (v == null ? 'nicht bewertet' : `${v} ${SCALE_LABEL.get(v) ?? ''}`)

/** The whole hand-in as plain text, for pasting into Word or Moodle when a file cannot be saved. */
export function methodsHandInToText(h: MethodsHandIn): string {
  const L: string[] = ['Ergebnis zu Aufgabe 2: Unterrichtsmethoden', '', `Gruppe: ${h.group_name}`, `Namen: ${h.member_names}`, '']
  for (const g of h.goals) {
    L.push(`${g.title} (Kl. ${g.grade_band ?? '?'})`)
    for (const m of g.methods) {
      L.push(`  ${m.role === 'concept_link' ? 'Methode für konzeptuelles/vernetztes Lernen: ' : ''}${m.name}`)
      for (const c of METHOD_CRITERIA) L.push(`    ${c.label}: ${ratingText(m.ratings[c.key])}`)
    }
    if (g.note) L.push(`  Anmerkung: ${g.note}`)
    L.push('')
  }
  if (h.proposals.length) {
    L.push('Ergänzte Methoden', '')
    for (const p of h.proposals) L.push(`${p.lernziel_title ?? ''} – ${p.method}: ${p.description}`, '')
  }
  const refl = h.reflections.filter((r) => r.text)
  if (refl.length) {
    L.push('Reflexion', '')
    for (const r of refl) L.push(r.prompt, r.text, '')
  }
  return L.join('\n')
}
