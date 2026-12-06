import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useOutletContext, useParams } from 'react-router-dom'
import { AlertTriangle, Anchor, ChevronDown, ChevronUp, Compass, HelpCircle, ListChecks, Search, Star } from 'lucide-react'
import type { ProjectOutletContext } from '../project-layout'
import {
  compareTopicsByCurriculumOrder,
  descriptionBelowTitle,
  getFullThread,
  getThreadStationsForTopic,
  listTopicContents,
  listTopics,
  type FullThread,
  type ThreadStationWithThread,
  type TopicListItem,
} from '@/lib/supabase/curriculum'
import { bandKeyForGrade, bkAbbreviation, bkEntries, buildBkLabelMap, getConceptElementsById, getRootConcepts, groupBkIdsByRoot, KONZEPTANKER_DEF, konzeptankerEntries, type BkbEntry } from '@/lib/supabase/basiskonzepte'
import { getLibraryForProject, resolveOptionLists } from '@/lib/supabase/prompt-libraries'
import { logStudentEvent } from '@/lib/supabase/student-work'
import type { Database } from '@/lib/supabase/database.types'

type SchemaElement = Database['public']['Tables']['lpm_schema_elements']['Row']
import { goalMethodKey, listFavoriteGoalMethods, listFavoriteIds, listFavoriteMethodKeys, toggleFavorite, toggleFavoriteGoalMethod, toggleFavoriteMethod } from '@/lib/supabase/favorites'
import { listMethodLernzielLinks, type MethodLernzielLink, type MethodsBaseRecord } from '@/lib/supabase/methodsbase'
import { approachesOf, groupByLernziel, listGoalMethodSuggestions, listGoalMisconceptions, listMethodRecordsById, type GoalMethodSuggestion, type GoalMisconception } from '@/lib/supabase/goal-methods'
import { APPROACH_ICON, GoalMethodSuggestions, GoalMisconceptions, StrategyHeading, strategyBlockStyle } from '@/components/goal-methods-section'
import { tagLabel, tagTerms } from '@/lib/method-text'
import { CurriculumSourceCard } from '@/components/curriculum-source-card'

// The German, student-facing Lernziele explorer -- same real data as the
// researcher Learning Goals page (same listTopics/getTopic/thread helpers),
// a deliberately simpler presentation modeled directly on EvoMentor DE
// v1.2's own real "Lernziele" screen: grade-band chips, a concept-relevance
// filter, a card grid with per-concept relevance dots, and favoriting --
// none of which the researcher-facing page has, by design (it's built for
// browsing/importing/connecting, not for a student picking what to study).

function gradeChipLabel(g: string): string {
  return `Kl. ${g}`
}

const RELEVANCE_LEVELS = [1, 2, 3] as const
const RELEVANCE_LEVEL_LABEL: Record<number, string> = { 1: 'niedrig', 2: 'mittel', 3: 'hoch' }

// Real feedback ee644d5d (Susan, 2026-10-02): "I see you incorporated the
// didactic methods I suggest here [the AI Prompt Generator's own methods
// checklist], but they are not yet integrated in the learning goals window,
// i.e. in the search function there." The root cause: the Prompt
// Generator's own method vocabulary is real, live, database-driven data
// (prompt_template_libraries.option_lists.methods, read via
// getLibraryForProject/resolveOptionLists) -- it had already been expanded
// and renamed there (15 real methods, including her more specific
// "(bioethische) Diskussion" and "Erfahrungs-/handlungsorientiertes Lernen"
// in place of the plainer originals, plus 4 genuinely new ones). This
// filter was a SEPARATE, hand-copied, hardcoded list that was never updated
// to match -- fetched live here from the same source instead, so the two
// can't drift apart again. Falls back to whatever methods are actually
// present in the real data if no library resolves for this project (same
// "never offer an option that matches nothing real" spirit as the original
// hardcoded list's own comment).
// Exported for learning-goals-page.tsx's researcher-facing Methods tab, so
// the two don't drift into separate icon sets for the same vocabulary.
export const METHOD_ICON: Record<string, string> = {
  'Forschendes Lernen': '🔬', 'Analogien und Vergleiche': '🔗', 'Konzeptuelles Lernen': '🧩',
  '(bioethische) Diskussion': '💬', 'Narrativer Zugang': '📖', 'Modelle und Simulationen': '🧪',
  'Erfahrungs-/handlungsorientiertes Lernen': '🖐️', 'Digitale Medien': '💻', 'Recherche': '📚',
  'Kooperative Lernformen': '👥', 'Projektbasiertes Lernen': '🛠️', 'Problembasiertes Lernen': '🧠',
  'Außerschulische Lernorte': '🏞️', 'Stationenlernen': '📍', 'Gestalterische/kreative Aufgaben': '🎨',
}
const DEFAULT_METHOD_ICON = '•'

/**
 * Fixed-size CSS dots for a relevance level, always in the given color --
 * replaces the old plain "●●○" text glyphs (see globals.css's .rel-dot
 * comment for why: inconsistent glyph size, and one call site rendered
 * these in grey instead of the Basiskonzept's own color). One shared
 * component so both real call sites on this page (the card summary row and
 * the expanded detail section) can't drift from each other again.
 */
function RelevanceDots({ level, color }: { level: number; color?: string }) {
  return (
    <span className="rel-dots" style={{ color }}>
      {RELEVANCE_LEVELS.map((lvl) => (
        <span key={lvl} className={`rel-dot${lvl > level ? ' rel-dot-empty' : ''}`} />
      ))}
    </span>
  )
}

type SortBy = 'grade' | 'thema' | 'favorites' | 'sequence'
type ViewMode = 'cards' | 'list'

// Real feedback fba146fa (Susan, 2026-10-02): the curriculum-order info
// ("Davor"/"Danach") shouldn't live on the Lernziel card at all -- she wants
// it as a sort option instead. That first version (now replaced, feedback
// 84b6a55f, 2026-10-03) reconstructed order from the sparse lpm_connections
// graph via a topological sort -- a reasonable fallback at the time, but not
// a real document position, and the only information two topics with no
// direct connection between them had was an arbitrary tie-break. This
// version sorts directly on curriculum_sequence (migration 091), a real
// per-item position built from each item's own source id in the original
// curriculum files, cross-checked against the actual government PDF --
// see that migration's own header for the full method. Items with no
// sequence value (a different project, or content this project adds
// outside the sourced curriculum) sort to the end rather than disappearing.
//
// Grade bands such as "5/6" and "7/8" are stored as one value, so one sequence
// runs through the whole band (feedback 5488cd15, 69fd982f, 2026-10-30). The
// comparison itself lives in curriculum.ts and is the same one listTopics uses.
function sortByCurriculumOrder(items: TopicListItem[]): TopicListItem[] {
  return [...items].sort(compareTopicsByCurriculumOrder)
}

// Real feedback 2026-10-01 (Susan): the space above the card grid was just
// empty -- EvoMentor DE v1.2 has sorting, a list/card view toggle, expand/
// collapse-all, and export (JSON/CSV/Markdown/print), modeled directly on
// its own real `EM.openExportModal`/`toCsv`/`toMarkdownPlan` -- same four
// formats, same "export respects the current filter, favorites get called
// out in the Markdown plan" behavior, re-expressed against OpenLPM's own
// real field names since there's no shared module to import from.
function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

