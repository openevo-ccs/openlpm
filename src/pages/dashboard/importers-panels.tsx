import { useMemo, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import { Download, Upload, X } from 'lucide-react'
import type { ProjectOutletContext } from './project-layout'
import { Chip } from '@/components/chip'
import {
  listJurisdictions,
  getJurisdictionStandardSets,
  getStandardSet,
  classifyLicense,
  leafStandards,
  type Jurisdiction,
  type StandardSetSummary,
  type StandardSetDetail,
} from '@/lib/importers/commonStandardsProject'
import {
  FWU_LICENCE,
  FWU_STATES,
  discoverContent,
  discoverDocuments,
  gradeBandFrom,
  type FwuCandidate,
  type FwuDocument,
} from '@/lib/importers/fwuLehrplan'
import {
  fetchCfPackage,
  listCfDocuments,
  cfPackageUrl,
  classifyCfLicense,
  type CfDocumentSummary,
  type CfPackage,
} from '@/lib/importers/caseDirect'
import { buildCaseImport, isCasePackage, planCaseImport, takeOverWording, withHeadings, type ExistingGoal, type GoalState, type PlannedGoal } from '@/lib/importers/caseExchange'
import { buildCasePackage, caseTable, projectLicence, TABLE_COLUMNS, type ExportConnection, type ExportGoal, type ExportHeading } from '@/lib/exporters/casePackage'
import { downloadBlob, rowsToXlsxBlob } from '@/lib/export-import'
import { todayIso, type CanonicalCurriculumItem } from '@/lib/importers/types'

// Formerly the standalone "Import / export" sidebar tab. 2026-09-13
// restructure: import/export is now a function tailored to each real content
// space rather than its own tab -- every panel here writes to
// `lpm_data_objects`, so all of them moved into Learning Goals (which is
// the page that content actually belongs to) as tabs, unchanged internally.

type Notice = { kind: 'ok' | 'bad'; text: string } | null

function NoticeBox({ notice, onClear }: { notice: Notice; onClear: () => void }) {
  if (!notice) return null
  return (
    <div className={`notice notice-${notice.kind}`}>
      {notice.text}
      <button className="btn btn-mini" onClick={onClear} style={{ marginLeft: 'auto' }}>
        <X size={10} />
      </button>
    </div>
  )
}

// ---------------------------------------------------------------- CASE (US) import

export function CaseImportPanel() {
  const [jurisdictions, setJurisdictions] = useState<Jurisdiction[] | null>(null)
  const [jurisdictionId, setJurisdictionId] = useState('')
  const [sets, setSets] = useState<StandardSetSummary[]>([])
  const [setId, setSetId] = useState('')
  const [detail, setDetail] = useState<StandardSetDetail | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice>(null)

  const loadJurisdictions = async () => {
    setBusy(true); setNotice(null)
    try {
      setJurisdictions(await listJurisdictions())
    } catch (err) {
      setNotice({ kind: 'bad', text: err instanceof Error ? err.message : 'Could not reach the standards directory.' })
    }
    setBusy(false)
  }

  const loadSets = async (id: string) => {
    setJurisdictionId(id); setSets([]); setSetId(''); setDetail(null)
    if (!id) return
    setBusy(true); setNotice(null)
    try {
      const all = await getJurisdictionStandardSets(id)
      setSets(all.filter((s) => s.document.publicationStatus === 'Published'))
    } catch (err) {
      setNotice({ kind: 'bad', text: err instanceof Error ? err.message : 'Could not load this state’s standard sets.' })
    }
    setBusy(false)
  }

  const loadDetail = async (id: string) => {
    setSetId(id); setDetail(null)
    if (!id) return
    setBusy(true); setNotice(null)
    try {
      setDetail(await getStandardSet(id))
    } catch (err) {
      setNotice({ kind: 'bad', text: err instanceof Error ? err.message : 'Could not load this standard set.' })
    }
    setBusy(false)
  }

  const verdict = detail ? classifyLicense(detail.license) : null
  const leaves = detail ? leafStandards(detail) : []

  return (
    <div>
      <p className="muted" style={{ marginBottom: 12 }}>
        Browse what standards a state has, via a third-party directory (Common Standards Project)
        that covers all 50 states. <strong>Discovery only</strong> — this directory's own license
        labels turned out not to be reliable (its "CC BY" claim for Virginia's science standards
        directly contradicted Virginia's own statement of "all rights reserved"), so nothing here
        can be imported through this tab. Use it to find what a state calls its standards and how
        many there are, then bring the real wording in through <strong>Direct state API</strong> —
        the state's own hosting is the only source this app trusts for real text.
      </p>
      <NoticeBox notice={notice} onClear={() => setNotice(null)} />

      {!jurisdictions ? (
        <button className="btn btn-primary" onClick={loadJurisdictions} disabled={busy}>
          Browse US states
        </button>
      ) : (
        <>
          <div className="grid grid-2">
            <div className="field">
              <label>State</label>
              <select value={jurisdictionId} onChange={(e) => loadSets(e.target.value)}>
                <option value="">Choose a state…</option>
                {jurisdictions.map((j) => (
                  <option key={j.id} value={j.id}>{j.title}</option>
                ))}
              </select>
            </div>
            {sets.length > 0 && (
              <div className="field">
                <label>Standard set</label>
                <select value={setId} onChange={(e) => loadDetail(e.target.value)}>
                  <option value="">Choose a standard set…</option>
                  {sets.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title} — {s.subject} {s.educationLevels.length ? `(grades ${s.educationLevels.join(', ')})` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {detail && verdict && (
            <div className="card">
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <div>
                  <h3 style={{ margin: 0 }}>{detail.title}</h3>
                  <p className="muted" style={{ margin: '2px 0' }}>{detail.document.title}</p>
                </div>
                <Chip status={verdict.toLowerCase()} />
              </div>
              <p className="muted" style={{ fontSize: 12 }}>
                {leaves.length} standards in this set. This directory names its license as{' '}
                {detail.license?.title ?? 'unstated'} — not verified against the state's own terms.
              </p>
              {detail.document.sourceURL && (
                <p style={{ fontSize: 12 }}>
                  <a href={detail.document.sourceURL} target="_blank" rel="noreferrer">Original document (opens the state's own PDF/page)</a>
                </p>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- Direct state CASE API import

/** Every row of a query, in pages of 1000, so that large projects are complete. */
async function allRows<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999)
    if (error) throw new Error(error.message)
    const got = (data ?? []) as T[]
    rows.push(...got)
    if (got.length < 1000) return rows
  }
}

const STATE_LABEL: Record<GoalState, string> = { new: 'new', same: 'already here', changed: 'changed at the source' }
const REUSE_LABEL = { ALLOW_FULL: 'reuse allowed', CITATION_ONLY: 'license unclear', BLOCKED: 'reuse not allowed' }

export function CaseExchangePanel() {
  const { project, supabase, defaultBranchId } = useOutletContext<ProjectOutletContext>()
  const [input, setInput] = useState('')
  const [documents, setDocuments] = useState<CfDocumentSummary[] | null>(null)
  const [base, setBase] = useState('')
  const [pkg, setPkg] = useState<CfPackage | null>(null)
  const [address, setAddress] = useState<string | null>(null)
  const [existing, setExisting] = useState<ExistingGoal[]>([])
  const [keyword, setKeyword] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [gradeBand, setGradeBand] = useState('')
  const [structure, setStructure] = useState(true)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice>(null)

  const readExisting = () => allRows<ExistingGoal>((from, to) => supabase
    .from('lpm_data_objects').select('id, title, description, content, status')
    .eq('project_id', project.id).eq('content->>sourceFormat', 'case').order('id').range(from, to))

  const show = async (next: unknown, from: string | null) => {
    if (!isCasePackage(next)) throw new Error('This is not a CASE file. A CASE file contains one document and its learning goals.')
    setExisting(await readExisting())
    setPkg(next); setAddress(from); setSelected(new Set())
    setStructure(planCaseImport(next, []).fromOpenLpm)
  }

  const run = async (work: () => Promise<void>, failed: string) => {
    setBusy(true); setNotice(null)
    try { await work() } catch (err) { setNotice({ kind: 'bad', text: err instanceof Error ? err.message : failed }) }
    setBusy(false)
  }

  const load = () => run(async () => {
    setDocuments(null); setPkg(null)
    const text = input.trim()
    if (/\/CFPackages\/|\.json(\?|#|$)/i.test(text)) {
      const url = /^https?:\/\//i.test(text) ? text : `https://${text}`
      await show(await fetchCfPackage(url), url)
    } else {
      const { base: b, documents: docs } = await listCfDocuments(text)
      setBase(b); setDocuments(docs)
    }
  }, 'Could not reach that address.')

  const openDocument = (doc: CfDocumentSummary) => run(async () => {
    const url = cfPackageUrl(base, doc.identifier)
    await show(await fetchCfPackage(url), url)
  }, 'Could not load that document.')

  const openFile = (file: File) => run(async () => {
    setDocuments(null); setPkg(null)
    let parsed: unknown
    try { parsed = JSON.parse(await file.text()) } catch { throw new Error('This file could not be read. Please choose a CASE file that ends in .json.') }
    await show(parsed, null)
  }, 'Could not read that file.')

  const plan = useMemo(() => (pkg ? planCaseImport(pkg, existing) : null), [pkg, existing])
  const wanted = keyword.trim().toLowerCase()
  const shown = (plan?.goals ?? []).filter((g) => !g.isHeading && (!wanted || g.item.fullStatement.toLowerCase().includes(wanted)))
  const open = (g: PlannedGoal) => g.state === 'new' && g.verdict === 'ALLOW_FULL'
  const closed = plan ? plan.goals.filter((g) => !g.isHeading && g.verdict !== 'ALLOW_FULL').length : 0
  const changed = (plan?.goals ?? []).filter((g) => g.state === 'changed')

  const toggle = (id: string) => setSelected((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  const importSelected = () => run(async () => {
    if (!pkg || !plan || selected.size === 0) return
    const chosen = structure ? withHeadings(pkg, selected) : selected
    const { rows, connections } = buildCaseImport(pkg, plan, chosen, { projectId: project.id, branchId: defaultBranchId, address, gradeBand })
    for (let i = 0; i < rows.length; i += 200) {
      const { error } = await supabase.from('lpm_data_objects').insert(rows.slice(i, i + 200) as never)
      if (error) throw error
    }
    const links = structure ? connections : []
    for (let i = 0; i < links.length; i += 200) {
      const { error } = await supabase.from('lpm_connections').insert(links.slice(i, i + 200) as never)
      if (error) throw new Error(`The goals were imported, but their links were not: ${error.message}`)
    }
    setExisting(await readExisting())
    setSelected(new Set())
    setNotice({ kind: 'ok', text: `Imported ${rows.length} entries${links.length ? ` and ${links.length} links` : ''} as drafts. You can review them under Browse.` })
  }, 'The import did not work.')

  const takeOver = (g: PlannedGoal) => run(async () => {
    const { error } = await supabase.from('lpm_data_objects').update(takeOverWording(g) as never).eq('id', g.existing!.id)
    if (error) throw error
    setExisting(await readExisting())
    setNotice({ kind: 'ok', text: 'The goal now has the wording of the source.' })
  }, 'The change was not saved.')

  return (
    <div>
      <p className="muted" style={{ marginBottom: 12 }}>
        CASE is an international format for learning goals and standards. Open a CASE file, for example from another
        OpenLPM installation, or paste a web address. Virginia publishes its standards at <code>va.satchelcommons.com</code>.
        Open the same source again later to see what has changed there.
      </p>
      <NoticeBox notice={notice} onClear={() => setNotice(null)} />

      <div className="row" style={{ gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
        <div className="field" style={{ flex: '1 1 260px', margin: 0 }}>
          <input
            aria-label="Web address of a CASE source"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Web address of a CASE file or publisher"
            style={{ width: '100%' }}
          />
        </div>
        <button className="btn btn-primary" onClick={load} disabled={busy || !input.trim()}>Open address</button>
        <label className="btn" style={{ cursor: 'pointer' }}>
          <Upload size={14} /> Choose a file
          <input type="file" accept=".json,application/json" style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) openFile(f) }} />
        </label>
      </div>

      {documents && (
        <div className="card">
          <h3>Documents ({documents.length})</h3>
          {documents.map((d) => (
            <div key={d.identifier} className="row" style={{ justifyContent: 'space-between', padding: '4px 0' }}>
              <span style={{ fontSize: 13 }}>
                {d.title} <span className="muted">({REUSE_LABEL[classifyCfLicense(d.licenseURI)]})</span>
              </span>
              <button className="btn btn-mini" onClick={() => openDocument(d)} disabled={busy}>Open</button>
            </div>
          ))}
        </div>
      )}

      {pkg && plan && (
        <div className="card">
          <h3 style={{ margin: 0 }}>{plan.title}</h3>
          <p className="muted" style={{ fontSize: 12 }}>License stated by the publisher: {plan.licence} ({REUSE_LABEL[plan.verdict]})</p>
          {closed > 0 && (
            <div className="notice notice-bad">
              {closed === plan.goals.filter((g) => !g.isHeading).length
                ? 'The license does not clearly allow reuse of this wording, so it cannot be imported.'
                : `${closed} goals have a license that does not clearly allow reuse. They cannot be imported.`}
            </div>
          )}

          {(changed.length > 0 || plan.gone.length > 0) && (
            <div style={{ marginBottom: 12 }}>
              <h4 style={{ margin: '8px 0 4px' }}>Changes at the source since the last import</h4>
              {changed.map((g) => (
                <div key={g.item.identifier} style={{ padding: '6px 0', fontSize: 13 }}>
                  <div><span className="muted">Before:</span> {g.before}</div>
                  <div><span className="muted">Now:</span> {g.item.fullStatement}</div>
                  {g.existing && !sameWording(g.existing.description, g.before) && (
                    <div className="muted">This goal was also edited in this project: {g.existing.description}</div>
                  )}
                  <button className="btn btn-mini" onClick={() => takeOver(g)} disabled={busy || g.verdict !== 'ALLOW_FULL'}>Use the new wording</button>
                </div>
              ))}
              {plan.gone.length > 0 && (
                <p style={{ fontSize: 13 }}>No longer in the source: {plan.gone.map((g) => g.title).join('; ')}</p>
              )}
            </div>
          )}

          <div className="grid grid-2">
            <div className="field">
              <label>Search (optional)</label>
              <input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="e.g. evolution" />
            </div>
            <div className="field">
              <label>Grade for all imported goals (optional)</label>
              <input value={gradeBand} onChange={(e) => setGradeBand(e.target.value)} placeholder="Leave empty to use the grades of the source" />
            </div>
          </div>
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
            <p className="muted" style={{ fontSize: 12, margin: 0 }}>{shown.length} goals shown, {shown.filter(open).length} of them new.</p>
            <button className="btn btn-mini" type="button" onClick={() => setSelected(new Set(shown.filter(open).map((g) => g.item.identifier)))}>Select all new goals</button>
          </div>
          <div style={{ maxHeight: 320, overflowY: 'auto', marginBottom: 10 }}>
            {shown.map((g) => (
              <label key={g.item.identifier} className="row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap', gap: 8, padding: '4px 0' }}>
                <input type="checkbox" checked={selected.has(g.item.identifier)} disabled={!open(g)} onChange={() => toggle(g.item.identifier)} style={{ marginTop: 3, flex: 'none' }} />
                <span style={{ fontSize: 13, minWidth: 0 }}>
                  {g.item.fullStatement}
                  <span className="muted" style={{ display: 'block', fontSize: 11 }}>
                    {[g.gradeBand ? (/^[K\d]/.test(g.gradeBand) ? `grade ${g.gradeBand}` : g.gradeBand) : '', g.item.humanCodingScheme ?? '', STATE_LABEL[g.state], g.officialWording ? 'official wording, the terms of the curriculum apply' : '', g.verdict === 'ALLOW_FULL' ? '' : `license: ${g.licence}`].filter(Boolean).join(' · ')}
                  </span>
                </span>
              </label>
            ))}
          </div>
          <label className="row" style={{ alignItems: 'flex-start', gap: 8, marginBottom: 10 }}>
            <input type="checkbox" checked={structure} onChange={(e) => setStructure(e.target.checked)} style={{ marginTop: 3 }} />
            <span style={{ fontSize: 13 }}>Also import the headings above these goals and the links between them</span>
          </label>
          <button className="btn btn-primary" onClick={importSelected} disabled={busy || selected.size === 0}>
            <Upload size={14} /> Import {selected.size || ''} selected goals as drafts
          </button>
        </div>
      )}
    </div>
  )
}

const sameWording = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? '').replace(/\s+/g, ' ').trim() === (b ?? '').replace(/\s+/g, ' ').trim()

// ---------------------------------------------------------------- FWU/MEM-Schule (DE) import

export function FwuImportPanel() {
  const { project, supabase, defaultBranchId } = useOutletContext<ProjectOutletContext>()
  const [landUri, setLandUri] = useState(FWU_STATES.find((x) => x.code === 'SN')!.iri)
  const [subjectFilter, setSubjectFilter] = useState('biolog')
  const [documents, setDocuments] = useState<FwuDocument[] | null>(null)
  const [selectedDoc, setSelectedDoc] = useState<FwuDocument | null>(null)
  const [candidates, setCandidates] = useState<FwuCandidate[]>([])
  const [keyword, setKeyword] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [gradeBand, setGradeBand] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice>(null)

  const search = async () => {
    setBusy(true); setNotice(null); setDocuments(null); setSelectedDoc(null); setCandidates([])
    try {
      const docs = await discoverDocuments(landUri, subjectFilter)
      setDocuments(docs)
      if (docs.length === 0) setNotice({ kind: 'bad', text: 'No documents matched that subject filter for this Bundesland.' })
    } catch (err) {
      setNotice({ kind: 'bad', text: err instanceof Error ? err.message : 'Could not reach the FWU-DE SPARQL endpoint.' })
    }
    setBusy(false)
  }

  const openDocument = async (doc: FwuDocument) => {
    setSelectedDoc(doc); setCandidates([]); setSelected(new Set())
    setBusy(true); setNotice(null)
    try {
      const items = await discoverContent(doc)
      setCandidates(items)
      if (items.length === 0) setNotice({ kind: 'bad', text: 'No fine-grained Lernziel content found in this document.' })
    } catch (err) {
      setNotice({ kind: 'bad', text: err instanceof Error ? err.message : 'Could not query this document’s content.' })
    }
    setBusy(false)
  }

  const filtered = keyword.trim()
    ? candidates.filter((c) => c.label.toLowerCase().includes(keyword.trim().toLowerCase()))
    : candidates

  const toggle = (uri: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(uri)) next.delete(uri)
      else next.add(uri)
      return next
    })
  }

  const land = FWU_STATES.find((l) => l.iri === landUri)!

  const importSelected = async () => {
    if (selected.size === 0) return
    setBusy(true); setNotice(null)
    try {
      const rows = candidates
        .filter((c) => selected.has(c.uri))
        .map((c) => {
          const grades = gradeBand.trim() || gradeBandFrom(c.grades)
          const subject = c.document.subjects[0]?.label ?? subjectFilter
          const item: CanonicalCurriculumItem = {
            sourceFormat: 'fwu-lehrplan-ontologie',
            sourceRef: {
              individualUri: c.uri,
              documentUri: c.document.uri,
              documentTitle: c.document.title,
              landOntology: land.label,
              schoolTypes: c.document.schoolTypes,
              subjects: c.document.subjects,
              grades: c.grades,
              headings: c.path,
            },
            jurisdiction: land.jurisdiction,
            language: 'de',
            subject,
            gradeBand: grades || undefined,
            fullStatement: c.label,
            concepts: [],
            rights: {
              content_license: FWU_LICENCE.content_license,
              rights_holder: FWU_LICENCE.rights_holder,
              license_or_rights_note: FWU_LICENCE.license_or_rights_note,
              rights_status: FWU_LICENCE.rights_status,
            },
            provenance: { ingestedFrom: 'fwu-lehrplan-ontologie', ingestedAt: todayIso(), importedVia: 'openlpm-import-ui', conceptTagged: false },
          }
          return {
            project_id: project.id,
            branch_id: defaultBranchId,
            object_type: 'performance_indicator' as const,
            title: c.label.slice(0, 90),
            description: c.label,
            grade_band: grades || null,
            subject_area: subject,
            content: item,
            schema_version: 'fwu-lehrplan-ontologie-v2',
            status: 'draft' as const,
          }
        })
      const { error } = await supabase.from('lpm_data_objects').insert(rows)
      if (error) throw error
      setNotice({ kind: 'ok', text: `Imported ${rows.length} item(s) as drafts. Review and accept them from Browse.` })
      setSelected(new Set())
    } catch (err) {
      setNotice({ kind: 'bad', text: err instanceof Error ? err.message : 'Import failed.' })
    }
    setBusy(false)
  }

  return (
    <div>
      <p className="muted" style={{ marginBottom: 12 }}>
        Reads German curricula from FWU's public server (project MEM). It currently holds Bayern, Berlin,
        Rheinland-Pfalz and Sachsen. The data is shared under{' '}
        <a href={FWU_LICENCE.url} target="_blank" rel="noreferrer">{FWU_LICENCE.content_license}</a>: credit FWU,
        and share anything adapted from it on the same terms.
      </p>
      <NoticeBox notice={notice} onClear={() => setNotice(null)} />

      <div className="grid grid-3">
        <div className="field">
          <label>Bundesland</label>
          <select value={landUri} onChange={(e) => setLandUri(e.target.value)}>
            {FWU_STATES.map((l) => (
              <option key={l.iri} value={l.iri}>{l.label}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Subject filter</label>
          <input value={subjectFilter} onChange={(e) => setSubjectFilter(e.target.value)} placeholder="e.g. biolog" />
        </div>
        <div className="field" style={{ justifyContent: 'flex-end' }}>
          <button className="btn btn-primary" onClick={search} disabled={busy}>Search documents</button>
        </div>
      </div>

      {documents && documents.length > 0 && (
        <div className="card">
          <h3>Documents ({documents.length})</h3>
          {documents.map((d) => (
            <div key={d.uri} className="row" style={{ justifyContent: 'space-between', padding: '4px 0' }}>
              <span style={{ fontSize: 13 }}>
                {d.title}
                {d.schoolTypes.some((x) => x.label) && <span className="muted"> · {d.schoolTypes.map((x) => x.label).filter(Boolean).join(', ')}</span>}
                {d.grades.length > 0 && <span className="muted"> · grades {gradeBandFrom(d.grades)}</span>}
              </span>
              <button className="btn btn-mini" onClick={() => openDocument(d)} disabled={busy}>
                {selectedDoc?.uri === d.uri ? 'Selected' : 'Open'}
              </button>
            </div>
          ))}
        </div>
      )}

      {selectedDoc && candidates.length > 0 && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>{selectedDoc.title}</h3>
          <div className="grid grid-2">
            <div className="field">
              <label>Filter by keyword (optional)</label>
              <input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="e.g. Evolution" />
            </div>
            <div className="field">
              <label>Grade band label</label>
              <input value={gradeBand} onChange={(e) => setGradeBand(e.target.value)} placeholder="empty keeps each item's grade" />
            </div>
          </div>
          <p className="muted" style={{ fontSize: 12 }}>{filtered.length} of {candidates.length} items shown.</p>
          <div style={{ maxHeight: 320, overflowY: 'auto', marginBottom: 10 }}>
            {filtered.map((c) => (
              <label key={c.uri} className="row" style={{ alignItems: 'flex-start', gap: 8, padding: '4px 0' }}>
                <input type="checkbox" checked={selected.has(c.uri)} onChange={() => toggle(c.uri)} style={{ marginTop: 3 }} />
                <span style={{ fontSize: 13 }}>
                  {c.label}
                  <span className="muted" style={{ display: 'block', fontSize: 11 }}>
                    {[c.grades.length ? `grade ${gradeBandFrom(c.grades)}` : '', ...c.path].filter(Boolean).join(' › ')}
                  </span>
                </span>
              </label>
            ))}
          </div>
          <button className="btn btn-primary" onClick={importSelected} disabled={busy || selected.size === 0}>
            <Upload size={14} /> Import {selected.size || ''} selected item(s) as drafts
          </button>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- Upload a file

interface UploadedItem {
  key: string
  text: string
  raw: unknown
}

function detectItems(parsed: unknown, textField: string | null): { items: UploadedItem[]; kind: string; textFieldOptions: string[] } {
  // OpenLPM's own export shape (ExportPanel below) -- items[].content is
  // already a CanonicalCurriculumItem, or items[].description has the text.
  if (parsed && typeof parsed === 'object' && Array.isArray((parsed as any).items) && (parsed as any).exportedFrom === 'OpenLPM') {
    const arr = (parsed as any).items as any[]
    return {
      kind: 'OpenLPM export',
      textFieldOptions: [],
      items: arr.map((it, i) => ({
        key: String(i),
        text: it.content?.fullStatement ?? it.description ?? it.title ?? JSON.stringify(it),
        raw: it,
      })),
    }
  }
  // CASE CFPackage shape.
  if (parsed && typeof parsed === 'object' && Array.isArray((parsed as any).CFItems)) {
    const arr = (parsed as any).CFItems as any[]
    return {
      kind: 'CASE (CFPackage)',
      textFieldOptions: [],
      items: arr.map((it, i) => ({
        key: it.identifier ?? String(i),
        text: it.fullStatement ?? it.humanCodingScheme ?? JSON.stringify(it),
        raw: it,
      })),
    }
  }
  // Generic array of objects -- ask which field holds the item text.
  if (Array.isArray(parsed) && parsed.length > 0 && typeof parsed[0] === 'object') {
    const keys = Object.keys(parsed[0] as object)
    const field = textField && keys.includes(textField) ? textField : null
    return {
      kind: 'Generic JSON array',
      textFieldOptions: keys,
      items: field ? parsed.map((it, i) => ({ key: String(i), text: String((it as any)[field] ?? ''), raw: it })) : [],
    }
  }
  return { kind: 'Unrecognized', textFieldOptions: [], items: [] }
}

export function UploadImportPanel() {
  const { project, supabase, defaultBranchId } = useOutletContext<ProjectOutletContext>()
  const [fileName, setFileName] = useState('')
  const [parsed, setParsed] = useState<unknown>(null)
  const [textField, setTextField] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [gradeBand, setGradeBand] = useState('')
  const [subject, setSubject] = useState('')
  const [attribution, setAttribution] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice>(null)

  const onFile = async (file: File) => {
    setFileName(file.name); setParsed(null); setTextField(null); setSelected(new Set()); setNotice(null)
    try {
      const text = await file.text()
      setParsed(JSON.parse(text))
    } catch (err) {
      setNotice({ kind: 'bad', text: `Couldn't read that as JSON: ${err instanceof Error ? err.message : String(err)}` })
    }
  }

  const detected = parsed !== null ? detectItems(parsed, textField) : null

  const toggle = (key: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const selectAll = () => {
    if (!detected) return
    setSelected(new Set(detected.items.map((i) => i.key)))
  }

  const importSelected = async () => {
    if (!detected || selected.size === 0 || !confirmed) return
    setBusy(true); setNotice(null)
    try {
      const rows = detected.items
        .filter((i) => selected.has(i.key))
        .map((i) => {
          const item: CanonicalCurriculumItem = {
            sourceFormat: 'custom',
            sourceRef: { userSchemaId: fileName, sourceItemKey: i.key, mappingReviewed: false, attribution: attribution || null },
            jurisdiction: 'unspecified',
            language: 'unspecified',
            subject: subject || undefined,
            gradeBand: gradeBand || undefined,
            fullStatement: i.text,
            concepts: [],
            provenance: { ingestedFrom: 'custom', ingestedAt: todayIso(), importedVia: 'openlpm-import-ui', conceptTagged: false },
          }
          return {
            project_id: project.id,
            branch_id: defaultBranchId,
            object_type: 'performance_indicator' as const,
            title: i.text.slice(0, 90),
            description: i.text,
            grade_band: gradeBand || null,
            subject_area: subject || null,
            content: item,
            schema_version: 'custom-upload-v1',
            status: 'draft' as const,
          }
        })
      const { error } = await supabase.from('lpm_data_objects').insert(rows)
      if (error) throw error
      setNotice({ kind: 'ok', text: `Imported ${rows.length} item(s) as drafts. Review and accept them from Browse.` })
      setSelected(new Set())
    } catch (err) {
      setNotice({ kind: 'bad', text: err instanceof Error ? err.message : 'Import failed.' })
    }
    setBusy(false)
  }

  return (
    <div>
      <p className="muted" style={{ marginBottom: 12 }}>
        Upload your own file — a CASE package, an export from another OpenLPM project, or any JSON
        array of items. Nothing here has its license checked automatically, since it isn't coming
        from a known source — you're confirming that yourself before anything is imported.
      </p>
      <NoticeBox notice={notice} onClear={() => setNotice(null)} />

      <div className="field">
        <label>File (JSON)</label>
        <input type="file" accept=".json,application/json" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
      </div>

      {detected && (
        <div className="card">
          <p className="muted" style={{ fontSize: 12 }}>Detected: {detected.kind}</p>

          {detected.textFieldOptions.length > 0 && (
            <div className="field">
              <label>Which field holds each item's text?</label>
              <select value={textField ?? ''} onChange={(e) => setTextField(e.target.value || null)}>
                <option value="">Choose a field…</option>
                {detected.textFieldOptions.map((k) => (
                  <option key={k} value={k}>{k}</option>
                ))}
              </select>
            </div>
          )}

          {detected.items.length > 0 && (
            <>
              <div className="grid grid-2">
                <div className="field">
                  <label>Grade band label (optional)</label>
                  <input value={gradeBand} onChange={(e) => setGradeBand(e.target.value)} placeholder="e.g. 9-12" />
                </div>
                <div className="field">
                  <label>Subject (optional)</label>
                  <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. Biology" />
                </div>
              </div>
              <div className="field">
                <label>Where did this come from? (shown alongside anything imported)</label>
                <input value={attribution} onChange={(e) => setAttribution(e.target.value)} placeholder="e.g. Texas TEKS, downloaded from tea.texas.gov 2026-09" />
              </div>

              <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
                <p className="muted" style={{ fontSize: 12, margin: 0 }}>{detected.items.length} item(s) found.</p>
                <button className="btn btn-mini" onClick={selectAll} type="button">Select all</button>
              </div>
              <div style={{ maxHeight: 320, overflowY: 'auto', marginBottom: 10 }}>
                {detected.items.map((it) => (
                  <label key={it.key} className="row" style={{ alignItems: 'flex-start', gap: 8, padding: '4px 0' }}>
                    <input type="checkbox" checked={selected.has(it.key)} onChange={() => toggle(it.key)} style={{ marginTop: 3 }} />
                    <span style={{ fontSize: 13 }}>{it.text.slice(0, 200)}</span>
                  </label>
                ))}
              </div>

              <label className="row" style={{ alignItems: 'flex-start', gap: 8, marginBottom: 10 }}>
                <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} style={{ marginTop: 3 }} />
                <span style={{ fontSize: 12.5 }}>
                  I've checked that I have the right to bring this content into this project (my own work, or
                  something whose license I've verified myself).
                </span>
              </label>

              <button className="btn btn-primary" onClick={importSelected} disabled={busy || selected.size === 0 || !confirmed}>
                <Upload size={14} /> Import {selected.size || ''} selected item(s) as drafts
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- Export

export function ExportPanel() {
  const { project, supabase } = useOutletContext<ProjectOutletContext>()
  const [busy, setBusy] = useState(false)
  const [onlyAccepted, setOnlyAccepted] = useState(false)
  const [notice, setNotice] = useState<Notice>(null)

  const run = async (work: () => Promise<string>) => {
    setBusy(true); setNotice(null)
    try { setNotice({ kind: 'ok', text: await work() }) } catch (err) {
      setNotice({ kind: 'bad', text: err instanceof Error ? err.message : 'The export did not work.' })
    }
    setBusy(false)
  }

  const readPackage = async () => {
    const goals = await allRows<ExportGoal>((from, to) => supabase
      .from('lpm_data_objects').select('id, object_type, title, description, grade_band, subject_area, content, status, updated_at, created_at')
      .eq('project_id', project.id).order('created_at').order('id').range(from, to))
    const connections = await allRows<ExportConnection>((from, to) => supabase
      .from('lpm_connections').select('id, from_object_id, to_object_id, relation_type, status, rationale, created_at')
      .eq('project_id', project.id).order('id').range(from, to))
    const headingGoals = await allRows<{ node_id: string; data_object_id: string }>((from, to) => supabase
      .from('curriculum_repository_node_goals').select('node_id, data_object_id')
      .eq('project_id', project.id).order('node_id').order('data_object_id').range(from, to))
    const headings: ExportHeading[] = []
    if (headingGoals.length) {
      // The headings belong to the official curriculum, which is kept in a separate project.
      const { data, error } = await supabase.from('curriculum_repository_structure_nodes').select('project_id').eq('id', headingGoals[0].node_id).maybeSingle()
      if (error) throw error
      if (data) headings.push(...await allRows<ExportHeading>((from, to) => supabase
        .from('curriculum_repository_structure_nodes').select('id, parent_id, level, label_de, label_en, grade_band, sort_order, updated_at')
        .eq('project_id', data.project_id).order('id').range(from, to)))
    }
    const { pkg, summary } = buildCasePackage({ project, goals, connections, headings, headingGoals, onlyAccepted, now: new Date().toISOString() })
    if (summary.goals === 0) throw new Error('This project has no learning goals to export.')
    return { pkg, summary }
  }

  const exportCase = () => run(async () => {
    const { pkg, summary } = await readPackage()
    downloadBlob(new Blob([JSON.stringify(pkg, null, 2)], { type: 'application/json' }), `${project.slug}-case-${todayIso()}.json`)
    const { assessments, archived, notAccepted, proposedLinks } = summary.leftOut
    const out = [assessments && `${assessments} assessment tasks`, archived && `${archived} archived or rejected goals`, notAccepted && `${notAccepted} drafts`, proposedLinks && `${proposedLinks} links that wait for review`].filter(Boolean)
    return `Exported ${summary.goals} entries${summary.headings ? `, ${summary.headings} curriculum headings` : ''} and ${summary.links} links.${out.length ? ` Left out: ${out.join(', ')}.` : ''}`
  })

  const exportTable = () => run(async () => {
    const rows = caseTable((await readPackage()).pkg)
    downloadBlob(await rowsToXlsxBlob(rows, TABLE_COLUMNS), `${project.slug}-goals-${todayIso()}.xlsx`)
    return `Exported a table with ${rows.length} learning goals.`
  })

  const exportJson = () => run(async () => {
    const items = await allRows<Record<string, unknown>>((from, to) => supabase
      .from('lpm_data_objects').select('title, description, grade_band, subject_area, content, status, created_at')
      .eq('project_id', project.id).order('created_at', { ascending: true }).order('id').range(from, to))
    const payload = { exportedFrom: 'OpenLPM', project: { slug: project.slug, name: project.name }, exportedAt: todayIso(), itemCount: items.length, items }
    downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), `${project.slug}-openlpm-export-${todayIso()}.json`)
    return `Exported ${items.length} entries.`
  })

  return (
    <div>
      <NoticeBox notice={notice} onClear={() => setNotice(null)} />
      <div className="card">
        <h3>CASE file</h3>
        <p className="muted">
          An international format for learning goals and standards. Other platforms that support CASE and other OpenLPM
          installations can read the file. It contains the goals, their order and links, the grades and the license.
        </p>
        <p className="muted">License of this project: {projectLicence(project).title}. You can change it in the project settings.</p>
        <label className="row" style={{ alignItems: 'flex-start', gap: 8, marginBottom: 10 }}>
          <input type="checkbox" checked={onlyAccepted} onChange={(e) => setOnlyAccepted(e.target.checked)} style={{ marginTop: 3 }} />
          <span style={{ fontSize: 13 }}>Leave out goals that are still drafts</span>
        </label>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-primary" onClick={exportCase} disabled={busy}>
            <Download size={14} /> Export as CASE file
          </button>
          <button className="btn" onClick={exportTable} disabled={busy}>
            <Download size={14} /> Export as Excel table
          </button>
        </div>
        <p className="muted" style={{ fontSize: 12, margin: '8px 0 0' }}>
          The Excel table has the levels subject, strand, grade, standard and benchmark. Use it for school planning
          platforms that load the standards of a school from a table.
        </p>
      </div>
      <div className="card">
        <h3>OpenLPM file</h3>
        <p className="muted">Contains every field of the goals in this project as JSON. Links between goals are only in the CASE file.</p>
        <button className="btn" onClick={exportJson} disabled={busy}>
          <Download size={14} /> Export as OpenLPM file
        </button>
      </div>
    </div>
  )
}
