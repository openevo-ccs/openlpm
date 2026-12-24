// Shared shape every import path (CASE, FWU/MEM-Schule Lehrplan-Ontologie,
// future custom-schema uploads) converges on before landing in
// lpm_data_objects.content -- mirrors EvoMentor's own
// schema/canonical-curriculum-item.schema.json so content imported here
// stays interoperable with the wider ecosystem, not just this one app.
export type SourceFormat = 'case' | 'fwu-lehrplan-ontologie' | 'custom'

export type LicenseVerdict = 'ALLOW_FULL' | 'CITATION_ONLY' | 'BLOCKED'

export interface CanonicalCurriculumItem {
  sourceFormat: SourceFormat
  sourceRef: Record<string, unknown>
  jurisdiction: string
  language: string
  subject?: string
  gradeBand?: string
  fullStatement: string
  concepts: never[]
  /** The source's own statement about reuse, under the same names as the structure nodes use (migration 224). */
  rights?: { content_license: string; rights_holder: string; license_or_rights_note: string; rights_status: string }
  provenance: {
    ingestedFrom: SourceFormat
    ingestedAt: string
    importedVia: 'openlpm-import-ui'
    conceptTagged: false
  }
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10)
}
