// The parts of the FWU curriculum import that need no browser and no database:
// the queries, and turning their rows into curriculum items. scripts/health and
// the tests use the same code as the app. Endpoint, states and licence come
// from fwu-contract.json.
import contract from './fwu-contract.json'

export const FWU_CONTRACT = contract

const LP = 'https://w3id.org/lehrplan/ontology/'
const PREFIXES = `PREFIX lp: <${LP}> PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>`
const CLASS_LEHRPLAN = 'lp:LP_0000438'
const PROP_STATE = 'lp:LP_0000029'
const PROP_SCHOOL_TYPE = 'lp:LP_0000812'
const PROP_SUBJECT = 'lp:LP_0000537'
const PROP_GRADE = 'lp:LP_0000026'
const PROP_FUNCTION = 'lp:LP_0000483'
const PROP_PART = 'lp:LP_0000565'
/** "Describes a competency" and "describes learning content". */
const CONTENT_FUNCTIONS = [`${LP}LP_0000479`, `${LP}LP_0000480`]
/** The server stops a result at this many rows. */
export const ROW_LIMIT = 10000

export type SparqlRow = Record<string, { value: string }>
export type SparqlRun = (query: string) => Promise<SparqlRow[]>

export interface Named {
  uri: string
  label: string
}

export interface FwuDocument {
  uri: string
  title: string
  schoolTypes: Named[]
  subjects: Named[]
  grades: number[]
}

export interface FwuCandidate {
  uri: string
  label: string
  /** Headings between the curriculum and this item, outermost first. */
  path: string[]
  /** The item's own grades, or those of the nearest heading above it. Empty when the data states none. */
  grades: number[]
  document: FwuDocument
}

export async function fetchSparql(query: string, endpoint: string = contract.endpoint): Promise<SparqlRow[]> {
  // A form-encoded POST with only an Accept header needs no preflight request.
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { Accept: 'application/sparql-results+json' },
    body: new URLSearchParams({ query }),
  })
  if (!res.ok) throw new Error(`FWU's curriculum server answered ${res.status}. Try again in a few minutes.`)
  const data = await res.json()
  return (data?.results?.bindings ?? []) as SparqlRow[]
}

export function escapeLiteral(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ')
}

const ENTITIES: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", shy: '', ndash: '\u2013', mdash: '\u2014' }

