// Udskriv en gemt udskrifts-HTML til PDF med Firefox' egen udskrift
// (400. gennemsyn). Playwright kan kun lave PDF i Chromium; her printer
// Firefox selv til en fil. Vent på PDF'ens slutmærke (%%EOF), ellers er
// filen kun halvt skrevet, og sider mangler.
//
//   node tools/udskrift-firefox.mjs ind.html ud.pdf
//
// Skriften hentes fra http://localhost:5199 (start Vite dér først).
import { firefox, webkit } from '@playwright/test';
import { readFileSync, existsSync, statSync } from 'node:fs';
const [,, inp, out] = process.argv;
const pre = 'print.printer_Mozilla_Save_to_PDF.';
const prefs = { 'print.always_print_silent': true, 'print_printer': 'Mozilla Save to PDF', 'print.print_to_file': true, 'print.print_to_filename': out, 'print.show_print_progress': false };
for (const k of ['print_to_file']) prefs[pre + k] = true;
prefs[pre + 'print_to_filename'] = out;
for (const k of ['headerleft','headerright','headercenter','footerleft','footerright','footercenter']) prefs[pre + 'print_' + k] = '';
const b = await firefox.launch({ headless: true, firefoxUserPrefs: prefs });
const p = await (await b.newContext()).newPage();
await p.goto('http://localhost:5199/');
await p.setContent(readFileSync(inp, 'utf8'), { waitUntil: 'networkidle' });
await p.evaluate(() => window.print());
let last = -1, same = 0;
for (let i = 0; i < 120 && same < 8; i++) { await p.waitForTimeout(250); const sz = existsSync(out) ? statSync(out).size : 0; const done = sz > 0 && readFileSync(out).subarray(-1024).toString('latin1').includes('%%EOF'); if (done && sz === last) same++; else same = 0; last = sz; }
await b.close();
