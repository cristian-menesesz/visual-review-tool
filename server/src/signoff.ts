import PDFDocument from 'pdfkit';
import { all, one } from './db.js';
import { creatorOf, getReview, labelDecision } from './service.js';
import { creatorLang, creatorTz, T, tr } from './i18n.js';

const STATES: Record<string, string> = { active: T('Active'), completed: T('Completed'), archived: T('Archived'), draft: T('Draft') };

/** Date and time with the year, in the creator's language and time zone. */
function fmtFor(lang: string, tz: string | null) {
  const zone = tz || 'UTC';
  return (at: number) => {
    try {
      const s = new Date(at).toLocaleString(lang, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: zone });
      return zone === 'UTC' ? `${s} UTC` : s;
    } catch {
      return new Date(at).toISOString();
    }
  };
}

/**
 * The sign-off record: every decision with item, version, decision, name, date and time.
 * When there is a final file, both versions are named. Built with PDFKit (MIT).
 */
export function signoffPdf(reviewId: number): Promise<Buffer> {
  const review = getReview(reviewId)!;
  const creator = creatorOf(reviewId);
  const lang = creatorLang(creator.id);
  const fmt = fmtFor(lang, creatorTz(creator.id));
  const items = all('SELECT * FROM items WHERE review_id = ? ORDER BY position, id', reviewId);
  const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: tr(lang, '{title}: sign-off record', { title: review.title }), Author: creator.name } });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  doc.font('Helvetica-Bold').fontSize(18).text(review.title);
  doc.font('Helvetica').fontSize(10).fillColor('#555')
    .text(tr(lang, 'Sign-off record · {creator} · generated {date}', { creator: creator.name, date: fmt(Date.now()) }))
    .text(tr(lang, 'State: {state}', { state: STATES[review.state] ? tr(lang, STATES[review.state]) : review.state }));
  doc.moveDown();

  const cols = [50, 190, 245, 380, 470];
  const header = () => {
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#000');
    const y = doc.y;
    [T('Item'), T('Version'), T('Decision'), T('By'), T('Date and time')].map((h) => tr(lang, h)).forEach((h, i) => doc.text(h, cols[i], y, { width: (cols[i + 1] ?? 545) - cols[i] - 6 }));
    doc.moveTo(50, doc.y + 2).lineTo(545, doc.y + 2).strokeColor('#999').stroke();
    doc.moveDown(0.5);
  };
  header();

  for (const item of items) {
    const decisions = all(
      `SELECT d.*, r.name FROM decisions d LEFT JOIN reviewers r ON r.id = d.reviewer_id WHERE d.item_id = ? ORDER BY d.id`, item.id,
    );
    const finals = all('SELECT f.*, v.number FROM final_files f JOIN versions v ON v.id = f.version_id WHERE f.item_id = ? ORDER BY f.id', item.id);
    const rows: string[][] = [];
    for (const d of decisions) {
      // The version that was under review in that round.
      const v = one('SELECT number FROM versions WHERE item_id = ? AND round_number <= ? ORDER BY number DESC LIMIT 1', item.id, d.round_number);
      const label = d.decision === 'reopened'
        ? (d.reason ? tr(lang, 'Reopened: {reason}', { reason: d.reason }) : tr(lang, 'Reopened'))
        : labelDecision(d.decision, lang);
      rows.push([
        item.removed_at ? tr(lang, '{title} (removed)', { title: item.title }) : item.title,
        v ? tr(lang, 'v{v} (round {round})', { v: v.number, round: d.round_number }) : tr(lang, 'round {round}', { round: d.round_number }),
        label, d.name ?? '', fmt(d.created_at),
      ]);
    }
    for (const f of finals) {
      const prev = one('SELECT number FROM versions WHERE item_id = ? AND number < ? AND id NOT IN (SELECT version_id FROM final_files) ORDER BY number DESC LIMIT 1', item.id, f.number);
      rows.push([item.title, tr(lang, 'v{prev} > final v{v}', { prev: prev?.number ?? '?', v: f.number }), tr(lang, 'Final file uploaded'), creator.name, fmt(f.created_at)]);
    }
    if (!rows.length) rows.push([item.title, '', tr(lang, 'No decision yet'), '', '']);
    for (const r of rows) {
      if (doc.y > 760) { doc.addPage(); header(); }
      doc.font('Helvetica').fontSize(9).fillColor('#000');
      const y = doc.y;
      let bottom = y;
      r.forEach((cell, i) => {
        doc.text(cell, cols[i], y, { width: (cols[i + 1] ?? 545) - cols[i] - 6 });
        bottom = Math.max(bottom, doc.y);
      });
      doc.y = bottom + 4;
    }
    doc.moveTo(50, doc.y).lineTo(545, doc.y).strokeColor('#e5e5e5').stroke();
    doc.moveDown(0.4);
  }
  doc.end();
  return done;
}
