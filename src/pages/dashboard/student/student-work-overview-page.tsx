import { useEffect, useMemo, useState } from 'react'
import { Link, useOutletContext } from 'react-router-dom'
import { ClipboardCheck, Users } from 'lucide-react'
import type { ProjectOutletContext } from '../project-layout'
import { compareTopicsByCurriculumOrder, listTopics, type TopicListItem } from '@/lib/supabase/curriculum'
import { listGroups, type ProjectGroup } from '@/lib/supabase/groups'
import { listGoalMethodSuggestions, groupByLernziel, type GoalMethodSuggestion } from '@/lib/supabase/goal-methods'
import { METHOD_CRITERIA, METHOD_REFLECTION_PROMPTS, methodJudgmentKey, type GroupWorkEntry } from '@/lib/supabase/group-work'
import { JUDGMENT_CRITERIA, REFLECTION_PROMPTS, type WorkEntry } from '@/lib/supabase/student-work'
import { buildBkLabelMap, getRootConcepts } from '@/lib/supabase/basiskonzepte'
import { buildHandIn, handInToText } from '@/lib/student-handin'

// "Arbeiten der Studierenden" (Susan Hanisch, 2026-12-05: as the teacher she must be able to see all student and group work).
// A class overview for owners and maintainers of the space: every group with its progress on Aufgabe 2, every student with
// their progress on Aufgabe 1, and a way to open the work itself. The data was always readable for them (migrations 192 and 263);
// this page is the screen that was missing. Read only.

type Client = ProjectOutletContext['supabase']
type Person = { id: string; name: string }

async function loadAll(supabase: Client, projectId: string, groups: ProjectGroup[]) {
  const sb = supabase as any
  const groupIds = groups.map((g) => g.id)
  const [gm, pm, groupEntries, studentEntries, favs, events] = await Promise.all([
    groupIds.length ? sb.from('group_members').select('group_id, user_id, user:users(id, name)').in('group_id', groupIds) : Promise.resolve({ data: [] }),
    sb.from('project_members').select('user_id, role, user:users!project_members_user_id_fkey(id, name)').eq('project_id', projectId),
    sb.from('group_work_entries').select('*').eq('project_id', projectId),
    sb.from('student_work_entries').select('*').eq('project_id', projectId),
    sb.from('user_favorite_learning_goals').select('user_id, data_object_id, created_at'),
    sb.from('student_activity_events').select('user_id, created_at').eq('project_id', projectId).order('created_at', { ascending: false }).limit(10000),
  ])
  return {
    groupMembers: (gm.data ?? []) as { group_id: string; user_id: string; user: Person | null }[],
    projectMembers: (pm.data ?? []) as { user_id: string; role: string; user: Person | null }[],
    groupEntries: (groupEntries.data ?? []) as GroupWorkEntry[],
    studentEntries: (studentEntries.data ?? []) as WorkEntry[],
    favorites: (favs.data ?? []) as { user_id: string; data_object_id: string; created_at: string | null }[],
    events: (events.data ?? []) as { user_id: string; created_at: string }[],
  }
}

const dateText = (iso: string | null) => (iso ? new Date(iso).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '–')
const hasAll = (p: Record<string, any>, keys: readonly string[]) => keys.every((k) => typeof p[k] === 'number')

