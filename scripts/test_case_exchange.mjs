#!/usr/bin/env node
// Tests for the CASE export and for the exchange of models between OpenLPM installations. No network.
//   node scripts/test_case_exchange.mjs
// To check an exported file against the official schema: python scripts/check_case_schema.py <file>
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadAppModule } from './health/lib.mjs'

const [X, M, U] = await Promise.all(['src/lib/exporters/casePackage.ts', 'src/lib/importers/caseExchange.ts', 'src/lib/uuid.ts'].map(loadAppModule))
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const project = { id: id(1), slug: 'a', name: 'Model A', description: 'A test model', working_languages: ['en'], content_license: 'cc-by-4.0' }
const goal = (n, extra = {}) => ({ id: id(n), object_type: 'performance_indicator', title: `Goal ${n}`, description: `Students explain topic ${n}.`, grade_band: '5/6', subject_area: 'Biology', content: {}, status: 'accepted', updated_at: '2026-12-01T10:00:00.123+00:00', ...extra })
const link = (n, from, to, relation_type, status = 'accepted') => ({ id: id(n), from_object_id: id(from), to_object_id: id(to), relation_type, status })
const goals = [goal(10, { object_type: 'strand', title: 'Cooperation', description: null }), goal(11), goal(12), goal(13, { status: 'archived' }), goal(14, { object_type: 'assessment_item' }), goal(15, { status: 'draft' })]
const connections = [link(20, 11, 10, 'isChildOf'), link(21, 12, 10, 'isChildOf'), link(22, 11, 12, 'enables'), link(23, 12, 11, 'relates_to', 'proposed'), link(24, 15, 11, 'requires')]
const now = '2027-01-01T12:00:00.000Z'
const make = (extra = {}) => X.buildCasePackage({ project, goals, connections, now, ...extra })
const find = (pkg, kind, from, to) => pkg.CFAssociations.find((a) => a.associationType === kind && a.originNodeURI.identifier === id(from) && a.destinationNodeURI.identifier === id(to))

