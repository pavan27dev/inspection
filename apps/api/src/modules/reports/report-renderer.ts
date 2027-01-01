import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import type { Browser } from 'puppeteer-core';

export interface RenderInput {
  html: string;
  /** Returns a stored picture, or null when it is gone. Called once for each picture in the page. */
  file: (fileId: string) => Promise<{ body: Buffer; contentType: string } | null>;
}

export interface RenderResult {
  pdf: Buffer;
  pageCount: number;
}

/** Turns the report page into a PDF. */
export abstract class ReportRenderer {
  /** Why reports cannot be created on this server, or null when they can. */
  abstract readonly unavailableReason: string | null;
  abstract render(input: RenderInput): Promise<RenderResult>;
  abstract close(): Promise<void>;
}

/** Page-margin boxes (the header from page 2 and the page numbers) arrived in Chrome 131. */
const MIN_CHROME_MAJOR = 131;
/** The page and its pictures are served to the browser from this made-up address and nowhere else. */
const ORIGIN = 'https://report.invalid';
export const REPORT_FILE_PREFIX = '/files/';
const RENDER_TIMEOUT_MS = 120_000;
/** Pictures are printed about 60 mm wide. 720 pixels is 300 dots per inch at that size: sharp, without a huge file. */
export const PHOTO_MAX_PIXELS = 720;

/** Where Chrome, Chromium or Edge usually live. The first one that exists is used. */
export function findBrowser(configured: string | undefined, env: NodeJS.ProcessEnv = process.env, platform = process.platform): string | null {
  if (configured) return existsSync(configured) ? configured : null;
  const candidates: string[] = [];
  if (platform === 'win32') {
    for (const root of [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA]) {
      if (!root) continue;
      candidates.push(join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'), join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
    }
  } else if (platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    );
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/snap/bin/chromium',
      '/usr/bin/microsoft-edge',
    );
  }
  return candidates.find((path) => existsSync(path)) ?? null;
}

/** The number of pages, read from the PDF's own page tree. */
export function countPages(pdf: Buffer): number {
  const text = pdf.toString('latin1');
  let pages = 0;
  for (const match of text.matchAll(/\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)|\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/g)) {
    pages = Math.max(pages, Number(match[1] ?? match[2]));
  }
  return pages;
}

/**
 * Prints the report with Chrome (or Chromium or Edge) through Puppeteer. One browser is
 * started on first use and kept; every report gets its own page. The page can load only
 * what this class hands it: nothing is fetched from the network.
 */
export class ChromeReportRenderer extends ReportRenderer {
  private readonly logger = new Logger('ChromeReportRenderer');
  private readonly executablePath: string | null;
  private browser: Promise<Browser> | null = null;
  readonly unavailableReason: string | null;

  constructor(
    configuredPath: string | undefined,
    /** Accessibility tags help screen readers and make the file several times larger. */
    private readonly tagged = false,
  ) {
    super();
    this.executablePath = findBrowser(configuredPath);
    this.unavailableReason = this.executablePath
      ? null
      : configuredPath
        ? `Reports cannot be created: no browser was found at REPORT_BROWSER_PATH (${configuredPath}).`
        : 'Reports cannot be created: Chrome, Chromium or Edge was not found on the server. Install one, or set REPORT_BROWSER_PATH.';
    if (this.unavailableReason) this.logger.warn(this.unavailableReason);
  }

  private async launch(): Promise<Browser> {
    const { default: puppeteer } = await import('puppeteer-core');
    const root = typeof process.getuid === 'function' && process.getuid() === 0;
    const browser = await puppeteer.launch({
      executablePath: this.executablePath as string,
      // Chrome refuses to start as root with its sandbox on, which is how most containers run it.
      args: [...(root || process.env.REPORT_BROWSER_NO_SANDBOX === 'true' ? ['--no-sandbox'] : []), '--disable-dev-shm-usage', '--font-render-hinting=none'],
    });
    const version = await browser.version();
    const major = Number(/(\d+)\./.exec(version)?.[1] ?? 0);
    if (major < MIN_CHROME_MAJOR) {
      await browser.close();
      throw new Error(`${version} is too old to print reports. Version ${MIN_CHROME_MAJOR} or newer is needed for the page header.`);
    }
    this.logger.log(`Printing reports with ${version}`);
    browser.on('disconnected', () => {
      this.browser = null;
    });
    return browser;
  }

  async render(input: RenderInput): Promise<RenderResult> {
    if (!this.executablePath) throw new Error(this.unavailableReason ?? 'No browser');
    this.browser ??= this.launch().catch((error: unknown) => {
      this.browser = null;
      throw error;
    });
    const browser = await this.browser;
    const page = await browser.newPage();
    try {
      await page.setJavaScriptEnabled(true);
      await page.setRequestInterception(true);
      page.on('request', (request) => {
        const url = new URL(request.url());
        const answer = async () => {
          if (url.origin !== ORIGIN) return request.abort('blockedbyclient');
          if (url.pathname === '/') return request.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: input.html });
          if (url.pathname.startsWith(REPORT_FILE_PREFIX)) {
            const file = await input.file(decodeURIComponent(url.pathname.slice(REPORT_FILE_PREFIX.length))).catch(() => null);
            if (file) return request.respond({ status: 200, contentType: file.contentType, body: file.body });
          }
          return request.respond({ status: 404, contentType: 'text/plain', body: '' });
        };
        void answer().catch(() => undefined);
      });
      await page.goto(`${ORIGIN}/`, { waitUntil: 'load', timeout: RENDER_TIMEOUT_MS });

      // Photos arrive at camera size. Each is redrawn at print size inside the page, so a
      // report with many photos stays a reasonable size to download and to email.
      await page.evaluate(async (maxPixels: number) => {
        const images = [...document.querySelectorAll<HTMLImageElement>('img.photo')];
        await Promise.all(
          images.map(async (image) => {
            if (!image.complete || image.naturalWidth === 0) {
              image.remove();
              return;
            }
            const scale = Math.min(1, maxPixels / Math.max(image.naturalWidth, image.naturalHeight));
            if (scale === 1) return;
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(image.naturalWidth * scale);
            canvas.height = Math.round(image.naturalHeight * scale);
            const context = canvas.getContext('2d');
            if (!context) return;
            context.fillStyle = '#ffffff';
            context.fillRect(0, 0, canvas.width, canvas.height);
            context.drawImage(image, 0, 0, canvas.width, canvas.height);
            image.src = canvas.toDataURL('image/jpeg', 0.8);
            await image.decode().catch(() => undefined);
          }),
        );
      }, PHOTO_MAX_PIXELS);

      const pdf = Buffer.from(await page.pdf({ preferCSSPageSize: true, printBackground: true, tagged: this.tagged, timeout: RENDER_TIMEOUT_MS }));
      return { pdf, pageCount: countPages(pdf) };
    } finally {
      await page.close().catch(() => undefined);
    }
  }

  async close(): Promise<void> {
    const browser = await this.browser?.catch(() => null);
    this.browser = null;
    await browser?.close().catch(() => undefined);
  }
}
