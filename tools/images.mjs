#!/usr/bin/env node
/**
 * Картинки сайта из одного источника — знака в духе assets/img/favicon.svg:
 *   assets/img/og.png               1200 × 630 — превью ссылки в соцсетях и мессенджерах;
 *   assets/img/apple-touch-icon.png  180 × 180 — значок на экране iPhone;
 *   assets/img/icon-512.png          512 × 512 — значок установленного сайта (site.webmanifest).
 *
 *   node tools/images.mjs
 *
 * Нужен playwright (npm i). Шрифты берутся из Google Fonts — нужна сеть.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = (f) => path.join(ROOT, 'assets/img', f);

const LOOP = 'M32 32C27 23.5 13.5 23.5 13.5 32C13.5 40.5 27 40.5 32 32C37 23.5 50.5 23.5 50.5 32C50.5 40.5 37 40.5 32 32z';
const mark = (size, radius) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size}" height="${size}"><rect width="64" height="64" rx="${radius}" fill="#171A20"/><path d="${LOOP}" fill="none" stroke="#fff" stroke-width="4.5" stroke-linejoin="round"/><circle cx="50.5" cy="32" r="4.5" fill="#fff"/></svg>`;

const FONTS = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Manrope:wght@500;600&family=STIX+Two+Text:ital@1&family=JetBrains+Mono&display=swap">';
const og = `<!doctype html><html><head>${FONTS}<style>
  html, body { margin: 0; width: 1200px; height: 630px; background: #0F1012; color: #EDEDED; font-family: Manrope, sans-serif; overflow: hidden; }
  .wrap { position: relative; height: 100%; padding: 88px 96px; box-sizing: border-box; display: flex; flex-direction: column; justify-content: space-between; }
  .brand { display: flex; align-items: center; gap: 18px; font-size: 20px; font-weight: 600; letter-spacing: .2em; text-transform: uppercase; }
  .brand span { color: #85878B; }
  h1 { margin: 0; font-size: 104px; font-weight: 500; line-height: 1.02; letter-spacing: -.025em; }
  h1 i { display: block; font-family: 'STIX Two Text', serif; font-weight: 400; color: #C9CACC; }
  p { margin: 0; font-size: 26px; color: #9A9CA0; font-family: 'JetBrains Mono', monospace; }
  p b { color: #6B8DF0; font-weight: 400; }
  svg.loop { position: absolute; right: -40px; top: 120px; opacity: .9; }
</style></head><body><div class="wrap">
  <div class="brand">${mark(44, 10)}DevOps <span>· devops.javharbek.uz</span></div>
  <h1>DevOps<i>по косточкам</i></h1>
  <p><b>$</b> от командной строки до Kubernetes</p>
  <svg class="loop" width="560" height="280" viewBox="0 0 64 32"><path d="M32 16C27 7.5 13.5 7.5 13.5 16C13.5 24.5 27 24.5 32 16C37 7.5 50.5 7.5 50.5 16C50.5 24.5 37 24.5 32 16z" fill="none" stroke="#2E3035" stroke-width="1.2"/><circle cx="50.5" cy="16" r="1.4" fill="#6B8DF0"/></svg>
</div></body></html>`;

// CHROMIUM_PATH — свой Chromium вместо скачанного npx playwright install
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const shot = async (html, w, h, file) => {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await page.setContent(html, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: out(file), omitBackground: false });
  await page.close();
  console.log('✓ assets/img/' + file);
};
await shot(og, 1200, 630, 'og.png');
// значки — без скругления: iOS и Android скругляют сами
const icon = (s) => `<!doctype html><html><body style="margin:0">${mark(s, 0)}</body></html>`;
await shot(icon(180), 180, 180, 'apple-touch-icon.png');
await shot(icon(512), 512, 512, 'icon-512.png');
await browser.close();
