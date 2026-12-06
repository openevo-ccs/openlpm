import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useOutletContext, useSearchParams } from 'react-router-dom'
import { CheckCircle2, ChevronDown, ChevronUp, FileText, Plus, Star, Trash2, Users } from 'lucide-react'
import type { ProjectOutletContext } from '../project-layout'
import { compareTopicsByCurriculumOrder, descriptionBelowTitle, listTopics, type TopicListItem } from '@/lib/supabase/curriculum'
import { MethodDetailCard } from '@/components/method-detail-card'
import { ApproachChips, methodNameDe } from '@/components/goal-methods-section'
import { getGroupFavoritesSynthesis, listGroupMembers, listGroups, listGroupsWithMyMembership, type ProjectGroup } from '@/lib/supabase/groups'
import { groupByLernziel, listGoalMethodSuggestions, listMethodRecordsById, type GoalMethodSuggestion } from '@/lib/supabase/goal-methods'
import type { MethodsBaseRecord } from '@/lib/supabase/methodsbase'
import {
  METHOD_CRITERIA,
  METHOD_REFLECTION_PROMPTS,
  METHOD_SCALE,
  deleteGroupWorkEntry,
  listGroupWorkEntries,
  methodJudgmentKey,
  saveGroupWorkEntry,
  type GroupWorkEntry,
  type GroupWorkKind,
} from '@/lib/supabase/group-work'
import { logStudentEvent } from '@/lib/supabase/student-work'
import { loadFavoriteTimes } from '@/lib/student-handin'
import {
  buildMethodsHandIn,
  describeMethodsHandIn,
  methodsHandInFileBase,
  methodsHandInToText,
  type MethodsHandIn,
} from '@/lib/student-handin-methods'
import { downloadBlob } from '@/lib/export-import'

// "Aufgabe 2: Unterrichtsmethoden" (Susan Hanisch, 2026-12-05). Done by a group, handed in by a group: the group rates the methods
// EvoMentor suggests for each Lernziel the group has starred, answers two reflection questions, and downloads one Word or PDF file for
// Moodle. The answers are kept per group (group_work_entries, migration 263), so every member sees and edits the same work.
// Same three tabs and the same hand-in as Aufgabe 1, which is personal work (student-work-page.tsx).

type Tab = 'bewerten' | 'reflexion' | 'abgabe'

const TABS: { key: Tab; label: string }[] = [
  { key: 'bewerten', label: 'Vorschläge für Unterrichtsmethoden bewerten' },
  { key: 'reflexion', label: 'Reflexion' },
  { key: 'abgabe', label: 'Abgabe' },
]

// Teachers (owners and maintainers) can open the work of any group, read only (Susan Hanisch, 2026-12-05).
const ReadOnlyCtx = createContext(false)

type SaveGroup = (kind: GroupWorkKind, key: string, payload: Record<string, any>) => Promise<void>
type RemoveGroup = (kind: GroupWorkKind, key: string) => Promise<void>
type EntryOf = (kind: GroupWorkKind, key: string) => GroupWorkEntry | null

const POLL_MS = 30000
const FIT_LABEL: Record<string, string> = { strong: 'Passt gut', possible: 'Auch möglich' }

