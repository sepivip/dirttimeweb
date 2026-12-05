#!/usr/bin/env node
// Checks the site's rules that used to live as prose in CLAUDE.md. Run after `npm run build`
// (it reads dist/ for the built HTML and the repo for CSS and tracked files). No dependencies.
// Usage: node scripts/check-site.mjs   — exits 1 and lists every violation.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const rel = f => path.relative(ROOT, f);
const read = f => fs.readFileSync(f, 'utf8');
const lineOf = (src, index) => src.slice(0, index).split('\n').length;
const failures = [];
const fail = (where, msg) => failures.push(`${where} - ${msg}`);

function walk(dir, test) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p, test) : test(e.name) ? [p] : [];
  });
}

// ---------- Design tokens: DESIGN.md is the source of truth, public/styles.css mirrors it ----------
const normColor = c => c.toLowerCase().replace(/\s+/g, '').replace(/(\d)\.?0+\)/, '$1)').replace(/\.(\d*?)0+\)/, '.$1)');
const design = read(path.join(ROOT, 'DESIGN.md'));
const tokenBlock = design.match(/^colors:\n((?:  .+\n)+)/m);
const tokens = new Map();
if (!tokenBlock) fail('DESIGN.md', 'no colors: block in the front matter');
else for (const m of tokenBlock[1].matchAll(/^  ([\w-]+):\s*"([^"]+)"/gm)) tokens.set(m[1], m[2]);
const stylesPath = path.join(ROOT, 'public/styles.css');
const styles = read(stylesPath);
const cssVars = new Map([...styles.matchAll(/--color-([\w-]+):\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]));
for (const [name, value] of tokens) {
  const css = cssVars.get(name);
  if (css === undefined) fail('public/styles.css', `missing --color-${name} (DESIGN.md colors.${name} = ${value})`);
  else if (normColor(css) !== normColor(value)) fail('public/styles.css', `--color-${name} is ${css}, DESIGN.md says ${value}`);
}
for (const name of cssVars.keys()) if (!tokens.has(name)) fail('public/styles.css', `--color-${name} has no token in DESIGN.md colors (add it there first)`);

