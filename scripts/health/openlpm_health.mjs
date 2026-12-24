#!/usr/bin/env node
// OpenLPM health check. One command for the live app, the editor, the stored
// curriculum data and the FWU import in every repository that has one.
//
//   npm run health                         everything that can run here
//   npm run health -- --only source,live   some areas only
//   npm run health -- --editor             also ask the home server about the editors
//   npm run health -- --json report.json   keep the result
//
// It only reads. Exit code 1 when a check fails. It prints counts and project
// names only, never curriculum text, so its output is safe in a public log.
import { execFileSync } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { ROOT, database, isAddress, labelsOf, loadFwuCore, report, sameText } from './lib.mjs'

const args = process.argv.slice(2)
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const only = option('--only')?.split(',')
const wanted = (area) => !only || only.includes(area)

const LIVE_URL = 'https://openevo-ccs.github.io/openlpm/'
const EDITOR_PORTS = { dustin: 18890, susan: 18891 }
// Repositories beside this one that read the same data, when they are checked out.
// EvoMentor_DE is left out: it is archived on GitHub and nothing runs from it.
const NEIGHBOURS = ['openlpm', 'openevo.net', 'me-mo', 'EvoMentor', 'deutsche_lp', 'netlogo', 'curriculum-agents', 'lab_manager']

const core = await loadFwuCore()
const contract = core.FWU_CONTRACT
const out = report()

async function checkSource() {
  let rows
  try {
    rows = await core.fetchSparql(`PREFIX lp: <https://w3id.org/lehrplan/ontology/>
      SELECT ?state (COUNT(DISTINCT ?plan) AS ?n) WHERE { ?plan a lp:LP_0000438 ; lp:LP_0000029 ?state } GROUP BY ?state`)
  } catch (err) {
    return out.fail('source', `FWU's server did not answer: ${err.message}`, 'Try again later; if it stays down, write to redaktion@mem.schule.')
  }
  const counts = new Map(rows.map((r) => [r.state.value, Number(r.n.value)]))
  for (const s of contract.states) {
    const n = counts.get(s.iri) ?? 0
    if (n > 0) out.ok('source', `${s.label}: ${n} curricula`)
    else out.fail('source', `${s.label} is offered in the app and has no curricula on the server`, 'Remove it from fwu-contract.json or check the identifier.')
  }
  for (const iri of counts.keys()) {
    if (!contract.states.some((s) => s.iri === iri)) out.warn('source', `The server now has a state the app does not offer: ${iri}`, 'Add it to fwu-contract.json.')
  }
  const sachsen = contract.states.find((s) => s.code === 'SN')
  const docs = await core.discoverDocumentsWith(core.fetchSparql, sachsen.iri, 'biologie')
  const doc = docs.find((d) => d.title === 'Gymnasium Biologie')
  if (!doc) return out.fail('source', 'The test curriculum (Sachsen, Gymnasium Biologie) was not found', 'FWU may have renamed it.')
  if (!doc.schoolTypes.some((t) => t.label === 'Gymnasium')) out.fail('source', 'School type names are no longer readable on the server')
  const items = await core.discoverContentWith(core.fetchSparql, doc)
  const graded = items.filter((i) => i.grades.length > 0).length
  if (items.length === 0) out.fail('source', 'The test curriculum returns no items', 'The data shape has changed; the import query needs a look.')
  else if (graded < items.length / 2) out.warn('source', `Only ${graded} of ${items.length} test items carry a grade`)
  else out.ok('source', `Test curriculum: ${items.length} items, ${graded} with a grade`)
  for (const origin of ['https://openevo-ccs.github.io', 'http://localhost:5173']) {
    const res = await fetch(contract.endpoint, { method: 'POST', headers: { Accept: 'application/sparql-results+json', Origin: origin }, body: new URLSearchParams({ query: 'ASK{}' }) })
    const allowed = res.headers.get('access-control-allow-origin')
    if (allowed === origin || allowed === '*') out.ok('source', `A browser at ${origin} may call the server`)
    else out.fail('source', `A browser at ${origin} may no longer call the server`, 'The import needs a relay again.')
  }
}