export default function StudentMethodsTaskPage() {
  const { project, role, supabase, defaultBranchId } = useOutletContext<ProjectOutletContext>()
  const projectId = project.id
  const canTeach = role === 'owner' || role === 'maintainer'
  const [searchParams] = useSearchParams()
  const wantedGroup = searchParams.get('gruppe')

  const [tab, setTab] = useState<Tab>('bewerten')
  const [myGroups, setMyGroups] = useState<ProjectGroup[] | null>(null)
  const [pickGroups, setPickGroups] = useState<ProjectGroup[]>([])
  const [groupId, setGroupId] = useState<string | null>(null)
  const [entries, setEntries] = useState<GroupWorkEntry[] | null>(null)
  const [topics, setTopics] = useState<TopicListItem[] | null>(null)
  const [suggestionRows, setSuggestionRows] = useState<GoalMethodSuggestion[] | null>(null)
  const [methodRecords, setMethodRecords] = useState<Map<string, MethodsBaseRecord>>(new Map())
  const [ownFavorites, setOwnFavorites] = useState<string[]>([])
  const [groupFavorites, setGroupFavorites] = useState<{ counts: Map<string, number>; sharingMemberCount: number }>({ counts: new Map(), sharingMemberCount: 0 })
  const [memberNames, setMemberNames] = useState<string[]>([])
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')

  useEffect(() => {
    listGroupsWithMyMembership(supabase, projectId).then(async (all) => {
      const mine = all.filter((g) => g.membership).map((g) => g.group)
      setMyGroups(mine)
      // A teacher can pick any group of the space; a student only their own.
      const pick = canTeach ? await listGroups(supabase, projectId) : mine
      setPickGroups(pick)
      setGroupId((cur) => cur ?? (wantedGroup && pick.some((g) => g.id === wantedGroup) ? wantedGroup : mine[0]?.id ?? pick[0]?.id ?? null))
    })
    listTopics(supabase, projectId, defaultBranchId).then(setTopics)
    loadFavoriteTimes(supabase).then((f) => setOwnFavorites(f.map((x) => x.id)))
    listGoalMethodSuggestions(supabase, projectId).then((rows) => {
      setSuggestionRows(rows)
      listMethodRecordsById(supabase, rows.map((r) => r.method_id)).then(setMethodRecords)
    })
  }, [supabase, projectId, defaultBranchId, canTeach, wantedGroup])

  const readOnly = canTeach && !!groupId && !(myGroups ?? []).some((g) => g.id === groupId)

  const loadGroup = useCallback(async (gid: string, asTeacher: boolean) => {
    const [e, fav, members] = await Promise.all([listGroupWorkEntries(supabase, gid), getGroupFavoritesSynthesis(supabase, gid), listGroupMembers(supabase, gid)])
    setEntries(e)
    if (asTeacher) {
      // A teacher sees the stars of every member, not only of those who share them with the group.
      const ids = members.map((m) => m.user_id)
      const { data: rows } = ids.length ? await (supabase as any).from('user_favorite_learning_goals').select('user_id, data_object_id').in('user_id', ids) : { data: [] }
      const counts = new Map<string, number>()
      for (const r of (rows ?? []) as { data_object_id: string }[]) counts.set(r.data_object_id, (counts.get(r.data_object_id) ?? 0) + 1)
      setGroupFavorites({ counts, sharingMemberCount: members.length })
    } else setGroupFavorites(fav)
    setMemberNames(members.map((m) => (m.user?.name ?? '').trim()).filter((n) => n && !n.includes('@')))
  }, [supabase])

  // Everyone in the group works on the same entries, so the page looks for the others' changes every half minute while it is open.
  useEffect(() => {
    if (!groupId) return
    setEntries(null)
    void loadGroup(groupId, readOnly)
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void loadGroup(groupId, readOnly) }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [groupId, loadGroup, readOnly])

  const entryOf: EntryOf = useCallback((kind, key) => entries?.find((e) => e.kind === kind && e.entry_key === key) ?? null, [entries])

  const save: SaveGroup = useCallback(async (kind, key, payload) => {
    if (!groupId || readOnly) return
    const now = new Date().toISOString()
    setEntries((prev) => {
      const list = prev ?? []
      const i = list.findIndex((e) => e.kind === kind && e.entry_key === key)
      if (i >= 0) return list.map((e, j) => (j === i ? { ...e, payload, updated_at: now } : e))
      return [...list, { id: crypto.randomUUID(), project_id: projectId, group_id: groupId, kind, entry_key: key, payload, updated_by: null, created_at: now, updated_at: now }]
    })
    setSaveState('saving')
    const { error } = await saveGroupWorkEntry(supabase, projectId, groupId, kind, key, payload)
    if (!error) void logStudentEvent(supabase, projectId, 'work_saved', { kind, group_task: 'aufgabe2' })
    setSaveState(error ? 'error' : 'saved')
  }, [supabase, projectId, groupId, readOnly])

  const remove: RemoveGroup = useCallback(async (kind, key) => {
    if (!groupId || readOnly) return
    setEntries((prev) => (prev ?? []).filter((e) => !(e.kind === kind && e.entry_key === key)))
    setSaveState('saving')
    const { error } = await deleteGroupWorkEntry(supabase, groupId, kind, key)
    setSaveState(error ? 'error' : 'saved')
  }, [supabase, groupId, readOnly])

  const suggestionsByGoal = useMemo(() => groupByLernziel(suggestionRows ?? []), [suggestionRows])
  const groupGoals = useMemo(() => {
    const ids = new Set<string>([...ownFavorites, ...groupFavorites.counts.keys()])
    return (topics ?? []).filter((t) => ids.has(t.id)).sort(compareTopicsByCurriculumOrder)
  }, [topics, ownFavorites, groupFavorites])

  const group = pickGroups.find((g) => g.id === groupId) ?? myGroups?.find((g) => g.id === groupId) ?? null

  const header = (
    <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 8 }}>
      <div>
        <h1 style={{ marginBottom: 4 }}>Aufgabe 2: Unterrichtsmethoden</h1>
        <p className="muted" style={{ marginTop: 0, maxWidth: 680 }}>
          Hier hältst du fest, was du für die zweite Aufgabe im Seminar erarbeitest. Alles wird beim Schreiben automatisch gespeichert.
          Am Ende lädst du eine Word- oder PDF-Datei herunter und gibst sie in Moodle ab.
        </p>
        <p className="muted" style={{ marginTop: 0, maxWidth: 680 }}><strong>Diese Aufgabe wird als Gruppe bearbeitet und eingereicht.</strong></p>
      </div>
      <span className="muted" style={{ fontSize: 12 }} aria-live="polite">
        {saveState === 'saving' && 'Speichert…'}
        {saveState === 'saved' && 'Gespeichert'}
        {saveState === 'error' && 'Speichern fehlgeschlagen. Bitte Seite neu laden und noch einmal versuchen.'}
      </span>
    </div>
  )

  if (myGroups === null || topics === null || suggestionRows === null) return <div className="student-page">{header}<p className="muted">Lädt…</p></div>

  if (pickGroups.length === 0 && canTeach) {
    return (
      <div className="student-page">
        {header}
        <div className="card empty"><Users size={28} /><p>Es gibt noch keine Gruppen.</p>
          <p className="muted">Sobald sich Studierende unter <Link to={`/dashboard/${project.slug}/groups`}>Gruppen</Link> zusammenfinden, siehst du hier die Arbeit jeder Gruppe.</p></div>
      </div>
    )
  }

  if (myGroups.length === 0 && !canTeach) {
    return (
      <div className="student-page">
        {header}
        <div className="card empty">
          <Users size={28} />
          <p>Du bist noch in keiner Gruppe.</p>
          <p className="muted">
            Diese Aufgabe bearbeitet ihr gemeinsam. Tretet zuerst unter <Link to={`/dashboard/${project.slug}/groups`}>Gruppen</Link> eurer Gruppe bei. Danach seht ihr hier eure gemeinsame Arbeit.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="student-page">
      {header}
      <div className="row" style={{ gap: 10, alignItems: 'center', flexWrap: 'wrap', margin: '4px 0 0' }}>
        <Users size={14} />
        {pickGroups.length > 1 ? (
          <select aria-label="Gruppe wählen" value={groupId ?? ''} onChange={(e) => setGroupId(e.target.value)}>
            {pickGroups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        ) : <strong>{group?.name}</strong>}
        {memberNames.length > 0 && <span className="muted" style={{ fontSize: 12 }}>{memberNames.join(', ')}</span>}
      </div>

      {readOnly && (
        <div className="notice" style={{ marginTop: 10, maxWidth: 720 }} data-testid="teacher-readonly">
          Du siehst die Arbeit dieser Gruppe als Lehrende. Du kannst alles lesen und die Abgabedatei herunterladen, aber nichts verändern.
          {' '}<Link to={`/dashboard/${project.slug}/arbeiten`}>Zur Übersicht aller Gruppen und Personen</Link>
        </div>
      )}

      <div className="row" style={{ gap: 8, margin: '12px 0 16px', flexWrap: 'wrap' }}>
        {TABS.map((t) => (
          <button key={t.key} className={`chip-btn${tab === t.key ? ' active' : ''}`} onClick={() => { setTab(t.key); void logStudentEvent(supabase, projectId, 'work_tab', { tab: `aufgabe2-${t.key}` }) }}>
            {t.label}
          </button>
        ))}
      </div>

      {entries === null ? <p className="muted">Lädt…</p> : (
        <ReadOnlyCtx.Provider value={readOnly}>
          {tab === 'bewerten' && (
            <BewertenTab
              slug={project.slug}
              goals={groupGoals}
              suggestionsByGoal={suggestionsByGoal}
              methodRecords={methodRecords}
              groupFavorites={groupFavorites}
              entryOf={entryOf}
              entries={entries}
              save={save}
              remove={remove}
            />
          )}
          {tab === 'reflexion' && <ReflexionTab entryOf={entryOf} save={save} />}
          {tab === 'abgabe' && (
            <AbgabeTab
              supabase={supabase}
              project={project}
              group={group}
              memberNames={memberNames}
              entries={entries}
              goals={groupGoals}
              suggestionsByGoal={suggestionsByGoal}
              methodRecords={methodRecords}
              entryOf={entryOf}
              save={save}
            />
          )}
        </ReadOnlyCtx.Provider>
      )}
    </div>
  )
}

// ---------------------------------------------------------- Bewerten

type MethodItem = { row: GoalMethodSuggestion; role: 'suggestion' | 'concept_link'; name: string; key: string }

function methodItems(goalId: string, rows: GoalMethodSuggestion[], records: Map<string, MethodsBaseRecord>): MethodItem[] {
  const list = rows.filter((r) => r.kind === 'suggestion').sort((a, b) => a.position - b.position)
  const link = rows.find((r) => r.kind === 'concept_link')
  const out: MethodItem[] = list.map((r) => ({ row: r, role: 'suggestion', name: methodNameDe(r.method_id, records.get(r.method_id)), key: methodJudgmentKey(goalId, r.method_id, 'suggestion') }))
  if (link) out.push({ row: link, role: 'concept_link', name: methodNameDe(link.method_id, records.get(link.method_id)), key: methodJudgmentKey(goalId, link.method_id, 'concept_link') })
  return out
}

function BewertenTab({
  slug, goals, suggestionsByGoal, methodRecords, groupFavorites, entryOf, entries, save, remove,
}: {
  slug: string
  goals: TopicListItem[]
  suggestionsByGoal: Map<string, GoalMethodSuggestion[]>
  methodRecords: Map<string, MethodsBaseRecord>
  groupFavorites: { counts: Map<string, number>; sharingMemberCount: number }
  entryOf: EntryOf
  entries: GroupWorkEntry[]
  save: SaveGroup
  remove: RemoveGroup
}) {
  if (goals.length === 0) {
    return (
      <div className="card empty">
        <Star size={28} />
        <p>Ihr habt noch keine Lernziele gemerkt.</p>
        <p className="muted">
          Sucht zuerst unter <Link to={`/dashboard/${slug}`}>Lernziele</Link> passende Lernziele für eure Unterrichtseinheit und markiert sie mit dem Stern.
          Damit eure Gruppe die Lernziele der anderen sieht, schaltet unter <Link to={`/dashboard/${slug}/groups`}>Gruppen</Link> „Meine gemerkten Lernziele mit der Gruppe teilen“ ein.
        </p>
      </div>
    )
  }
  return (
    <div>
      <p className="muted" style={{ maxWidth: 720 }}>
        Zu jedem gemerkten Lernziel schlägt EvoMentor verschiedene Unterrichtsmethoden vor, darunter mind. eine Methode für konzeptuelles/vernetztes Lernen.
        Beurteilt für jedes eurer gemerkten Lernziele die vorgeschlagenen Methoden.
      </p>
      <p className="muted" style={{ maxWidth: 720, fontSize: 12 }}>
        Die Lernziele stammen aus den Merklisten der Gruppe: eure eigene und die der Mitglieder, die ihre Merkliste mit der Gruppe teilen.
        {groupFavorites.sharingMemberCount === 0 && ' Bisher teilt niemand die Merkliste, hier siehst du deshalb nur deine eigenen Lernziele.'}
      </p>
      {goals.map((t) => (
        <GoalCard
          key={t.id}
          topic={t}
          items={methodItems(t.id, suggestionsByGoal.get(t.id) ?? [], methodRecords)}
          methodRecords={methodRecords}
          entryOf={entryOf}
          entries={entries}
          save={save}
          remove={remove}
        />
      ))}
    </div>
  )
}

function GoalCard({
  topic, items, methodRecords, entryOf, entries, save, remove,
}: {
  topic: TopicListItem
  items: MethodItem[]
  methodRecords: Map<string, MethodsBaseRecord>
  entryOf: EntryOf
  entries: GroupWorkEntry[]
  save: SaveGroup
  remove: RemoveGroup
}) {
  const rated = items.filter((i) => METHOD_CRITERIA.every((c) => typeof entryOf('method_judgment', i.key)?.payload[c.key] === 'number')).length
  const proposals = entries.filter((e) => e.kind === 'method_proposal' && e.payload.lernziel_id === topic.id)
  const noteEntry = entryOf('method_goal_note', topic.id)
  const [note, setNote] = useState<string>((noteEntry?.payload.note as string | undefined) ?? '')
  const lastRemote = useRef<string>((noteEntry?.payload.note as string | undefined) ?? '')
  // A change by someone else arrives with the next look at the group's work; it replaces the text only while this box is not being edited.
  const remoteNote = (noteEntry?.payload.note as string | undefined) ?? ''
  if (remoteNote !== lastRemote.current && document.activeElement?.id !== `note-${topic.id}`) { lastRemote.current = remoteNote; if (remoteNote !== note) setNote(remoteNote) }
  const descr = descriptionBelowTitle(topic.title, topic.description)
  const ro = useContext(ReadOnlyCtx)

  return (
    <div className="card" style={{ marginBottom: 14 }} data-testid="methods-goal-card">
      {/* The learning goal sits on a tinted band so each goal reads as its own block (Susan, 2026-12-06). */}
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, margin: '-14px -16px 10px', padding: '12px 16px', background: 'rgb(var(--primary-rgb) / 0.10)', borderBottom: '1px solid rgb(var(--primary-rgb) / 0.25)', borderRadius: 'var(--radius) var(--radius) 0 0' }}>
        <div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <span className="chip">{`Kl. ${topic.grade_band ?? '?'}`}</span>
            {(topic.thema || topic.unterthema) && <span className="chip chip-thema">{[topic.thema, topic.unterthema].filter(Boolean).join(' › ')}</span>}
          </div>
          <h3 style={{ margin: '2px 0 4px' }}>{topic.title}</h3>
        </div>
        <span className="muted" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{rated} von {items.length} beurteilt</span>
      </div>
      {descr && <p className="muted" style={{ marginTop: 0, whiteSpace: 'pre-line' }}>{descr}</p>}

      {items.length === 0 && <p className="muted">Für dieses Lernziel schlägt EvoMentor noch keine Methode vor. Ihr könnt unten eine eigene ergänzen.</p>}
      {items.map((it) => (
        <MethodRow key={it.key} item={it} record={methodRecords.get(it.row.method_id)} entry={entryOf('method_judgment', it.key)} lernzielId={topic.id} save={save} />
      ))}

      {proposals.map((p) => (
        <div key={p.id} className="notice" style={{ marginTop: 8 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <strong>Ergänzt: {p.payload.method}</strong>
            {!ro && <button className="btn btn-mini" onClick={() => remove('method_proposal', p.entry_key)} title="Entfernen"><Trash2 size={12} /></button>}
          </div>
          <p style={{ margin: '4px 0 0' }}>{p.payload.description}</p>
        </div>
      ))}
      {!ro && <ProposalForm lernzielId={topic.id} save={save} />}

      <div className="field" style={{ marginTop: 12, marginBottom: 0 }}>
        <label htmlFor={`note-${topic.id}`}>Begründung oder Anmerkung (optional, ein bis zwei Sätze)</label>
        <textarea id={`note-${topic.id}`} rows={2} readOnly={ro} value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => { if (note !== remoteNote) void save('method_goal_note', topic.id, { lernziel_id: topic.id, note }) }} />
      </div>
    </div>
  )
}

