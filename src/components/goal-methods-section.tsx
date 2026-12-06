import { useState } from 'react'
import type { ReactNode } from 'react'
import { AlertTriangle, ChevronDown, ChevronUp, ListChecks, Star } from 'lucide-react'
import { MethodDetailCard } from '@/components/method-detail-card'
import type { GoalMethodSuggestion, GoalMisconception, MisconceptionBasis } from '@/lib/supabase/goal-methods'
import { approachesOf } from '@/lib/supabase/goal-methods'
import type { MethodsBaseRecord } from '@/lib/supabase/methodsbase'
import { pickLocalized, tagLabel } from '@/lib/method-text'

// The method suggestions and the possible misconceptions of one Lernziel, in German, read from lernziel_method_suggestions and
// lernziel_misconceptions (migration 262). Dustin, 2026-12-05: the "Didaktische Strategien" box is rebuilt from the method space. The
// method itself (name, learning approaches, full description) is read from the MethodsBase snapshot by id, so an edit in the Base Repo
// Explorer shows here without anyone touching the Lernziel.

/** The one wording for AI-drafted content that is open for review (Dustin, 2026-11-27). The EvoMentor Thüringen view does not show it (Dustin, 2026-12-05); other views may. */
export const AI_DRAFT_LABEL_DE = 'Mit KI-Unterstützung entworfen, offen für Prüfung'

/** Icons for the 15 learning approaches (the stored terms of methodsbase/vocabularies/method-tags.yaml). */
export const APPROACH_ICON: Record<string, string> = {
  erfahrungsbasiert: '🖐️', handlungsorientiert: '🛠️', problembasiert: '🧠', projektbasiert: '📋', forschend: '🔬',
  'konzeptbasiert/vernetzend': '🧩', kooperativ: '👥', selbstreguliert: '🧭', kreativ: '🎨', bewegt: '🏃', digital: '💻',
  außerschulisch: '🏞️', 'kritisch/reflexiv': '💬', 'story-basiert': '📖', 'darbietend/Frontalunterricht': '🎓',
}

const FIT_LABEL: Record<string, string> = { strong: 'Passt gut', possible: 'Auch möglich' }

/**
 * The three parts of the "Didaktische Strategien" box (Leitfrage, Methodenvorschläge, Fehlvorstellungen) each get a clear heading
 * and a line above them, so the box no longer reads as one long list (Susan, 2026-12-06).
 */
export const strategyBlockStyle = { marginTop: 18, paddingTop: 14, borderTop: '2px solid rgb(var(--primary-rgb) / 0.28)' } as const
export function StrategyHeading({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <h4 style={{ margin: '0 0 10px', fontSize: 15.5, fontWeight: 700, color: 'var(--brand-teal)', display: 'flex', alignItems: 'center', gap: 7 }}>
      {icon}{children}
    </h4>
  )
}

/** The method's German name from its MethodsBase record, or a readable fallback made from the id. */
export function methodNameDe(methodId: string, record: MethodsBaseRecord | undefined): string {
  const fromData = pickLocalized(record?.data?.label, 'de')?.text
  if (fromData) return fromData
  if (record?.label) return record.label
  return methodId.replace(/^OE-METHOD-/, '').replace(/-/g, ' ')
}

export function ApproachChips({ record }: { record: MethodsBaseRecord | undefined }) {
  const terms = approachesOf(record)
  if (terms.length === 0) return null
  return (
    <>
      {terms.map((t) => (
        <span key={t} className="chip" style={{ fontSize: 10.5 }} title="Lernansatz">
          <span aria-hidden="true">{APPROACH_ICON[t] ?? '•'}</span> {tagLabel('learningApproaches', t, 'de')}
        </span>
      ))}
    </>
  )
}

