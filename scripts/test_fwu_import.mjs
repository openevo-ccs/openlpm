#!/usr/bin/env node
// Tests for the FWU curriculum import (src/lib/importers/fwuCore.ts). No network.
//   node scripts/test_fwu_import.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadFwuCore } from './health/lib.mjs'

const F = await loadFwuCore()
const R = 'https://w3id.org/lehrplan/resource/sn/'
const LP = 'https://w3id.org/lehrplan/ontology/'
const v = (value) => ({ value })
const doc = { uri: R + 'plan', title: 'Gymnasium Biologie', schoolTypes: [], subjects: [], grades: [5, 6] }
const row = (parent, element, label, extra = {}) => ({ parent: v(R + parent), element: v(R + element), label: v(label), ...extra })
const content = { function: v(LP + 'LP_0000479') }

test('items keep their headings and take the grade of the nearest heading', () => {
  const items = F.assembleItems([
    row('plan', 'start', 'Start'),
    row('start', 'g5', 'Klassenstufe 5', { grade: v(LP + 'LP_2000005') }),
    row('g5', 'birds', 'Voegel'),
    row('birds', 'item', 'Anpassungen\nan das Fliegen', content),
  ], doc)
  assert.equal(items.length, 1)
  assert.deepEqual(items[0].path, ['Klassenstufe 5', 'Voegel'])
  assert.deepEqual(items[0].grades, [5])
  assert.equal(items[0].label, 'Anpassungen an das Fliegen')
})

test('an item with no stated grade gets none, even when the curriculum states some', () => {
  const items = F.assembleItems([row('plan', 'item', 'Vielfalt', content)], doc)
  assert.deepEqual(items[0].grades, [])
  assert.equal(F.gradeBandFrom(items[0].grades), '')
})

test('repeated rows do not repeat items or grades', () => {
  const r = row('plan', 'item', 'Vielfalt', { ...content, grade: v(LP + 'LP_2000007') })
  const items = F.assembleItems([r, r, { ...r, grade: v(LP + 'LP_2000008') }], doc)
  assert.equal(items.length, 1)
  assert.equal(F.gradeBandFrom(items[0].grades), '7-8')
})

test('retired addresses are rewritten and current ones left alone', () => {
  assert.equal(F.currentAddress('https://lp-sachsen.org/resource/lernziel-1'), R + 'lernziel-1')
  assert.equal(F.currentAddress(R + 'lernziel-1'), R + 'lernziel-1')
})

test('the subject filter cannot break out of the query', () => {
  const q = F.documentsQuery(LP + 'LP_3000047', 'bio" . ?s ?p ?o . FILTER("')
  assert.ok(q.includes('"bio\\" . ?s ?p ?o . filter(\\""'))
})

test('the contract offers only states with an identifier of its own', () => {
  const iris = F.FWU_CONTRACT.states.map((s) => s.iri)
  assert.equal(new Set(iris).size, iris.length)
  assert.ok(F.FWU_CONTRACT.endpoint.startsWith('https://mem.bmi.fwu.de/'))
})
