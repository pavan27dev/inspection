import { COMPARISON_OUTCOME_LABELS, SEVERITIES, SEVERITY_LABELS, wholeStars, type ComparisonOutcome, type Severity } from '@hi/contracts';
import type { ReportSnapshot, SnapshotAnswer, SnapshotSpace } from './report-snapshot.js';

/**
 * The report as one HTML page, laid out for A4 by the browser's print engine.
 *
 * The page header is the product owner's rule: from the second page onwards, on the left,
 * the kind of inspection, the flat name and unit number, then "Inspection Report", with a
 * line under it and the report continuing below. The first page is the cover and has none.
 * Header, footer and page numbers are CSS page-margin boxes, which is why a recent Chrome
 * is needed to print it.
 */

/**
 * Fonts every desktop and server has one of; the browser that prints the report uses the first
 * it finds. Ordinary (non-variable) fonts are listed on purpose: they are embedded in the PDF
 * as real fonts, which keeps the file small and the text sharp and selectable.
 */
const FONT = `Arial, "Liberation Sans", "Helvetica Neue", "Noto Sans", "DejaVu Sans", sans-serif`;

export interface ReportMeta {
  versionNo: number;
  generatedAt: Date;
  timezone: string;
  /** Who carried out the inspections: printed on the cover. */
  companyName: string;
  /** How to reach the company (phone, email, website), printed under the sign-off when there is any. */
  contact?: string[];
  /** Whether the report ends with every check and its answer, or stops after the findings. */
  fullChecklist: boolean;
  /** Address of a stored file inside the page, for pictures. */
  fileUrl: (fileId: string) => string;
}

const esc = (value: string | number): string =>
  String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** A string literal for a CSS `content` value: nothing in it can end the string or the rule. */
export const cssString = (value: string): string =>
  `"${value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

const clip = (value: string, max: number): string => (value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value);

/** The line printed at the top of every page from the second onwards. */
export function reportHeaderText(snapshot: ReportSnapshot): string {
  const place = [clip(snapshot.property.name, 60), snapshot.property.unit].filter(Boolean).join(', ');
  return `${snapshot.inspection.source}  |  ${place}  |  Inspection Report`;
}

const rating = (value: number | null): string => (value === null ? 'Not rated' : value.toFixed(1));

const STAR = 'M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.4 6.2 20.5l1.1-6.5L2.6 9.4l6.5-.9z';
function stars(value: number | null, size = 3.4): string {
  const filled = value === null ? 0 : wholeStars(value);
  const one = (on: boolean) =>
    `<svg viewBox="0 0 24 24" width="${size}mm" height="${size}mm" aria-hidden="true"><path d="${STAR}" fill="${on ? '#f2a600' : 'none'}" stroke="${on ? '#f2a600' : '#b6c2cd'}" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
  return `<span class="stars">${Array.from({ length: 5 }, (_, index) => one(index < filled)).join('')}</span>`;
}

const isDefect = (answer: SnapshotAnswer) => answer.choice === 'DEFECT' || answer.choice === 'OTHERS';

function severityPill(severity: Severity): string {
  return `<span class="pill ${severity.toLowerCase()}">${esc(SEVERITY_LABELS[severity])}</span>`;
}

const OUTCOME_CLASS: Record<ComparisonOutcome, string> = { RESOLVED: 'fixed', OPEN: 'open', CHANGED: 'changed', NEW: 'new' };

