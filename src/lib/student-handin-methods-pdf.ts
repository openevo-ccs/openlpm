import { METHOD_CRITERIA } from './supabase/group-work'
import { ratingText, type MethodsHandIn } from './student-handin-methods'
import { pdfSafe } from './student-handin-pdf'

// The PDF version of the Aufgabe 2 hand-in, for devices that do not open the Word file (same reason and same libraries as Aufgabe 1's PDF).

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })
}

export async function buildMethodsHandInPdf(h: MethodsHandIn): Promise<Blob> {
  const { jsPDF } = await import('jspdf')
  const mod = (await import('jspdf-autotable')) as any
  const autoTable: (doc: unknown, options: Record<string, unknown>) => void =
    typeof mod.default === 'function' ? mod.default : mod.default?.default ?? mod.autoTable

  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const margin = 15
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const textWidth = pageWidth - margin * 2
  let y = margin
  const ensure = (needed: number) => { if (y + needed > pageHeight - margin) { doc.addPage(); y = margin } }
  const para = (text: string, opts: { size?: number; bold?: boolean; italic?: boolean; after?: number } = {}) => {
    const size = opts.size ?? 10
    const lh = size * 0.42
    doc.setFont('helvetica', opts.bold ? (opts.italic ? 'bolditalic' : 'bold') : opts.italic ? 'italic' : 'normal')
    doc.setFontSize(size)
    for (const line of doc.splitTextToSize(pdfSafe(text), textWidth) as string[]) { ensure(lh); doc.text(line, margin, y + lh * 0.8); y += lh }
    y += opts.after ?? 2
  }
  let n = 0
  const sec = (title: string) => { ensure(14); y += 4; para(`${++n}. ${title}`, { size: 13, bold: true, after: 2 }) }
  const table = (head: string[], body: string[][], widths?: number[]) => {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [head.map(pdfSafe)],
      body: body.map((r) => r.map((c) => pdfSafe(c ?? ''))),
      styles: { font: 'helvetica', fontSize: 8, cellPadding: 1.5, overflow: 'linebreak' },
      headStyles: { fillColor: [60, 90, 70], textColor: 255, fontSize: 7 },
      columnStyles: widths ? Object.fromEntries(widths.map((w, i) => [i, { cellWidth: (textWidth * w) / 100 }])) : undefined,
    })
    y = ((doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable?.finalY ?? y) + 4
  }

  para('Ergebnis zu Aufgabe 2: Unterrichtsmethoden', { size: 18, bold: true, after: 4 })
  if (h.tool.sandbox) para('SANDBOX-DATEI: erzeugt von einer synthetischen Testperson, keine Arbeit von Studierenden.', { bold: true })
  para(h.task.course)
  para(`Gruppe: ${h.group_name}`)
  para(`Namen: ${h.member_names}`)
  para(`Erstellt am ${formatDate(h.exported_at)}`)

  sec('Bewertung der vorgeschlagenen Unterrichtsmethoden')
  para('Skala: 1 = trifft nicht zu, 2 = trifft eher nicht zu, 3 = trifft eher zu, 4 = trifft voll zu.', { italic: true })
  if (!h.goals.length) para('Noch nichts eingetragen.', { italic: true })
  for (const g of h.goals) {
    ensure(24)
    para(`${g.title} (Kl. ${g.grade_band ?? '?'})`, { bold: true, after: 1 })
    table(
      ['Methode', ...METHOD_CRITERIA.map((c) => c.label)],
      g.methods.map((m) => [`${m.role === 'concept_link' ? 'Konzeptuelles/vernetztes Lernen: ' : ''}${m.name}`, ...METHOD_CRITERIA.map((c) => ratingText(m.ratings[c.key]))]),
      [31, 23, 23, 23],
    )
    if (g.note) para(`Begründung oder Anmerkung: ${g.note}`)
  }
  if (h.proposals.length) {
    sec('Ergänzte Methoden')
    table(['Lernziel', 'Methode', 'Begründung'], h.proposals.map((x) => [x.lernziel_title ?? '', x.method, x.description]), [30, 25, 45])
  }
  sec('Reflexion')
  const written = h.reflections.filter((r) => r.text)
  if (written.length) for (const r of written) { para(r.prompt, { bold: true, after: 1 }); para(r.text) }
  else para('Noch nichts eingetragen.', { italic: true })
  y += 4
  para('Diese Datei enthält die Namen und die gemeinsame Arbeit der Gruppe, aber keine E-Mail-Adressen.', { size: 8, italic: true })
  doc.setProperties({ title: 'Ergebnis zu Aufgabe 2: Unterrichtsmethoden', creator: 'EvoMentor (OpenLPM)' })
  return doc.output('blob')
}