export default function StudentWorkOverviewPage() {
  const { project, role, slug, supabase, defaultBranchId } = useOutletContext<ProjectOutletContext>()
  const canSee = role === 'owner' || role === 'maintainer'
  const [groups, setGroups] = useState<ProjectGroup[] | null>(null)
  const [data, setData] = useState<Awaited<ReturnType<typeof loadAll>> | null>(null)
  const [topics, setTopics] = useState<TopicListItem[] | null>(null)
  const [suggestions, setSuggestions] = useState<GoalMethodSuggestion[]>([])
  const [rootConcepts, setRootConcepts] = useState<{ id: string; label: string }[]>([])
  const [openStudent, setOpenStudent] = useState<string | null>(null)

  useEffect(() => {
    if (!canSee) return
    ;(async () => {
      const g = await listGroups(supabase, project.id)
      setGroups(g)
      setData(await loadAll(supabase, project.id, g))
    })()
    listTopics(supabase, project.id, defaultBranchId).then(setTopics)
    listGoalMethodSuggestions(supabase, project.id).then(setSuggestions)
    getRootConcepts(supabase, project).then(setRootConcepts)
  }, [supabase, project, defaultBranchId, canSee])

  const topicIds = useMemo(() => new Set((topics ?? []).map((t) => t.id)), [topics])
  const topicById = useMemo(() => new Map((topics ?? []).map((t) => [t.id, t])), [topics])
  const suggestionsByGoal = useMemo(() => groupByLernziel(suggestions), [suggestions])

  const groupRows = useMemo(() => {
    if (!groups || !data || !topics) return []
    return groups.map((g) => {
      const members = data.groupMembers.filter((m) => m.group_id === g.id)
      const memberIds = new Set(members.map((m) => m.user_id))
      const goalIds = Array.from(new Set(data.favorites.filter((f) => memberIds.has(f.user_id) && topicIds.has(f.data_object_id)).map((f) => f.data_object_id)))
      const entries = data.groupEntries.filter((e) => e.group_id === g.id)
      const judged = new Map(entries.filter((e) => e.kind === 'method_judgment').map((e) => [e.entry_key, e.payload]))
      let total = 0
      let rated = 0
      for (const id of goalIds) {
        for (const r of suggestionsByGoal.get(id) ?? []) {
          total++
          if (hasAll(judged.get(methodJudgmentKey(id, r.method_id, r.kind === 'concept_link' ? 'concept_link' : 'suggestion')) ?? {}, METHOD_CRITERIA.map((c) => c.key))) rated++
        }
      }
      const reflections = entries.filter((e) => e.kind === 'reflection' && String(e.payload.text ?? '').trim()).length
      const last = entries.map((e) => e.updated_at).sort().pop() ?? null
      return { group: g, members: members.map((m) => m.user?.name ?? '').filter(Boolean), goals: goalIds.length, total, rated, reflections, last }
    })
  }, [groups, data, topics, topicIds, suggestionsByGoal])

  const students = useMemo(() => {
    if (!data || !topics) return []
    const groupNamesOf = (uid: string) => (groups ?? []).filter((g) => data.groupMembers.some((m) => m.group_id === g.id && m.user_id === uid)).map((g) => g.name)
    return data.projectMembers
      .filter((m) => m.role !== 'owner' && m.role !== 'maintainer')
      .map((m) => {
        const mine = data.studentEntries.filter((e) => e.user_id === m.user_id)
        const judgments = mine.filter((e) => e.kind === 'link_judgment')
        const complete = judgments.filter((e) => hasAll(e.payload, JUDGMENT_CRITERIA.map((c) => c.key))).length
        const reflections = mine.filter((e) => e.kind === 'reflection' && String(e.payload.text ?? '').trim()).length
        const lastEvent = data.events.find((e) => e.user_id === m.user_id)?.created_at ?? null
        const last = [lastEvent, ...mine.map((e) => e.updated_at)].filter(Boolean).sort().pop() ?? null
        const goals = data.favorites.filter((f) => f.user_id === m.user_id && topicIds.has(f.data_object_id)).length
        return { id: m.user_id, name: (m.user?.name ?? '').trim() || '(ohne Namen)', groups: groupNamesOf(m.user_id), goals, judgments: judgments.length, complete, reflections, last, started: goals > 0 || mine.length > 0 }
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'de'))
  }, [data, topics, groups, topicIds])

  const studentText = (uid: string): string => {
    if (!data) return ''
    const entries = data.studentEntries.filter((e) => e.user_id === uid)
    const ids = new Set<string>()
    for (const e of entries) if (e.kind === 'link_judgment' && e.payload.basiskonzept_id) ids.add(e.payload.basiskonzept_id as string)
    const refs = new Map((topics ?? []).map((t) => [t.id, { id: t.id, title: t.title, grade_band: t.grade_band, thema: t.thema, unterthema: t.unterthema }]))
    const starred = data.favorites.filter((f) => f.user_id === uid).map((f) => ({ id: f.data_object_id, starredAt: f.created_at }))
    const person = students.find((s) => s.id === uid)
    return handInToText(buildHandIn({
      projectSlug: slug, viewTemplateId: 'jena-biologiedidaktik-de', sandbox: false, participantName: person?.name ?? '', groupNames: person?.groups ?? [],
      entries, events: [], starred, lernziele: refs, bkLabels: buildBkLabelMap(Array.from(ids), rootConcepts),
    }))
  }

  if (!canSee) {
    return <div className="student-page"><h1>Arbeiten der Studierenden</h1><p className="muted">Diese Seite sehen nur die Leitenden und Betreuenden des Projekts.</p></div>
  }
  if (!groups || !data || !topics) return <div className="student-page"><h1>Arbeiten der Studierenden</h1><p className="muted">Lädt…</p></div>

  const th = { textAlign: 'left' as const, padding: '4px 10px 4px 0', fontWeight: 600, fontSize: 12 }
  const td = { padding: '5px 10px 5px 0', verticalAlign: 'top' as const, fontSize: 13 }

  return (
    <div className="student-page">
      <h1 className="row"><ClipboardCheck size={20} /> Arbeiten der Studierenden</h1>
      <p className="muted" style={{ maxWidth: 720 }}>
        Der Überblick für Lehrende: jede Gruppe mit ihrem Stand in Aufgabe 2 und jede Person mit ihrem Stand in Aufgabe 1. Du kannst die Arbeit ansehen, aber nichts verändern.
      </p>

      <div className="card" style={{ marginBottom: 18 }} data-testid="overview-groups">
        <h3 className="row"><Users size={14} /> Gruppen: Aufgabe 2 „Unterrichtsmethoden“</h3>
        {groupRows.length === 0 ? <p className="muted">Es gibt noch keine Gruppen.</p> : (
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>Gruppe</th><th style={th}>Mitglieder</th><th style={th}>Gemerkte Lernziele</th><th style={th}>Methoden bewertet</th><th style={th}>Reflexion</th><th style={th}>Zuletzt geändert</th><th /></tr></thead>
            <tbody>
              {groupRows.map((r) => (
                <tr key={r.group.id} style={{ borderTop: '1px solid var(--border)' }}>
                  <td style={td}><strong>{r.group.name}</strong></td>
                  <td style={td}>{r.members.length ? r.members.join(', ') : <span className="muted">keine Mitglieder</span>}</td>
                  <td style={td}>{r.goals}</td>
                  <td style={td}>{r.rated} von {r.total}</td>
                  <td style={td}>{r.reflections} von {METHOD_REFLECTION_PROMPTS.length}</td>
                  <td style={td}>{dateText(r.last)}</td>
                  <td style={td}><Link className="btn btn-mini" to={`/dashboard/${slug}/aufgabe2?gruppe=${r.group.id}`}>Arbeit ansehen</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card" data-testid="overview-students">
        <h3>Personen: Aufgabe 1 „Basiskonzepte“</h3>
        {students.length === 0 ? <p className="muted">Es sind noch keine Studierenden im Projekt.</p> : (
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>Name</th><th style={th}>Gruppe</th><th style={th}>Gemerkte Lernziele</th><th style={th}>Verknüpfungen beurteilt</th><th style={th}>Reflexion</th><th style={th}>Zuletzt aktiv</th><th /></tr></thead>
            <tbody>
              {students.map((s) => (
                <>
                  <tr key={s.id} style={{ borderTop: '1px solid var(--border)' }}>
                    <td style={td}><strong>{s.name}</strong></td>
                    <td style={td}>{s.groups.length ? s.groups.join(', ') : <span className="muted">keine</span>}</td>
                    <td style={td}>{s.goals}</td>
                    <td style={td}>{s.complete} von {s.judgments}</td>
                    <td style={td}>{s.reflections} von {REFLECTION_PROMPTS.length}</td>
                    <td style={td}>{dateText(s.last)}</td>
                    <td style={td}>{s.started && <button className="btn btn-mini" onClick={() => setOpenStudent(openStudent === s.id ? null : s.id)}>{openStudent === s.id ? 'Zuklappen' : 'Arbeit ansehen'}</button>}</td>
                  </tr>
                  {openStudent === s.id && (
                    <tr key={`${s.id}-work`}><td colSpan={7} style={td}>
                      <textarea readOnly rows={14} style={{ width: '100%', fontSize: 12 }} value={studentText(s.id)} onFocus={(e) => e.currentTarget.select()} aria-label={`Arbeit von ${s.name}`} />
                    </td></tr>
                  )}
                </>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