function Fold({ title, children, testId }: { title: string; children: React.ReactNode; testId?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div style={{ marginTop: 4 }}>
      <button type="button" className="btn-linklike" data-testid={testId} onClick={() => setOpen((v) => !v)} style={{ fontSize: 12.5, display: 'inline-flex', alignItems: 'center', gap: 3 }}>
        {open ? <ChevronUp size={12} /> : <ChevronDown size={12} />} {title}
      </button>
      {open && <div style={{ marginTop: 4 }}>{children}</div>}
    </div>
  )
}

function SuggestionItem({
  objectId, s, record, isFavorite, onToggleFavorite, concept,
}: {
  objectId: string
  s: GoalMethodSuggestion
  record: MethodsBaseRecord | undefined
  isFavorite: boolean
  onToggleFavorite: (dataObjectId: string, methodKey: string) => void
  concept?: boolean
}) {
  const name = methodNameDe(s.method_id, record)
  return (
    <li style={{ marginBottom: 12, listStyle: 'none' }} data-testid={concept ? 'goal-concept-link' : 'goal-method-suggestion'}>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <strong>{name}</strong>
        {!concept && s.fit && (
          <span className="chip" style={{ fontSize: 10.5, ...(s.fit === 'strong' ? { borderColor: 'var(--success, #2e7d32)', color: 'var(--success-text, #1b5e20)' } : {}) }}>{FIT_LABEL[s.fit]}</span>
        )}
        <ApproachChips record={record} />
        <button
          type="button" className="btn-linklike" aria-label="Diese Methodenempfehlung favorisieren"
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); onToggleFavorite(objectId, name) }}
          style={{ padding: 0, display: 'inline-flex', marginLeft: 2 }}
        >
          <Star size={11} fill={isFavorite ? 'var(--series-a, gold)' : 'none'} />
        </button>
      </div>
      <p style={{ margin: '3px 0 0', fontSize: 13.5 }}>{s.why_de}</p>
      {s.example_de && <Fold title="Beispiel für den Unterricht" testId="goal-method-example"><p style={{ margin: 0, fontSize: 13.5 }}>{s.example_de}</p></Fold>}
      {s.watch_de && <Fold title="Darauf achten"><p style={{ margin: 0, fontSize: 13.5 }}>{s.watch_de}</p></Fold>}
      {record && (
        <Fold title="Methode im Detail">
          <MethodDetailCard record={record} uiLang="de" textLang="de" quietLanguageTags />
        </Fold>
      )}
    </li>
  )
}

/**
 * The method suggestions of one Lernziel: up to five methods, each with why it fits, a lesson example and what to watch for,
 * then the one link to a Basiskonzept. `favoriteKey` is the key the favorite star uses (the method's German name, so it reads the
 * same in the favorites list as before).
 */
export function GoalMethodSuggestions({
  objectId, suggestions, methodRecords, favoriteGoalMethods, onToggleFavoriteGoalMethod, goalMethodKey,
}: {
  objectId: string
  suggestions: GoalMethodSuggestion[]
  methodRecords: Map<string, MethodsBaseRecord>
  favoriteGoalMethods: Set<string>
  onToggleFavoriteGoalMethod: (dataObjectId: string, methodKey: string) => void
  goalMethodKey: (dataObjectId: string, methodKey: string) => string
}) {
  const list = suggestions.filter((s) => s.kind === 'suggestion').sort((a, b) => a.position - b.position)
  const link = suggestions.find((s) => s.kind === 'concept_link')
  if (list.length === 0 && !link) return null
  return (
    <div style={strategyBlockStyle} data-testid="goal-method-suggestions">
      <StrategyHeading icon={<ListChecks size={16} />}>Methodenvorschläge</StrategyHeading>
      <ul style={{ margin: 0, paddingLeft: 0 }}>
        {list.map((s) => {
          const rec = methodRecords.get(s.method_id)
          return (
            <SuggestionItem
              key={s.id} objectId={objectId} s={s} record={rec}
              isFavorite={favoriteGoalMethods.has(goalMethodKey(objectId, methodNameDe(s.method_id, rec)))}
              onToggleFavorite={onToggleFavoriteGoalMethod}
            />
          )
        })}
      </ul>
      {link && (
        <div style={{ marginTop: 6, paddingTop: 8, borderTop: '1px dashed var(--border)' }}>
          <p style={{ margin: '0 0 4px', fontWeight: 600, fontSize: 13 }}>Verbindung zum Basiskonzept{link.concept_label_de ? `: ${link.concept_label_de}` : ''}</p>
          <ul style={{ margin: 0, paddingLeft: 0 }}>
            <SuggestionItem
              objectId={objectId} s={link} record={methodRecords.get(link.method_id)} concept
              isFavorite={favoriteGoalMethods.has(goalMethodKey(objectId, methodNameDe(link.method_id, methodRecords.get(link.method_id))))}
              onToggleFavorite={onToggleFavoriteGoalMethod}
            />
          </ul>
        </div>
      )}
    </div>
  )
}

