import { useState } from 'react'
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
  leafCfItems,
  type CfDocumentSummary,
  type CfPackage,
} from '@/lib/importers/caseDirect'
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

export function DirectCaseImportPanel() {
  const { project, supabase, defaultBranchId } = useOutletContext<ProjectOutletContext>()
  const [input, setInput] = useState('')
  const [documents, setDocuments] = useState<CfDocumentSummary[] | null>(null)
  const [base, setBase] = useState('')
  const [pkg, setPkg] = useState<CfPackage | null>(null)
  const [keyword, setKeyword] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [gradeBand, setGradeBand] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice>(null)

  const load = async () => {
    setBusy(true); setNotice(null); setDocuments(null); setPkg(null); setSelected(new Set())
    try {
      if (/\/CFPackages\//.test(input)) {
        setPkg(await fetchCfPackage(input.trim()))
      } else {
        const { base: b, documents: docs } = await listCfDocuments(input)
        setBase(b)
        setDocuments(docs)
      }
    } catch (err) {
      setNotice({ kind: 'bad', text: err instanceof Error ? err.message : 'Could not reach that CASE API.' })
    }
    setBusy(false)
  }

  const openDocument = async (doc: CfDocumentSummary) => {
    setBusy(true); setNotice(null); setPkg(null); setSelected(new Set())
    try {
      setPkg(await fetchCfPackage(cfPackageUrl(base, doc.identifier)))
    } catch (err) {
      setNotice({ kind: 'bad', text: err instanceof Error ? err.message : 'Could not load that document.' })
    }
    setBusy(false)
  }

  const verdict = pkg ? classifyCfLicense(pkg.CFDocument.licenseURI) : null
  const leaves = pkg ? leafCfItems(pkg) : []
  const filtered = keyword.trim() ? leaves.filter((i) => i.fullStatement.toLowerCase().includes(keyword.trim().toLowerCase())) : leaves

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const importSelected = async () => {
    if (!pkg || verdict !== 'ALLOW_FULL' || selected.size === 0) return
    setBusy(true); setNotice(null)
    try {
      const rows = leaves.filter((i) => selected.has(i.identifier)).map((i) => {
        const item: CanonicalCurriculumItem = {
          sourceFormat: 'case',
          sourceRef: {
            documentUri: pkg.CFDocument.officialSourceURL ?? null,
            itemIdentifier: i.identifier,
            licenseVerdict: 'ALLOW_FULL',
            license: pkg.CFDocument.licenseURI,
          },
          jurisdiction: 'unspecified',
          language: 'en',
          subject: pkg.CFDocument.subject?.[0],
          gradeBand: gradeBand || undefined,
          fullStatement: i.fullStatement,
          concepts: [],
          provenance: { ingestedFrom: 'case', ingestedAt: todayIso(), importedVia: 'openlpm-import-ui', conceptTagged: false },
        }
        return {
          project_id: project.id,
          branch_id: defaultBranchId,
          object_type: 'performance_indicator' as const,
          title: i.fullStatement.slice(0, 90),
          description: i.fullStatement,
          grade_band: gradeBand || null,
          subject_area: pkg.CFDocument.subject?.[0] ?? null,
          content: item,
          schema_version: 'case-direct-v1',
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
        Paste a state's own CASE hosting — its real license, straight from the publisher, is the
        only thing this path trusts for full-text import. Known example: Virginia hosts its own at{' '}
        <code>va.satchelcommons.com</code> — paste that to see everything it publishes, or paste a
        full <code>.../CFPackages/&lt;id&gt;</code> URL directly.
      </p>
      <NoticeBox notice={notice} onClear={() => setNotice(null)} />

      <div className="row" style={{ gap: 8, marginBottom: 12 }}>
        <input
          style={{ flex: 1 }}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="e.g. va.satchelcommons.com, or a full CFPackages URL"
        />
        <button className="btn btn-primary" onClick={load} disabled={busy || !input.trim()}>Load</button>
      </div>

      {documents && (
        <div className="card">
          <h3>Documents ({documents.length})</h3>
          {documents.map((d) => {
            const v = classifyCfLicense(d.licenseURI)
            return (
              <div key={d.identifier} className="row" style={{ justifyContent: 'space-between', padding: '4px 0' }}>
                <span style={{ fontSize: 13 }}>
                  {d.title} <Chip status={v.toLowerCase()} />
                </span>
                <button className="btn btn-mini" onClick={() => openDocument(d)} disabled={busy}>Open</button>
              </div>
            )
          })}
        </div>
      )}

      {pkg && verdict && (
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <h3 style={{ margin: 0 }}>{pkg.CFDocument.title}</h3>
            <Chip status={verdict.toLowerCase()} />
          </div>
          <p className="muted" style={{ fontSize: 12 }}>
            License, straight from the publisher: {pkg.CFDocument.licenseURI?.title ?? 'none stated'}
          </p>

          {verdict !== 'ALLOW_FULL' ? (
            <div className="notice notice-bad">
              {verdict === 'BLOCKED'
                ? 'The publisher’s own license doesn’t allow reusing this wording, so it can’t be imported.'
                : 'This license isn’t clearly open, so real wording can’t be imported automatically.'}
            </div>
          ) : (
            <>
              <div className="grid grid-2">
                <div className="field">
                  <label>Filter by keyword (optional)</label>
                  <input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="e.g. evolution" />
                </div>
                <div className="field">
                  <label>Grade band label</label>
                  <input value={gradeBand} onChange={(e) => setGradeBand(e.target.value)} placeholder="e.g. 9-12" />
                </div>
              </div>
              <p className="muted" style={{ fontSize: 12 }}>{filtered.length} of {leaves.length} items shown.</p>
              <div style={{ maxHeight: 320, overflowY: 'auto', marginBottom: 10 }}>
                {filtered.map((i) => (
                  <label key={i.identifier} className="row" style={{ alignItems: 'flex-start', gap: 8, padding: '4px 0' }}>
                    <input type="checkbox" checked={selected.has(i.identifier)} onChange={() => toggle(i.identifier)} style={{ marginTop: 3 }} />
                    <span style={{ fontSize: 13 }}>{i.fullStatement}</span>
                  </label>
                ))}
              </div>
              <button className="btn btn-primary" onClick={importSelected} disabled={busy || selected.size === 0}>
                <Upload size={14} /> Import {selected.size || ''} selected item(s) as drafts
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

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
              <input value={gradeBand} onChange={(e) => setGradeBand(e.target.value)} placeholder="leave empty to keep each item's own grade" />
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
  const [notice, setNotice] = useState<Notice>(null)

  const exportProject = async () => {
    setBusy(true); setNotice(null)
    try {
      const { data, error } = await supabase
        .from('lpm_data_objects')
        .select('title, description, grade_band, subject_area, content, status, created_at')
        .eq('project_id', project.id)
        .order('created_at', { ascending: true })
      if (error) throw error

      const payload = {
        exportedFrom: 'OpenLPM',
        project: { slug: project.slug, name: project.name },
        exportedAt: todayIso(),
        itemCount: data?.length ?? 0,
        items: data ?? [],
      }
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${project.slug}-openlpm-export-${todayIso()}.json`
      a.click()
      URL.revokeObjectURL(url)
      setNotice({ kind: 'ok', text: `Exported ${payload.itemCount} item(s).` })
    } catch (err) {
      setNotice({ kind: 'bad', text: err instanceof Error ? err.message : 'Export failed.' })
    }
    setBusy(false)
  }

  return (
    <div>
      <p className="muted" style={{ marginBottom: 12 }}>
        Downloads every curriculum item in this project as a single JSON file, in the same
        canonical shape used across the OpenEvo ecosystem — importable into another OpenLPM
        project, or read by any tool that understands plain JSON.
      </p>
      <NoticeBox notice={notice} onClear={() => setNotice(null)} />
      <button className="btn btn-primary" onClick={exportProject} disabled={busy}>
        <Download size={14} /> Export this project as JSON
      </button>
    </div>
  )
}
