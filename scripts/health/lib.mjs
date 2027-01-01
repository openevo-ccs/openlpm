// Shared parts of the OpenLPM health check: loading the app's own TypeScript,
// reading the database where a key is available, and collecting results.
import { build } from 'esbuild'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

/** A file of the app's TypeScript, bundled so that the check runs exactly what the app runs. */
export async function loadAppModule(file) {
  const dir = mkdtempSync(path.join(tmpdir(), 'openlpm-health-'))
  const out = path.join(dir, 'module.mjs')
  await build({ entryPoints: [path.join(ROOT, file)], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error' })
  const mod = await import(pathToFileURL(out).href)
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
  return mod
}

const readIfThere = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '')

export const loadFwuCore = () => loadAppModule('src/lib/importers/fwuCore.ts')

/** Database access for the data checks, or null where no key is at hand. The key is never printed. */
export function database() {
  const env = Object.fromEntries(
    readIfThere(path.join(ROOT, '.env.local')).split(/\r?\n/).filter((l) => l.includes('=') && !l.startsWith('#'))
      .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim().replace(/^"|"$/g, '')]),
  )
  const url = process.env.OPENLPM_URL || env.VITE_SUPABASE_URL
  const key = process.env.OPENLPM_SERVICE_ROLE_KEY || readIfThere(path.join(ROOT, '.supabase-secrets', 'service-role-key.txt')).trim()
  if (!url || !key) return null
  const headers = { apikey: key, Authorization: `Bearer ${key}` }
  return {
    async all(query) {
      const rows = []
      for (let from = 0; ; from += 1000) {
        const res = await fetch(`${url}/rest/v1/${query}`, { headers: { ...headers, Range: `${from}-${from + 999}` } })
        if (!res.ok) throw new Error(`database read failed with ${res.status}`)
        const page = await res.json()
        rows.push(...page)
        if (page.length < 1000) return rows
      }
    },
    async patch(query, body) {
      const res = await fetch(`${url}/rest/v1/${query}`, {
        method: 'PATCH',
        headers: { ...headers, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify(body),
      })
      if (!res.ok) throw new Error(`database write failed with ${res.status}: ${(await res.text()).slice(0, 200)}`)
    },
  }
}

export function report() {
  const results = []
  const add = (status) => (area, message, todo) => results.push({ status, area, message, ...(todo ? { todo } : {}) })
  return { results, ok: add('OK'), warn: add('WARN'), fail: add('FAIL'), skip: add('SKIP') }
}

/** Ignores spacing, punctuation and soft hyphens, so only the wording counts. */
export const sameText = (a, b) => {
  const norm = (s) => String(s ?? '').replace(/&[a-z]+;|&#\d+;|<[^>]{1,40}>/gi, ' ').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
  return norm(a) === norm(b)
}

/** Labels of many addresses at once, as a map of address to the set of its labels. */
export async function labelsOf(core, addresses) {
  const out = new Map()
  for (let i = 0; i < addresses.length; i += 200) {
    const values = addresses.slice(i, i + 200).map((a) => `<${a}>`).join(' ')
    const rows = await core.fetchSparql(`SELECT DISTINCT ?e ?l WHERE { VALUES ?e { ${values} } ?e <http://www.w3.org/2000/01/rdf-schema#label> ?l }`)
    for (const r of rows) {
      if (!out.has(r.e.value)) out.set(r.e.value, [])
      out.get(r.e.value).push(r.l.value)
    }
  }
  return out
}

export const isAddress = (a) => typeof a === 'string' && /^https?:\/\/[^\s<>"{}|\\^`]+$/.test(a)
