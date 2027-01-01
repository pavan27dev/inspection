import { describe, expect, it } from 'vitest';
import { countPages, findBrowser } from './report-renderer.js';
import type { ReportSnapshot } from './report-snapshot.js';
import { buildReportHtml, cssString, reportHeaderText } from './report-template.js';

function snapshot(change: (draft: ReportSnapshot) => void = () => undefined): ReportSnapshot {
  const draft: ReportSnapshot = {
    schema: 1,
    inspection: {
      id: 'i1', code: 'B2B-000001', source: 'B2B', kind: 'INITIAL', startedAt: '2026-12-01T04:00:00.000Z',
      submittedAt: '2026-12-01T08:00:00.000Z', completedAt: '2026-12-02T08:00:00.000Z', overallRating: 4.26, requestNote: null, previousCode: null,
    },
    property: { name: 'Green Meadows', unit: 'Tower A, Unit 101', details: [['Project', 'Green Meadows']], logoFileId: null },
    people: { engineer: 'Arjun Rao', reviewer: 'Vikram Shah', customer: null },
    checklist: { versionNo: 1, name: 'Workbook', weights: { SIGNIFICANT: 1, MODERATE: 0.5, AESTHETIC: 0.3 }, maximumStars: 5 },
    spaces: [
      {
        name: 'Kitchen', checklist: 'Kitchen', rating: 4.26, score: 8.5, maxScore: 10, questionCount: 2, answeredCount: 2, defectCount: 1,
        about: { pictureFileIds: [], areas: [], totalArea: null, dimensions: [], materials: [], brands: [] },
        answers: [
          { no: 1, parameter: 'Flooring', defectCategory: 'Tile Crack', text: 'Are the tiles free of cracks?', severity: 'SIGNIFICANT', choice: 'DEFECT', defectLevel: 1, label: 'Up to 2 tiles cracked.', remarks: '<script>alert(1)</script> & "quoted"', score: 0.25, maxScore: 1, photoFileIds: ['f1', 'f2'] },
          { no: 2, parameter: 'Flooring', defectCategory: null, text: 'Is the floor level?', severity: 'MODERATE', choice: 'SATISFACTORY', defectLevel: null, label: 'Satisfactory', remarks: null, score: 0.5, maxScore: 0.5, photoFileIds: [] },
        ],
      },
    ],
    water: [
      { parameter: 'PH', label: 'pH', unit: null, value: null, imageFileId: null },
      { parameter: 'TDS', label: 'TDS', unit: 'ppm', value: null, imageFileId: null },
    ],
    comparison: null,
  };
  change(draft);
  return draft;
}

const meta = {
  versionNo: 2,
  generatedAt: new Date('2026-12-07T10:00:00.000Z'),
  timezone: 'Asia/Kolkata',
  companyName: 'Acme Inspections',
  fullChecklist: true,
  fileUrl: (id: string) => `/files/${id}`,
};

