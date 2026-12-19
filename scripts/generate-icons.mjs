// Dev utility: regenerates PNG app icons from an inline SVG using the local Chrome install.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'public', 'icons');
const chromeCandidates = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);
const executablePath = chromeCandidates.find((candidate) => fs.existsSync(candidate));
if (!executablePath) {
  console.error('Chrome or Edge was not found. Set CHROME_PATH to generate icons.');
  process.exit(1);
}

function svg(scale) {
  const rOrbit = 176 * scale;
  const rRing = 128 * scale;
  const rCore = 58 * scale;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#1d2c20"/>
        <stop offset="1" stop-color="#0f1611"/>
      </linearGradient>
      <radialGradient id="glow" cx="0.28" cy="0.22" r="0.85">
        <stop offset="0" stop-color="#c8f56a" stop-opacity=".32"/>
        <stop offset="1" stop-color="#c8f56a" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect width="512" height="512" fill="url(#bg)"/>
    <rect width="512" height="512" fill="url(#glow)"/>
    <circle cx="256" cy="256" r="${rOrbit}" fill="none" stroke="#c8f56a" stroke-opacity=".24" stroke-width="12" stroke-dasharray="24 40" stroke-linecap="round"/>
    <circle cx="256" cy="256" r="${rRing}" fill="none" stroke="#c8f56a" stroke-width="27"/>
    <circle cx="256" cy="256" r="${rCore}" fill="#c8f56a"/>
    <circle cx="${256 + 34 * scale}" cy="${256 - 34 * scale}" r="${16 * scale}" fill="#172019"/>
    <path d="M${256 + 96 * scale} ${256 + 82 * scale} A ${126 * scale} ${126 * scale} 0 0 0 ${256 + 126 * scale} ${256 + 22 * scale}" fill="none" stroke="#c8f56a" stroke-width="22" stroke-linecap="round" opacity=".0"/>
    <path d="M${256 + 92 * scale} ${256 + 88 * scale} A ${128 * scale} ${128 * scale} 0 0 1 ${256 + 128 * scale} ${256 + 18 * scale}" fill="none" stroke="#c8f56a" stroke-width="26" stroke-linecap="round"/>
  </svg>`;
}

const browser = await chromium.launch({ executablePath, headless: true });
try {
  const jobs = [
    { file: 'icon-512.png', size: 512, scale: 0.92 },
    { file: 'icon-192.png', size: 192, scale: 0.92 },
    { file: 'icon-180.png', size: 180, scale: 0.92 },
    { file: 'icon-maskable-512.png', size: 512, scale: 0.7 },
  ];
  for (const job of jobs) {
    const page = await browser.newPage({ viewport: { width: job.size, height: job.size }, deviceScaleFactor: 1 });
    await page.setContent(
      `<!doctype html><html><body style="margin:0;background:#0f1611;overflow:hidden"><div style="width:${job.size}px;height:${job.size}px">${svg(job.scale)}</div></body></html>`,
    );
    await page.screenshot({ path: path.join(outDir, job.file), omitBackground: false });
    await page.close();
    console.log('wrote', job.file);
  }
} finally {
  await browser.close();
}