export function buildReportHtml(snapshot: ReportSnapshot, meta: ReportMeta): string {
  const { inspection, property, people, checklist } = snapshot;
  const date = (isoDate: string | null) =>
    isoDate === null
      ? 'Not recorded'
      : new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: meta.timezone }).format(new Date(isoDate));
  const isReinspection = inspection.kind === 'REINSPECTION';
  const title = isReinspection ? 'Home Re-inspection Report' : 'Home Inspection Report';
  const header = reportHeaderText(snapshot);
  const footer = `${inspection.code}, report version ${meta.versionNo}`;

  const defects = snapshot.spaces.flatMap((space) => space.answers.filter(isDefect));
  const bySeverity = Object.fromEntries(SEVERITIES.map((severity) => [severity, defects.filter((answer) => answer.severity === severity).length])) as Record<Severity, number>;
  const totalQuestions = snapshot.spaces.reduce((sum, space) => sum + space.questionCount, 0);
  const weights = SEVERITIES.map((severity) => `${SEVERITY_LABELS[severity]} ${checklist.weights[severity]}`).join(', ');

  const details = (rows: Array<[string, string]>) =>
    `<dl class="details">${rows.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`;

  // --- cover -----------------------------------------------------------------
  const coverFacts: Array<[string, string]> = [
    ['Inspection number', inspection.code],
    ['Inspected on', date(inspection.submittedAt ?? inspection.startedAt)],
    ['Inspected by', people.engineer ?? 'Not recorded'],
    ['Reviewed by', people.reviewer ?? 'Not yet reviewed'],
  ];
  if (people.customer) coverFacts.unshift(['Prepared for', people.customer]);
  if (isReinspection && inspection.previousCode) coverFacts.push(['Follows inspection', inspection.previousCode]);

  const cover = `
<section class="cover">
  <div class="band">
    <p class="company">${esc(meta.companyName)}</p>
    ${property.logoFileId ? `<img class="logo" src="${esc(meta.fileUrl(property.logoFileId))}" alt="">` : ''}
    <h1>${esc(title)}</h1>
    <p class="kind">${esc(inspection.source)} inspection</p>
  </div>
  <div class="cover-body">
    <p class="place">${esc(property.name)}</p>
    ${property.unit ? `<p class="unit">${esc(property.unit)}</p>` : ''}
    <div class="score">
      <p class="score-number">${esc(rating(inspection.overallRating))}</p>
      <div>
        ${stars(inspection.overallRating, 7)}
        <p class="score-note">Property rating out of ${esc(checklist.maximumStars)}, from ${esc(totalQuestions.toLocaleString('en-IN'))} checks in ${esc(snapshot.spaces.length)} ${snapshot.spaces.length === 1 ? 'space' : 'spaces'}</p>
      </div>
    </div>
    ${details(coverFacts)}
  </div>
  <p class="cover-foot">Report version ${esc(meta.versionNo)}, created ${esc(date(meta.generatedAt.toISOString()))}. Checklist version ${esc(checklist.versionNo)}.</p>
</section>`;

  // --- summary ---------------------------------------------------------------
  const spaceRows = snapshot.spaces
    .map((space) => {
      const found = space.answers.filter(isDefect);
      return `<tr>
        <td>${esc(space.name)}<span class="sub">${esc(space.checklist)} checklist</span></td>
        <td class="num">${esc(space.questionCount)}</td>
        ${SEVERITIES.map((severity) => `<td class="num">${esc(found.filter((answer) => answer.severity === severity).length)}</td>`).join('')}
        <td class="rate">${stars(space.rating)} <b>${esc(rating(space.rating))}</b></td>
      </tr>`;
    })
    .join('');

  const summary = `
<section>
  <h2>Summary</h2>
  ${isReinspection && inspection.requestNote ? `<p class="note"><b>Re-inspection asked for:</b> ${esc(inspection.requestNote)}</p>` : ''}
  ${details(property.details)}
  <div class="stats">
    <div><b>${esc(defects.length)}</b><span>${defects.length === 1 ? 'issue' : 'issues'} recorded</span></div>
    ${SEVERITIES.map((severity) => `<div><b>${esc(bySeverity[severity])}</b><span>${esc(SEVERITY_LABELS[severity])}</span></div>`).join('')}
  </div>
  <table class="grid">
    <thead><tr><th>Space</th><th class="num">Checks</th>${SEVERITIES.map((severity) => `<th class="num">${esc(SEVERITY_LABELS[severity])}</th>`).join('')}<th>Rating</th></tr></thead>
    <tbody>${spaceRows}</tbody>
    <tfoot><tr><td colspan="5">Property rating (average of the spaces)</td><td class="rate">${stars(inspection.overallRating)} <b>${esc(rating(inspection.overallRating))}</b></td></tr></tfoot>
  </table>
  <h3>How the rating is worked out</h3>
  <p class="small">Every check carries a weight by its severity: ${esc(weights)}. A satisfactory check earns its full weight. A defect earns half the weight or less, falling as the defect gets more severe. Checks marked not applicable are left out. A space's rating is the weight it earned divided by the most it could earn, times ${esc(checklist.maximumStars)}. The property rating is the average of the spaces. Ratings are shown to one decimal place; the stars show the rating rounded to a whole star.</p>
</section>`;

  // --- re-inspection comparison -------------------------------------------------
  let comparison = '';
  if (snapshot.comparison) {
    const { totals, previous, spaces } = snapshot.comparison;
    const items = spaces
      .filter((space) => space.items.length > 0)
      .map(
        (space) => `
      <h3>${esc(space.name)}</h3>
      <table class="grid compare">
        <thead><tr><th class="no">No.</th><th>Check</th><th>At ${esc(previous.code)}</th><th>Now</th><th>Result</th></tr></thead>
        <tbody>${space.items
          .map(
            (item) => `<tr>
            <td class="no">${esc(item.no)}</td>
            <td>${esc(item.text)}<span class="sub">${esc(item.parameter)}, ${esc(SEVERITY_LABELS[item.severity].toLowerCase())}</span></td>
            <td>${item.previous ? `${esc(item.previous.label)}${item.previous.remarks ? `<span class="sub">${esc(item.previous.remarks)}</span>` : ''}` : 'No defect'}</td>
            <td>${item.current ? `${esc(item.current.label)}${item.current.remarks ? `<span class="sub">${esc(item.current.remarks)}</span>` : ''}` : 'Not answered'}</td>
            <td><span class="pill ${OUTCOME_CLASS[item.outcome]}">${esc(COMPARISON_OUTCOME_LABELS[item.outcome])}</span></td>
          </tr>`,
          )
          .join('')}</tbody>
      </table>`,
      )
      .join('');
    comparison = `
<section>
  <h2>Compared with ${esc(previous.code)}</h2>
  <div class="stats">
    <div><b>${esc(totals.resolved)}</b><span>Fixed</span></div>
    <div><b>${esc(totals.open)}</b><span>Still open</span></div>
    <div><b>${esc(totals.changed)}</b><span>Changed</span></div>
    <div><b>${esc(totals.added)}</b><span>New ${totals.added === 1 ? 'defect' : 'defects'}</span></div>
  </div>
  <p class="small">${esc(totals.previousDefects)} ${totals.previousDefects === 1 ? 'defect was' : 'defects were'} recorded at ${esc(previous.code)}. Rating then: <b>${esc(rating(previous.overallRating))}</b>. Rating now: <b>${esc(rating(inspection.overallRating))}</b>.</p>
  ${items || '<p class="small">No defects at either inspection.</p>'}
</section>`;
  }

  // --- issues ---------------------------------------------------------------
  // One block per issue: what was found, the engineer's remark, then the photos taken for it.
  // The band on the left and the number carry the severity colour.
  const issueBlock = (answer: SnapshotAnswer, number: number) => {
    // A listed defect is described in the checklist's words; for any other defect the engineer's remark is the description.
    const other = answer.choice === 'OTHERS';
    const comment = other ? (answer.remarks ?? 'A defect not listed in the checklist.') : answer.label;
    const pictures = answer.photoFileIds;
    return `<article class="issue ${answer.severity.toLowerCase()}">
      <div class="issue-top">
        <span class="issue-no">${esc(number)}</span>
        <div class="issue-text">
          <p class="comment">${esc(comment)}</p>
          ${!other && answer.remarks ? `<p class="remark"><b>Engineer's remark:</b> ${esc(answer.remarks)}</p>` : ''}
          <p class="check">Check ${esc(answer.no)}: ${esc(answer.text)}</p>
        </div>
        <span class="issue-severity">${esc(SEVERITY_LABELS[answer.severity])}</span>
      </div>
      ${
        pictures.length === 0
          ? '<p class="no-picture">No photo was taken for this issue.</p>'
          : `<div class="issue-photos count-${Math.min(pictures.length, 3)}">${pictures
              .map((fileId, index) => `<figure><img class="photo" src="${esc(meta.fileUrl(fileId))}" alt=""><figcaption>Photo ${esc(index + 1)} of ${esc(pictures.length)}</figcaption></figure>`)
              .join('')}</div>`
      }
    </article>`;
  };
  // What the engineer recorded about the space itself: pictures, area, dimensions, materials, brands.
  const facts = (title: string, rows: Array<[string, string]>) =>
    rows.length === 0
      ? ''
      : `<div class="facts"><h5>${esc(title)}</h5><table class="grid"><thead><tr>${rows.map(([label]) => `<th>${esc(label)}</th>`).join('')}</tr></thead>
        <tbody><tr>${rows.map(([, value]) => `<td>${esc(value)}</td>`).join('')}</tr></tbody></table></div>`;
  const aboutSpace = (space: SnapshotSpace) => {
    const about = space.about;
    if (!about) return '';
    const feet = (value: number) => value.toFixed(2);
    const pictures =
      about.pictureFileIds.length === 0
        ? ''
        : `<div class="facts"><h5>General pictures</h5><div class="general">${about.pictureFileIds.map((fileId) => `<img class="photo" src="${esc(meta.fileUrl(fileId))}" alt="">`).join('')}</div></div>`;
    const area =
      about.areas.length === 0
        ? ''
        : `<div class="facts"><h5>Area</h5><table class="grid area">
          <thead><tr><th>Dimension (ft x ft)</th><th class="num">Area (sq ft)</th></tr></thead>
          <tbody>${about.areas.map((row) => `<tr><td>${esc(feet(row.length))} x ${esc(feet(row.width))} ft</td><td class="num">${esc(feet(row.area))}</td></tr>`).join('')}</tbody>
          <tfoot><tr><td>Total</td><td class="num">${esc(feet(about.totalArea ?? 0))} sq ft</td></tr></tfoot>
        </table></div>`;
    return `${pictures}${area}${facts('Dimensions', about.dimensions)}${facts('Materials', about.materials)}${facts('Brands', about.brands)}`;
  };
  const issuesOfSpace = (space: SnapshotSpace, index: number) => {
    const found = space.answers.filter(isDefect);
    // Grouped under the item they belong to, in the checklist's order: Flooring, Wall Finish, Doors and so on.
    const items = [...new Set(found.map((answer) => answer.parameter))];
    let number = 0;
    return `<h3 class="space${index === 0 ? '' : ' next'}">${esc(space.name)} <span class="count">${esc(found.length)} ${found.length === 1 ? 'issue' : 'issues'}, rated ${esc(rating(space.rating))}</span></h3>
      ${aboutSpace(space)}
      <h5 class="issues-title">Issues</h5>
      ${
        found.length === 0
          ? '<p class="small">No issues recorded in this space.</p>'
          : items
              .map(
                (item) => `<h4>${esc(item)}</h4>
        ${found
          .filter((answer) => answer.parameter === item)
          .map((answer) => issueBlock(answer, ++number))
          .join('')}`,
              )
              .join('')
      }`;
  };
  const defectSection = `
<section class="new-page">
  <h2>Space by space</h2>
  <p class="legend">Each space starts with its pictures and measurements, then its issues. Each issue shows what was found, the engineer's remark and the photos taken for it. Colour shows severity: ${SEVERITIES.map((severity) => `<span class="key-item"><span class="key ${severity.toLowerCase()}"></span>${esc(SEVERITY_LABELS[severity])}</span>`).join(' ')}</p>
  ${snapshot.spaces.map(issuesOfSpace).join('')}
</section>`;

  // --- water quality -----------------------------------------------------------
  const readings = snapshot.water.filter((reading) => reading.value !== null || reading.imageFileId);
  const water =
    readings.length === 0
      ? ''
      : `
<section class="keep">
  <h2>Water quality</h2>
  <p class="small">Readings as taken on site. They are recorded only: they are not judged against a limit and do not change the rating.</p>
  <table class="grid water">
    <thead><tr><th>Reading</th><th>Value</th><th>Picture</th></tr></thead>
    <tbody>${readings
      .map(
        (reading) => `<tr>
        <td>${esc(reading.label)}</td>
        <td>${reading.value === null ? 'Not recorded' : `<b>${esc(reading.value)}</b>${reading.unit ? ` ${esc(reading.unit)}` : ''}`}</td>
        <td>${reading.imageFileId ? `<img class="photo" src="${esc(meta.fileUrl(reading.imageFileId))}" alt="">` : 'No picture'}</td>
      </tr>`,
      )
      .join('')}</tbody>
  </table>
</section>`;

  // --- full checklist ------------------------------------------------------------
  const checklistRow = (answer: SnapshotAnswer) => `<tr class="${isDefect(answer) ? 'is-defect' : ''}">
      <td class="no">${esc(answer.no)}</td>
      <td>${esc(answer.text)}</td>
      <td>${esc(SEVERITY_LABELS[answer.severity])}</td>
      <td>${esc(answer.label)}${answer.remarks ? `<span class="sub">${esc(answer.remarks)}</span>` : ''}</td>
      <td class="num">${answer.maxScore === null || answer.score === null ? (answer.choice === 'NOT_APPLICABLE' ? 'Left out' : '') : `${esc(Number(answer.score.toFixed(3)))} of ${esc(answer.maxScore)}`}</td>
    </tr>`;
  const checklistTable = (space: SnapshotSpace) => `
    <h3>${esc(space.name)} <span class="count">${esc(space.answeredCount)} of ${esc(space.questionCount)} answered, score ${esc(Number(space.score.toFixed(2)))} of ${esc(Number(space.maxScore.toFixed(2)))}</span></h3>
    <table class="grid checklist">
      <thead><tr><th class="no">No.</th><th>Check</th><th>Severity</th><th>Answer</th><th class="num">Score</th></tr></thead>
      <tbody>${space.answers
        .map((answer, index) => {
          // Checks are grouped under the item they belong to, as in the workbook.
          const group = index === 0 || space.answers[index - 1]?.parameter !== answer.parameter;
          return `${group ? `<tr class="group"><td colspan="5">${esc(answer.parameter)}</td></tr>` : ''}${checklistRow(answer)}`;
        })
        .join('')}</tbody>
    </table>`;
  const fullChecklist = !meta.fullChecklist
    ? ''
    : `
<section class="new-page">
  <h2>Full checklist</h2>
  <p class="small">Every check in every space, with the answer given and the score it earned. Checklist "${esc(checklist.name)}", version ${esc(checklist.versionNo)}.</p>
  ${snapshot.spaces.map(checklistTable).join('')}
</section>`;

  // --- sign-off ----------------------------------------------------------------
  const signOff = `
<section class="keep">
  <h2>Sign-off</h2>
  <div class="sign">
    <div><span>Inspected by</span><b>${esc(people.engineer ?? 'Not recorded')}</b><span>Submitted ${esc(date(inspection.submittedAt))}</span></div>
    <div><span>Reviewed and approved by</span><b>${esc(people.reviewer ?? 'Not yet reviewed')}</b><span>${inspection.completedAt ? `Approved ${esc(date(inspection.completedAt))}` : 'Submitted by the engineer, waiting for review'}</span></div>
  </div>${
    meta.contact && meta.contact.length > 0
      ? `\n  <p style="margin:6mm 0 0;font-size:9.5pt;color:#475569">For questions about this report, contact ${esc(meta.companyName)}: ${meta.contact.map((line) => esc(line)).join(' &nbsp;|&nbsp; ')}</p>`
      : ''
  }
</section>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(`${inspection.code} ${title}`)}</title>
<style>
@page {
  size: A4;
  margin: 24mm 14mm 18mm 14mm;
  @top-left {
    content: ${cssString(header)};
    white-space: pre;
    width: 100%;
    vertical-align: bottom;
    padding-bottom: 2mm;
    margin-bottom: 5mm;
    border-bottom: 0.3mm solid #14212b;
    font: 600 9pt ${FONT};
    color: #14212b;
  }
  @bottom-left { content: ${cssString(footer)}; font: 8pt ${FONT}; color: #5a6b7a; }
  @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 8pt ${FONT}; color: #5a6b7a; }
}
/* The cover is the first page: no margins, no header, no footer. */
@page :first {
  margin: 0;
  @top-left { content: none; border: none; }
  @bottom-left { content: none; }
  @bottom-right { content: none; }
}
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; font: 9.5pt/1.45 ${FONT}; color: #14212b; }
p { margin: 0; }
b { font-weight: 600; }
h2 { margin: 0 0 4mm; font-size: 15pt; line-height: 1.2; font-weight: 700; break-after: avoid; }
h3 { margin: 6mm 0 2.5mm; font-size: 11pt; line-height: 1.25; font-weight: 600; break-after: avoid; }
h5 { margin: 4mm 0 1.5mm; font-size: 8.5pt; font-weight: 700; color: #334452; break-after: avoid; }
h3.space { margin-top: 5mm; padding-bottom: 1.5mm; border-bottom: 0.4mm solid #1b64be; font-size: 13pt; }
h3.space.next { break-before: page; margin-top: 0; }
h5.issues-title { margin-top: 6mm; font-size: 10pt; color: #14212b; }
.facts { break-inside: avoid; }
.facts table.grid { table-layout: fixed; }
.facts table.grid th, .facts table.grid td { text-align: center; }
.facts table.area { width: 110mm; }
.facts table.area th:first-child, .facts table.area td:first-child { text-align: left; }
.general { display: grid; grid-template-columns: 1fr 1fr; gap: 2.5mm; }
.general .photo { height: 58mm; object-fit: cover; }
h4 { margin: 4mm 0 1.5mm; font-size: 9.5pt; line-height: 1.25; font-weight: 600; color: #1b64be; break-after: avoid; }
section { margin-bottom: 9mm; }
section.new-page { break-before: page; }
section.keep, .defect, .stats, .sign, tr { break-inside: avoid; }
.small { font-size: 8.5pt; color: #334452; max-width: 165mm; }
.sub { display: block; font-size: 7.5pt; color: #5a6b7a; }
.count { font-size: 8.5pt; font-weight: 400; color: #5a6b7a; margin-left: 2mm; }
.note { margin-bottom: 4mm; padding: 2.5mm 3mm; background: #efecfd; border-radius: 1.5mm; }
.stars { display: inline-flex; gap: 0.4mm; vertical-align: -0.6mm; }

.cover { height: 296.5mm; display: flex; flex-direction: column; break-after: page; }
.band { position: relative; background: #1b64be; color: #fff; padding: 16mm 16mm 14mm; }
.band .company { font-size: 11pt; font-weight: 600; }
.band .logo { position: absolute; top: 12mm; right: 16mm; max-width: 42mm; max-height: 22mm; padding: 2mm; background: #fff; border-radius: 2mm; object-fit: contain; }
.band h1 { margin: 30mm 0 2mm; font-size: 30pt; line-height: 1.1; font-weight: 700; }
.band .kind { font-size: 11pt; opacity: 0.9; }
.cover-body { flex: 1; padding: 14mm 16mm 0; }
.place { font-size: 21pt; line-height: 1.2; font-weight: 700; }
.unit { margin-top: 1.5mm; font-size: 13pt; color: #334452; }
.score { display: flex; align-items: center; gap: 7mm; margin: 12mm 0; padding: 7mm 0; border-top: 0.3mm solid #cbd5df; border-bottom: 0.3mm solid #cbd5df; }
.score-number { font-size: 44pt; line-height: 1; font-weight: 700; font-variant-numeric: tabular-nums; }
.score-note { margin-top: 2mm; font-size: 9pt; color: #334452; }
.cover-foot { padding: 0 16mm 12mm; font-size: 8.5pt; color: #5a6b7a; }

.details { display: grid; grid-template-columns: 1fr 1fr; gap: 3mm 10mm; margin: 0 0 6mm; }
.details div { break-inside: avoid; }
.details dt { font-size: 8pt; color: #5a6b7a; }
.details dd { margin: 0; font-weight: 500; overflow-wrap: anywhere; }

.stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 3mm; margin: 0 0 6mm; }
.stats div { padding: 3mm; border: 0.3mm solid #cbd5df; border-radius: 1.5mm; }
.stats b { display: block; font-size: 16pt; line-height: 1.1; font-variant-numeric: tabular-nums; }
.stats span { font-size: 8.5pt; color: #334452; }

table.grid { width: 100%; border-collapse: collapse; }
table.grid thead { display: table-header-group; }
table.grid th { padding: 1.8mm 2mm; text-align: left; font-size: 8pt; font-weight: 600; color: #334452; background: #f1f5f9; border-bottom: 0.3mm solid #cbd5df; }
table.grid td { padding: 1.8mm 2mm; vertical-align: top; border-bottom: 0.2mm solid #e2e8ee; overflow-wrap: anywhere; }
table.grid tfoot td { font-weight: 600; background: #f8fafc; border-top: 0.3mm solid #cbd5df; }
table.grid .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
table.grid .no { width: 11mm; color: #5a6b7a; font-variant-numeric: tabular-nums; }
table.grid .rate { white-space: nowrap; }
table.checklist, table.compare { font-size: 8pt; }
table.checklist { font-size: 7.5pt; line-height: 1.3; }
table.checklist td { padding: 1mm 2mm; }
table.checklist td:nth-child(3) { width: 19mm; color: #5a6b7a; }
table.checklist td:nth-child(4) { width: 52mm; }
table.checklist .num { width: 19mm; }
table.checklist tr.is-defect td { background: #fef3d9; }
table.checklist tr.group td { padding-top: 2mm; font-weight: 600; background: #f8fafc; break-after: avoid; }
table.compare td:nth-child(3), table.compare td:nth-child(4) { width: 42mm; }
table.water td:nth-child(1) { width: 40mm; }
table.water td:nth-child(2) { width: 45mm; }

.pill { display: inline-block; padding: 0.2mm 1.6mm; border-radius: 1mm; font-size: 7.5pt; font-weight: 600; white-space: nowrap; }
.pill.significant, .pill.new { background: #fbe9e7; color: #a93226; }
.pill.moderate, .pill.open { background: #fdf0d5; color: #8a5a00; }
.pill.aesthetic { background: #e9eef3; color: #475569; }
.pill.fixed { background: #e2f7f1; color: #0a705b; }
.pill.changed { background: #efecfd; color: #4a33b0; }

.legend { margin: -1mm 0 2mm; font-size: 8.5pt; color: #334452; break-after: avoid; }
.key-item { white-space: nowrap; }
.key { display: inline-block; width: 3mm; height: 3mm; margin: 0 1.2mm 0 3mm; border-radius: 50%; vertical-align: -0.4mm; }
/* Severity colours: red for significant, amber for moderate, slate for aesthetic. */
.key.significant { background: #c0392b; }
.key.moderate { background: #e08e0b; }
.key.aesthetic { background: #64748b; }
.issue { margin: 0 0 3.5mm; padding: 3.5mm 4mm 3.5mm 5mm; border: 0.3mm solid #dfe5ea; border-left-width: 1.6mm; border-radius: 1.5mm; break-inside: avoid; }
.issue.significant { border-left-color: #c0392b; background: #fdf5f4; }
.issue.moderate { border-left-color: #e08e0b; background: #fffaf0; }
.issue.aesthetic { border-left-color: #64748b; background: #f7f9fb; }
.issue-top { display: flex; align-items: flex-start; gap: 3.5mm; }
.issue-no { flex: none; width: 8mm; height: 8mm; border-radius: 50%; color: #fff; font-size: 9.5pt; font-weight: 700; line-height: 8mm; text-align: center; font-variant-numeric: tabular-nums; }
.issue.significant .issue-no { background: #c0392b; }
.issue.moderate .issue-no { background: #e08e0b; }
.issue.aesthetic .issue-no { background: #64748b; }
.issue-text { flex: 1; min-width: 0; }
.issue .comment { font-size: 11pt; line-height: 1.35; font-weight: 600; }
.issue .remark { margin-top: 1.2mm; color: #334452; }
.issue .check { margin-top: 1.5mm; font-size: 7.5pt; color: #5a6b7a; }
.issue-severity { flex: none; padding: 0.4mm 2mm; border-radius: 3mm; font-size: 7.5pt; font-weight: 600; border: 0.3mm solid currentColor; background: #fff; }
.issue.significant .issue-severity { color: #a93226; }
.issue.moderate .issue-severity { color: #8a5a00; }
.issue.aesthetic .issue-severity { color: #475569; }
.issue .no-picture { margin: 2.5mm 0 0 11.5mm; font-size: 8pt; color: #5a6b7a; }
.issue-photos { display: grid; gap: 2.5mm; margin: 3mm 0 0 11.5mm; }
.issue-photos.count-1 { grid-template-columns: 1fr; max-width: 95mm; }
.issue-photos.count-2 { grid-template-columns: 1fr 1fr; }
.issue-photos.count-3 { grid-template-columns: 1fr 1fr 1fr; }
.issue-photos figure { margin: 0; }
.issue-photos figcaption { margin-top: 0.8mm; font-size: 7pt; color: #5a6b7a; }
.issue-photos.count-1 .photo { height: 68mm; }
.issue-photos.count-2 .photo { height: 56mm; }
.issue-photos.count-3 .photo { height: 40mm; }
.issue .photo { background: #fff; }
.photo { display: block; width: 100%; height: 44mm; object-fit: contain; background: #f1f5f9; border: 0.2mm solid #cbd5df; border-radius: 1mm; }
table.water .photo { width: 58mm; }

.sign { display: grid; grid-template-columns: 1fr 1fr; gap: 6mm; }
.sign div { padding: 4mm; border: 0.3mm solid #cbd5df; border-radius: 1.5mm; }
.sign span { display: block; font-size: 8.5pt; color: #5a6b7a; }
.sign b { display: block; margin: 1mm 0; font-size: 11pt; }
</style>
</head>
<body>
${cover}
${summary}
${comparison}
${defectSection}
${water}
${fullChecklist}
${signOff}
</body>
</html>`;
}
