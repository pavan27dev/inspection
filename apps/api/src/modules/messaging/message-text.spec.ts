import type { AppSettings } from '@hi/contracts';
import { linkFor, notificationEmailText, reportEmailText, signature, smsText, textToHtml } from './message-text.js';

const settings: AppSettings = {
  companyName: 'Sharp Eye Inspections',
  contactEmail: 'care@sharpeye.example',
  contactPhone: '+91 80 4000 1234',
  website: null,
  reminderTime: '08:00',
  remindersEnabled: true,
  emailNotifications: true,
  smsNotifications: true,
};

describe('message wording', () => {
  it('links each reader to their own area of the app', () => {
    const base = 'https://app.example.com';
    expect(linkFor(base, 'ENGINEER', 'inspection', 'abc')).toBe('https://app.example.com/engineer/inspections/abc');
    expect(linkFor(base, 'ADMIN', 'inspection', 'abc')).toBe('https://app.example.com/admin/inspections/abc');
    expect(linkFor(base, 'SUPER_ADMIN', 'project', 'p1')).toBe('https://app.example.com/super-admin/b2b-projects/p1');
    // An engineer has no project screen, and a notification about nothing in particular opens the list.
    expect(linkFor(base, 'ENGINEER', 'project', 'p1')).toBe('https://app.example.com/engineer/notifications');
    expect(linkFor(base, 'ADMIN', undefined, undefined)).toBe('https://app.example.com/admin/notifications');
  });

  it('signs with the company and only the contact details that are filled in', () => {
    expect(signature(settings)).toBe('Sharp Eye Inspections\n+91 80 4000 1234\ncare@sharpeye.example');
    expect(signature({ ...settings, contactEmail: null, contactPhone: null })).toBe('Sharp Eye Inspections');
  });

  it('writes the notification and the report emails', () => {
    expect(notificationEmailText('Arjun Rao', 'B2C01: Indiranagar.', 'https://app.example.com/x', settings)).toBe(
      'Hello Arjun Rao,\n\nB2C01: Indiranagar.\n\nOpen it here: https://app.example.com/x\n\nSharp Eye Inspections\n+91 80 4000 1234\ncare@sharpeye.example',
    );
    const withNote = reportEmailText('Priya Nair', '12 Main Road, Bengaluru', 'Thank you.', settings);
    expect(withNote.startsWith('Dear Priya Nair,\n\nPlease find attached the home inspection report for 12 Main Road, Bengaluru.\n\nThank you.\n\nRegards,\n')).toBe(true);
    expect(reportEmailText(null, 'Green Meadows, Tower A, unit 101', null, settings).startsWith('Hello,\n\nPlease find attached')).toBe(true);
  });

  it('never lets typed text become markup in the HTML version', () => {
    const html = textToHtml('Note: <img src=x onerror=alert(1)> & "quotes"\n\nOpen https://app.example.com/a?b=1&c=2 now');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;quotes&quot;');
    expect(html).toContain('<a href="https://app.example.com/a?b=1&amp;c=2" style="color:#1d4ed8">https://app.example.com/a?b=1&amp;c=2</a>');
    expect(html.match(/<p /g)).toHaveLength(2);
  });

  it('keeps an SMS to one short line', () => {
    expect(smsText('Inspection today', 'B2C01 at 10:30.', settings)).toBe('Sharp Eye Inspections: Inspection today. B2C01 at 10:30.');
    expect(smsText('Title', 'x'.repeat(500), settings)).toHaveLength(300);
  });
});
