import type { AppSettings, RoleKey } from '@hi/contracts';

const AREA: Record<RoleKey, string> = { SUPER_ADMIN: '/super-admin', ADMIN: '/admin', ENGINEER: '/engineer' };

/** Where a notification's subject opens for this reader. */
export function linkFor(baseUrl: string, role: RoleKey, entityType: string | null | undefined, entityId: string | null | undefined): string {
  const area = `${baseUrl}${AREA[role]}`;
  if (entityType === 'inspection' && entityId) return `${area}/inspections/${entityId}`;
  if (entityType === 'project' && entityId && role !== 'ENGINEER') return `${area}/b2b-projects/${entityId}`;
  return `${area}/notifications`;
}

/** The lines that close every email: the company and how to reach it. */
export function signature(settings: AppSettings): string {
  return [settings.companyName, settings.contactPhone, settings.contactEmail, settings.website].filter(Boolean).join('\n');
}

export function notificationEmailText(name: string, body: string, link: string, settings: AppSettings): string {
  return `Hello ${name},\n\n${body}\n\nOpen it here: ${link}\n\n${signature(settings)}`;
}

export function reportEmailText(recipientName: string | null, place: string, message: string | null, settings: AppSettings): string {
  const greeting = recipientName ? `Dear ${recipientName},` : 'Hello,';
  const note = message ? `\n\n${message}` : '';
  return `${greeting}\n\nPlease find attached the home inspection report for ${place}.${note}\n\nRegards,\n${signature(settings)}`;
}

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The same words as the plain-text email, with paragraphs and working links. */
export function textToHtml(text: string): string {
  const paragraphs = text.split(/\n{2,}/).map((paragraph) => {
    const lines = escapeHtml(paragraph)
      .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#1d4ed8">$1</a>')
      .replace(/\n/g, '<br>');
    return `<p style="margin:0 0 14px">${lines}</p>`;
  });
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1f2937;max-width:560px">${paragraphs.join('')}</div>`;
}

/** An SMS is one short line. */
export function smsText(title: string, body: string, settings: AppSettings): string {
  return `${settings.companyName}: ${title}. ${body}`.slice(0, 300);
}
