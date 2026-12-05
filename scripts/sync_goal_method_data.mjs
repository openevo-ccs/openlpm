#!/usr/bin/env node
// Loads the method suggestions and the possible misconceptions of each EvoMentor Thüringen Lernziel into
// lernziel_method_suggestions and lernziel_misconceptions (migration 262).
//
// The data file is built outside the repo by build_goal_method_data.py (D:\dev_local\lernziel_swarm\pilot_th\goal_methods_2026-12-05\)
// from the v2 method sheets Susan Hanisch reviews, the German texts and the reviewed misconceptions. It can be reloaded as often as it
// changes: rows are upserted by (lernziel_id, kind, position) and rows of a Lernziel that no longer exist in the file are removed.
// A row a person has already marked 'reviewed' or 'hidden' keeps that status and its reviewer when the file is loaded again.
//
// Before it writes anything it checks, read-only, that every Lernziel id exists in lpm_data_objects and every method id exists in
// methodsbase_snapshot. Run methodsbase's snapshot sync first when a method is missing.
//
// Defaults to a dry run. --yes writes (service_role key, same as sync_methodsbase_snapshot.mjs).
//
// Usage: node scripts/sync_goal_method_data.mjs --file D:/dev_local/.../goal_method_data.json [--yes]

import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const SUPABASE_URL = 'https://tfynvjjxyluzorigyfsp.supabase.co'
const PROJECT_SLUG = 'evomentor-thuringia'

function loadKey() {
  if (process.env.SUPABASE_SERVICE_ROLE_KEY) return process.env.SUPABASE_SERVICE_ROLE_KEY.trim()
  for (const base of [ROOT, path.join(ROOT, '..', 'openlpm')]) {
    const p = path.join(base, '.supabase-secrets', 'service-role-key.txt')
    if (existsSync(p)) return readFileSync(p, 'utf8').trim()
  }
  console.error('No service_role key found -- see scripts/pull_feedback.mjs\'s own header.')
  process.exit(1)
}

const args = process.argv.slice(2)
const file = args.includes('--file') ? path.resolve(args[args.indexOf('--file') + 1]) : null
const yes = args.includes('--yes')
if (!file || !existsSync(file)) { console.error('Usage: node scripts/sync_goal_method_data.mjs --file <goal_method_data.json> [--yes]'); process.exit(1) }

const KEY = loadKey()
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }

async function get(pathAndQuery) {
  const out = []
  for (let from = 0; ; from += 1000) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${pathAndQuery}${pathAndQuery.includes('?') ? '&' : '?'}offset=${from}&limit=1000`, { headers: H })
    if (!res.ok) throw new Error(`GET ${pathAndQuery} failed: ${res.status} ${await res.text()}`)
    const page = await res.json()
    out.push(...page)
    if (page.length < 1000) break
  }
  return out
}
async function send(method, table, query, body, prefer) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}${query}`, { method, headers: { ...H, Prefer: prefer }, body: body ? JSON.stringify(body) : undefined })
  if (!res.ok) throw new Error(`${method} ${table} failed: ${res.status} ${await res.text()}`)
}

const data = JSON.parse(readFileSync(file, 'utf8'))
const [project] = await get(`projects?select=id&slug=eq.${PROJECT_SLUG}`)
if (!project) throw new Error('project not found')
const lernzielIds = new Set((await get(`lpm_data_objects?select=id&project_id=eq.${project.id}&object_type=eq.performance_indicator`)).map((r) => r.id))
const methodIds = new Set((await get('methodsbase_snapshot?select=id')).map((r) => r.id))