function csvEscape(v: unknown): string {
  const s = String(v ?? '')
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function exportLernzieleJson(list: TopicListItem[], contentById: Map<string, unknown>, favorites: Set<string>) {
  const payload = {
    exportiert: new Date().toISOString(),
    anzahl: list.length,
    lernziele: list.map((t) => ({ ...t, favorit: favorites.has(t.id), content: contentById.get(t.id) ?? null })),
  }
  downloadFile('lernziele_export.json', JSON.stringify(payload, null, 2), 'application/json')
}

function exportLernzieleCsv(list: TopicListItem[], contentById: Map<string, unknown>, favorites: Set<string>, bkLabels: Record<string, string>) {
  const header = ['id', 'klassenstufe', 'thema', 'unterthema', 'titel', 'beschreibung', 'basiskonzepte', 'favorit']
  const rows = [header.join(';')]
  for (const t of list) {
    const bks = bkEntries(contentById.get(t.id)).map((e) => bkLabels[e.basiskonzept_id] ?? e.basiskonzept_id)
    rows.push(
      [t.id, t.grade_band ?? '', t.thema ?? '', t.unterthema ?? '', t.title, t.description ?? '', bks.join('|'), favorites.has(t.id) ? 'ja' : 'nein']
        .map(csvEscape)
        .join(';')
    )
  }
  downloadFile('lernziele_export.csv', rows.join('\r\n'), 'text/csv')
}

function exportLernzieleMarkdown(list: TopicListItem[], contentById: Map<string, unknown>, favorites: Set<string>, bkLabels: Record<string, string>) {
  const favs = list.filter((t) => favorites.has(t.id))
  const useList = favs.length ? favs : list
  const byThema = new Map<string, TopicListItem[]>()
  for (const t of useList) {
    const key = t.thema ?? 'Ohne Thema'
    if (!byThema.has(key)) byThema.set(key, [])
    byThema.get(key)!.push(t)
  }
  let md = `# Lernziele-Export\n\n_Erstellt: ${new Date().toLocaleString('de-DE')}_\n\n`
  if (favs.length) md += `> Nur Favoriten (${favs.length} von ${list.length} Lernzielen im aktuellen Filter)\n\n`
  for (const [thema, items] of byThema) {
    md += `## ${thema}\n\n`
    for (const t of items) {
      md += `### Kl. ${t.grade_band ?? '?'} — ${t.title}\n\n`
      if (t.description) md += `${t.description}\n\n`
      for (const e of bkEntries(contentById.get(t.id))) {
        md += `**${bkLabels[e.basiskonzept_id] ?? e.basiskonzept_id}** (Relevanz ${e.relevanz_beurteilung}/3): ${e.begruendung}\n\n`
      }
      const ds = (contentById.get(t.id) as any)?.didaktische_strategien
      if (ds?.evolutionsdidaktischer_impuls) md += `**Leitfrage:** ${ds.evolutionsdidaktischer_impuls}\n\n`
      md += `---\n\n`
    }
  }
  downloadFile('lernziele_export.md', md, 'text/markdown')
}

export default function StudentLernzielePage() {
  const { project, defaultBranchId, supabase, role } = useOutletContext<ProjectOutletContext>()
  const { objectId } = useParams<{ objectId?: string }>()
  const navigate = useNavigate()

  const [topics, setTopics] = useState<TopicListItem[] | null>(null)
  const [contentById, setContentById] = useState<Map<string, unknown>>(new Map())
  const [query, setQuery] = useState('')
  const [gradeFilter, setGradeFilter] = useState<Set<string>>(new Set())
  const [themaFilter, setThemaFilter] = useState('')
  const [unterthemaFilter, setUnterthemaFilter] = useState('')
  // rootId -> set of selected relevance levels (1/2/3). A concept with no
  // entry here doesn't constrain the result at all -- same as the old
  // presence-only checkbox being unchecked.
  const [conceptLevels, setConceptLevels] = useState<Map<string, Set<number>>>(new Map())
  // Feedback 7b1de182 (Susan, 2026-11-04): show only the Konzeptanker of a
  // Basiskonzept. Root ids that are narrowed to their Konzeptanker. Only
  // meaningful while the concept itself is ticked in conceptLevels.
  const [anchorOnly, setAnchorOnly] = useState<Set<string>>(new Set())
  // Feedback 9c527501 (Susan, 2026-11-07): with several Basiskonzepte ticked, show goals that match any of them (default) or all of them.
  const [conceptMatch, setConceptMatch] = useState<'any' | 'all'>('any')
  // Real feedback 2026-10-01 (Susan): "add option to filter by/select-
  // deselect didactic methods (which should be coded in the knowledge
  // graph)" -- they already are (content.didaktische_strategien.
  // top3_methoden[].methode, present on 302 of 306 real Lernziele), just
  // never exposed as a filter. Empty set = no constraint, same convention
  // as conceptLevels above.
  const [methodFilter, setMethodFilter] = useState<Set<string>>(new Set())
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const [favorites, setFavorites] = useState<Set<string>>(new Set())
  // Real feedback 910b0c18 (Susan, repeat ask): favoriting a method already
  // existed for the AI Prompt Generator's own checklist (user_favorite_methods,
  // migration 077) but was never wired into this page's method filter or the
  // inline per-goal "Didaktische Strategien" list -- same data, just missing
  // from these two render sites.
  const [favoriteMethods, setFavoriteMethods] = useState<Set<string>>(new Set())
  // Real feedback 3f22dcd5 (Susan): the per-goal method SUGGESTION star
  // (inside Didaktische Strategien) needed its own, learning-goal-scoped
  // favorite instead of reusing favoriteMethods above (which stays exactly
  // what it was -- the sidebar filter's general, not-tied-to-one-goal
  // favorite). Composite `${objectId}::${method}` keys, see favorites.ts.
  const [favoriteGoalMethods, setFavoriteGoalMethods] = useState<Set<string>>(new Set())
  const [rootConcepts, setRootConcepts] = useState<{ id: string; label: string }[]>([])
  // Every schema element (root Basiskonzepte AND their real sub-concepts),
  // keyed by id -- resolves relevante_unterkonzepte_taxonomie[].
  // taxonomyElementId to its real label+definition+example for display.
  const [conceptElementsById, setConceptElementsById] = useState<Map<string, SchemaElement>>(new Map())
  // Replaces the old objectId-driven side drawer (real bug, feedback
  // 2026-10-01: changing Klassenstufe left a mismatched drawer stuck open).
  // Expand state now lives here, keyed by topic id, decoupled from the URL --
  // a card that's no longer in `filtered` just doesn't render, instead of a
  // separate panel staying stuck on screen referencing it.
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set())
  const [sortBy, setSortBy] = useState<SortBy>('sequence')
  const [viewMode, setViewMode] = useState<ViewMode>('cards')
  // The real, live method vocabulary -- see METHOD_ICON's own comment above.
  // Empty until the project's prompt library resolves; the filter falls
  // back to whatever methods are actually tagged in the real data below.
  const [libraryMethods, setLibraryMethods] = useState<string[]>([])
  // Real feedback ee644d5d (Susan): the researcher-facing Methods tab
  // (learning-goals-page.tsx) could confirm a MethodsBase-backed method as
  // applying to a Lernziel, but that confirmation never reached this page's
  // own method filter or per-goal "Didaktische Strategien" list -- those
  // still only ever read the original, static top3_methoden[] import.
  // Fetched project-wide once, same convention as the other favorite/
  // vocabulary lookups above; only 'confirmed' links are ever shown to a
  // student, same rule the Methods tab itself follows.
  const [methodLernzielLinks, setMethodLernzielLinks] = useState<MethodLernzielLink[]>([])
  // Dustin, 2026-12-05: the method suggestions and the possible misconceptions of each Lernziel come from the method space now
  // (lernziel_method_suggestions, lernziel_misconceptions, migration 262). A Lernziel without rows there still shows the old content.
  const [goalSuggestionRows, setGoalSuggestionRows] = useState<GoalMethodSuggestion[]>([])
  const [goalMisconceptionRows, setGoalMisconceptionRows] = useState<GoalMisconception[]>([])
  const [methodRecords, setMethodRecords] = useState<Map<string, MethodsBaseRecord>>(new Map())

  useEffect(() => {
    setTopics(null)
    listTopics(supabase, project.id, defaultBranchId).then(setTopics)
    listFavoriteIds(supabase).then(setFavorites)
    listFavoriteMethodKeys(supabase).then(setFavoriteMethods)
    listFavoriteGoalMethods(supabase).then(setFavoriteGoalMethods)
    getRootConcepts(supabase, project).then(setRootConcepts)
    getConceptElementsById(supabase, project).then(setConceptElementsById)
    getLibraryForProject(supabase, project).then((lib) => setLibraryMethods(lib ? resolveOptionLists(lib.option_lists).methods : []))
    listMethodLernzielLinks(supabase, project.id).then(setMethodLernzielLinks)
    listGoalMethodSuggestions(supabase, project.id).then((rows) => {
      setGoalSuggestionRows(rows)
      listMethodRecordsById(supabase, rows.map((r) => r.method_id)).then(setMethodRecords)
    })
    listGoalMisconceptions(supabase, project.id).then(setGoalMisconceptionRows)
  }, [supabase, project.id, defaultBranchId])

  const suggestionsByLernziel = useMemo(() => groupByLernziel(goalSuggestionRows), [goalSuggestionRows])
  const misconceptionsByLernziel = useMemo(() => groupByLernziel(goalMisconceptionRows), [goalMisconceptionRows])

  const confirmedMethodsByLernziel = useMemo(() => {
    const m = new Map<string, MethodLernzielLink[]>()
    for (const l of methodLernzielLinks) {
      if (l.status !== 'confirmed') continue
      const arr = m.get(l.lernziel_id) ?? []
      arr.push(l)
      m.set(l.lernziel_id, arr)
    }
    return m
  }, [methodLernzielLinks])

  // The list view deliberately doesn't carry `content` (300+ rows), but
  // per-concept relevance dots need it -- one bulk query for every topic's
  // content, not one request per card (305 individual round trips was the
  // first real version of this, confirmed live as a genuine, needless
  // slowdown before this fix).
  useEffect(() => {
    listTopicContents(supabase, project.id).then(setContentById)
  }, [supabase, project.id])

  // A deep link from elsewhere (e.g. tapping a Lernziel node in the
  // Basiskonzepte Netz graph) still lands on /dashboard/{slug}/{objectId} --
  // auto-expand that card and scroll to it, instead of the old side drawer.
  useEffect(() => {
    if (!objectId || !topics) return
    setExpandedIds((prev) => (prev.has(objectId) ? prev : new Set(prev).add(objectId)))
  }, [objectId, topics])

  // Feedback 6dc15b4c (Susan, 2026-11-04): after tapping a goal in the Netz the
  // card opened but the page did not show it. Cause (reproduced live): the
  // single smooth scroll ran before the other cards had their final height
  // (the relevance dots and expanded detail arrive afterwards), so it stopped
  // far above the target. Now the page scrolls once the goal contents have
  // loaded, jumps instead of gliding, and re-checks twice while the layout
  // settles. Any wheel, touch or key press by the student cancels the re-checks.
  useEffect(() => {
    if (!objectId || !topics || contentById.size === 0) return
    let cancelled = false
    const timers: number[] = []
    const scrollToCard = () => {
      if (cancelled) return
      document.getElementById(`lz-card-${objectId}`)?.scrollIntoView({ behavior: 'auto', block: 'start' })
    }
    const cancel = () => { cancelled = true }
    window.addEventListener('wheel', cancel, { once: true, passive: true })
    window.addEventListener('touchstart', cancel, { once: true, passive: true })
    window.addEventListener('keydown', cancel, { once: true })
    const raf = requestAnimationFrame(scrollToCard)
    for (const ms of [250, 900]) timers.push(window.setTimeout(scrollToCard, ms))
    return () => {
      cancelled = true
      cancelAnimationFrame(raf)
      timers.forEach((t) => window.clearTimeout(t))
      window.removeEventListener('wheel', cancel)
      window.removeEventListener('touchstart', cancel)
      window.removeEventListener('keydown', cancel)
    }
  }, [objectId, topics, contentById.size > 0])

  const allBkIds = useMemo(() => {
    const ids = new Set<string>()
    for (const content of contentById.values()) for (const e of bkEntries(content)) ids.add(e.basiskonzept_id)
    return Array.from(ids)
  }, [contentById])
  // Susan Hanisch, feedback 32f33b28 (2026-12-05): the 15 learning approaches of the method space are the basis for tagging and
  // filtering methods in EvoMentor. The filter lists them (German names) and keeps a Lernziel when one of its suggested methods carries
  // the approach. The old filter list (the 15 methods of EvoMentor DE v1.2) is gone.
  const methodOptions = useMemo(() => tagTerms('learningApproaches'), [])
  const bkLabels = useMemo(() => buildBkLabelMap(allBkIds, rootConcepts), [allBkIds, rootConcepts])
  // Real bug found live 2026-09-30, reported with a screenshot: the real
  // Thuringia data has more than one raw id spelling for the same
  // Basiskonzept (see groupBkIdsByRoot's own comment) -- rendering one
  // filter checkbox per raw id showed "Evolutive Entwicklung" twice, in two
  // different colors. The filter itself now operates on the resolved root
  // concept, not the raw string, so ticking one box catches a Lernziel
  // regardless of which raw id spelling its own entry happens to use.
  const bkGroups = useMemo(() => groupBkIdsByRoot(allBkIds, rootConcepts), [allBkIds, rootConcepts])
  const rawIdToGroupKey = useMemo(() => {
    const map = new Map<string, string>()
    for (const g of bkGroups) for (const rawId of g.rawIds) map.set(rawId, g.rootId)
    return map
  }, [bkGroups])
  const rootIdxById = useMemo(() => {
    const map = new Map<string, number>()
    rootConcepts.forEach((c, i) => map.set(c.id, i))
    return map
  }, [rootConcepts])

  const grades = useMemo(() => {
    const set = new Set((topics ?? []).map((t) => t.grade_band).filter(Boolean) as string[])
    const leadingNumber = (s: string) => parseInt(s, 10) || 0
    return Array.from(set).sort((a, b) => leadingNumber(a) - leadingNumber(b))
  }, [topics])

  const gradeBands = useMemo(() => {
    const byKey = new Map<string, Set<string>>()
    for (const g of grades) {
      const key = bandKeyForGrade(g)
      if (!byKey.has(key)) byKey.set(key, new Set())
      byKey.get(key)!.add(g)
    }
    const leadingNumber = (s: string) => parseInt(s, 10) || 0
    return Array.from(byKey.entries())
      .map(([key, rawGrades]) => ({ key, rawGrades }))
      .sort((a, b) => leadingNumber(a.key) - leadingNumber(b.key))
  }, [grades])

  const selectedRawGrades = useMemo(() => {
    const set = new Set<string>()
    for (const b of gradeBands) if (gradeFilter.has(b.key)) for (const g of b.rawGrades) set.add(g)
    return set
  }, [gradeBands, gradeFilter])

  const toggleGradeBand = (key: string) => {
    setGradeFilter((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
    setThemaFilter('')
    setUnterthemaFilter('')
  }

  // Thema options narrow to the currently-picked grade band(s) (if any);
  // Unterthema options narrow further to the currently-picked Thema -- each
  // level only ever offers choices that can actually return something. Same
  // cascading pattern as the Prompt Generator's own Thema/Unterthema
  // narrowing (student-prompt-page.tsx), added here per the same real
  // feedback item (2026-10-01): this page never got it the first time.
  const themen = useMemo(() => {
    const relevant = (topics ?? []).filter((t) => selectedRawGrades.size === 0 || selectedRawGrades.has(t.grade_band ?? ''))
    return Array.from(new Set(relevant.map((t) => t.thema).filter(Boolean) as string[])).sort()
  }, [topics, selectedRawGrades])

  const unterthemen = useMemo(() => {
    if (!themaFilter) return []
    const relevant = (topics ?? []).filter(
      (t) => (selectedRawGrades.size === 0 || selectedRawGrades.has(t.grade_band ?? '')) && t.thema === themaFilter
    )
    return Array.from(new Set(relevant.map((t) => t.unterthema).filter(Boolean) as string[])).sort()
  }, [topics, selectedRawGrades, themaFilter])

  const filtered = useMemo(() => {
    if (!topics) return []
    const q = query.trim().toLowerCase()
    return topics.filter((t) => {
      if (selectedRawGrades.size > 0 && !selectedRawGrades.has(t.grade_band ?? '')) return false
      if (themaFilter && t.thema !== themaFilter) return false
      if (unterthemaFilter && t.unterthema !== unterthemaFilter) return false
      if (favoritesOnly && !favorites.has(t.id)) return false
      if (conceptLevels.size > 0) {
        const entries = bkEntries(contentById.get(t.id))
        const anchorIds = new Set(konzeptankerEntries(contentById.get(t.id)).map((e) => e.basiskonzept_id))
        // One entry counts for one selected concept when it has a ticked relevance level (or anchors the concept, for "nur Konzeptanker").
        const entryCounts = (e: (typeof entries)[number], rootKey: string, levels: Set<number>) => {
          if ((rawIdToGroupKey.get(e.basiskonzept_id) ?? e.basiskonzept_id) !== rootKey) return false
          if (anchorOnly.has(rootKey)) return anchorIds.has(e.basiskonzept_id)
          return levels.has(e.relevanz_beurteilung)
        }
        const passes = conceptMatch === 'all' && conceptLevels.size > 1
          ? Array.from(conceptLevels.entries()).every(([rootKey, levels]) => entries.some((e) => entryCounts(e, rootKey, levels)))
          : entries.some((e) => {
              const rootKey = rawIdToGroupKey.get(e.basiskonzept_id) ?? e.basiskonzept_id
              const levels = conceptLevels.get(rootKey)
              return !!levels && entryCounts(e, rootKey, levels)
            })
        if (!passes) return false
      }
      if (methodFilter.size > 0) {
        const approaches = (suggestionsByLernziel.get(t.id) ?? []).flatMap((s) => approachesOf(methodRecords.get(s.method_id)))
        if (!approaches.some((a) => methodFilter.has(a))) return false
      }
      if (!q) return true
      return t.title.toLowerCase().includes(q) || (t.description ?? '').toLowerCase().includes(q)
    })
  }, [topics, query, selectedRawGrades, themaFilter, unterthemaFilter, favoritesOnly, favorites, conceptLevels, anchorOnly, conceptMatch, methodFilter, contentById, rawIdToGroupKey, suggestionsByLernziel, methodRecords])

  // A deep link (Davor/Danach, or a Netz-tab tap) can point at a Lernziel
  // the current filters would otherwise hide (different grade, excluded
  // concept, etc.) -- the old side drawer always worked regardless of the
  // grid's own filters since it was a separate panel; keep that same
  // guarantee here by unioning the linked-to topic into what's displayed,
  // without silently resetting the filters the student actually chose.
  const deepLinkedTopic = useMemo(() => (objectId ? (topics ?? []).find((t) => t.id === objectId) ?? null : null), [objectId, topics])
  const displayed = useMemo(() => {
    if (deepLinkedTopic && !filtered.some((t) => t.id === deepLinkedTopic.id)) return [deepLinkedTopic, ...filtered]
    return filtered
  }, [filtered, deepLinkedTopic])

  const sortedDisplayed = useMemo(() => {
    const arr = [...displayed]
    if (sortBy === 'grade') arr.sort((a, b) => (parseInt(a.grade_band ?? '', 10) || 0) - (parseInt(b.grade_band ?? '', 10) || 0))
    else if (sortBy === 'thema') arr.sort((a, b) => (a.thema ?? '').localeCompare(b.thema ?? '', 'de'))
    else if (sortBy === 'favorites') arr.sort((a, b) => Number(favorites.has(b.id)) - Number(favorites.has(a.id)))
    else if (sortBy === 'sequence') return sortByCurriculumOrder(arr)
    return arr
  }, [displayed, sortBy, favorites])

  const allExpanded = sortedDisplayed.length > 0 && sortedDisplayed.every((t) => expandedIds.has(t.id))
  const toggleExpandAll = () => setExpandedIds(allExpanded ? new Set() : new Set(sortedDisplayed.map((t) => t.id)))

  const toggleAnchorOnly = (rootId: string) => {
    setAnchorOnly((prev) => {
      const next = new Set(prev)
      if (next.has(rootId)) next.delete(rootId)
      else next.add(rootId)
      return next
    })
  }

  const toggleConceptAll = (rootId: string) => {
    // Unticking a concept also drops its "nur Konzeptanker" setting.
    setAnchorOnly((prev) => {
      if (!prev.has(rootId)) return prev
      const next = new Set(prev)
      next.delete(rootId)
      return next
    })
    setConceptLevels((prev) => {
      const next = new Map(prev)
      if (next.has(rootId)) next.delete(rootId)
      else next.set(rootId, new Set(RELEVANCE_LEVELS))
      return next
    })
  }

  const toggleConceptLevel = (rootId: string, level: number) => {
    setConceptLevels((prev) => {
      const next = new Map(prev)
      const current = new Set(next.get(rootId) ?? [])
      if (current.has(level)) current.delete(level)
      else current.add(level)
      if (current.size === 0) next.delete(rootId)
      else next.set(rootId, current)
      return next
    })
  }

  const toggleMethod = (methode: string) => {
    setMethodFilter((prev) => {
      const next = new Set(prev)
      if (next.has(methode)) next.delete(methode)
      else next.add(methode)
      return next
    })
  }

  const onToggleFavorite = async (id: string) => {
    const isFav = favorites.has(id)
    setFavorites((prev) => {
      const next = new Set(prev)
      if (isFav) next.delete(id)
      else next.add(id)
      return next
    })
    await toggleFavorite(supabase, id, isFav)
    if (role !== 'owner' && role !== 'maintainer') void logStudentEvent(supabase, project.id, 'favorite_toggled', { lernziel_id: id, now_starred: !isFav })
  }

  const onToggleFavoriteMethod = async (methodKey: string) => {
    const isFav = favoriteMethods.has(methodKey)
    setFavoriteMethods((prev) => {
      const next = new Set(prev)
      if (isFav) next.delete(methodKey)
      else next.add(methodKey)
      return next
    })
    await toggleFavoriteMethod(supabase, methodKey, isFav)
  }

  const onToggleFavoriteGoalMethod = async (dataObjectId: string, methodKey: string) => {
    const key = goalMethodKey(dataObjectId, methodKey)
    const isFav = favoriteGoalMethods.has(key)
    setFavoriteGoalMethods((prev) => {
      const next = new Set(prev)
      if (isFav) next.delete(key)
      else next.add(key)
      return next
    })
    await toggleFavoriteGoalMethod(supabase, dataObjectId, methodKey, isFav)
  }

  const onToggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <div className="student-page">
      <div data-tour="lernziele.kopf" style={{ display: 'inline-block' }}>
        <h1>Lernziele</h1>
        <p className="muted" style={{ marginBottom: 12 }}>
          {topics === null ? 'Lädt…' : `${filtered.length} von ${topics.length} Lernzielen`}
        </p>
      </div>
      <CurriculumSourceCard supabase={supabase} projectId={project.id} lang="de" />

      <div className="student-lernziele-layout">
        <aside className="student-filters">
          <div className="field" data-tour="lernziele.suche">
            <div className="row"><Search size={14} style={{ color: 'var(--text-muted)' }} /><input type="search" placeholder="Suchen…" value={query} onChange={(e) => setQuery(e.target.value)} /></div>
          </div>

          {/* Real feedback 9a49a60f (Susan): this used to sit at the very
              bottom of the sidebar, below 6 Basiskonzept checkboxes AND 15
              method checkboxes -- easy to miss, and far from the rest of the
              "which learning goals am I looking at" controls. Moved next to
              the search box, the first real filter a visitor sees. */}
          <label className="row" style={{ gap: 6, fontSize: 12.5, marginTop: 10, cursor: 'pointer' }}>
            <input type="checkbox" checked={favoritesOnly} onChange={(e) => setFavoritesOnly(e.target.checked)} />
            <Star size={13} />nur Favoriten
          </label>

          <div data-tour="lernziele.klassenstufe">
          <p className="muted student-filter-label">KLASSENSTUFE</p>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
            <button className={`chip-btn${gradeFilter.size === 0 ? ' active' : ''}`} onClick={() => { setGradeFilter(new Set()); setThemaFilter(''); setUnterthemaFilter('') }}>Alle</button>
            {gradeBands.map((b) => (
              <button key={b.key} className={`chip-btn${gradeFilter.has(b.key) ? ' active' : ''}`} onClick={() => toggleGradeBand(b.key)}>{gradeChipLabel(b.key)}</button>
            ))}
          </div>
          </div>

          {themen.length > 0 && (
            <div className="field" style={{ marginTop: 10 }} data-tour="lernziele.thema">
              <label style={{ fontSize: 11 }}>Thema</label>
              <select value={themaFilter} onChange={(e) => { setThemaFilter(e.target.value); setUnterthemaFilter('') }}>
                <option value="">Alle Themen</option>
                {themen.map((th) => <option key={th} value={th}>{th}</option>)}
              </select>
            </div>
          )}
          {themaFilter && unterthemen.length > 0 && (
            <div className="field" data-tour="lernziele.unterthema">
              <label style={{ fontSize: 11 }}>Unterthema</label>
              <select value={unterthemaFilter} onChange={(e) => setUnterthemaFilter(e.target.value)}>
                <option value="">Alle Unterthemen</option>
                {unterthemen.map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
            </div>
          )}

          <div data-tour="lernziele.basiskonzepte">
          <p className="muted student-filter-label">BASISKONZEPTE &amp; RELEVANZ</p>
          {conceptLevels.size > 1 && (
            <div className="row" style={{ gap: 5, marginBottom: 8, alignItems: 'center' }} role="group" aria-label="Wie die gewählten Basiskonzepte verknüpft werden">
              <button
                className={`chip-btn${conceptMatch === 'any' ? ' active' : ''}`}
                style={{ fontSize: 11 }}
                title="Zeigt Lernziele, die zu mindestens einem der gewählten Basiskonzepte passen"
                onClick={() => setConceptMatch('any')}
              >
                mindestens eines
              </button>
              <button
                className={`chip-btn${conceptMatch === 'all' ? ' active' : ''}`}
                style={{ fontSize: 11 }}
                title="Zeigt nur Lernziele, die zu allen gewählten Basiskonzepten passen"
                onClick={() => setConceptMatch('all')}
              >
                alle gewählten
              </button>
            </div>
          )}
          <div className="student-concept-filter">
            {bkGroups.map((g) => {
              // Color by the concept's own real position among rootConcepts
              // (same order used everywhere else it's colored -- Dashboard,
              // Detail, Netz), not by this deduped list's own order -- the
              // other real bug in the same screenshot report: the two
              // duplicate rows for "Evolutive Entwicklung" showed up in two
              // DIFFERENT colors, because color used to be assigned by
              // position in an arbitrary, insertion-ordered raw-id list.
              const rootIdx = rootConcepts.findIndex((r) => r.id === g.rootId)
              const activeLevels = conceptLevels.get(g.rootId)
              return (
                <div key={g.rootId} style={{ marginBottom: 6 }}>
                  {/* Real bug found live 2026-09-30: the longest German label
                      ("Information und Kommunikation") doesn't fit this narrow
                      sidebar on one line, and `.row`'s own `flex-wrap: wrap`
                      (globals.css) wraps the WHOLE flex row rather than just the
                      text -- the checkbox+dot end up on their own line with an
                      orphaned, unindented label line below. `nowrap` + top-
                      aligned items keeps the checkbox/dot fixed while the label
                      itself wraps internally, staying visually attached to them. */}
                  <label
                    className="row"
                    style={{ gap: 6, fontSize: 12.5, cursor: 'pointer', flexWrap: 'nowrap', alignItems: 'flex-start' }}
                  >
                    <input type="checkbox" checked={!!activeLevels} onChange={() => toggleConceptAll(g.rootId)} style={{ flexShrink: 0, marginTop: 2 }} />
                    <span className={`bk-dot bk-dot-${rootIdx >= 0 ? rootIdx % 6 : 0}`} style={{ flexShrink: 0, marginTop: 4 }} />
                    <span style={{ minWidth: 0 }}>{g.label}</span>
                  </label>
                  {/* Real feedback 2026-10-01: a plain presence checkbox
                      wasn't enough -- Susan wanted to narrow by relevance
                      tier (niedrig/mittel/hoch), and have it actually filter.
                      Ticking the main checkbox above defaults to all three
                      levels; these let a level be excluded without dropping
                      the concept entirely. */}
                  {activeLevels && (
                    <label
                      className="row"
                      style={{ gap: 5, marginLeft: 21, marginTop: 3, fontSize: 11.5, cursor: 'pointer', flexWrap: 'nowrap', alignItems: 'center' }}
                      title={KONZEPTANKER_DEF}
                    >
                      <input type="checkbox" checked={anchorOnly.has(g.rootId)} onChange={() => toggleAnchorOnly(g.rootId)} />
                      <Anchor size={11} aria-hidden="true" />
                      <span>nur Konzeptanker</span>
                    </label>
                  )}
                  {activeLevels && !anchorOnly.has(g.rootId) && (
                    <div className="row" style={{ gap: 5, marginLeft: 21, marginTop: 3, alignItems: 'center' }}>
                      <span className="muted" style={{ fontSize: 10 }}>Relevanz:</span>
                      {/* Real feedback 769c5b85 (Susan): these should just
                          show dots in the Basiskonzept's own color, without
                          the chip-btn.active turquoise pill background. */}
                      {RELEVANCE_LEVELS.map((lvl) => {
                        const levelColor = rootIdx >= 0 ? `var(--map-${rootIdx % 6 + 1})` : 'var(--text-secondary)'
                        const isSelected = activeLevels.has(lvl)
                        return (
                          <button
                            key={lvl}
                            className="chip-btn"
                            style={{
                              padding: '1px 7px',
                              fontSize: 10.5,
                              background: isSelected ? 'color-mix(in srgb, ' + levelColor + ' 16%, transparent)' : 'none',
                              // Real feedback 4050304d (Susan): a selected relevance
                              // level was barely distinguishable from an unselected
                              // one -- 1px either way, same near-invisible border
                              // color. Selected now gets a thicker, concept-colored
                              // outline plus a faint fill, instead of relying on a
                              // 1px color-vs-transparent difference alone.
                              border: isSelected ? `2px solid ${levelColor}` : '1px solid var(--border)',
                            }}
                            title={RELEVANCE_LEVEL_LABEL[lvl]}
                            onClick={() => toggleConceptLevel(g.rootId, lvl)}
                          >
                            <RelevanceDots level={lvl} color={rootIdx >= 0 ? `var(--map-${rootIdx % 6 + 1})` : undefined} />
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
          </div>

          <p className="muted student-filter-label">LERNANSÄTZE</p>
          <p className="muted" style={{ fontSize: 11.5, margin: '0 0 6px' }}>Zeigt Lernziele, zu denen es Methodenvorschläge mit diesem Ansatz gibt.</p>
          <div className="student-concept-filter">
            {methodOptions.map((m) => (
              <label key={m} className="row" style={{ gap: 6, fontSize: 12.5, cursor: 'pointer', marginBottom: 3 }}>
                <input type="checkbox" checked={methodFilter.has(m)} onChange={() => toggleMethod(m)} />
                <span aria-hidden="true">{APPROACH_ICON[m] ?? DEFAULT_METHOD_ICON}</span>
                <span>{tagLabel('learningApproaches', m, 'de')}</span>
                <button
                  type="button"
                  className="btn-linklike"
                  aria-label="Methode favorisieren"
                  onClick={(e) => { e.preventDefault(); e.stopPropagation(); onToggleFavoriteMethod(m) }}
                  style={{ padding: 0, display: 'inline-flex' }}
                >
                  <Star size={11} fill={favoriteMethods.has(m) ? 'var(--series-a, gold)' : 'none'} />
                </button>
              </label>
            ))}
          </div>
        </aside>

        <div className="student-lernziele-main" style={{ flexDirection: 'column' }} data-tour="lernziele.ansicht">
          {objectId && (
            <button
              className="btn btn-mini"
              style={{ alignSelf: 'flex-start', marginBottom: 10 }}
              onClick={() => { setExpandedIds(new Set()); navigate(`/dashboard/${project.slug}`) }}
            >
              ← Zurück zur vollständigen Übersicht
            </button>
          )}
          <div className="student-toolbar">
            <div className="student-toolbar-group">
              <label className="muted" style={{ fontSize: 11.5 }}>Sortieren:</label>
              <select value={sortBy} onChange={(e) => setSortBy(e.target.value as SortBy)} style={{ fontSize: 12.5 }}>
                <option value="grade">Klassenstufe</option>
                <option value="thema">Thema</option>
                <option value="favorites">Favoriten zuerst</option>
                <option value="sequence">Reihenfolge im Lehrplan</option>
              </select>
              <button className={`chip-btn${viewMode === 'list' ? ' active' : ''}`} onClick={() => setViewMode(viewMode === 'cards' ? 'list' : 'cards')}>
                {viewMode === 'cards' ? 'Listenansicht' : 'Kartenansicht'}
              </button>
              <button className="chip-btn" onClick={toggleExpandAll} disabled={sortedDisplayed.length === 0}>
                {allExpanded ? 'Alle einklappen' : 'Alle ausklappen'}
              </button>
            </div>
            <div className="student-toolbar-group">
              <span className="muted" style={{ fontSize: 11.5 }}>Export:</span>
              <button className="btn btn-mini" onClick={() => exportLernzieleJson(sortedDisplayed, contentById, favorites)} disabled={sortedDisplayed.length === 0}>JSON</button>
              <button className="btn btn-mini" onClick={() => exportLernzieleCsv(sortedDisplayed, contentById, favorites, bkLabels)} disabled={sortedDisplayed.length === 0}>CSV</button>
              <button className="btn btn-mini" onClick={() => exportLernzieleMarkdown(sortedDisplayed, contentById, favorites, bkLabels)} disabled={sortedDisplayed.length === 0}>Markdown</button>
              <button className="btn btn-mini" onClick={() => window.print()} disabled={sortedDisplayed.length === 0}>Drucken / PDF</button>
            </div>
          </div>

          <div className={viewMode === 'cards' ? 'topic-card-grid' : 'topic-list-rows'}>
            {topics === null ? (
              <p className="muted">Lädt…</p>
            ) : sortedDisplayed.length === 0 ? (
              <div className="card empty">
                <Compass size={28} />
                <p>Keine Lernziele gefunden.</p>
              </div>
            ) : (
              sortedDisplayed.map((t) => (
                <LernzielCard
                  key={t.id}
                  topic={t}
                  content={contentById.get(t.id)}
                  entries={bkEntries(contentById.get(t.id))}
                  bkLabels={bkLabels}
                  rootIdxById={rootIdxById}
                  rawIdToGroupKey={rawIdToGroupKey}
                  conceptElementsById={conceptElementsById}
                  isFavorite={favorites.has(t.id)}
                  onToggleFavorite={onToggleFavorite}
                  favoriteMethods={favoriteMethods}
                  onToggleFavoriteMethod={onToggleFavoriteMethod}
                  favoriteGoalMethods={favoriteGoalMethods}
                  onToggleFavoriteGoalMethod={onToggleFavoriteGoalMethod}
                  confirmedMethods={confirmedMethodsByLernziel.get(t.id) ?? []}
                  goalSuggestions={suggestionsByLernziel.get(t.id) ?? []}
                  goalMisconceptions={misconceptionsByLernziel.get(t.id) ?? []}
                  methodRecords={methodRecords}
                  isExpanded={expandedIds.has(t.id)}
                  isLinkedTo={t.id === objectId}
                  onToggleExpand={onToggleExpand}
                  supabase={supabase}
                  compact={viewMode === 'list'}
                />
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function LernzielCard({
  topic,
  content,
  entries,
  bkLabels,
  rootIdxById,
  rawIdToGroupKey,
  conceptElementsById,
  isFavorite,
  onToggleFavorite,
  favoriteMethods,
  onToggleFavoriteMethod,
  favoriteGoalMethods,
  onToggleFavoriteGoalMethod,
  confirmedMethods,
  goalSuggestions,
  goalMisconceptions,
  methodRecords,
  isExpanded,
  isLinkedTo,
  onToggleExpand,
  supabase,
  compact,
}: {
  topic: TopicListItem
  content: unknown
  entries: BkbEntry[]
  bkLabels: Record<string, string>
  rootIdxById: Map<string, number>
  rawIdToGroupKey: Map<string, string>
  conceptElementsById: Map<string, SchemaElement>
  isFavorite: boolean
  onToggleFavorite: (id: string) => void
  favoriteMethods: Set<string>
  onToggleFavoriteMethod: (methodKey: string) => void
  favoriteGoalMethods: Set<string>
  onToggleFavoriteGoalMethod: (dataObjectId: string, methodKey: string) => void
  confirmedMethods: MethodLernzielLink[]
  goalSuggestions: GoalMethodSuggestion[]
  goalMisconceptions: GoalMisconception[]
  methodRecords: Map<string, MethodsBaseRecord>
  isExpanded: boolean
  /** True for the one goal the student arrived at through a link (for example from the Netz). */
  isLinkedTo: boolean
  onToggleExpand: (id: string) => void
  supabase: ProjectOutletContext['supabase']
  compact: boolean
}) {
  // Real feedback 2026-10-01 (Susan): "view does not switch back to card
  // view" -- the real cause was that Listenansicht and Kartenansicht
  // rendered the exact same markup for a collapsed Lernziel (full
  // description + relevance chips either way), just in one column instead
  // of a grid, so toggling the button had no visible effect a student could
  // notice. A COLLAPSED row in list mode now actually renders as a compact
  // single line (grade chip, title, favorite star) -- an EXPANDED card
  // still shows full detail either way, since the detail itself isn't
  // something "list mode" should hide.
  const anchorEntries = konzeptankerEntries(content)
  if (compact && !isExpanded) {
    return (
      <div
        id={`lz-card-${topic.id}`}
        key={topic.id}
        className="card topic-card topic-row-compact"
        data-tour="lernziele.karte"
        onClick={() => onToggleExpand(topic.id)}
      >
        <span className="chip">{gradeChipLabel(topic.grade_band ?? '?')}</span>
        <strong style={{ flex: 1, minWidth: 0 }}>{topic.title}</strong>
        {anchorEntries.length > 0 && <span title={`Konzeptanker: ${KONZEPTANKER_DEF}`} style={{ display: 'inline-flex' }}><Anchor size={14} aria-label="Konzeptanker" /></span>}
        <button
          className="btn-linklike"
          data-tour="lernziele.favorit"
          aria-label="Favorit"
          onClick={(e) => { e.stopPropagation(); onToggleFavorite(topic.id) }}
        >
          <Star size={15} fill={isFavorite ? 'var(--series-a, gold)' : 'none'} />
        </button>
      </div>
    )
  }

  return (
    <div
      id={`lz-card-${topic.id}`}
      key={topic.id}
      className={`card topic-card${isExpanded ? ' active' : ''}${isLinkedTo ? ' linked-to' : ''}`}
      data-tour="lernziele.karte"
      style={{ gridColumn: isExpanded && !compact ? '1 / -1' : undefined, scrollMarginTop: 72 }}
      onClick={() => onToggleExpand(topic.id)}
    >
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', minWidth: 0 }}>
          <span className="chip">{gradeChipLabel(topic.grade_band ?? '?')}</span>
          {/* Real feedback fd88f0cd (Susan, 2026-10-02): "the listing of
              topic - subtopic fits better above the learning goal title,
              next to the grade, and maybe highlight the topic-subtopic some
              more, e.g. by colored tag" -- moved out of the plain muted line
              below the title into a colored chip next to the grade chip. */}
          {(topic.thema || topic.unterthema) && (
            <span className="chip chip-thema" title={[topic.thema, topic.unterthema].filter(Boolean).join(' › ')}>
              {[topic.thema, topic.unterthema].filter(Boolean).join(' › ')}
            </span>
          )}
          {anchorEntries.map((e) => {
            const rootIdx = rootIdxById.get(rawIdToGroupKey.get(e.basiskonzept_id) ?? e.basiskonzept_id)
            return (
              <span
                key={e.basiskonzept_id}
                className="chip chip-anchor"
                title={`Konzeptanker: ${KONZEPTANKER_DEF}`}
                style={rootIdx !== undefined ? { borderColor: `var(--map-${(rootIdx % 6) + 1})` } : undefined}
              >
                <Anchor size={11} aria-hidden="true" />
                Konzeptanker{bkLabels[e.basiskonzept_id] ? `: ${bkLabels[e.basiskonzept_id]}` : ''}
              </span>
            )
          })}
        </div>
        <button
          className="btn-linklike"
          data-tour="lernziele.favorit"
          aria-label="Favorit"
          onClick={(e) => { e.stopPropagation(); onToggleFavorite(topic.id) }}
        >
          <Star size={16} fill={isFavorite ? 'var(--series-a, gold)' : 'none'} />
        </button>
      </div>
      <strong style={{ display: 'block', marginTop: 6 }}>{topic.title}</strong>
      {descriptionBelowTitle(topic.title, topic.description) && <p className="muted" style={{ fontSize: 12.5, whiteSpace: 'pre-line' }}>{descriptionBelowTitle(topic.title, topic.description)}</p>}
      {entries.length > 0 && (
        <div className="row" style={{ flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
          {entries.map((e) => {
            const rootKey = rawIdToGroupKey.get(e.basiskonzept_id) ?? e.basiskonzept_id
            const rootIdx = rootIdxById.get(rootKey)
            return (
              <span
                key={e.basiskonzept_id}
                className="row"
                style={{ gap: 3, fontSize: 11 }}
                title={bkLabels[e.basiskonzept_id] ?? `Konnte keinem Basiskonzept zugeordnet werden (interne Kennung: ${e.basiskonzept_id})`}
              >
                {bkLabels[e.basiskonzept_id] ? bkAbbreviation(bkLabels[e.basiskonzept_id]) : '?'}
                <RelevanceDots level={e.relevanz_beurteilung} color={rootIdx !== undefined ? `var(--map-${(rootIdx % 6) + 1})` : undefined} />
              </span>
            )
          })}
        </div>
      )}

      {isExpanded && (
        <div onClick={(e) => e.stopPropagation()} style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
          <LernzielCardDetail objectId={topic.id} content={content} supabase={supabase} entries={entries} bkLabels={bkLabels} rootIdxById={rootIdxById} rawIdToGroupKey={rawIdToGroupKey} conceptElementsById={conceptElementsById} favoriteGoalMethods={favoriteGoalMethods} onToggleFavoriteGoalMethod={onToggleFavoriteGoalMethod} confirmedMethods={confirmedMethods} goalSuggestions={goalSuggestions} goalMisconceptions={goalMisconceptions} methodRecords={methodRecords} />
        </div>
      )}
    </div>
  )
}

function LernzielCardDetail({
  objectId,
  content,
  supabase,
  entries,
  bkLabels,
  rootIdxById,
  rawIdToGroupKey,
  conceptElementsById,
  favoriteGoalMethods,
  onToggleFavoriteGoalMethod,
  confirmedMethods,
  goalSuggestions,
  goalMisconceptions,
  methodRecords,
}: {
  objectId: string
  content: unknown
  supabase: ProjectOutletContext['supabase']
  entries: BkbEntry[]
  bkLabels: Record<string, string>
  rootIdxById: Map<string, number>
  rawIdToGroupKey: Map<string, string>
  conceptElementsById: Map<string, SchemaElement>
  favoriteGoalMethods: Set<string>
  onToggleFavoriteGoalMethod: (dataObjectId: string, methodKey: string) => void
  confirmedMethods: MethodLernzielLink[]
  goalSuggestions: GoalMethodSuggestion[]
  goalMisconceptions: GoalMisconception[]
  methodRecords: Map<string, MethodsBaseRecord>
}) {
  const [stations, setStations] = useState<ThreadStationWithThread[] | null>(null)

  // Fetched once per expand (this component only mounts while the card is
  // expanded) -- no separate re-fetch-on-filter-change logic needed, unlike
  // the old URL-objectId-driven drawer.
  useEffect(() => {
    getThreadStationsForTopic(supabase, objectId).then(setStations)
  }, [supabase, objectId])

  // Real feedback 2b2277fc (Susan, 2026-10-21): the "Originalwortlaut (Lehrplan)"
  // box this page used to show here was removed -- `description` (rendered in
  // the card above this detail panel, topic.description) already holds the
  // same verbatim curriculum text as content.originaltext, so the box was a
  // literal duplicate of what she could already see. Lesson for next time:
  // before adding a "show the raw/verbatim source text" field, check whether
  // the field already used as the display text is already that same text.

  return (
    <div>
      <BkRelevanceSection entries={entries} bkLabels={bkLabels} rootIdxById={rootIdxById} rawIdToGroupKey={rawIdToGroupKey} conceptElementsById={conceptElementsById} />

      {/* Real feedback 75fd5be9 (Susan): "Vernetztes Lernen" used to always
          show below here, even when this section was collapsed -- she
          wanted it folded in as a subsection instead, so collapsing
          Didaktische Strategien hides it too. */}
      <DidaktischeStrategienSection
        objectId={objectId}
        content={content}
        favoriteGoalMethods={favoriteGoalMethods}
        onToggleFavoriteGoalMethod={onToggleFavoriteGoalMethod}
        confirmedMethods={confirmedMethods}
        goalSuggestions={goalSuggestions}
        goalMisconceptions={goalMisconceptions}
        methodRecords={methodRecords}
        stations={stations}
        supabase={supabase}
      />

      {stations?.length === 0 && entries.length === 0 && (
        <p className="muted">Noch keine erfassten Verbindungen für dieses Lernziel.</p>
      )}
    </div>
  )
}

// Real feedback 2026-10-01 (Susan): wanted a "Didaktische Strategien"
// section, collapsible like the Basiskonzept-Bezüge one above it, with an
// example guiding question (Leitfrage), 3 method suggestions, and possible
// student misconceptions -- as in EvoMentor DE v1.2. The underlying field
// (content.didaktische_strategien) already exists and is already read by
// the AI Prompt Generator (prompt-builder.tsx) -- this just surfaces the
// same real content here. Read defensively: not every imported Lernziel
// has this field populated, same discipline as prompt-builder.tsx's own
// comment about didaktische_strategien/originaltext.
function DidaktischeStrategienSection({
  objectId,
  content,
  favoriteGoalMethods,
  onToggleFavoriteGoalMethod,
  confirmedMethods,
  goalSuggestions,
  goalMisconceptions,
  methodRecords,
  stations,
  supabase,
}: {
  objectId: string
  content: unknown
  favoriteGoalMethods: Set<string>
  onToggleFavoriteGoalMethod: (dataObjectId: string, methodKey: string) => void
  confirmedMethods: MethodLernzielLink[]
  goalSuggestions: GoalMethodSuggestion[]
  goalMisconceptions: GoalMisconception[]
  methodRecords: Map<string, MethodsBaseRecord>
  stations: ThreadStationWithThread[] | null
  supabase: ProjectOutletContext['supabase']
}) {
  const [open, setOpen] = useState(false)
  const ds = (content as any)?.didaktische_strategien
  const hasStations = !!stations && stations.length > 0
  const hasNewSuggestions = goalSuggestions.length > 0
  const hasNewMisconceptions = goalMisconceptions.length > 0
  if (!ds && confirmedMethods.length === 0 && !hasStations && !hasNewSuggestions && !hasNewMisconceptions) return null
  // Real feedback 2026-10-01 (Susan), 2nd pass: "you should expand on each
  // method... each method should be highlighted on a different line,
  // possibly with an icon" -- this was previously dropping the real
  // per-method `beschreibung` text entirely (present on 302 of 306 real
  // Thuringia Lernziele, already imported, same shape as EvoMentor DE
  // v1.2's own top3_methoden -- this isn't new content to source, just
  // data this view was throwing away). Matches v1.2's own real layout:
  // icon + bold method name + em dash + its topic-specific description,
  // one per line.
  const staticMethoden: { methode: string; beschreibung: string | null }[] =
    (ds?.top3_methoden ?? []).filter((m: any) => m?.methode)
  // Real feedback fbd27cda (Susan): "consider if [methods] could be
  // expanded for any learning goal... up to 6 per learning goal" -- adds
  // whatever the researcher Methods tab has confirmed for this Lernziel
  // (method_lernziel_links, migration 123) beyond the original static
  // three, deduped by method name, capped at 6 total so this doesn't turn
  // into information overload (her own stated concern).
  const staticNames = new Set(staticMethoden.map((m) => m.methode))
  const extraMethoden = confirmedMethods
    .filter((l) => !staticNames.has(l.method_key))
    .map((l) => ({ methode: l.method_key, beschreibung: l.rationale }))
  // A Lernziel with method suggestions from the method space shows those instead of the three EvoMentor DE v1.2 methods.
  const methoden = hasNewSuggestions ? [] : [...staticMethoden, ...extraMethoden].slice(0, 6)
  return (
    // Real feedback 70d0770a (Susan): this section and BkRelevanceSection
    // above it needed clearer visual separation -- a line like the one
    // above the whole expanded block, and bigger section headers.
    <section style={{ marginBottom: 18, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
      <button className="btn btn-mini" data-tour="lernziele.strategien" onClick={() => setOpen((v) => !v)} style={{ fontSize: 13, fontWeight: 600 }}>
        {open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        {open ? 'Didaktische Strategien ausblenden' : 'Didaktische Strategien anzeigen'}
      </button>
      {open && (
        <div style={{ marginTop: 10 }}>
          {ds?.evolutionsdidaktischer_impuls && (
            <div>
              <StrategyHeading icon={<HelpCircle size={16} />}>Leitfrage</StrategyHeading>
              <p style={{ margin: 0, padding: '8px 12px', background: 'rgb(var(--primary-rgb) / 0.07)', borderRadius: 6 }}>{String(ds.evolutionsdidaktischer_impuls).replace(/^\s*Leitfrage:\s*/i, '')}</p>
            </div>
          )}
          {hasNewSuggestions && (
            <GoalMethodSuggestions
              objectId={objectId}
              suggestions={goalSuggestions}
              methodRecords={methodRecords}
              favoriteGoalMethods={favoriteGoalMethods}
              onToggleFavoriteGoalMethod={onToggleFavoriteGoalMethod}
              goalMethodKey={goalMethodKey}
            />
          )}
          {methoden.length > 0 && (
            <div style={strategyBlockStyle}>
              <StrategyHeading icon={<ListChecks size={16} />}>Methodenvorschläge</StrategyHeading>
              <ul style={{ margin: 0, paddingLeft: 0, listStyle: 'none' }}>
                {methoden.map((m, i: number) => (
                  <li key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: 6, marginBottom: 5 }}>
                    <span aria-hidden="true">{METHOD_ICON[m.methode] ?? '•'}</span>
                    <span><strong>{m.methode}</strong>{m.beschreibung ? <> — {m.beschreibung}</> : null}</span>
                    {/* Real feedback 910b0c18 (Susan, repeat ask): favoriting
                        a method already existed in the Prompt Generator's own
                        checklist -- just never shown here. Real feedback
                        3f22dcd5 (Susan, follow-up): this star favorites THIS
                        suggestion on THIS learning goal, not the method in
                        general -- goalMethodKey-scoped, a separate favorite
                        from the sidebar filter's general method star. */}
                    <button
                      type="button"
                      className="btn-linklike"
                      aria-label="Diese Methodenempfehlung favorisieren"
                      onClick={(e) => { e.preventDefault(); e.stopPropagation(); onToggleFavoriteGoalMethod(objectId, m.methode) }}
                      style={{ padding: 0, display: 'inline-flex', marginLeft: 2 }}
                    >
                      <Star size={11} fill={favoriteGoalMethods.has(goalMethodKey(objectId, m.methode)) ? 'var(--series-a, gold)' : 'none'} />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {hasNewMisconceptions
            ? <GoalMisconceptions misconceptions={goalMisconceptions} />
            : ds?.moegliche_fehlvorstellungen && (
              <div style={strategyBlockStyle}>
                <StrategyHeading icon={<AlertTriangle size={16} />}>Mögliche Fehlvorstellungen</StrategyHeading>
                <p style={{ margin: 0 }}>{ds.moegliche_fehlvorstellungen}</p>
              </div>
            )}
          {/* Real feedback 75fd5be9 (Susan): this used to render always-
              visible, below Didaktische Strategien regardless of whether
              that section was collapsed -- now it's a subsection here, so
              it folds away with everything else. Real feedback 95972f01
              (Susan): still needs its own header and explanation of what it
              is and how common it is -- these are hand-curated cross-topic
              connections ("Threads"), authored live by researchers; most
              Lernziele don't have one yet, so its absence is expected. */}
          {hasStations && (
            <div style={{ marginTop: ds || methoden.length > 0 ? 14 : 0, paddingTop: ds || methoden.length > 0 ? 12 : 0, borderTop: ds || methoden.length > 0 ? '1px solid var(--border)' : 'none' }}>
              <p style={{ fontSize: 12.5, fontWeight: 600, margin: '0 0 4px' }}>Vernetztes Lernen</p>
              <p className="muted" style={{ fontSize: 12, margin: '0 0 10px' }}>
                Hand ausgewählte Verbindungen zu anderen Themen, die über dieselbe Grundidee zusammenhängen. Nicht jedes Lernziel hat eine.
              </p>
              {stations!.map((s) => <StudentThreadCard key={s.id} station={s} supabase={supabase} />)}
            </div>
          )}
        </div>
      )}
    </section>
  )
}

// Real feedback 2026-10-01 (Susan, previewing as a student): the relevance
// justification for each Basiskonzept (content.basiskonzeptbezug[].
// begruendung -- real, already-imported content, the same field the
// researcher Concepts page and the AI prompt builder already read) wasn't
// shown anywhere in the student view. She asked for it inside a collapsible
// section on the Lernziel card itself, not a separate page.
function BkRelevanceSection({
  entries,
  bkLabels,
  rootIdxById,
  rawIdToGroupKey,
  conceptElementsById,
}: {
  entries: BkbEntry[]
  bkLabels: Record<string, string>
  rootIdxById: Map<string, number>
  rawIdToGroupKey: Map<string, string>
  conceptElementsById: Map<string, SchemaElement>
}) {
  const [open, setOpen] = useState(false)
  if (entries.length === 0) return null
  return (
    <section style={{ marginBottom: 18 }}>
      <button className="btn btn-mini" data-tour="lernziele.bezuege" onClick={() => setOpen((v) => !v)} style={{ fontSize: 13, fontWeight: 600 }}>
        {open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        {open ? 'Basiskonzept-Bezüge ausblenden' : 'Basiskonzept-Bezüge anzeigen'}
      </button>
      {open && (
        <div style={{ marginTop: 10 }}>
          {entries.map((e) => {
            const rootKey = rawIdToGroupKey.get(e.basiskonzept_id) ?? e.basiskonzept_id
            const rootIdx = rootIdxById.get(rootKey)
            // Real feedback 2026-10-01 (Dustin, after checking the real
            // Basiskonzepte data against a richer EvoMentor_DE taxonomy):
            // this is where the SPECIFIC sub-concept each Lernziel is
            // tagged against belongs -- a Lernziel can genuinely relate to
            // "Multilevel-Selektion" generally, but what it's REALLY about
            // is the one specific sub-concept ("Evolution von Einzellern
            // zu Vielzellern") tagged at authoring time. Those tags
            // (relevante_unterkonzepte_taxonomie/
            // relevante_evolutionskonzepte_taxonomie) were broken for
            // nearly all real Lernziele until migrations 059/060 -- a
            // sub-concept chip below that shows nothing resolved means
            // those migrations haven't been applied to this database yet.
            const subTags = [...(e.relevante_unterkonzepte_taxonomie ?? []), ...(e.relevante_evolutionskonzepte_taxonomie ?? [])]
            return (
              <div key={e.basiskonzept_id} style={{ marginBottom: 10 }}>
                <div className="row" style={{ gap: 6 }}>
                  <span className="bk-dot" style={{ background: rootIdx !== undefined ? `var(--map-${(rootIdx % 6) + 1})` : undefined }} />
                  {/* Real feedback fc94c627 (Susan, 2026-10-10): a raw internal
                      id (e.g. "bk_stoff_energie_umwandlung") used to render
                      here bare whenever buildBkLabelMap's token-match failed
                      -- no visible sign it wasn't a real label, and no
                      explanation anywhere in the app of what that id even
                      was. It was never meant to be shown; it's a match
                      failure, not a cross-reference. Now it shows an honest
                      "not yet matched" placeholder with the raw id kept only
                      as a hover title, so it's reportable instead of
                      confusing. */}
                  {bkLabels[e.basiskonzept_id] ? (
                    <strong style={{ fontSize: 13 }}>{bkLabels[e.basiskonzept_id]}</strong>
                  ) : (
                    <strong className="muted" style={{ fontSize: 13, fontWeight: 400, fontStyle: 'italic' }} title={`Konnte keinem Basiskonzept zugeordnet werden (interne Kennung: ${e.basiskonzept_id})`}>
                      Basiskonzept noch nicht zugeordnet
                    </strong>
                  )}
                  <RelevanceDots level={e.relevanz_beurteilung} color={rootIdx !== undefined ? `var(--map-${(rootIdx % 6) + 1})` : undefined} />
                </div>
                {e.begruendung && <p className="muted" style={{ fontSize: 12.5, margin: '4px 0 0' }}>{e.begruendung}</p>}
                {subTags.length > 0 && (
                  <div className="row" style={{ flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
                    {subTags.map((tag, i) => (
                      <SubConceptChip key={`${tag.taxonomyElementId ?? tag.value}-${i}`} tag={tag} element={tag.taxonomyElementId ? conceptElementsById.get(tag.taxonomyElementId) : undefined} />
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}

// A small, independently-toggleable chip for ONE specific sub-concept tag
// (e.g. "Evolution von Einzellern zu Vielzellern") -- shows just the label
// by default, expands in place to the real definition + worked example
// from the source taxonomy (migration 059). `element` is undefined when
// the tag's own taxonomyElementId doesn't resolve (migrations 059/060 not
// applied yet, or a genuinely unresolvable tag) -- falls back to the
// tag's own preserved text rather than showing nothing, since that text
// is real content either way.
function SubConceptChip({ tag, element }: { tag: { value: string; taxonomyElementId: string | null }; element: SchemaElement | undefined }) {
  const [open, setOpen] = useState(false)
  const beispiel = (element?.metadata as any)?.beispiel as string | undefined
  const hasDetail = !!(element?.definition || beispiel)
  return (
    <div style={{ maxWidth: '100%' }}>
      <button
        className={`chip-btn${open ? ' active' : ''}`}
        style={{ fontSize: 11, padding: '2px 8px', cursor: hasDetail ? 'pointer' : 'default' }}
        onClick={() => hasDetail && setOpen((v) => !v)}
      >
        {element?.label ?? tag.value}
      </button>
      {open && hasDetail && (
        <div style={{ fontSize: 12, margin: '4px 0 2px', padding: '6px 8px', background: 'var(--surface-2)', borderRadius: 6, maxWidth: 420 }}>
          {element?.definition && <p style={{ margin: 0 }}>{element.definition}</p>}
          {beispiel && <p className="muted" style={{ margin: '4px 0 0' }}><em>Beispiel:</em> {beispiel}</p>}
        </div>
      )}
    </div>
  )
}

function StudentThreadCard({ station, supabase }: { station: ThreadStationWithThread; supabase: ProjectOutletContext['supabase'] }) {
  const [expanded, setExpanded] = useState(false)
  const [full, setFull] = useState<FullThread | null>(null)
  const hubLabel = station.thread.explained_by?.label ?? null

  const toggle = async () => {
    if (!expanded && !full) setFull(await getFullThread(supabase, station.thread_id))
    setExpanded((v) => !v)
  }

  return (
    <div className="card conn-suggested" style={{ marginBottom: 10 }}>
      {hubLabel && <span className="muted" style={{ fontSize: 12 }}>Verbunden durch: {hubLabel}</span>}
      <h3 style={{ marginTop: 8, marginBottom: 4 }}>{station.thread.title}</h3>
      <p style={{ marginBottom: 8 }}>{station.role_note}</p>
      <button className="btn btn-mini" onClick={toggle}>
        {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
        {expanded ? 'Erklärung ausblenden' : 'Warum hängt das zusammen?'}
      </button>
      {expanded && (
        <div style={{ marginTop: 12 }}>
          <p><strong>Verbindende Idee:</strong> {station.thread.connecting_idea}</p>
          <p>{station.thread.narrative}</p>
          {full && (
            <ol className="thread-path">
              {full.stations.map((st) => (
                <li key={st.id} className="thread-station">
                  <strong>{st.object.title}</strong>
                  <p className="muted" style={{ margin: '2px 0 0' }}>{st.role_note}</p>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  )
}
