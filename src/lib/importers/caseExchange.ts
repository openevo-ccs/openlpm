// Reads a CASE package into a project and keeps the origin of every goal. When the same package is
// opened again later, each goal is compared with the source: new, unchanged, changed there, or gone.
// This is how separate OpenLPM installations exchange models. Pure functions, tested in
// scripts/test_case_exchange.mjs.
import { classifyCfLicense, type CfAssociation, type CfItem, type CfPackage } from './caseDirect'
import { todayIso, type CanonicalCurriculumItem, type LicenseVerdict } from './types'
import { newUuid } from '../uuid'

type Json = Record<string, unknown>
const asObject = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})
const asText = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const sameText = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim()

export interface ExistingGoal { id: string; title: string; description: string | null; content: unknown; status?: string | null }

export type GoalState = 'new' | 'same' | 'changed'

export interface PlannedGoal {
  item: CfItem
  objectType: 'strand' | 'substrand' | 'performance_indicator'
  gradeBand: string | null
  isHeading: boolean
  verdict: LicenseVerdict
  licence: string
  /** The wording comes from an official curriculum, whose terms apply to it. */
  officialWording: boolean
  state: GoalState
  existing?: ExistingGoal
  /** The wording that was imported last time, when it differs from the source now. */
  before?: string
}

export interface ImportPlan {
  documentId: string
  title: string
  fromOpenLpm: boolean
  verdict: LicenseVerdict
  licence: string
  goals: PlannedGoal[]
  /** Goals imported earlier from this document that the source no longer contains. */
  gone: ExistingGoal[]
}

export function isCasePackage(v: unknown): v is CfPackage {
  const o = asObject(v)
  return Boolean(asText(asObject(o.CFDocument).identifier)) && Array.isArray(o.CFItems)
}

/** "05" and "06" give "5-6", "KG" to "02" gives "K-2", one grade gives that grade. */
export function gradeBandOf(levels: string[] | undefined): string | null {
  const n = [...new Set((levels ?? []).map((l) => (/^(KG|K)$/i.test(l) ? 0 : /^\d{1,2}$/.test(l) ? Number(l) : -1)).filter((x) => x >= 0))].sort((a, b) => a - b)
  if (n.length === 0) return null
  const name = (x: number) => (x === 0 ? 'K' : String(x))
  if (n.length === 1) return name(n[0])
  return n[n.length - 1] - n[0] === n.length - 1 ? `${name(n[0])}-${name(n[n.length - 1])}` : n.map(name).join(', ')
}

const childLinks = (pkg: CfPackage): CfAssociation[] => (pkg.CFAssociations ?? []).filter((a) => a.associationType === 'isChildOf')

export function planCaseImport(pkg: CfPackage, existing: ExistingGoal[]): ImportPlan {
  const doc = pkg.CFDocument
  const verdict = classifyCfLicense(doc.licenseURI)
  const licence = doc.licenseURI?.title ?? 'none stated'
  const ids = new Set(pkg.CFItems.map((i) => i.identifier))
  const parents = new Set(childLinks(pkg).map((a) => a.destinationNodeURI.identifier).filter((id) => ids.has(id)))
  const hasParent = new Set(childLinks(pkg).filter((a) => ids.has(a.destinationNodeURI.identifier)).map((a) => a.originNodeURI.identifier))
  const here = new Map<string, ExistingGoal>()
  for (const g of existing) {
    const id = asText(asObject(asObject(g.content).sourceRef).itemIdentifier)
    if (id && !here.has(id)) here.set(id, g)
  }

  const goals = pkg.CFItems.map((item): PlannedGoal => {
    const ours = asObject(asObject(item.extensions).openlpm)
    const isHeading = parents.has(item.identifier)
    const named = asText(ours.objectType)
    const objectType = named === 'strand' || named === 'substrand' || named === 'performance_indicator' ? named
      : isHeading ? (hasParent.has(item.identifier) ? 'substrand' : 'strand') : 'performance_indicator'
    const found = here.get(item.identifier)
    const before = found ? asText(asObject(found.content).fullStatement) : ''
    const own = item.licenseURI
    return {
      item, objectType, isHeading,
      gradeBand: asText(ours.gradeBand) || gradeBandOf(item.educationLevel),
      verdict: own ? classifyCfLicense(own) : verdict,
      licence: own?.title ?? licence,
      officialWording: ours.officialWording === true,
      state: !found ? 'new' : sameText(before, item.fullStatement) ? 'same' : 'changed',
      ...(found ? { existing: found } : {}),
      ...(found && !sameText(before, item.fullStatement) ? { before } : {}),
    }
  })
  const gone = existing.filter((g) => {
    const s = asObject(asObject(g.content).sourceRef)
    return asText(s.documentIdentifier) === doc.identifier && !ids.has(asText(s.itemIdentifier))
  })
  return { documentId: doc.identifier, title: doc.title, fromOpenLpm: Boolean(asObject(asObject(doc.extensions).openlpm).export), verdict, licence, goals, gone }
}

