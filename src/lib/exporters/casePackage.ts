// Writes a project's curriculum model as a CASE v1.1 package (1EdTech Competencies and Academic
// Standards Exchange), so that other platforms and other OpenLPM installations can read it.
// Pure functions without network or database access: scripts/test_case_exchange.mjs checks the
// result against the official JSON schema.
import { uuidFromName } from '../uuid'

export interface ExportProject {
  id: string
  slug: string
  name: string
  description?: string | null
  working_languages?: string[] | null
  content_license?: string | null
  content_license_note?: string | null
}

export interface ExportGoal {
  id: string
  object_type: string
  title: string
  description: string | null
  grade_band: string | null
  subject_area: string | null
  content: unknown
  status: string | null
  updated_at?: string | null
  created_at?: string | null
}

export interface ExportConnection {
  id: string
  from_object_id: string
  to_object_id: string
  relation_type: string
  status: string
  rationale?: string | null
  created_at?: string | null
}

/** A heading of an official curriculum (curriculum_repository_structure_nodes). */
export interface ExportHeading {
  id: string
  parent_id: string | null
  level: string
  label_de: string | null
  label_en: string | null
  grade_band: string | null
  sort_order?: number | null
  updated_at?: string | null
}

export interface ExportInput {
  project: ExportProject
  goals: ExportGoal[]
  connections: ExportConnection[]
  headings?: ExportHeading[]
  headingGoals?: { node_id: string; data_object_id: string }[]
  onlyAccepted?: boolean
  /** The moment of the export, as an ISO date and time. */
  now: string
}

export interface ExportSummary {
  goals: number
  headings: number
  links: number
  leftOut: { assessments: number; archived: number; notAccepted: number; proposedLinks: number }
}

type Json = Record<string, unknown>

const asObject = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})
const asText = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()
const urn = (id: string) => `urn:uuid:${id}`

const TYPE_NAME: Record<string, string> = { strand: 'Strand', substrand: 'Substrand', performance_indicator: 'Learning goal' }
const TYPE_TEXT: Record<string, string> = {
  Strand: 'A main line of a curriculum or learning progression model.',
  Substrand: 'A part of a strand.',
  'Learning goal': 'What learners should know, understand or be able to do.',
  'Curriculum heading': 'A heading of an official curriculum under which learning goals are listed.',
}

/** CASE has ten kinds of links. Every OpenLPM link keeps its original name beside the CASE kind. */
const BEFORE = new Set(['enables', 'prerequisiteof', 'foundationalto', 'precedes', 'enablesscience', 'leadsto'])
const AFTER = new Set(['requires', 'dependson', 'buildson', 'builton', 'hasprerequisite'])
export function caseLinkKind(relation: string): { kind: 'isChildOf' | 'isPartOf' | 'exactMatchOf' | 'precedes' | 'isRelatedTo'; reversed: boolean } {
  const r = relation.toLowerCase().replace(/[^a-z]/g, '')
  if (r === 'ischildof') return { kind: 'isChildOf', reversed: false }
  if (r === 'ispartof' || r === 'partof') return { kind: 'isPartOf', reversed: false }
  if (r === 'exactmatch' || r === 'exactmatchof') return { kind: 'exactMatchOf', reversed: false }
  if (BEFORE.has(r)) return { kind: 'precedes', reversed: false }
  if (AFTER.has(r)) return { kind: 'precedes', reversed: true }
  return { kind: 'isRelatedTo', reversed: false }
}