describe('the page header', () => {
  it('names the kind of inspection, the flat and the unit, then "Inspection Report"', () => {
    expect(reportHeaderText(snapshot())).toBe('B2B  |  Green Meadows, Tower A, Unit 101  |  Inspection Report');
    expect(
      reportHeaderText(snapshot((draft) => {
        draft.inspection.source = 'B2C';
        draft.property = { name: 'Lake View Residency', unit: 'Flat 304', details: [], logoFileId: null };
      })),
    ).toBe('B2C  |  Lake View Residency, Flat 304  |  Inspection Report');
  });

  it('uses the address alone when a booking has no flat number, and keeps a long name on one line', () => {
    const noFlat = snapshot((draft) => {
      draft.inspection.source = 'B2C';
      draft.property = { name: '12 Main Road', unit: null, details: [], logoFileId: null };
    });
    expect(reportHeaderText(noFlat)).toBe('B2C  |  12 Main Road  |  Inspection Report');
    const long = reportHeaderText(snapshot((draft) => (draft.property.name = 'A'.repeat(200))));
    expect(long.length).toBeLessThan(120);
    expect(long).toContain('…');
  });

  it('is written into the page safely whatever the name contains', () => {
    expect(cssString('Sunrise "Elite" \\ Towers\n}')).toBe('"Sunrise \\"Elite\\" \\\\ Towers }"');
    const html = buildReportHtml(snapshot((draft) => (draft.property.name = 'Sunrise "Elite"; } body { display: none')), meta);
    expect(html).toContain('content: "B2B  |  Sunrise \\"Elite\\"; } body { display: none, Tower A, Unit 101  |  Inspection Report";');
  });

  it('is switched off for the first page only', () => {
    const html = buildReportHtml(snapshot(), meta);
    expect(html).toMatch(/@page :first \{\s*margin: 0;\s*@top-left \{ content: none; border: none; \}/);
    expect(html).toContain('"Page " counter(page) " of " counter(pages)');
  });
});

describe('the report page', () => {
  it('prints what people typed as text, never as markup', () => {
    const html = buildReportHtml(snapshot(), meta);
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;quoted&quot;');
  });

  it('has the cover, the findings with their photos, and the full checklist', () => {
    const html = buildReportHtml(snapshot(), meta);
    expect(html).toContain('Acme Inspections');
    expect(html).toContain('<h1>Home Inspection Report</h1>');
    expect(html).toContain('<p class="score-number">4.3</p>');
    expect(html).toContain('Report version 2, created 7 Dec 2026');
    expect(html).toContain('Inspected on</dt><dd>1 Dec 2026');
    expect((html.match(/<img class="photo" src="\/files\/f\d"/g) ?? []).length).toBe(2);
    expect(html).toContain('<h2>Full checklist</h2>');
    expect(html).toContain('0.25 of 1');
    // Each issue is a block under its item: number and band in the severity colour, the comment, then its photos.
    expect(html).toContain('<h4>Flooring</h4>');
    expect(html).toContain('<article class="issue significant">');
    expect(html).toContain('<span class="issue-no">1</span>');
    expect(html).toContain('<p class="comment">Up to 2 tiles cracked.</p>');
    expect(html).toContain('<div class="issue-photos count-2"><figure><img class="photo" src="/files/f1" alt=""><figcaption>Photo 1 of 2</figcaption></figure>');
    // No readings were taken, so the water section is left out.
    expect(html).not.toContain('<h2>Water quality</h2>');
  });

  it('can stop after the findings, and shows readings when there are any', () => {
    const html = buildReportHtml(snapshot((draft) => (draft.water[1]!.value = 412)), { ...meta, fullChecklist: false });
    expect(html).not.toContain('<h2>Full checklist</h2>');
    expect(html).toContain('<h2>Water quality</h2>');
    expect(html).toContain('<b>412</b> ppm');
    expect(html).not.toContain('<td>pH</td>');
  });

  it('opens each space with its pictures, area, dimensions, materials and brands, when they were recorded', () => {
    const bare = buildReportHtml(snapshot(), { ...meta, fullChecklist: false });
    for (const title of ['General pictures', '<h5>Area</h5>', '<h5>Dimensions</h5>', '<h5>Materials</h5>', '<h5>Brands</h5>']) expect(bare).not.toContain(title);

    const html = buildReportHtml(
      snapshot((draft) => {
        draft.spaces[0]!.about = {
          pictureFileIds: ['g1', 'g2', 'g3', 'g4'],
          areas: [{ length: 1, width: 3, area: 3 }, { length: 10.75, width: 15.33, area: 164.8 }],
          totalArea: 167.8,
          dimensions: [['Door height', '6.8 ft'], ['Ceiling height', 'Not recorded']],
          materials: [['Flooring', 'Vitrified tiles']],
          brands: [['Switchboard', 'Schneider <Electric>']],
        };
      }),
      { ...meta, fullChecklist: false },
    );
    expect((html.match(/<img class="photo" src="\/files\/g\d"/g) ?? []).length).toBe(4);
    expect(html).toContain('<td>10.75 x 15.33 ft</td><td class="num">164.80</td>');
    expect(html).toContain('<td>Total</td><td class="num">167.80 sq ft</td>');
    expect(html).toContain('<th>Door height</th><th>Ceiling height</th>');
    expect(html).toContain('<td>6.8 ft</td><td>Not recorded</td>');
    expect(html).toContain('<td>Vitrified tiles</td>');
    expect(html).toContain('<td>Schneider &lt;Electric&gt;</td>');
    // The space's own details come before its issues.
    expect(html.indexOf('General pictures')).toBeLessThan(html.indexOf('<h5 class="issues-title">Issues</h5>'));
  });

  it('uses the engineer’s remark as the comment for a defect that is not in the checklist', () => {
    const html = buildReportHtml(
      snapshot((draft) => {
        const answer = draft.spaces[0]!.answers[0]!;
        Object.assign(answer, { choice: 'OTHERS', defectLevel: null, label: 'Others', remarks: 'Damp patch behind the sink', photoFileIds: [] });
      }),
      meta,
    );
    expect(html).toContain('<p class="comment">Damp patch behind the sink</p>');
    expect(html).toContain('No photo was taken for this issue.');
    expect(html).not.toContain('<p class="remark">');
  });

  it('says so on a report made before the office has reviewed the inspection', () => {
    const html = buildReportHtml(
      snapshot((draft) => {
        draft.people.reviewer = null;
        draft.inspection.completedAt = null;
      }),
      meta,
    );
    expect(html).toContain('Reviewed by</dt><dd>Not yet reviewed');
    expect(html).toContain('Submitted by the engineer, waiting for review');
  });

  it('titles a re-inspection as one and says what it follows', () => {
    const html = buildReportHtml(
      snapshot((draft) => {
        draft.inspection = { ...draft.inspection, kind: 'REINSPECTION', code: 'B2B-000001-R1', previousCode: 'B2B-000001', requestNote: 'Check the tiles' };
      }),
      meta,
    );
    expect(html).toContain('<h1>Home Re-inspection Report</h1>');
    expect(html).toContain('Follows inspection</dt><dd>B2B-000001');
    expect(html).toContain('<b>Re-inspection asked for:</b> Check the tiles');
  });
});

describe('the printing helpers', () => {
  it('reads the number of pages from the PDF', () => {
    expect(countPages(Buffer.from('1 0 obj\n<</Type /Pages /Count 14 /Kids [3 0 R]>>\nendobj\n2 0 obj <</Type /Page>>'))).toBe(14);
    expect(countPages(Buffer.from('<< /Count 3 /Kids [] /Type /Pages >>'))).toBe(3);
    expect(countPages(Buffer.from('not a pdf'))).toBe(0);
  });

  it('uses the configured browser only if it exists', () => {
    expect(findBrowser('/no/such/browser')).toBeNull();
    expect(findBrowser(process.execPath)).toBe(process.execPath);
  });
});