test('identifiers are standard and repeatable', () => {
  assert.equal(U.uuidFromName('http://www.example.com/'), 'fcde3c85-2270-590f-9e7c-ee003d65e0e2')
  assert.match(U.newUuid(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.deepEqual(make().pkg, make().pkg)
})

test('grades become the codes that CASE uses', () => {
  const e = X.educationLevels
  assert.deepEqual(e('5/6'), ['05', '06'])
  assert.deepEqual(e('K-2'), ['KG', '01', '02'])
  assert.deepEqual(e('9-12, Undergraduate'), ['09', '10', '11', '12'])
  assert.deepEqual(e('GB-2'), [])
  assert.deepEqual(e(null), [])
  assert.equal(M.gradeBandOf(['05', '06']), '5-6')
  assert.equal(M.gradeBandOf(['KG', '01', '02']), 'K-2')
  assert.equal(M.gradeBandOf([]), null)
})

test('the export keeps goals, order and links, and says what it leaves out', () => {
  const { pkg, summary } = make()
  assert.deepEqual(summary, { goals: 4, headings: 0, links: 4, leftOut: { assessments: 1, archived: 1, notAccepted: 0, proposedLinks: 1 } })
  assert.ok(find(pkg, 'isChildOf', 11, 10))
  assert.ok(find(pkg, 'isChildOf', 10, 1), 'the strand belongs to the document')
  assert.equal(find(pkg, 'precedes', 11, 12).extensions.openlpm.relation, 'enables')
  assert.ok(find(pkg, 'precedes', 11, 15), '"15 requires 11" means that 11 comes before 15')
  assert.equal(make({ onlyAccepted: true }).summary.leftOut.notAccepted, 1)
})

test('a text that came with a licence keeps it', () => {
  const own = { rights: { content_license: 'CC BY-SA 4.0', license_or_rights_note: 'Credit FWU.' } }
  const { pkg } = make({ goals: [goal(11, { content: own }), goal(12)] })
  assert.equal(pkg.CFDocument.licenseURI.title, 'CC BY 4.0')
  assert.equal(pkg.CFItems[0].licenseURI.uri, 'https://creativecommons.org/licenses/by-sa/4.0/')
  assert.equal(pkg.CFItems[1].licenseURI, undefined)
  assert.equal(X.projectLicence({ content_license: null }).title, 'CC BY-NC-SA 4.0')
  assert.equal(X.projectLicence({ content_license: 'custom', content_license_note: 'CC BY-NC-SA 4.0, as declared by TeachingBase' }).uri, 'https://creativecommons.org/licenses/by-nc-sa/4.0/')
  assert.ok(X.projectLicence({ content_license: 'custom', content_license_note: 'CC BY-ND 4.0' }).uri.startsWith('urn:'))
})

test('official wording is marked and does not get the license of the project', () => {
  const { pkg } = make({ goals: [goal(11, { content: { originaltext: 'Students explain topic 11.', curriculum_version: '2026' } })], connections: [] })
  assert.match(pkg.CFItems[0].notes, /official curriculum, edition 2026/)
  assert.match(X.caseTable(pkg)[0].License, /^Official wording/)
  assert.ok(M.planCaseImport(pkg, []).goals[0].officialWording)
})

test('headings of an official curriculum stand above the goals', () => {
  const h = (n, parent, label) => ({ id: id(n), parent_id: parent ? id(parent) : null, level: 'topic', label_de: label, label_en: null, grade_band: '5/6', sort_order: n })
  const { pkg, summary } = make({ goals: [goal(11)], connections: [], headings: [h(30, null, 'Plan'), h(31, 30, 'Thema'), h(32, 30, 'Ohne Ziel')], headingGoals: [{ node_id: id(31), data_object_id: id(11) }] })
  assert.equal(summary.headings, 2)
  assert.ok(find(pkg, 'isChildOf', 11, 31) && find(pkg, 'isChildOf', 31, 30) && find(pkg, 'isChildOf', 30, 1))
})

test('another installation imports the model and sees later changes', () => {
  const { pkg } = make()
  const plan = M.planCaseImport(pkg, [])
  assert.ok(plan.fromOpenLpm && M.isCasePackage(pkg))
  assert.equal(plan.verdict, 'ALLOW_FULL')
  const chosen = M.withHeadings(pkg, new Set([id(11), id(12)]))
  assert.ok(chosen.has(id(10)))
  const { rows, connections: links } = M.buildCaseImport(pkg, plan, chosen, { projectId: id(99), branchId: null, address: 'https://example.org/a.json' })
  assert.equal(rows.length, 3)
  assert.ok(rows.every((r) => r.status === 'draft' && r.content.sourceRef.documentUri === 'https://example.org/a.json' && !pkg.CFItems.some((i) => i.identifier === r.id)))
  assert.deepEqual(rows.map((r) => [r.object_type, r.grade_band]), [['strand', '5/6'], ['performance_indicator', '5/6'], ['performance_indicator', '5/6']])
  assert.deepEqual(links.map((l) => `${l.relation_type} ${l.status}`).sort(), ['enables proposed', 'isChildOf accepted', 'isChildOf accepted'])

  const later = make({ goals: [goals[0], goal(11, { description: 'Students explain topic 11 with an example.' }), goals[5]] }).pkg
  const again = M.planCaseImport(later, rows)
  assert.deepEqual(again.goals.map((g) => g.state), ['same', 'changed', 'new'])
  assert.deepEqual(again.gone.map((g) => g.title), ['Goal 12'])
  const patch = M.takeOverWording(again.goals[1])
  assert.equal(M.planCaseImport(later, rows.map((r) => (r.title === 'Goal 11' ? { ...r, ...patch } : r))).goals[1].state, 'same')
})

test('a goal exported again names the goal it came from', () => {
  const { pkg } = make()
  const { rows } = M.buildCaseImport(pkg, M.planCaseImport(pkg, []), new Set([id(11)]), { projectId: id(99), branchId: null, address: null })
  const second = X.buildCasePackage({ project: { ...project, id: id(99) }, goals: rows.map((r) => ({ ...r, updated_at: now })), connections: [], now }).pkg
  const origin = second.CFAssociations.find((a) => a.associationType === 'exactMatchOf')
  assert.equal(origin.destinationNodeURI.identifier, id(11))
})

test('a link written the other way round comes back as it was', () => {
  const { pkg } = make()
  const { rows, connections: links } = M.buildCaseImport(pkg, M.planCaseImport(pkg, []), new Set([id(11), id(15)]), { projectId: id(99), branchId: null, address: null })
  const at = (n) => rows.find((r) => r.content.sourceRef.itemIdentifier === id(n)).id
  const requires = links.find((l) => l.relation_type === 'requires')
  assert.deepEqual([requires.from_object_id, requires.to_object_id], [at(15), at(11)])
})

test('the table for planning platforms fills all five levels', () => {
  const rows = X.caseTable(make().pkg)
  assert.deepEqual(rows.map((r) => [r.Subject, r.Strand, r.Grade, r.Standard, r.Benchmark]), [
    ['Biology', 'Cooperation', '5, 6', 'Cooperation', 'Students explain topic 11.'],
    ['Biology', 'Cooperation', '5, 6', 'Cooperation', 'Students explain topic 12.'],
    ['Biology', 'Not stated', '5, 6', 'Not stated', 'Students explain topic 15.']])
  assert.ok(rows.every((r) => X.TABLE_COLUMNS.every((c) => c === 'Code' || r[c])))
})

test('a goal without a clear licence is not imported', () => {
  const { pkg } = X.buildCasePackage({ project: { ...project, content_license: 'all-rights-reserved' }, goals, connections, now })
  const plan = M.planCaseImport(pkg, [])
  assert.equal(plan.verdict, 'BLOCKED')
  assert.equal(M.buildCaseImport(pkg, plan, new Set([id(11)]), { projectId: id(99), branchId: null, address: null }).rows.length, 0)
})