const sug = []
const mis = []
const problems = []
for (const g of data.goals) {
  if (!lernzielIds.has(g.lernziel_id)) { problems.push(`Lernziel ${g.evomentor_id} (${g.lernziel_id}) is not in the project`); continue }
  const base = { project_id: project.id, lernziel_id: g.lernziel_id, data_version: data.version }
  for (const s of g.suggestions) {
    if (!methodIds.has(s.method_id)) problems.push(`${g.evomentor_id}: method ${s.method_id} is not in methodsbase_snapshot`)
    sug.push({ ...base, kind: 'suggestion', position: s.position, method_id: s.method_id, fit: s.fit, why_de: s.why_de, example_de: s.example_de ?? null, watch_de: s.watch_de ?? null, concept_label_de: null, ...(s.hidden ? { review_status: 'hidden' } : {}) })
  }
  if (g.concept_link) {
    const c = g.concept_link
    if (!methodIds.has(c.method_id)) problems.push(`${g.evomentor_id}: method ${c.method_id} is not in methodsbase_snapshot`)
    sug.push({ ...base, kind: 'concept_link', position: 0, method_id: c.method_id, fit: null, why_de: c.why_de, example_de: c.example_de ?? null, watch_de: null, concept_label_de: c.concept_label_de, ...(c.hidden ? { review_status: 'hidden' } : {}) })
  }
  for (const m of g.misconceptions) {
    mis.push({ ...base, position: m.position, wrong_de: m.wrong_de, right_de: m.right_de, why_de: m.why_de ?? null, basis_kind: m.basis_kind, basis_ref: m.basis_ref ?? null, source_quote: m.source_quote ?? null, confidence: m.confidence ?? null, needs_expert_check: !!m.needs_expert_check, review_note: m.review_note ?? null, ...(m.hidden ? { review_status: 'hidden' } : {}) })
  }
}
console.log(`file ${path.basename(file)} (${data.version}): ${data.goals.length} Lernziele, ${sug.length} suggestion rows, ${mis.length} misconception rows`)
if (problems.length) {
  console.log(`${problems.length} problem(s):`)
  for (const p of problems.slice(0, 30)) console.log('  ' + p)
  if (problems.length > 30) console.log(`  ... and ${problems.length - 30} more`)
  console.log('Nothing is written while there are problems.')
  process.exit(2)
}
if (!yes) { console.log('Dry run. Add --yes to write.'); process.exit(0) }

// Rows a person already decided on keep their status; everything else is written as 'draft'.
const keepStatus = async (table) => {
  const rows = await get(`${table}?select=lernziel_id,${table === 'lernziel_method_suggestions' ? 'kind,' : ''}position,review_status,reviewed_by,reviewed_at&project_id=eq.${project.id}&review_status=neq.draft`)
  return new Map(rows.map((r) => [`${r.lernziel_id}|${r.kind ?? ''}|${r.position}`, r]))
}
const sugKeep = await keepStatus('lernziel_method_suggestions')
const misKeep = await keepStatus('lernziel_misconceptions')
const now = new Date().toISOString()
for (const r of sug) { const k = sugKeep.get(`${r.lernziel_id}|${r.kind}|${r.position}`); if (k) Object.assign(r, { review_status: r.review_status === 'hidden' ? 'hidden' : k.review_status, reviewed_by: k.reviewed_by, reviewed_at: k.reviewed_at }); r.updated_at = now }
for (const r of mis) { const k = misKeep.get(`${r.lernziel_id}||${r.position}`); if (k) Object.assign(r, { review_status: r.review_status === 'hidden' ? 'hidden' : k.review_status, reviewed_by: k.reviewed_by, reviewed_at: k.reviewed_at }); r.updated_at = now }

for (let i = 0; i < sug.length; i += 200) await send('POST', 'lernziel_method_suggestions', '?on_conflict=lernziel_id,kind,position', sug.slice(i, i + 200), 'resolution=merge-duplicates,return=minimal')
for (let i = 0; i < mis.length; i += 200) await send('POST', 'lernziel_misconceptions', '?on_conflict=lernziel_id,position', mis.slice(i, i + 200), 'resolution=merge-duplicates,return=minimal')

// Remove rows of these Lernziele that are no longer in the file (a goal that now has 3 misconceptions instead of 4, for example).
const wantSug = new Set(sug.map((r) => `${r.lernziel_id}|${r.kind}|${r.position}`))
const wantMis = new Set(mis.map((r) => `${r.lernziel_id}|${r.position}`))
const have = await get(`lernziel_method_suggestions?select=id,lernziel_id,kind,position&project_id=eq.${project.id}`)
const haveMis = await get(`lernziel_misconceptions?select=id,lernziel_id,position&project_id=eq.${project.id}`)
const staleSug = have.filter((r) => !wantSug.has(`${r.lernziel_id}|${r.kind}|${r.position}`)).map((r) => r.id)
const staleMis = haveMis.filter((r) => !wantMis.has(`${r.lernziel_id}|${r.position}`)).map((r) => r.id)
for (let i = 0; i < staleSug.length; i += 50) await send('DELETE', 'lernziel_method_suggestions', `?id=in.(${staleSug.slice(i, i + 50).join(',')})`, null, 'return=minimal')
for (let i = 0; i < staleMis.length; i += 50) await send('DELETE', 'lernziel_misconceptions', `?id=in.(${staleMis.slice(i, i + 50).join(',')})`, null, 'return=minimal')
console.log(`written: ${sug.length} suggestion rows, ${mis.length} misconception rows; removed ${staleSug.length} + ${staleMis.length} stale rows`)