/** Curriculum text as plain text: some states' data still carries HTML entities and tags. */
export function cleanLabel(text: string): string {
  return text
    .replace(/<\/?(?:p|br|div|span|em|strong|b|i|u|ul|ol|li|sup|sub|a)\b[^>]*>/gi, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&([a-z]+);/gi, (all, name) => ENTITIES[name.toLowerCase()] ?? all)
    .replace(/\u00ad/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function gradeFromIri(iri: string | undefined): number | null {
  const m = iri?.match(/LP_2000(\d{3})$/)
  return m ? Number(m[1]) : null
}

/** "5" or "5-6", as OpenLPM writes a grade band. */
export function gradeBandFrom(grades: number[]): string {
  if (grades.length === 0) return ''
  const lo = Math.min(...grades)
  const hi = Math.max(...grades)
  return lo === hi ? String(lo) : `${lo}-${hi}`
}

/** A retired address rewritten to the current form. The result still has to be checked against the server. */
export function currentAddress(address: string): string {
  const rule = contract.retiredAddresses.find((r) => address.startsWith(r.from))
  return rule ? rule.to + address.slice(rule.from.length) : address
}

const addNamed = (list: Named[], uri: string | undefined, label: string | undefined) => {
  // Some school types have no name on the server (Saxony's vocational ones). The name stays empty rather than showing a code.
  if (uri && !list.some((x) => x.uri === uri)) list.push({ uri, label: label ? cleanLabel(label) : '' })
}
const addGrade = (list: number[], iri: string | undefined) => {
  const g = gradeFromIri(iri)
  if (g !== null && !list.includes(g)) list.push(g)
}

function planQuery(select: string): string {
  return `${PREFIXES}
SELECT DISTINCT ?plan ?title ?school ?schoolLabel ?subject ?subjectLabel ?grade WHERE {
  ${select}
  OPTIONAL { ?plan ${PROP_SCHOOL_TYPE} ?school . OPTIONAL { ?school rdfs:label ?schoolLabel } }
  OPTIONAL { ?plan ${PROP_SUBJECT} ?subject . OPTIONAL { ?subject rdfs:label ?subjectLabel } }
  OPTIONAL { ?plan ${PROP_GRADE} ?grade }
}`
}

export function documentsQuery(stateIri: string, subjectFilter: string): string {
  const needle = escapeLiteral(subjectFilter.trim().toLowerCase())
  return planQuery(`?plan a ${CLASS_LEHRPLAN} ; ${PROP_STATE} <${stateIri}> ; rdfs:label ?title .
  FILTER(CONTAINS(LCASE(STR(?title)), "${needle}"))`)
}

/** The same facts for curricula already known by their addresses. */
export function documentsByAddressQuery(planIris: string[]): string {
  const values = planIris.map((i) => `<${i}>`).join(' ')
  return planQuery(`VALUES ?plan { ${values} }
  ?plan a ${CLASS_LEHRPLAN} ; rdfs:label ?title .`)
}

export function assembleDocuments(rows: SparqlRow[]): FwuDocument[] {
  const docs = new Map<string, FwuDocument>()
  for (const r of rows) {
    const uri = r.plan.value
    let d = docs.get(uri)
    if (!d) docs.set(uri, (d = { uri, title: cleanLabel(r.title.value), schoolTypes: [], subjects: [], grades: [] }))
    addNamed(d.schoolTypes, r.school?.value, r.schoolLabel?.value)
    addNamed(d.subjects, r.subject?.value, r.subjectLabel?.value)
    addGrade(d.grades, r.grade?.value)
  }
  for (const d of docs.values()) d.grades.sort((a, b) => a - b)
  return [...docs.values()].sort((a, b) => a.title.localeCompare(b.title, 'de'))
}

export function contentQuery(planIri: string): string {
  return `${PREFIXES}
SELECT DISTINCT ?parent ?element ?label ?grade ?function WHERE {
  <${planIri}> ${PROP_PART}* ?parent . ?parent ${PROP_PART} ?element .
  ?element rdfs:label ?label .
  OPTIONAL { ?element ${PROP_GRADE} ?grade }
  OPTIONAL { ?element ${PROP_FUNCTION} ?function }
}`
}

/** The competency and content items of one curriculum, each with its headings and grades. */
export function assembleItems(rows: SparqlRow[], document: FwuDocument): FwuCandidate[] {
  interface Node { label: string; parent: string; grades: number[]; isContent: boolean }
  const nodes = new Map<string, Node>()
  for (const r of rows) {
    const uri = r.element.value
    let n = nodes.get(uri)
    if (!n) nodes.set(uri, (n = { label: cleanLabel(r.label.value), parent: r.parent.value, grades: [], isContent: false }))
    addGrade(n.grades, r.grade?.value)
    if (r.function && CONTENT_FUNCTIONS.includes(r.function.value)) n.isContent = true
  }
  const items: FwuCandidate[] = []
  for (const [uri, node] of nodes) {
    if (!node.isContent) continue
    const path: string[] = []
    let grades = node.grades
    const seen = new Set([uri])
    for (let up = node.parent; up !== document.uri && !seen.has(up); ) {
      seen.add(up)
      const parent = nodes.get(up)
      if (!parent) break
      if (parent.label !== 'Start') path.unshift(parent.label)
      if (grades.length === 0) grades = parent.grades
      up = parent.parent
    }
    items.push({ uri, label: node.label, path, grades: [...grades].sort((a, b) => a - b), document })
  }
  return items.sort((a, b) => a.path.join('/').localeCompare(b.path.join('/'), 'de') || a.label.localeCompare(b.label, 'de'))
}

export async function discoverDocumentsWith(run: SparqlRun, stateIri: string, subjectFilter: string): Promise<FwuDocument[]> {
  return assembleDocuments(await run(documentsQuery(stateIri, subjectFilter)))
}

export async function discoverContentWith(run: SparqlRun, document: FwuDocument): Promise<FwuCandidate[]> {
  const rows = await run(contentQuery(document.uri))
  if (rows.length >= ROW_LIMIT) throw new Error('This curriculum is too large to read in one request, so the list would be incomplete.')
  return assembleItems(rows, document)
}
