#!/usr/bin/env node
// Repairs stored curriculum items that came from FWU: moves retired addresses to
// their current form, and records curriculum, school type, grades, headings and
// licence. An address moves only when FWU's text there is the same as ours.
//
// Where a state's old addresses carry no readable number (Bayern), give the
// original import's candidate file with --original: it names the curriculum each
// old address came from, and the text is then matched inside that one curriculum.
//
//   node scripts/health/repair_fwu_sources.mjs                     show what would change
//   node scripts/health/repair_fwu_sources.mjs --original ../EvoMentor/importers/fwu_by_fine_grained_candidates.json
//   node scripts/health/repair_fwu_sources.mjs --apply --backup <file outside the repository>
//
// Only the `content` column changes, and `grade_band` where it was empty. The
// backup holds the earlier values of every row touched.
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { ROOT, database, isAddress, labelsOf, loadFwuCore, sameText } from './lib.mjs'

const args = process.argv.slice(2)
const apply = args.includes('--apply')
const backup = args.includes('--backup') ? args[args.indexOf('--backup') + 1] : undefined
if (apply && (!backup || path.resolve(backup).startsWith(ROOT + path.sep))) {
  console.error('--apply needs --backup <file>, outside this repository.')
  process.exit(2)
}

const core = await loadFwuCore()
const contract = core.FWU_CONTRACT
const db = database()
if (!db) {
  console.error('No database key found.')
  process.exit(2)
}

const items = await db.all('lpm_data_objects?select=id,project_id,title,grade_band,content&content->>sourceFormat=eq.fwu-lehrplan-ontologie&order=id')
const stored = (i) => i.content.fullStatement ?? i.title

// 1. The current address of each item, accepted only on matching text. A retired
// address ending in "-2" or higher is a second copy; its "-1" record counts when the text matches.
const candidates = (address) => {
  const a = core.currentAddress(address ?? '')
  return [a, a.replace(/-(\d+)-\d+$/, '-$1-1')].filter((x, n, all) => isAddress(x) && all.indexOf(x) === n)
}
const labels = await labelsOf(core, [...new Set(items.flatMap((i) => candidates(i.content.sourceRef?.individualUri)))])
const addressFor = new Map()
for (const i of items) {
  const hit = candidates(i.content.sourceRef?.individualUri).find((a) => labels.get(a)?.some((l) => sameText(l, stored(i))))
  if (hit) addressFor.set(i.id, hit)
}

// 2. Which curriculum each item belongs to: named by the original import file,
// or found by walking up from its address one heading at a time.
const originalPlan = new Map()
for (let n = 0; n < args.length; n += 1) {
  if (args[n] !== '--original') continue
  for (const c of JSON.parse(readFileSync(args[n + 1], 'utf8')).candidates) {
    if (!originalPlan.has(c.uri)) originalPlan.set(c.uri, new Set())
    originalPlan.get(c.uri).add(core.currentAddress(c.documentUri))
  }
}

async function plansAbove(addresses) {
  const plans = new Set()
  const seen = new Set()
  let level = addresses
  for (let depth = 0; depth < 12 && level.length; depth += 1) {
    const next = []
    for (let i = 0; i < level.length; i += 150) {
      const values = level.slice(i, i + 150).map((a) => `<${a}>`).join(' ')
      const rows = await core.fetchSparql(`PREFIX lp: <https://w3id.org/lehrplan/ontology/>
        SELECT DISTINCT ?up ?isPlan WHERE { VALUES ?e { ${values} } ?up lp:LP_0000565 ?e . OPTIONAL { ?up a lp:LP_0000438 . BIND(1 AS ?isPlan) } }`)
      for (const r of rows) {
        if (r.isPlan) plans.add(r.up.value)
        else if (!seen.has(r.up.value)) {
          seen.add(r.up.value)
          next.push(r.up.value)
        }
      }
    }
    level = next
  }
  return plans
}

const planIris = await plansAbove([...new Set(addressFor.values())])
for (const i of items) if (!addressFor.has(i.id)) for (const p of originalPlan.get(i.content.sourceRef?.individualUri) ?? []) planIris.add(p)

const found = new Map()
const contentOfPlan = new Map()
const list = [...planIris].filter(isAddress)
for (let i = 0; i < list.length; i += 100) {
  const documents = core.assembleDocuments(await core.fetchSparql(core.documentsByAddressQuery(list.slice(i, i + 100))))
  for (const doc of documents) {
    const content = await core.discoverContentWith(core.fetchSparql, doc)
    contentOfPlan.set(doc.uri, content)
    for (const item of content) if (!found.has(item.uri)) found.set(item.uri, item)
  }
}

// Text match inside the curriculum the original import names. One match only.
for (const i of items) {
  if (addressFor.has(i.id)) continue
  const hits = new Set()
  for (const plan of originalPlan.get(i.content.sourceRef?.individualUri) ?? []) {
    for (const item of contentOfPlan.get(plan) ?? []) if (sameText(item.label, stored(i))) hits.add(item.uri)
  }
  if (hits.size === 1) addressFor.set(i.id, [...hits][0])
}

const changes = []
for (const i of items) {
  const next = structuredClone(i.content)
  const address = addressFor.get(i.id)
  const at = address && found.get(address)
  next.rights ??= { ...contract.licence, url: undefined }
  if (address && address !== next.sourceRef.individualUri) {
    next.sourceRef.previousIndividualUri ??= next.sourceRef.individualUri
    next.sourceRef.individualUri = address
  }
  if (at) {
    Object.assign(next.sourceRef, {
      documentUri: at.document.uri,
      documentTitle: at.document.title,
      schoolTypes: at.document.schoolTypes,
      subjects: at.document.subjects,
      grades: at.grades,
      headings: at.path,
    })
  }
  const band = i.grade_band || (at ? core.gradeBandFrom(at.grades) : '') || null
  if (band) next.gradeBand = band
  if (JSON.stringify(next) !== JSON.stringify(i.content) || band !== i.grade_band) changes.push({ item: i, content: next, grade_band: band })
}

const count = (test) => changes.filter(test).length
console.log(`${items.length} stored FWU items, ${changes.length} would change`)
console.log(`  address moved to the current form: ${count((c) => c.content.sourceRef.individualUri !== c.item.content.sourceRef?.individualUri)}`)
console.log(`  school type recorded:              ${count((c) => c.content.sourceRef.schoolTypes && !c.item.content.sourceRef?.schoolTypes)}`)
console.log(`  grade added:                       ${count((c) => c.grade_band && !c.item.grade_band)}`)
console.log(`  licence recorded:                  ${count((c) => !c.item.content.rights)}`)
console.log(`  no matching text at FWU, address left as it was: ${items.filter((i) => !addressFor.has(i.id)).length}`)
const schools = {}
for (const c of changes) for (const t of c.content.sourceRef.schoolTypes ?? []) schools[t.label || 'vocational or unnamed'] = (schools[t.label || 'vocational or unnamed'] ?? 0) + 1
console.log(`  items by school type: ${JSON.stringify(schools)}`)

if (apply) {
  writeFileSync(backup, JSON.stringify(changes.map((c) => ({ id: c.item.id, content: c.item.content, grade_band: c.item.grade_band })), null, 1))
  for (const c of changes) await db.patch(`lpm_data_objects?id=eq.${c.item.id}`, { content: c.content, grade_band: c.grade_band })
  console.log(`Changed ${changes.length} rows. Earlier values are in ${path.resolve(backup)}.`)
}
