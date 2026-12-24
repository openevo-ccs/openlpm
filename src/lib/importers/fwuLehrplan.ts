// Client for FWU's public curriculum server. The browser calls it directly: the
// official server allows cross-origin requests, so no relay is needed. Queries
// and row handling are in fwuCore.ts; endpoint, states and licence are in
// fwu-contract.json.
import { FWU_CONTRACT, discoverContentWith, discoverDocumentsWith, fetchSparql } from './fwuCore'
import type { FwuCandidate, FwuDocument } from './fwuCore'

export { gradeBandFrom } from './fwuCore'
export type { FwuCandidate, FwuDocument } from './fwuCore'

export const FWU_STATES = FWU_CONTRACT.states
export const FWU_LICENCE = FWU_CONTRACT.licence

export function discoverDocuments(stateIri: string, subjectFilter: string): Promise<FwuDocument[]> {
  return discoverDocumentsWith(fetchSparql, stateIri, subjectFilter)
}

export function discoverContent(document: FwuDocument): Promise<FwuCandidate[]> {
  return discoverContentWith(fetchSparql, document)
}