// ---------- CSS rules (stylesheets and <style> blocks) ----------
const cssSources = [
  ...walk(path.join(ROOT, 'public'), n => n.endsWith('.css')),
  ...walk(path.join(ROOT, 'src'), n => n.endsWith('.css')),
  ...walk(path.join(ROOT, 'src'), n => n.endsWith('.astro')),
].map(f => {
  const src = read(f);
  const css = f.endsWith('.astro') ? [...src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n') : src;
  return { f, src, css };
});
let animates = false;
let reducedMotion = false;
for (const { f, src } of cssSources) {
  for (const m of src.matchAll(/transition\s*:\s*all\b/g)) fail(`${rel(f)}:${lineOf(src, m.index)}`, 'transition: all - list the properties');
  for (const m of src.matchAll(/outline\s*:\s*(none|0)\b/g)) {
    if (!/:focus-visible/.test(src)) fail(`${rel(f)}:${lineOf(src, m.index)}`, 'outline removed and the file has no :focus-visible style');
  }
  if (/\b(animation|transition)\s*:/.test(src)) animates = true;
  if (/prefers-reduced-motion/.test(src)) reducedMotion = true;
}
if (animates && !reducedMotion) fail('CSS', 'animations/transitions but no prefers-reduced-motion rule');

// ---------- Built HTML ----------
const pages = walk(DIST, n => n.endsWith('.html'));
if (!pages.length) fail('dist/', 'no built pages - run npm run build first');
const builtPaths = new Set(walk(DIST, () => true).map(f => '/' + path.relative(DIST, f).split(path.sep).join('/')));
const resolves = href => {
  const p = href.split(/[?#]/)[0];
  if (!p) return true;
  return [p, p.replace(/\/$/, '') + '/index.html', p + '.html', p + '/index.html'].some(c => builtPaths.has(c) || builtPaths.has(c.replace(/\/\//g, '/')));
};
const strip = html => html.replace(/<(script|style|code|pre)\b[\s\S]*?<\/\1>/gi, '');
const textOf = html => html.replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();
const bg = tokens.get('bg');

for (const file of pages) {
  const html = read(file);
  const where = rel(file);
  const at = i => `${where}:${lineOf(html, i)}`;
  if (!/<html[^>]*\blang="[^"]+"/.test(html)) fail(where, '<html> needs lang');
  const viewport = html.match(/<meta[^>]+name="viewport"[^>]*>/);
  if (!viewport) fail(where, 'missing viewport meta');
  else if (/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(\.0)?\b/.test(viewport[0])) fail(where, 'viewport disables zoom');
  const theme = html.match(/<meta[^>]+name="theme-color"[^>]*content="([^"]+)"/) || html.match(/<meta[^>]+content="([^"]+)"[^>]*name="theme-color"/);
  if (!theme) fail(where, 'missing <meta name="theme-color">');
  else if (bg && normColor(theme[1]) !== normColor(bg)) fail(where, `theme-color ${theme[1]} != page background token ${bg}`);
  const firstAnchor = html.slice(html.indexOf('<body')).match(/<a\b[^>]*>/)?.[0] ?? '';
  const skipTarget = firstAnchor.match(/href="#([\w-]+)"/)?.[1];
  if (!skipTarget || !new RegExp(`\\bid="${skipTarget}"`).test(html)) {
    fail(where, 'first link in <body> must be a skip link to the main content (e.g. href="#main-content" + <main id="main-content">)');
  }

  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/\balt=/.test(tag)) fail(at(m.index), 'img missing alt (alt="" if decorative)');
    if (!/\bwidth=/.test(tag) || !/\bheight=/.test(tag)) fail(at(m.index), 'img missing width/height');
  }
  for (const m of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)) {
    if (!textOf(m[2]) && !/aria-label(ledby)?=/.test(m[1])) fail(at(m.index), 'icon-only button needs aria-label');
  }
  for (const m of html.matchAll(/<(div|span)\b[^>]*\bonclick=/gi)) fail(at(m.index), `<${m[1]} onclick> - use <button> or <a>`);
  for (const m of html.matchAll(/<(input|select|textarea)\b([^>]*)>/gi)) {
    const attrs = m[2];
    if (/type="(hidden|submit|button)"/.test(attrs)) continue;
    const id = attrs.match(/\bid="([^"]+)"/)?.[1];
    const labelled = /aria-label(ledby)?=/.test(attrs) || (id && new RegExp(`<label[^>]*for="${id}"`).test(html));
    const wrapped = html.lastIndexOf('<label', m.index) > html.lastIndexOf('</label>', m.index);
    if (!labelled && !wrapped) fail(at(m.index), `<${m[1]}> needs a <label> or aria-label`);
  }
  for (const m of strip(html).matchAll(/>[^<]*\.\.\.[^<]*</g)) fail(where, `"..." in text, use "…": ${m[0].slice(1, 60).trim()}`);
  // Internal links, absolute (/x) or relative (x, ../x), resolved against this page's URL
  const pageUrl = new URL('/' + path.relative(DIST, file).split(path.sep).join('/'), 'https://site.invalid');
  for (const m of html.matchAll(/<a\b[^>]*href="([^"]*)"/g)) {
    const href = m[1].replace(/&amp;/g, '&');
    if (!href || href.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) continue;
    const target = new URL(href, pageUrl).pathname;
    if (!resolves(target)) fail(at(m.index), `link to ${href} has no built page`);
  }
}
if (!/color-scheme\s*:\s*dark/.test(styles) && !pages.every(f => /name="color-scheme"[^>]*dark/.test(read(f)))) {
  fail('public/styles.css', 'dark site needs color-scheme: dark on :root/html');
}

// ---------- Public repo: nothing secret in tracked files ----------
const SECRET_PATTERNS = [
  [/AKIA[0-9A-Z]{16}/, 'AWS access key'],
  [/gh[pousr]_[A-Za-z0-9]{36,}/, 'GitHub token'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'private key'],
  [/\bsk-[A-Za-z0-9_-]{20,}/, 'API secret key'],
  [/xox[baprs]-[A-Za-z0-9-]{10,}/, 'Slack token'],
  [/AIza[0-9A-Za-z_-]{35}/, 'Google API key'],
];
let tracked = [];
try { tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean); } catch { /* not a git checkout */ }
for (const f of tracked) {
  if (/\.(png|jpe?g|gif|webp|ico|pdf|woff2?|ttf|otf|mp4|mov)$/i.test(f) || f === 'package-lock.json') continue;
  if (/(^|\/)\.env(\.|$)/.test(f)) fail(f, '.env file is tracked in a public repo');
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  for (const [re, what] of SECRET_PATTERNS) {
    const m = src.match(re);
    if (m) fail(`${f}:${lineOf(src, m.index)}`, `looks like a ${what}; this repo is public`);
  }
}

if (failures.length) {
  console.error(`check-site: ${failures.length} problem(s)\n` + failures.map(f => '  ' + f).join('\n'));
  process.exit(1);
}
console.log(`check-site: ${pages.length} pages, ${tokens.size} color tokens, ${tracked.length} tracked files - all good`);