/** "5/6" gives 05 and 06, "K-2" gives KG, 01 and 02. A band without grades gives an empty list. */
export function educationLevels(band: string | null | undefined): string[] {
  const out = new Set<string>()
  const code = (n: number) => (n === 0 ? 'KG' : String(n).padStart(2, '0'))
  for (const part of (band ?? '').split(/[,;/+]|\band\b|\bund\b/i)) {
    const m = part.trim().match(/^(?:grades?|klassen?(?:stufen?)?)?\s*(K|\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?$/i)
    if (!m) continue
    const from = /k/i.test(m[1]) ? 0 : Number(m[1])
    const to = m[2] ? Number(m[2]) : from
    if (from > 13 || to > 13 || to < from) continue
    for (let n = from; n <= to; n++) out.add(code(n))
  }
  return [...out]
}

interface Licence { title: string; uri: string; text: string }
const CC: Record<string, Licence> = {
  'by-nc-sa': { title: 'CC BY-NC-SA 4.0', uri: 'https://creativecommons.org/licenses/by-nc-sa/4.0/', text: 'Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International' },
  'by-sa': { title: 'CC BY-SA 4.0', uri: 'https://creativecommons.org/licenses/by-sa/4.0/', text: 'Creative Commons Attribution-ShareAlike 4.0 International' },
  by: { title: 'CC BY 4.0', uri: 'https://creativecommons.org/licenses/by/4.0/', text: 'Creative Commons Attribution 4.0 International' },
  zero: { title: 'CC0 1.0', uri: 'https://creativecommons.org/publicdomain/zero/1.0/', text: 'Creative Commons Zero 1.0 Universal' },
}

/** The licence of a project's work. A project without an entry uses the OpenLPM default. */
export function projectLicence(p: Pick<ExportProject, 'content_license' | 'content_license_note'>): Licence {
  if (!p.content_license) return CC['by-nc-sa']
  if (p.content_license === 'cc-by-4.0') return CC.by
  if (p.content_license === 'cc0-1.0') return CC.zero
  if (p.content_license === 'all-rights-reserved') return { title: 'All rights reserved', uri: urn(uuidFromName('licence:all-rights-reserved')), text: 'All rights reserved' }
  return namedLicence(asText(p.content_license_note) || 'Licence stated by the project')
}

/** A licence stated in words. A Creative Commons licence at the start of the text gets its web address. */
function namedLicence(words: string, address = ''): Licence {
  const m = words.match(/^CC[ -]?(BY-NC-SA|BY-SA|BY|0)\b(?!-)/i)
  if (m) {
    const known = CC[m[1] === '0' ? 'zero' : m[1].toLowerCase()]
    return { ...known, text: words }
  }
  return { title: oneLine(words).slice(0, 120), uri: address || urn(uuidFromName(`licence:${words}`)), text: words }
}

/** The terms an imported or quoted text brought with it. They go before the licence of the project. */
function goalLicence(content: Json): Licence | null {
  const rights = asObject(content.rights)
  const words = asText(rights.content_license) || asText(rights.declared_license)
  if (words) {
    const l = namedLicence(words, asText(rights.license_url))
    const note = asText(rights.license_or_rights_note) || asText(rights.rights_note)
    return note ? { ...l, text: note } : l
  }
  const src = asObject(asObject(content.sourceRef).license)
  const title = asText(src.title), uri = asText(src.uri)
  return title || uri ? { title: title || uri, uri: uri || urn(uuidFromName(`licence:${title}`)), text: title || uri } : null
}

/** The wording of a goal: the official or imported text if there is one, then the description, then the title. */
export function goalStatement(g: Pick<ExportGoal, 'title' | 'description' | 'content'>): string {
  const c = asObject(g.content)
  return asText(g.description) || asText(c.fullStatement) || asText(c.originaltext) || g.title
}

/** The address of a goal in the source it was imported from, if it has one. */
function originOf(content: Json): { identifier: string; uri: string } | null {
  const s = asObject(content.sourceRef)
  const id = asText(s.itemIdentifier), uri = asText(s.itemUri) || asText(s.individualUri)
  if (!id && !uri) return null
  return { identifier: id || uri, uri: uri || urn(id) }
}

const time = (...v: (string | null | undefined)[]) => {
  const d = new Date(v.find(Boolean) ?? 0)
  return (Number.isNaN(d.getTime()) ? new Date(0) : d).toISOString().replace(/\.\d+Z$/, 'Z')
}

export function buildCasePackage(input: ExportInput): { pkg: Json; summary: ExportSummary } {
  const { project, connections, now } = input
  const language = project.working_languages?.length === 1 ? project.working_languages[0] : undefined
  const leftOut = { assessments: 0, archived: 0, notAccepted: 0, proposedLinks: 0 }
  const goals = input.goals.filter((g) => {
    if (g.status === 'archived' || g.status === 'rejected') { leftOut.archived++; return false }
    if (!TYPE_NAME[g.object_type]) { leftOut.assessments++; return false }
    if (input.onlyAccepted && g.status !== 'accepted') { leftOut.notAccepted++; return false }
    return true
  })
  const kept = new Set(goals.map((g) => g.id))
  const stamp = time(now)
  const documentLink = { title: project.name, identifier: project.id, uri: urn(project.id) }

  const licences = new Map<string, { title: string; identifier: string; uri: string }>()
  const CFLicenses: Json[] = []
  const licenceLink = (l: Licence) => {
    const key = `${l.uri}|${l.text}`
    const known = licences.get(key)
    if (known) return known
    const link = { title: l.title, identifier: uuidFromName(`licence:${key}`), uri: l.uri }
    licences.set(key, link)
    CFLicenses.push({ ...link, licenseText: l.text, lastChangeDateTime: stamp })
    return link
  }
  const usedTypes = new Set<string>()
  const typeLink = (name: string) => {
    usedTypes.add(name)
    const identifier = uuidFromName(`openlpm-item-type:${name}`)
    return { title: name, identifier, uri: urn(identifier) }
  }

  // Headings of an official curriculum, only those above a goal of this package.
  const headingById = new Map((input.headings ?? []).map((h) => [h.id, h]))
  const usedHeadings = new Set<string>()
  const headingGoals = (input.headingGoals ?? []).filter((x) => kept.has(x.data_object_id) && headingById.has(x.node_id))
  for (const { node_id } of headingGoals) {
    for (let h = headingById.get(node_id); h && !usedHeadings.has(h.id); h = h.parent_id ? headingById.get(h.parent_id) : undefined) usedHeadings.add(h.id)
  }
  const headings = [...usedHeadings].map((id) => headingById.get(id)!)
  const headingText = (h: ExportHeading) => oneLine((language === 'en' ? h.label_en ?? h.label_de : h.label_de ?? h.label_en) ?? h.level)

  const documentLicence = licenceLink(projectLicence(project))
  const CFItems: Json[] = []
  const link = (title: string, id: string) => ({ title: oneLine(title).slice(0, 120), identifier: id, uri: urn(id), targetType: 'CASE' })
  const nodeLink = new Map<string, ReturnType<typeof link>>()

  for (const h of headings) {
    const text = headingText(h)
    nodeLink.set(h.id, link(text, h.id))
    const levels = educationLevels(h.grade_band)
    CFItems.push({
      identifier: h.id, uri: urn(h.id), fullStatement: text, CFItemType: 'Curriculum heading', CFItemTypeURI: typeLink('Curriculum heading'),
      ...(language ? { language } : {}), ...(levels.length ? { educationLevel: levels } : {}),
      lastChangeDateTime: time(h.updated_at, now), extensions: { openlpm: { level: h.level } },
    })
  }

  const CFAssociations: Json[] = []
  const associate = (key: string, kind: string, origin: ReturnType<typeof link>, destination: Json, extra: Json = {}, when?: string | null) => {
    const identifier = uuidFromName(`openlpm-association:${key}`)
    CFAssociations.push({ identifier, associationType: kind, uri: urn(identifier), originNodeURI: origin, destinationNodeURI: destination, lastChangeDateTime: time(when, now), ...extra })
  }

  for (const g of goals) {
    const c = asObject(g.content)
    const statement = goalStatement(g)
    const levels = educationLevels(g.grade_band)
    const own = goalLicence(c)
    const code = asText(c.humanCodingScheme) || asText(c.id)
    const edition = asText(c.curriculum_version)
    const official = Boolean(edition && asText(c.originaltext))
    const type = TYPE_NAME[g.object_type]
    nodeLink.set(g.id, link(g.title || statement, g.id))
    CFItems.push({
      identifier: g.id, uri: urn(g.id), fullStatement: statement,
      ...(g.title && oneLine(g.title) !== oneLine(statement) ? { abbreviatedStatement: oneLine(g.title) } : {}),
      ...(code ? { humanCodingScheme: oneLine(code) } : {}),
      CFItemType: type, CFItemTypeURI: typeLink(type),
      ...(g.subject_area ? { subject: [oneLine(g.subject_area)] } : {}),
      ...(asText(c.language) && asText(c.language) !== 'unspecified' ? { language: asText(c.language) } : language ? { language } : {}),
      ...(levels.length ? { educationLevel: levels } : {}),
      ...(own ? { licenseURI: licenceLink(own) } : {}),
      ...(official ? { notes: `Wording from an official curriculum, edition ${edition}. The terms of that curriculum apply to it.` } : {}),
      lastChangeDateTime: time(g.updated_at, g.created_at, now),
      extensions: { openlpm: { objectType: g.object_type, status: g.status ?? 'draft', ...(g.grade_band ? { gradeBand: g.grade_band } : {}), ...(official ? { officialWording: true } : {}) } },
    })
    const origin = originOf(c)
    if (origin) {
      const same = oneLine(asText(c.fullStatement)) === oneLine(statement)
      associate(`origin:${g.id}`, same ? 'exactMatchOf' : 'isRelatedTo', nodeLink.get(g.id)!,
        { title: 'The goal in the source it was imported from', ...origin, targetType: asText(c.sourceFormat) === 'case' ? 'CASE' : 'ext:lehrplan-ontology' },
        { notes: same ? 'Imported with the wording of the source.' : 'Imported and then changed.', extensions: { openlpm: { relation: 'importedFrom' } } })
    }
  }

  // Links between goals.
  const hasParent = new Set<string>()
  let links = 0
  for (const x of connections) {
    if (!kept.has(x.from_object_id) || !kept.has(x.to_object_id) || x.status === 'rejected') continue
    if (x.status !== 'accepted') { leftOut.proposedLinks++; continue }
    const { kind, reversed } = caseLinkKind(x.relation_type)
    const [from, to] = reversed ? [x.to_object_id, x.from_object_id] : [x.from_object_id, x.to_object_id]
    if (kind === 'isChildOf') hasParent.add(from)
    associate(`link:${x.id}`, kind, nodeLink.get(from)!, nodeLink.get(to)!,
      { ...(asText(x.rationale) ? { notes: asText(x.rationale) } : {}), extensions: { openlpm: { relation: x.relation_type, ...(reversed ? { reversed: true } : {}) } } }, x.created_at)
    links++
  }
  for (const { node_id, data_object_id } of headingGoals) {
    hasParent.add(data_object_id)
    associate(`heading:${node_id}:${data_object_id}`, 'isChildOf', nodeLink.get(data_object_id)!, nodeLink.get(node_id)!)
  }
  const byOrder = [...headings].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
  byOrder.forEach((h, i) => {
    const parent = h.parent_id && usedHeadings.has(h.parent_id) ? nodeLink.get(h.parent_id)! : { ...documentLink, targetType: 'CASE' }
    associate(`heading-parent:${h.id}`, 'isChildOf', nodeLink.get(h.id)!, parent, { sequenceNumber: i + 1 })
  })
  // Everything without a heading or strand above it belongs to the document.
  goals.filter((g) => !hasParent.has(g.id)).forEach((g, i) =>
    associate(`top:${g.id}`, 'isChildOf', nodeLink.get(g.id)!, { ...documentLink, targetType: 'CASE' }, { sequenceNumber: i + 1 }))

  const subjects = [...new Set(goals.map((g) => oneLine(g.subject_area ?? '')).filter(Boolean))]
  const pkg: Json = {
    CFDocument: {
      identifier: project.id, uri: urn(project.id), caseVersion: '1.1', creator: project.name, title: project.name,
      frameworkType: 'Learning progression model', publisher: 'OpenLPM',
      ...(asText(project.description) ? { description: asText(project.description) } : {}),
      ...(subjects.length ? { subject: subjects } : {}), ...(language ? { language } : {}),
      version: stamp.slice(0, 10), adoptionStatus: 'Draft', licenseURI: documentLicence, lastChangeDateTime: stamp,
      notes: 'The license of this document covers the work of the project. Wording from other sources keeps the terms of its source, stated at the item where they are known.',
      extensions: { openlpm: { export: 'case-1', project: project.slug } },
    },
    CFItems,
    CFAssociations,
    CFDefinitions: {
      CFLicenses,
      CFItemTypes: [...usedTypes].map((name, i) => ({ ...typeLink(name), description: TYPE_TEXT[name], hierarchyCode: String(i + 1), lastChangeDateTime: stamp })),
    },
  }
  return { pkg, summary: { goals: goals.length, headings: headings.length, links, leftOut } }
}

export const TABLE_COLUMNS = ['Subject', 'Strand', 'Grade', 'Standard', 'Benchmark', 'Code', 'License', 'Identifier']

/**
 * The learning goals of a package as a table with five levels. School planning platforms load a school's
 * standards from such a table through their support teams. Atlas names these five levels and shows a
 * standard only when all five are filled, so an empty level says "Not stated".
 */
export function caseTable(pkg: Json): Record<string, string>[] {
  const items = pkg.CFItems as Json[]
  const byId = new Map(items.map((i) => [i.identifier as string, i]))
  const up = new Map<string, string>()
  const isParent = new Set<string>()
  for (const a of pkg.CFAssociations as Json[]) {
    if (a.associationType !== 'isChildOf') continue
    const from = asText(asObject(a.originNodeURI).identifier), to = asText(asObject(a.destinationNodeURI).identifier)
    if (!byId.has(to)) continue
    isParent.add(to)
    if (!up.has(from)) up.set(from, to)
  }
  const doc = asObject(pkg.CFDocument)
  const name = (i: Json) => oneLine(asText(i.abbreviatedStatement) || asText(i.fullStatement))
  return items.filter((i) => !isParent.has(i.identifier as string) && i.CFItemType === TYPE_NAME.performance_indicator).map((i) => {
    const path: string[] = []
    const seen = new Set<string>()
    for (let p = up.get(i.identifier as string); p && !seen.has(p); p = up.get(p)) { seen.add(p); path.unshift(name(byId.get(p)!)) }
    const grades = (i.educationLevel as string[] | undefined)?.map((g) => (g === 'KG' ? 'K' : String(Number(g)))).join(', ')
    return {
      Subject: (i.subject as string[] | undefined)?.[0] ?? asText(doc.title),
      Strand: path[0] ?? 'Not stated',
      Grade: grades || asText(asObject(asObject(i.extensions).openlpm).gradeBand) || 'Not stated',
      Standard: path.slice(1).join(' > ') || path[0] || 'Not stated',
      Benchmark: oneLine(asText(i.fullStatement)),
      Code: asText(i.humanCodingScheme),
      License: asText(asObject(i.licenseURI).title)
        || (asObject(asObject(i.extensions).openlpm).officialWording ? 'Official wording: the terms of the curriculum apply' : asText(asObject(doc.licenseURI).title)),
      Identifier: asText(i.identifier),
    }
  })
}