/** The chosen goals together with every heading above them. */
export function withHeadings(pkg: CfPackage, chosen: Set<string>): Set<string> {
  const up = new Map<string, string[]>()
  const ids = new Set(pkg.CFItems.map((i) => i.identifier))
  for (const a of childLinks(pkg)) {
    if (ids.has(a.destinationNodeURI.identifier)) up.set(a.originNodeURI.identifier, [...(up.get(a.originNodeURI.identifier) ?? []), a.destinationNodeURI.identifier])
  }
  const all = new Set(chosen)
  const queue = [...chosen]
  while (queue.length) for (const p of up.get(queue.pop()!) ?? []) if (!all.has(p)) { all.add(p); queue.push(p) }
  return all
}

const RELATION_BACK: Record<string, string> = { precedes: 'prerequisiteOf', isChildOf: 'isChildOf', isPartOf: 'isPartOf', isRelatedTo: 'isRelatedTo', exactMatchOf: 'exactMatch' }

export interface ImportTarget { projectId: string; branchId: string | null; address: string | null; gradeBand?: string }

/** Database rows for the chosen goals, and for the links between them and goals that are already here. */
export function buildCaseImport(pkg: CfPackage, plan: ImportPlan, chosen: Set<string>, target: ImportTarget) {
  const idHere = new Map<string, string>()
  for (const g of plan.goals) if (g.existing) idHere.set(g.item.identifier, g.existing.id)
  const take = plan.goals.filter((g) => chosen.has(g.item.identifier) && g.state === 'new' && g.verdict === 'ALLOW_FULL')
  const rows = take.map((g) => {
    const i = g.item
    const id = newUuid()
    idHere.set(i.identifier, id)
    const gradeBand = target.gradeBand?.trim() || g.gradeBand
    const subject = i.subject?.[0] ?? pkg.CFDocument.subject?.[0]
    const content: CanonicalCurriculumItem & { humanCodingScheme?: string } = {
      sourceFormat: 'case',
      sourceRef: {
        documentIdentifier: plan.documentId, documentTitle: plan.title,
        documentUri: target.address ?? pkg.CFDocument.officialSourceURL ?? null,
        itemIdentifier: i.identifier, itemUri: i.uri ?? null, lastChange: i.lastChangeDateTime ?? null,
        licenseVerdict: g.verdict, license: i.licenseURI ?? pkg.CFDocument.licenseURI ?? null,
      },
      jurisdiction: 'unspecified',
      language: i.language ?? pkg.CFDocument.language ?? 'unspecified',
      subject, gradeBand: gradeBand ?? undefined, fullStatement: i.fullStatement,
      ...(i.humanCodingScheme ? { humanCodingScheme: i.humanCodingScheme } : {}),
      concepts: [],
      provenance: { ingestedFrom: 'case', ingestedAt: todayIso(), importedVia: 'openlpm-import-ui', conceptTagged: false },
    }
    return {
      id, project_id: target.projectId, branch_id: target.branchId, object_type: g.objectType,
      title: i.abbreviatedStatement ?? i.fullStatement.slice(0, 90), description: i.fullStatement,
      grade_band: gradeBand ?? null, subject_area: subject ?? null, content, schema_version: 'case-direct-v1', status: 'draft' as const,
    }
  })
  const isNew = new Set(rows.map((r) => r.id))
  const seen = new Set<string>()
  const connections = (pkg.CFAssociations ?? []).flatMap((a) => {
    const ours = asObject(asObject(a.extensions).openlpm)
    let from = idHere.get(a.originNodeURI.identifier), to = idHere.get(a.destinationNodeURI.identifier)
    const relation = asText(ours.relation) || RELATION_BACK[a.associationType]
    if (!from || !to || from === to || !relation || !(isNew.has(from) || isNew.has(to))) return []
    if (ours.reversed === true) [from, to] = [to, from]
    const key = `${from}|${to}|${relation}`
    if (seen.has(key)) return []
    seen.add(key)
    return [{
      project_id: target.projectId, branch_id: target.branchId, from_object_id: from, to_object_id: to, relation_type: relation, kind: 'asserted' as const,
      // The order of headings comes with the source. Every other link waits for a review in this project.
      status: relation === 'isChildOf' ? ('accepted' as const) : ('proposed' as const),
      rationale: asText(a.notes) || `Imported from ${plan.title}`,
    }]
  })
  return { rows, connections }
}

/** The change that brings one goal to the wording the source has now. */
export function takeOverWording(g: PlannedGoal) {
  const content = asObject(g.existing?.content)
  return {
    description: g.item.fullStatement,
    title: g.item.abbreviatedStatement ?? g.item.fullStatement.slice(0, 90),
    content: { ...content, fullStatement: g.item.fullStatement, sourceRef: { ...asObject(content.sourceRef), lastChange: g.item.lastChangeDateTime ?? null } },
  }
}