/** Search tracked code files of one repository for something that should not be there. */
function search(repo, pattern) {
  const files = ['*.ts', '*.tsx', '*.js', '*.mjs', '*.py']
  const except = [':!**/fwu-contract.json', ':!scripts/health/**', ':!scripts/test_fwu_import.mjs', ':!supabase/migrations/**', ':!**/node_modules/**', ':!**/dist/**']
  try {
    return execFileSync('git', ['-C', repo, 'grep', '-lIE', pattern, '--', ...files, ...except], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\n').filter(Boolean)
  } catch {
    return []
  }
}

function checkCode() {
  const escape = (s) => s.replace(/[.]/g, '\\.')
  const wrongServer = contract.notTheOfficialEndpoint.map(escape).join('|')
  const retired = contract.retiredAddresses.map((r) => escape(r.from)).join('|')
  const lab = path.dirname(ROOT)
  const repos = [['openlpm (this copy)', ROOT], ...NEIGHBOURS.filter((n) => n !== 'openlpm').map((n) => [n, path.join(lab, n)])]
  for (const [name, dir] of repos) {
    if (!existsSync(path.join(dir, '.git'))) continue
    const a = search(dir, wrongServer)
    const b = search(dir, retired)
    if (a.length) out.fail('code', `${name} asks a server other than FWU's own in ${a.join(', ')}`, `Use ${contract.endpoint}.`)
    if (b.length) out.fail('code', `${name} holds retired curriculum addresses in ${b.join(', ')}`, 'Rewrite them to the w3id.org form.')
    if (!a.length && !b.length) out.ok('code', `${name}: no wrong server and no retired address in code`)
  }
}

async function checkData() {
  const db = database()
  if (!db) return out.skip('data', 'No database key here, so stored items were not checked')
  const projects = await db.all('projects?select=id,slug')
  const slug = new Map(projects.map((p) => [p.id, p.slug]))
  const items = await db.all('lpm_data_objects?select=id,project_id,title,content&content->>sourceFormat=eq.fwu-lehrplan-ontologie&order=id')
  if (items.length === 0) return out.ok('data', 'No stored items came from FWU')
  const addressOf = (i) => i.content?.sourceRef?.individualUri
  const labels = await labelsOf(core, [...new Set(items.map(addressOf).filter(isAddress))])
  const byProject = new Map()
  for (const i of items) {
    const p = slug.get(i.project_id) ?? i.project_id
    const t = byProject.get(p) ?? { n: 0, dead: 0, changed: 0, noLicence: 0, noSchool: 0 }
    byProject.set(p, t)
    t.n += 1
    const now = labels.get(addressOf(i))
    if (!now) t.dead += 1
    else if (!now.some((l) => sameText(l, i.content.fullStatement ?? i.title))) t.changed += 1
    if (!i.content?.rights?.content_license) t.noLicence += 1
    if (!i.content?.sourceRef?.schoolTypes) t.noSchool += 1
  }
  for (const [p, t] of byProject) {
    if (t.dead) out.fail('data', `${p}: ${t.dead} of ${t.n} stored items point at an address that no longer returns anything`, 'node scripts/health/repair_fwu_sources.mjs')
    if (t.changed) out.warn('data', `${p}: ${t.changed} items read differently from the current curriculum`, 'The state may have revised its text.')
    if (t.noLicence) out.fail('data', `${p}: ${t.noLicence} of ${t.n} items record no licence`, 'node scripts/health/repair_fwu_sources.mjs')
    if (t.noSchool) out.warn('data', `${p}: ${t.noSchool} items do not say which school type they belong to`, 'node scripts/health/repair_fwu_sources.mjs')
    if (!t.dead && !t.changed && !t.noLicence && !t.noSchool) out.ok('data', `${p}: ${t.n} stored items are current`)
  }
}

async function checkLive() {
  const res = await fetch(LIVE_URL)
  if (!res.ok) return out.fail('live', `The live app answered ${res.status}`, 'Look at the latest "Deploy" run on GitHub.')
  const html = await res.text()
  const scripts = [...html.matchAll(/(?:src|href)="([^"]+\.js)"/g)].map((m) => new URL(m[1], LIVE_URL).href)
  if (scripts.length === 0) return out.fail('live', 'The live page loads no program file')
  let wrong = false
  for (const url of scripts) {
    const s = await fetch(url)
    if (!s.ok) return out.fail('live', `A program file of the live app is missing (${s.status})`)
    const text = await s.text()
    if (text.includes('sparql-proxy') || contract.notTheOfficialEndpoint.some((h) => text.includes(h))) wrong = true
  }
  out.ok('live', 'The live app answers and its program files load')
  if (wrong) out.warn('live', 'The live app still runs the old curriculum import', 'Merge and deploy the current main branch.')
}

function checkEditor() {
  if (!args.includes('--editor')) return out.skip('editor', 'Not asked (add --editor to ask the home server)')
  for (const [who, port] of Object.entries(EDITOR_PORTS)) {
    try {
      const code = execFileSync('ssh', ['home-server', `curl -s -o /dev/null -w '%{http_code}' --max-time 15 http://127.0.0.1:${port}/`], { encoding: 'utf8', timeout: 60000 }).trim()
      // A sign-in refusal still shows that the editor is running.
      if (['200', '401', '403'].includes(code)) out.ok('editor', `The editor for ${who} answers`)
      else out.fail('editor', `The editor for ${who} answered ${code}`, `ssh home-server systemctl status openevo-editor-${who}`)
    } catch (err) {
      out.fail('editor', `The editor for ${who} could not be reached`, 'Check that the home server is on.')
    }
  }
}

for (const [area, run] of [['source', checkSource], ['code', checkCode], ['data', checkData], ['live', checkLive], ['editor', checkEditor]]) {
  if (!wanted(area)) continue
  try {
    await run()
  } catch (err) {
    out.fail(area, `The check itself stopped: ${err.message}`)
  }
}

for (const r of out.results) console.log(`${r.status.padEnd(4)}  ${r.area.padEnd(6)}  ${r.message}${r.todo ? `\n              -> ${r.todo}` : ''}`)
const count = (s) => out.results.filter((r) => r.status === s).length
console.log(`\n${count('OK')} fine, ${count('WARN')} to look at, ${count('FAIL')} failed, ${count('SKIP')} not run`)
if (option('--json')) writeFileSync(option('--json'), JSON.stringify({ ranAt: new Date().toISOString(), results: out.results }, null, 1))
process.exitCode = count('FAIL') ? 1 : 0
