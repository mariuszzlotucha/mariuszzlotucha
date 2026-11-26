// Builds the GitHub profile README: SVG cards in assets/ plus README.md.
//
// Usage: node scripts/build.js [--offline]
//   Pulls live stats from the GitHub API into data/github.json, then renders.
//   --offline  skips the pull and renders from the last data/github.json.
//   GITHUB_TOKEN enables the contribution calendar and streaks (GraphQL needs a token).
//   Locally: GITHUB_TOKEN=$(gh auth token) npm run build
//
// Every card's full text also goes into the image's alt text, so screen readers and tools that read
// the README through the API get the same content as people looking at the cards.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const profile = JSON.parse(await readFile(path.join(ROOT, 'profile.json'), 'utf8'));
const W = 840;
const CHART_WEEKS = 16; // the activity chart shows the most recent weeks only

const C = {
  bg: '#0b1020', card: '#131b34', line: '#26304f', text: '#e6e9f2', muted: '#8b93ad',
  accent: '#7c9cff', accent2: '#5eead4', empty: '#1c2546',
};
const SANS = "-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";
const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace";

// ---------------------------------------------------------------- data

async function gh(url, init = {}) {
  const headers = { 'User-Agent': 'profile-readme-builder', Accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch(url, { ...init, headers: { ...headers, ...init.headers } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

async function pull() {
  const login = profile.login;
  const user = await gh(`https://api.github.com/users/${login}`);
  const repos = await gh(`https://api.github.com/users/${login}/repos?per_page=100&type=owner`);
  const merged = await gh(`https://api.github.com/search/issues?q=${encodeURIComponent(`author:${login} type:pr is:merged`)}&per_page=1`);
  const data = {
    fetchedAt: new Date().toISOString(),
    createdAt: user.created_at,
    followers: user.followers,
    publicRepos: user.public_repos,
    stars: repos.filter((r) => !r.fork).reduce((sum, r) => sum + r.stargazers_count, 0),
    prsMerged: merged.total_count,
    repos: Object.fromEntries(repos.map((r) => [r.name, { language: r.language, stars: r.stargazers_count, pushedAt: r.pushed_at }])),
    weeks: null,
  };
  if (process.env.GITHUB_TOKEN) {
    const query = `query($login: String!) { user(login: $login) { contributionsCollection { contributionCalendar {
      totalContributions weeks { contributionDays { date contributionCount } } } } } }`;
    const res = await gh('https://api.github.com/graphql', {
      method: 'POST', body: JSON.stringify({ query, variables: { login } }), headers: { 'Content-Type': 'application/json' },
    });
    const cal = res.data.user.contributionsCollection.contributionCalendar;
    data.weeks = cal.weeks.map((w) => w.contributionDays.map((d) => [d.date, d.contributionCount]));
  } else {
    console.warn('No GITHUB_TOKEN: skipping the contribution calendar.');
  }
  return data;
}

function streaks(weeks) {
  const days = weeks.flat();
  let longest = 0;
  let run = 0;
  for (const [, n] of days) longest = Math.max(longest, (run = n ? run + 1 : 0));
  // The current streak may start yesterday: today isn't over yet.
  let i = days.length - 1;
  if (days[i]?.[1] === 0) i--;
  let current = 0;
  while (i >= 0 && days[i][1] > 0) { current++; i--; }
  return { current, longest, active: days.filter(([, n]) => n > 0).length, total: days.reduce((s, [, n]) => s + n, 0) };
}

// ---------------------------------------------------------------- svg helpers

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Greedy word wrap by an approximate character budget (system fonts differ, so keep a margin).
function wrap(text, max) {
  const lines = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    if (line && (line + ' ' + word).length > max) { lines.push(line); line = word; } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines;
}

const lines = (list, x, y, step, attrs) =>
  list.map((l, i) => `<text x="${x}" y="${y + i * step}" ${attrs}>${esc(l)}</text>`).join('');

function svg(w, h, body, extraCss = '') {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<style>
  .sans { font-family: ${SANS}; }
  .mono { font-family: ${MONO}; }
  .fade { animation: fade .6s ease-out both; }
  @keyframes fade { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
  ${extraCss}
  @media (prefers-reduced-motion: reduce) { * { animation: none !important; opacity: 1 !important; transform: none !important; } }
</style>
${body}
</svg>
`;
}

const panel = (w, h) => `<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="14" fill="${C.bg}" stroke="${C.line}"/>`;

// Section title: "// title" in mono with an accent dot.
const heading = (x, y, text) =>
  `<circle cx="${x + 4}" cy="${y - 5}" r="4" fill="${C.accent2}"/><text x="${x + 16}" y="${y}" class="mono" font-size="13" letter-spacing="2" fill="${C.accent2}">${esc(text.toUpperCase())}</text>`;

const delay = (i, base = 0.1) => `style="animation-delay:${(base + i * 0.08).toFixed(2)}s"`;

// ---------------------------------------------------------------- cards

function header() {
  const h = 210;
  const dots = Array.from({ length: 14 }, (_, r) => Array.from({ length: 22 }, (_, c) =>
    `<circle cx="${560 + c * 12}" cy="${18 + r * 12}" r="1.2" fill="${C.line}"/>`).join('')).join('');
  return svg(W, h, `${panel(W, h)}${dots}
<text x="36" y="58" class="mono" font-size="14" fill="${C.muted}">$ whoami<tspan class="cursor" fill="${C.accent2}">▍</tspan></text>
<text x="36" y="106" class="sans fade" font-size="40" font-weight="700" fill="${C.text}">${esc(profile.name)}</text>
<text x="36" y="140" class="sans fade" ${delay(1)} font-size="20" fill="${C.accent}">${esc(profile.role)}</text>
${lines(wrap(profile.tagline, 80), 36, 172, 20, `class="sans fade" ${delay(2)} font-size="15" fill="${C.muted}"`)}
<text x="${W - 36}" y="${h - 22}" text-anchor="end" class="mono" font-size="12" fill="${C.muted}">${esc(profile.location)}</text>`,
  `.cursor { animation: blink 1s steps(1) infinite; } @keyframes blink { 50% { opacity: 0; } }`);
}

function linkCard(link) {
  const w = 272;
  const h = 64;
  return svg(w, h, `<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="12" fill="${C.card}" stroke="${C.line}"/>
<text x="20" y="28" class="sans" font-size="16" font-weight="600" fill="${C.text}">${esc(link.label)} <tspan fill="${C.accent}">↗</tspan></text>
<text x="20" y="48" class="mono" font-size="11.5" fill="${C.muted}">${esc(link.sub)}</text>`);
}

function about() {
  const paras = profile.about.map((p) => wrap(p, 98));
  const h = 64 + paras.reduce((s, p) => s + p.length * 22 + 10, 0);
  let y = 66;
  const body = paras.map((p, i) => { const out = lines(p, 36, y, 22, `class="sans fade" ${delay(i)} font-size="15" fill="${C.text}"`); y += p.length * 22 + 10; return out; }).join('');
  return svg(W, h, `${panel(W, h)}${heading(36, 38, 'About')}${body}`);
}

function highlights() {
  const h = 150;
  const cw = (W - 36 * 2 - 16 * 2) / 3;
  const cards = profile.highlights.map((s, i) => {
    const x = 36 + i * (cw + 16);
    return `<g class="fade" ${delay(i)}><rect x="${x}" y="52" width="${cw}" height="76" rx="10" fill="${C.card}" stroke="${C.line}"/>
<rect x="${x}" y="52" width="4" height="76" rx="2" fill="${C.accent}"/>
<text x="${x + 20}" y="86" class="sans" font-size="24" font-weight="700" fill="${C.text}">${esc(s.value)}</text>
<text x="${x + 20}" y="110" class="sans" font-size="12.5" fill="${C.muted}">${esc(s.label)}</text></g>`;
  }).join('');
  return svg(W, h, `${panel(W, h)}${heading(36, 38, 'Highlights')}${cards}`);
}

function activity(data) {
  const years = new Date().getFullYear() - new Date(data.createdAt).getFullYear();
  const s = data.weeks ? streaks(data.weeks) : null;
  const stats = [
    [String(years), 'years on GitHub'],
    [String(data.publicRepos), 'public repos'],
    [String(data.prsMerged), 'PRs merged'],
    [s ? s.total.toLocaleString('en-US') : '–', 'contributions, last year'],
    [s ? String(s.active) : '–', 'active days'],
    [s ? String(s.longest) : '–', 'longest streak'],
  ];
  const sw = (W - 72) / stats.length;
  const statSvg = stats.map(([v, l], i) => `<g class="fade" ${delay(i)}>
<text x="${36 + i * sw + sw / 2}" y="84" text-anchor="middle" class="sans" font-size="26" font-weight="700" fill="${C.text}">${esc(v)}</text>
<text x="${36 + i * sw + sw / 2}" y="106" text-anchor="middle" class="mono" font-size="10.5" fill="${C.muted}">${esc(l)}</text></g>`).join('');

  let bars = '';
  let h = 140;
  if (data.weeks) {
    const weeks = data.weeks.slice(-CHART_WEEKS);
    const sums = weeks.map((w) => w.reduce((t, [, n]) => t + n, 0));
    const max = Math.max(1, ...sums);
    const bw = (W - 72) / sums.length;
    const base = 250;
    bars = sums.map((n, i) => {
      const bh = n ? Math.max(4, (n / max) * 100) : 2;
      return `<rect class="bar" x="${(36 + i * bw + 1.5).toFixed(1)}" y="${base - bh}" width="${(bw - 3).toFixed(1)}" height="${bh.toFixed(1)}" rx="2" fill="${n ? C.accent : C.empty}" style="animation-delay:${(i * 0.015).toFixed(3)}s"><title>Week of ${weeks[i][0][0]}: ${n} contributions</title></rect>`;
    }).join('');
    bars += `<text x="36" y="${base + 20}" class="mono" font-size="10.5" fill="${C.muted}">${esc(weeks[0][0][0])}</text>
<text x="${W - 36}" y="${base + 20}" text-anchor="end" class="mono" font-size="10.5" fill="${C.muted}">contributions per week, last ${CHART_WEEKS} weeks</text>`;
    h = 296;
  }
  return svg(W, h, `${panel(W, h)}${heading(36, 38, 'GitHub activity')}${statSvg}${bars}`,
    `.bar { transform-origin: bottom; transform-box: fill-box; animation: grow .7s ease-out both; } @keyframes grow { from { transform: scaleY(0); } to { transform: scaleY(1); } }`);
}

function projectCard(p, data) {
  const w = 412;
  const h = 196;
  const repo = data.repos[p.repo] ?? {};
  const updated = repo.pushedAt ? new Date(repo.pushedAt).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) : '';
  const meta = [repo.language, updated && `updated ${updated}`, repo.stars ? `★ ${repo.stars}` : ''].filter(Boolean).join(' · ');
  return svg(w, h, `<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="12" fill="${C.card}" stroke="${C.line}"/>
<rect x="0.5" y="0.5" width="${w - 1}" height="4" rx="2" fill="${C.accent}"/>
<text x="22" y="40" class="sans" font-size="19" font-weight="700" fill="${C.text}">${esc(p.title)} <tspan fill="${C.accent}" font-size="15">↗</tspan></text>
${lines(wrap(p.text, 52), 22, 68, 19, `class="sans" font-size="13.5" fill="${C.muted}"`)}
<text x="22" y="${h - 40}" class="mono" font-size="11.5" fill="${C.accent2}">${esc(p.tags)}</text>
<text x="22" y="${h - 20}" class="mono" font-size="11" fill="${C.muted}">${esc(meta)}</text>`);
}

function stack() {
  const rows = profile.stack.map(([k, v]) => [k, wrap(v, 86)]);
  const h = 62 + rows.reduce((s, [, l]) => s + l.length * 20 + 8, 0) + 10;
  let y = 70;
  const body = rows.map(([k, l], i) => {
    const out = `<g class="fade" ${delay(i)}><text x="36" y="${y}" class="mono" font-size="12" fill="${C.accent}">${esc(k.toUpperCase())}</text>${lines(l, 150, y, 20, `class="sans" font-size="14" fill="${C.text}"`)}</g>`;
    y += l.length * 20 + 8;
    return out;
  }).join('');
  return svg(W, h, `${panel(W, h)}${heading(36, 38, 'Stack')}${body}`);
}

function learning() {
  const h = 62 + profile.learning.length * 24 + 12;
  const body = profile.learning.map((l, i) => `<g class="fade" ${delay(i)}><rect x="38" y="${62 + i * 24}" width="7" height="7" rx="1.5" fill="${C.accent2}" transform="rotate(45 ${41.5} ${65.5 + i * 24})"/>
<text x="58" y="${70 + i * 24}" class="sans" font-size="14" fill="${C.text}">${esc(l)}</text></g>`).join('');
  return svg(W, h, `${panel(W, h)}${heading(36, 38, 'Certificates and courses')}${body}`);
}

function footer(data) {
  const h = 70;
  const date = data.fetchedAt.slice(0, 10);
  return svg(W, h, `${panel(W, h)}
<text x="36" y="42" class="sans" font-size="15" fill="${C.text}">${esc(profile.footer)}</text>
<text x="${W - 36}" y="42" text-anchor="end" class="mono" font-size="11" fill="${C.muted}">stats refreshed ${esc(date)}</text>`);
}

// ---------------------------------------------------------------- readme

function readme(data) {
  const s = data.weeks ? streaks(data.weeks) : null;
  const img = (file, alt, width = '100%') => `<img src="./assets/${file}" alt="${esc(alt)}" width="${width}">`;
  const a = (url, inner) => `<a href="${esc(url)}">${inner}</a>`;
  const projects = profile.projects.map((p) => a(p.url ?? `https://github.com/${profile.login}/${p.repo}`,
    img(`project-${p.repo}.svg`, `${p.title}: ${p.text} (${p.tags})`, '49%')));
  const pairs = [];
  for (let i = 0; i < projects.length; i += 2) pairs.push(projects.slice(i, i + 2).join(' '));

  return `<!-- Generated by scripts/build.js from profile.json. Edit those, not this file. -->
<div align="center">

${img('header.svg', `${profile.name}, ${profile.role}, ${profile.location}. ${profile.tagline}`)}

${profile.links.map((l) => a(l.url, img(`link-${l.id}.svg`, `${l.label}: ${l.sub}`, '32%'))).join(' ')}

${img('about.svg', `About: ${profile.about.join(' ')}`)}

${img('highlights.svg', `Highlights: ${profile.highlights.map((h) => `${h.value} ${h.label}`).join('; ')}`)}

${img('activity.svg', `GitHub activity: ${data.publicRepos} public repos, ${data.prsMerged} PRs merged${s ? `, ${s.total} contributions in the last year, ${s.active} active days, longest streak ${s.longest} days` : ''}`)}

${pairs.join('\n\n')}

${img('stack.svg', `Stack: ${profile.stack.map(([k, v]) => `${k}: ${v}`).join('; ')}`)}

${img('learning.svg', `Certificates and courses: ${profile.learning.join('; ')}`)}

${img('footer.svg', profile.footer)}

</div>

<details>
<summary><b>Plain-text version</b></summary>

**${profile.name}** · ${profile.role} · ${profile.location}

${profile.about.join('\n\n')}

**Projects**

${profile.projects.map((p) => `- [${p.title}](${p.url ?? `https://github.com/${profile.login}/${p.repo}`}): ${p.text} *${p.tags}*`).join('\n')}

**Stack**

${profile.stack.map(([k, v]) => `- **${k}:** ${v}`).join('\n')}

**Certificates and courses**

${profile.learning.map((l) => `- ${l}`).join('\n')}

**Links:** ${profile.links.map((l) => `[${l.label}](${l.url})`).join(' · ')}

</details>
`;
}

// ---------------------------------------------------------------- main

const dataFile = path.join(ROOT, 'data', 'github.json');
let data;
if (process.argv.includes('--offline')) {
  data = JSON.parse(await readFile(dataFile, 'utf8'));
} else {
  data = await pull();
  await mkdir(path.dirname(dataFile), { recursive: true });
  await writeFile(dataFile, JSON.stringify(data, null, 2) + '\n');
}

const assets = {
  'header.svg': header(),
  ...Object.fromEntries(profile.links.map((l) => [`link-${l.id}.svg`, linkCard(l)])),
  'about.svg': about(),
  'highlights.svg': highlights(),
  'activity.svg': activity(data),
  ...Object.fromEntries(profile.projects.map((p) => [`project-${p.repo}.svg`, projectCard(p, data)])),
  'stack.svg': stack(),
  'learning.svg': learning(),
  'footer.svg': footer(data),
};
await mkdir(path.join(ROOT, 'assets'), { recursive: true });
for (const [file, content] of Object.entries(assets)) await writeFile(path.join(ROOT, 'assets', file), content);
await writeFile(path.join(ROOT, 'README.md'), readme(data));
console.log(`Wrote README.md and ${Object.keys(assets).length} cards in assets/.`);
