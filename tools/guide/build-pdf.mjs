// Builds Tracewright-for-Salesforce-Guide.pdf (project root, next to README.md) from docs/guide/index.html with Playwright's Chromium (dev dependency only).
// Run: npm run guide:pdf. Retake the screenshots first with npm run guide:shots when the panel changes.
// With PREVIEW_DIR=<folder>, also saves one PNG per page there for checking the layout.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const src = path.join(root, 'docs', 'guide', 'index.html');
const out = path.join(root, 'Tracewright-for-Salesforce-Guide.pdf');

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto(pathToFileURL(src).href, { waitUntil: 'load' });
  await page.evaluate(() => Promise.all([...document.images].map((i) => (i.complete ? null : new Promise((r) => { i.onload = r; i.onerror = r; })))));
  const broken = await page.evaluate(() => [...document.images].filter((i) => !i.naturalWidth).map((i) => i.getAttribute('src')));
  if (broken.length) throw new Error(`Missing images: ${broken.join(', ')}. Run npm run guide:shots first.`);
  await page.pdf({ path: out, format: 'A4', printBackground: true, preferCSSPageSize: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
  console.log(`Wrote ${path.relative(root, out)}`);

  if (process.env.PREVIEW_DIR) {
    fs.mkdirSync(process.env.PREVIEW_DIR, { recursive: true });
    await page.emulateMedia({ media: 'print' });
    await page.setViewportSize({ width: 794, height: 1123 });
    const pages = page.locator('section.page');
    for (let i = 0; i < await pages.count(); i++) {
      await pages.nth(i).screenshot({ path: path.join(process.env.PREVIEW_DIR, `page-${String(i + 1).padStart(2, '0')}.png`) });
    }
  }
} finally {
  await browser.close();
}
