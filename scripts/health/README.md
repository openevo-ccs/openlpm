# OpenLPM health check

One command that answers "is OpenLPM still in order?". This folder and
`src/lib/importers/fwu-contract.json` are the central statement of how the
OpenEvo ecosystem reads FWU/MEM curriculum data.

```bash
npm run health -- --editor
```

| Area | What it asks | Needs |
|---|---|---|
| source | Does FWU's server answer, with the states and data shape we expect, and may a browser call it? | network |
| code | Does this repository, or a neighbouring one that is checked out, ask another server or hold retired addresses? | the folders |
| data | Do stored curriculum items still resolve, match FWU's text, name their school type and record a licence? | database key |
| live | Does the live app load, and does it run the current import? | network |
| editor | Do the editors on the home server answer? | `--editor` and SSH to the home server |

Run some areas with `--only source,live`. Keep a result with `--json file`.

GitHub runs the source, code and live areas every Monday (`.github/workflows/health.yml`)
and sends its usual failure mail. The data and editor areas run on a machine that
holds the database key (`.supabase-secrets/`, never committed).

## When FWU changes something

Edit `fwu-contract.json` first, then run `npm run test:fwu` and `npm run health`.
Neighbouring repositories that read the data (Me-Mo, EvoMentor, the German
curriculum repositories) copy the values from that file.

## Repairing stored items

```bash
node scripts/health/repair_fwu_sources.mjs
```

That only shows what would change. Add `--apply --backup <file outside the repository>`
to write. An address moves only when the text FWU holds there matches ours.

## Adding a check

Write a function in `openlpm_health.mjs` that reports through `out.ok`, `out.warn`,
`out.fail` or `out.skip`, and add it to the list at the bottom of the file. Print
counts and project names only: the output appears in a public log.