function MethodRow({ item, record, entry, lernzielId, save }: { item: MethodItem; record: MethodsBaseRecord | undefined; entry: GroupWorkEntry | null; lernzielId: string; save: SaveGroup }) {
  const [open, setOpen] = useState(false)
  const [fold, setFold] = useState<'example' | 'detail' | null>(null)
  const ro = useContext(ReadOnlyCtx)
  const p = entry?.payload ?? {}
  const complete = METHOD_CRITERIA.every((c) => typeof p[c.key] === 'number')
  const { row } = item
  const write = (patch: Record<string, any>) =>
    save('method_judgment', item.key, {
      lernziel_id: lernzielId,
      method_id: row.method_id,
      role: item.role,
      goal_relevance: p.goal_relevance ?? null,
      unit_relevance: p.unit_relevance ?? null,
      didactic_knowledge: p.didactic_knowledge ?? null,
      ...patch,
    })

  return (
    <div style={{ borderTop: '1px solid var(--border)', padding: '10px 0' }} data-testid="methods-row">
      <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div>
          {item.role === 'concept_link' && (
            <div className="muted" style={{ fontSize: 12 }}>Methode für konzeptuelles/vernetztes Lernen{row.concept_label_de ? ` (Basiskonzept ${row.concept_label_de})` : ''}</div>
          )}
          <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <strong>{item.name}</strong>
            {item.role === 'suggestion' && row.fit && <span className="chip" style={{ fontSize: 10.5 }}>{FIT_LABEL[row.fit]}</span>}
            <ApproachChips record={record} />
          </div>
        </div>
        <button className={`chip-btn${open ? ' active' : ''}`} onClick={() => setOpen(!open)}>
          {complete ? <><CheckCircle2 size={12} /> beurteilt</> : entry && !ro ? 'weiter beurteilen' : 'beurteilen'}
        </button>
      </div>
      <p style={{ margin: '3px 0 0', fontSize: 13.5 }}>{row.why_de}</p>
      <div className="row" style={{ gap: 12, marginTop: 2 }}>
        {row.example_de && (
          <button type="button" className="btn-linklike" style={{ fontSize: 12.5, display: 'inline-flex', alignItems: 'center', gap: 3 }} onClick={() => setFold(fold === 'example' ? null : 'example')}>
            {fold === 'example' ? <ChevronUp size={12} /> : <ChevronDown size={12} />} Beispiel für den Unterricht
          </button>
        )}
        {record && (
          <button type="button" className="btn-linklike" style={{ fontSize: 12.5, display: 'inline-flex', alignItems: 'center', gap: 3 }} onClick={() => setFold(fold === 'detail' ? null : 'detail')}>
            {fold === 'detail' ? <ChevronUp size={12} /> : <ChevronDown size={12} />} Methode im Detail
          </button>
        )}
      </div>
      {fold === 'example' && row.example_de && <p style={{ margin: '4px 0 0', fontSize: 13.5 }}>{row.example_de}</p>}
      {fold === 'example' && row.watch_de && <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}><strong>Darauf achten:</strong> {row.watch_de}</p>}
      {fold === 'detail' && record && <div style={{ marginTop: 6 }}><MethodDetailCard record={record} uiLang="de" textLang="de" quietLanguageTags /></div>}

      {open && (
        <div style={{ marginTop: 8 }}>
          {METHOD_CRITERIA.map((c) => (
            <div key={c.key} style={{ marginBottom: 8 }}>
              <div style={{ fontSize: 13 }}><strong>{c.label}</strong> <span className="muted">{c.hint}</span></div>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 4 }} role="radiogroup" aria-label={c.label}>
                {METHOD_SCALE.map((s) => (
                  <button key={s.value} role="radio" aria-checked={p[c.key] === s.value} className={`chip-btn${p[c.key] === s.value ? ' active' : ''}`} disabled={ro} onClick={() => write({ [c.key]: s.value })} title={s.label}>
                    {s.value} {s.label}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function ProposalForm({ lernzielId, save }: { lernzielId: string; save: SaveGroup }) {
  const [open, setOpen] = useState(false)
  const [method, setMethod] = useState('')
  const [text, setText] = useState('')
  if (!open) {
    return <button className="btn btn-mini" style={{ marginTop: 8 }} onClick={() => setOpen(true)}><Plus size={12} /> Eine eigene Methode ergänzen</button>
  }
  return (
    <div className="notice" style={{ marginTop: 8 }}>
      <div className="field"><label>Name der Methode</label><input value={method} onChange={(e) => setMethod(e.target.value)} /></div>
      <div className="field"><label>Warum passt die Methode zum Lernziel?</label><textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} /></div>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn btn-primary btn-mini" disabled={!method.trim() || !text.trim()} onClick={async () => {
          await save('method_proposal', crypto.randomUUID(), { lernziel_id: lernzielId, method: method.trim(), description: text.trim() })
          setMethod(''); setText(''); setOpen(false)
        }}>Speichern</button>
        <button className="btn btn-mini" onClick={() => setOpen(false)}>Abbrechen</button>
      </div>
    </div>
  )
}

// ----------------------------------------------------------- Reflexion

function ReflexionTab({ entryOf, save }: { entryOf: EntryOf; save: SaveGroup }) {
  return (
    <div className="card">
      <h3>Reflexion</h3>
      <p className="muted">Kurze Antworten genügen. Die Antworten gehören der ganzen Gruppe: Alle Gruppenmitglieder sehen sie und können sie ändern.</p>
      {METHOD_REFLECTION_PROMPTS.map((r) => (
        <ReflectionField key={r.key} label={r.label} initial={(entryOf('reflection', r.key)?.payload.text as string) ?? ''} onSave={(v) => save('reflection', r.key, { text: v })} />
      ))}
    </div>
  )
}

function ReflectionField({ label, initial, onSave }: { label: string; initial: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(initial)
  const ro = useContext(ReadOnlyCtx)
  return (
    <div className="field">
      <label>{label}</label>
      <textarea rows={3} readOnly={ro} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => { if (v !== initial) onSave(v) }} />
    </div>
  )
}

// -------------------------------------------------------------- Abgabe

const STALE_PAGE_MESSAGE =
  'EvoMentor wurde gerade aktualisiert, und diese Seite ist noch die alte Fassung. Eure Antworten sind gespeichert. Bitte lade die Seite neu und klicke dann noch einmal auf den Download-Knopf.'

function AbgabeTab({
  supabase, project, group, memberNames, entries, goals, suggestionsByGoal, methodRecords, entryOf, save,
}: {
  supabase: ProjectOutletContext['supabase']
  project: ProjectOutletContext['project']
  group: ProjectGroup | null
  memberNames: string[]
  entries: GroupWorkEntry[]
  goals: TopicListItem[]
  suggestionsByGoal: Map<string, GoalMethodSuggestion[]>
  methodRecords: Map<string, MethodsBaseRecord>
  entryOf: EntryOf
  save: SaveGroup
}) {
  const ro = useContext(ReadOnlyCtx)
  const stored = ((entryOf('meta', 'participants')?.payload.names as string | undefined) ?? '').trim()
  const [names, setNames] = useState(stored || memberNames.join(', '))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fallback, setFallback] = useState<{ url: string; name: string; label: string } | null>(null)
  const [copied, setCopied] = useState<'ok' | 'manual' | null>(null)
  const [shownText, setShownText] = useState<string | null>(null)
  const fallbackUrl = useRef<string | null>(null)
  useEffect(() => () => { if (fallbackUrl.current) URL.revokeObjectURL(fallbackUrl.current) }, [])
  // Pre-fill from the group's roster once, while nothing is stored and nothing is typed.
  useEffect(() => { if (!stored) setNames((cur) => cur || memberNames.join(', ')) }, [stored, memberNames])

  const handIn: MethodsHandIn = useMemo(
    () => buildMethodsHandIn({
      projectSlug: project.slug,
      sandbox: /sandbox/.test(project.slug),
      groupName: group?.name ?? '',
      memberNames: names,
      entries,
      goals: goals.map((t) => ({
        lernziel: { id: t.id, title: t.title, grade_band: t.grade_band, thema: t.thema, unterthema: t.unterthema },
        methods: methodItems(t.id, suggestionsByGoal.get(t.id) ?? [], methodRecords).map((m) => ({ method_id: m.row.method_id, name: m.name, role: m.role, fit: m.row.fit, key: m.key })),
      })),
    }),
    [project.slug, group, names, entries, goals, suggestionsByGoal, methodRecords],
  )
  const namesMissing = names.trim() === ''
  const saveNames = () => { const n = names.trim(); if (!ro && n && n !== stored) void save('meta', 'participants', { names: n }) }

  const download = async (format: 'docx' | 'pdf') => {
    setBusy(true); setError(null)
    const label = format === 'pdf' ? 'PDF-Datei' : 'Word-Datei'
    const fileName = `${methodsHandInFileBase(handIn)}.${format}`
    try {
      let blob: Blob
      if (format === 'pdf') blob = await (await import('@/lib/student-handin-methods-pdf')).buildMethodsHandInPdf(handIn)
      else blob = await (await import('@/lib/student-handin-methods-docx')).buildMethodsHandInDocx(handIn)
      if (fallbackUrl.current) URL.revokeObjectURL(fallbackUrl.current)
      fallbackUrl.current = URL.createObjectURL(blob)
      setFallback({ url: fallbackUrl.current, name: fileName, label })
      downloadBlob(blob, fileName)
      void logStudentEvent(supabase, project.id, 'handin_downloaded', { format, group_task: 'aufgabe2' })
    } catch (e) {
      const msg = (e as Error).message ?? ''
      void logStudentEvent(supabase, project.id, 'handin_download_failed', { format, group_task: 'aufgabe2', message: msg.slice(0, 200), device: (navigator.userAgent ?? '').slice(0, 200) })
      setError(/dynamically imported module|Importing a module script failed|error loading dynamically/i.test(msg) ? STALE_PAGE_MESSAGE : `Die ${label} konnte nicht erstellt werden: ${msg}`)
    }
    setBusy(false)
  }

  return (
    <div className="card">
      <h3>Abgabe</h3>
      <p className="muted" style={{ maxWidth: 720 }}>
        Ihr ladet eine Word- oder PDF-Datei herunter und gebt sie in Moodle ab. Lässt sich die Word-Datei auf eurem Gerät nicht richtig öffnen, nehmt die PDF-Datei.
        Die Datei enthält die Namen eurer Gruppe und eure gemeinsame Arbeit, aber keine E-Mail-Adressen.
      </p>
      {handIn.tool.sandbox && <div className="notice notice-bad">Sandbox: Dies ist ein Testkonto mit synthetischen Daten.</div>}

      <div className="field" style={{ maxWidth: 520, marginBottom: 14 }}>
        <label htmlFor="handin-names"><strong>Namen der Gruppenmitglieder für die Datei</strong></label>
        <input id="handin-names" type="text" readOnly={ro} value={names} placeholder="Vorname Nachname, Vorname Nachname" onChange={(e) => setNames(e.target.value)} onBlur={saveNames} />
      </div>

      <h4>Das steht in eurer Datei</h4>
      <table style={{ width: '100%', maxWidth: 720, marginBottom: 12 }}>
        <tbody>
          {describeMethodsHandIn(handIn).map((r) => (
            <tr key={r.label}><td className="muted" style={{ padding: '3px 12px 3px 0' }}>{r.label}</td><td><strong>{r.value}</strong></td></tr>
          ))}
        </tbody>
      </table>

      {error && (
        <div className="notice notice-bad">
          {error}
          {error === STALE_PAGE_MESSAGE && <div style={{ marginTop: 6 }}><button className="btn btn-mini" onClick={() => window.location.reload()}>Seite jetzt neu laden</button></div>}
        </div>
      )}
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button className="btn btn-primary" onClick={() => { saveNames(); void download('docx') }} disabled={busy || namesMissing}><FileText size={14} /> Word-Datei herunterladen</button>
        <button className="btn" onClick={() => { saveNames(); void download('pdf') }} disabled={busy || namesMissing}><FileText size={14} /> PDF-Datei herunterladen</button>
      </div>
      {fallback && (
        <div className="notice" style={{ marginTop: 12, maxWidth: 720 }}>
          <strong>Hat sich nichts heruntergeladen?</strong>{' '}
          <a href={fallback.url} download={fallback.name} target="_blank" rel="noopener">{fallback.label} hier antippen</a>.
          Auf dem Handy öffnet sich die Datei dann in einem neuen Tab, von dort könnt ihr sie speichern oder teilen. Klappt es weiterhin nicht, versucht die andere Dateiart oder einen anderen Browser.
        </div>
      )}
      <div className="notice" style={{ marginTop: 12, maxWidth: 720 }}>
        <strong>Die Datei lässt sich nicht speichern?</strong>{' '}
        Kopiert eure Arbeit als Text, fügt sie in ein Word-Dokument oder direkt in Moodle ein.
        <div style={{ marginTop: 8 }}>
          <button className="btn btn-mini" disabled={namesMissing} onClick={async () => {
            const text = methodsHandInToText(handIn)
            try { await navigator.clipboard.writeText(text); setCopied('ok') } catch { setCopied('manual') }
            setShownText(text)
            void logStudentEvent(supabase, project.id, 'handin_text_copied', { group_task: 'aufgabe2' })
          }}>Unsere Arbeit als Text kopieren</button>
          {copied === 'ok' && <span className="muted" style={{ marginLeft: 8 }}>Kopiert. Jetzt in Word oder Moodle einfügen.</span>}
          {copied === 'manual' && <span className="muted" style={{ marginLeft: 8 }}>Automatisches Kopieren geht hier nicht. Markiert den Text unten und kopiert ihn von Hand.</span>}
        </div>
        {shownText && <textarea readOnly rows={8} style={{ width: '100%', marginTop: 8 }} value={shownText} onFocus={(e) => e.currentTarget.select()} />}
      </div>
      {namesMissing && <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>Tragt oben die Namen der Gruppe ein, dann könnt ihr die Datei herunterladen.</p>}
      {handIn.counts.rated === 0 && <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>Ihr habt noch keine Methode bewertet. Ihr könnt trotzdem schon herunterladen und später eine neue Fassung erstellen.</p>}
    </div>
  )
}