/** "gandara-gomez-et-al-2002" becomes "Gandara Gomez et al. 2002" (the paper id is the author-year id of the LiteratureBase record). */
export function paperIdToCitation(id: string): string {
  const m = id.match(/^(.*?)-?((?:19|20)\d{2}[a-z]?)$/)
  if (!m) return id
  const authors = m[1].split('-').filter(Boolean)
  const etAl = authors.indexOf('et')
  const names = (etAl >= 0 ? authors.slice(0, etAl) : authors).map((w) => w.charAt(0).toUpperCase() + w.slice(1))
  const who = etAl >= 0 ? `${names.join(' ')} et al.` : names.join(' und ')
  return `${who} ${m[2]}`.trim()
}

function basisText(kind: MisconceptionBasis, ref: string | null): string {
  switch (kind) {
    case 'evomentor_note': return 'Grundlage: Hinweis zu diesem Lernziel'
    case 'basiskonzept_list': return 'Grundlage: gesammelte Fehlvorstellungen zum Basiskonzept'
    case 'theorybase': return 'Grundlage: dokumentierte Schülervorstellung'
    case 'literature': return ref ? `Grundlage: Fachliteratur, ${paperIdToCitation(ref)}` : 'Grundlage: Fachliteratur'
    default: return 'Fachliche Einschätzung, noch ohne Quellenbeleg'
  }
}

/** The possible misconceptions of one Lernziel: what a student may think, what is right, why it matters here, and where the entry comes from. */
export function GoalMisconceptions({ misconceptions }: { misconceptions: GoalMisconception[] }) {
  const list = [...misconceptions].sort((a, b) => a.position - b.position)
  if (list.length === 0) return null
  return (
    <div style={strategyBlockStyle} data-testid="goal-misconceptions">
      <StrategyHeading icon={<AlertTriangle size={16} />}>Mögliche Fehlvorstellungen</StrategyHeading>
      <ul style={{ margin: 0, paddingLeft: 0 }}>
        {list.map((m) => (
          <li key={m.id} style={{ marginBottom: 10, listStyle: 'none', padding: '8px 12px', borderLeft: '3px solid rgb(var(--primary-rgb) / 0.35)', background: 'rgb(var(--primary-rgb) / 0.05)', borderRadius: 4 }} data-testid="goal-misconception">
            <p style={{ margin: 0, fontSize: 13.5 }}><span className="muted">Lernende denken vielleicht: </span>„{m.wrong_de.replace(/^[„"]|[“"]$/g, '')}“</p>
            <p style={{ margin: '2px 0 0', fontSize: 13.5 }}><span className="muted">Richtig ist: </span>{m.right_de}</p>
            {m.why_de && <p className="muted" style={{ margin: '2px 0 0', fontSize: 12.5 }}>{m.why_de}</p>}
            <p className="muted" style={{ margin: '2px 0 0', fontSize: 11.5 }}>
              {basisText(m.basis_kind, m.basis_ref)}
              {m.needs_expert_check && m.basis_kind === 'expert_judgement' ? '; fachliche Prüfung steht noch aus' : ''}
            </p>
          </li>
        ))}
      </ul>
    </div>
  )
}
