// Builds dist/ from portal.config.json: the page (teasers; answers only sealed, hashed or encoded),
// scripts, the enabled styles and their fonts, the headers (the CSP follows analytics.token).
// The config itself never ships.
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { buildData } from './seal.js';
import { active, loadConfig, wranglerConfig } from './manifest.js';
import { loadStyles, registry, selectStyles, templates } from './styles.js';

const BEACON = 'https://static.cloudflareinsights.com/beacon.min.js';
const REPORT = 'https://cloudflareinsights.com';

/**
 * Cloudflare Web Analytics (a cookieless visit counter) installed by hand: the script tag and the
 * CSP sources it needs. An empty token is off: no tag, and the CSP and the page stay as they were.
 */
export function analytics(token = '') {
  if (!token) return { tag: '', script: '', connect: '' };
  return {
    tag: `<script type="module" src="${BEACON}" data-cf-beacon='{"token": "${token}"}'></script>`,
    script: ` ${BEACON}`,
    connect: `; connect-src ${REPORT}`,
  };
}

const src = (f) => new URL(`../src/${f}`, import.meta.url);
const cardId = (slug) => createHash('sha256').update(slug).digest('hex').slice(0, 8);
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const bi = (o) => `<span lang="en">${esc(o.en)}</span><span lang="zh">${esc(o.zh)}</span>`;

export async function build(out = 'dist', sha = process.env.GITHUB_SHA ?? 'dev', config = loadConfig()) {
  const games = active(config.games);
  const styles = selectStyles(await loadStyles(), config.styles.enabled);
  const wa = analytics(config.analytics?.token);
  const data = { ...(await buildData(games, cardId, config.puzzle.decoys)), rev: config.puzzle.revision };
  const teasers = games.map((g) => {
    const n = g.name.length;
    const id = cardId(g.slug);
    return `<li class="game" data-id="${id}" data-len="${n}" data-accent="${g.accent ?? '#3b68ee'}">
        <p class="blurb" id="g-${id}">${bi(g.blurb)}</p>
        <p class="meta"><span lang="en">${n} letters</span><span lang="zh">${n} 个字符</span></p>
        <div class="guess" hidden>
          <div class="row">
            <div class="slots" role="group" tabindex="0" aria-labelledby="g-${id}"></div>
            <button type="button" class="clear" hidden>${bi({ en: 'Clear', zh: '清空' })}</button>
          </div>
          <p class="fit" hidden></p>
        </div>
        <p class="hint" hidden></p>
        <p class="soon" hidden><span lang="en">Coming soon</span><span lang="zh">即将上线</span></p>
        <a class="play" hidden><span lang="en">Play</span><span lang="zh">开始玩</span></a>
      </li>`;
  }).join('\n      ');
  // Optional self-hosted variable fonts src/fonts/<family>.woff2: only those an enabled style asks for
  const wanted = new Set(styles.flatMap((s) => s.fonts).map((f) => `${f}.woff2`));
  const fontFiles = existsSync(src('fonts/')) ? (await readdir(src('fonts/'))).filter((f) => wanted.has(f)).sort() : [];
  const html = (await readFile(src('index.html'), 'utf8'))
    .replace('{{TEASERS}}', () => teasers)
    .replaceAll('{{TOTAL}}', games.length)
    .replace('{{FONTS}}', fontFiles.length ? '<link rel="stylesheet" href="/fonts.css">' : '')
    .replace('{{STYLES}}', () => JSON.stringify(registry(styles)).replaceAll('<', '\\u003c'))
    .replace('{{DECOR}}', () => templates(styles, games.length))
    .replace('{{DATA}}', () => JSON.stringify(data).replaceAll('<', '\\u003c'))
    .replace('{{ANALYTICS}}', () => wa.tag);

  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  await writeFile(`${out}/index.html`, html);
  for (const f of ['portal.js', 'match.js', 'lang.js', 'theme.js', 'style.js']) {
    await copyFile(src(f), `${out}/${f}`);
  }
  await writeFile(`${out}/_headers`, (await readFile(src('_headers'), 'utf8'))
    .replace('{{BEACON_SCRIPT}}', wa.script).replace('{{BEACON_CONNECT}}', wa.connect));
  const css = [await readFile(src('portal.css'), 'utf8'), ...styles.map((x) => `/* style: ${x.id} */\n${x.css}`)].join('\n');
  await writeFile(`${out}/portal.css`, css);
  if (fontFiles.length) {
    await mkdir(`${out}/fonts`);
    let css = '';
    for (const f of fontFiles) {
      await copyFile(src(`fonts/${f}`), `${out}/fonts/${f}`);
      const family = f.replace('.woff2', '').split('-').map((w) => w.replace(/^./, (c) => c.toUpperCase())).join(' ');
      css += `@font-face{font-family:"${family}";src:url(/fonts/${f}) format("woff2");font-weight:200 900;font-display:swap}\n`;
    }
    await writeFile(`${out}/fonts.css`, css);
  }
  await writeFile(`${out}/.assetsignore`, '_headers\n');
  await writeFile(`${out}/build.json`, `${JSON.stringify({ sha, built: new Date().toISOString() })}\n`);
  return { games, data, styles };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = loadConfig();
  const out = process.argv[2] ?? 'dist';
  const { games, data, styles } = await build(out, undefined, config);
  await writeFile(new URL('../wrangler.json', import.meta.url), // what `wrangler deploy` reads
    `${JSON.stringify(wranglerConfig(config.games, out), null, 2)}\n`);
  console.log(`Built ${games.length} game(s), ${Object.keys(data.seals).length} sealed links, ${styles.length} style(s)`);
}
