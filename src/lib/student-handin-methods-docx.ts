import { METHOD_CRITERIA } from './supabase/group-work'
import { ratingText, type MethodsHandIn } from './student-handin-methods'

// The Word version of the Aufgabe 2 hand-in. Loaded on demand like the Aufgabe 1 file: the docx library is large.

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })
}

export async function buildMethodsHandInDocx(h: MethodsHandIn): Promise<Blob> {
  const { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType } = await import('docx')
  const p = (text: string, opts: { bold?: boolean; italics?: boolean; size?: number } = {}) =>
    new Paragraph({ children: [new TextRun({ text, bold: opts.bold, italics: opts.italics, size: opts.size })], spacing: { after: 100 } })
  const h1 = (text: string) => new Paragraph({ text, heading: HeadingLevel.HEADING_1, spacing: { before: 280, after: 120 } })
  const h2 = (text: string) => new Paragraph({ text, heading: HeadingLevel.HEADING_2, spacing: { before: 200, after: 80 } })
  const cell = (text: string, bold = false, width?: number) =>
    new TableCell({ width: width ? { size: width, type: WidthType.PERCENTAGE } : undefined, children: [new Paragraph({ children: [new TextRun({ text, bold, size: 18 })] })] })
  const table = (header: string[], rows: string[][], widths?: number[]) =>
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({ tableHeader: true, children: header.map((t, i) => cell(t, true, widths?.[i])) }),
        ...rows.map((r) => new TableRow({ children: r.map((t, i) => cell(t, false, widths?.[i])) })),
      ],
    })

  const children: (InstanceType<typeof Paragraph> | InstanceType<typeof Table>)[] = []
  children.push(new Paragraph({ text: 'Ergebnis zu Aufgabe 2: Unterrichtsmethoden', heading: HeadingLevel.TITLE }))
  if (h.tool.sandbox) children.push(p('SANDBOX-DATEI: erzeugt von einer synthetischen Testperson, keine Arbeit von Studierenden.', { bold: true }))
  children.push(p(h.task.course))
  children.push(p(`Gruppe: ${h.group_name}`))
  children.push(p(`Namen: ${h.member_names}`))
  children.push(p(`Erstellt am ${formatDate(h.exported_at)}`))

  children.push(h1('1. Bewertung der vorgeschlagenen Unterrichtsmethoden'))
  children.push(p('Skala: 1 = trifft nicht zu, 2 = trifft eher nicht zu, 3 = trifft eher zu, 4 = trifft voll zu.', { italics: true }))
  if (!h.goals.length) children.push(p('Noch nichts eingetragen.', { italics: true }))
  for (const g of h.goals) {
    children.push(h2(`${g.title} (Kl. ${g.grade_band ?? '?'})`))
    children.push(
      table(
        ['Methode', ...METHOD_CRITERIA.map((c) => c.label)],
        g.methods.map((m) => [`${m.role === 'concept_link' ? 'Konzeptuelles/vernetztes Lernen: ' : ''}${m.name}`, ...METHOD_CRITERIA.map((c) => ratingText(m.ratings[c.key]))]),
        [31, 23, 23, 23],
      ),
    )
    if (g.note) children.push(p(`Begründung oder Anmerkung: ${g.note}`))
  }

  let n = 1
  if (h.proposals.length) {
    children.push(h1(`${++n}. Ergänzte Methoden`))
    children.push(table(['Lernziel', 'Methode', 'Begründung'], h.proposals.map((x) => [x.lernziel_title ?? '', x.method, x.description]), [30, 25, 45]))
  }

  children.push(h1(`${++n}. Reflexion`))
  const written = h.reflections.filter((r) => r.text)
  if (written.length) for (const r of written) { children.push(p(r.prompt, { bold: true })); children.push(p(r.text)) }
  else children.push(p('Noch nichts eingetragen.', { italics: true }))

  children.push(p('Diese Datei enthält die Namen und die gemeinsame Arbeit der Gruppe, aber keine E-Mail-Adressen.', { italics: true, size: 16 }))
  const doc = new Document({ creator: 'EvoMentor (OpenLPM)', title: 'Ergebnis zu Aufgabe 2: Unterrichtsmethoden', sections: [{ children }] })
  return Packer.toBlob(doc)
}
