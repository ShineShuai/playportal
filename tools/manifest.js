// Reads and validates portal.config.json, and derives the Wrangler config from it.
// Build and test only: the config never ships. Messages name slugs and fields, never letters.
import { readFileSync } from 'node:fs';
import { accepted } from './seal.js';

const root = new URL('../', import.meta.url);
export const CONFIG = new URL('portal.config.json', root);
export const MAX_ACCEPTED = 400;
const GAME_KEYS = ['slug', 'enabled', 'soon', 'name', 'worker', 'accent', 'alias', 'blurb', 'hint'];

/** Contrast ratio of a #rrggbb colour against white (the text on tiles and buttons). */
export function contrastOnWhite(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}
export const binding = (slug) => `GAME_${slug.toUpperCase().replaceAll('-', '_')}`;
/** The games the portal shows; a game is on unless it says `"enabled": false`. */
export const active = (games) => games.filter((g) => g.enabled !== false);
/** The games with a Worker behind `/<slug>/`: all but those with `"soon": true`. */
export const routed = (games) => games.filter((g) => !g.soon);

function checkGame(g, errors) {
  const at = `game "${g.slug}"`;
  for (const k of Object.keys(g)) if (!GAME_KEYS.includes(k)) errors.push(`${at}: unknown key "${k}"`);
  if (!/^[a-z0-9-]+$/.test(g.slug ?? '')) errors.push(`${at}: slug must match [a-z0-9-]+`);
  for (const k of ['enabled', 'soon']) {
    if (g[k] !== undefined && typeof g[k] !== 'boolean') errors.push(`${at}: ${k} must be true or false`);
  }
  if (!/^[a-z]{2,12}$/.test(g.name ?? '')) errors.push(`${at}: name must be 2-12 letters a-z`);
  if (g.accent !== undefined) {
    if (!/^#[0-9a-f]{6}$/i.test(g.accent)) errors.push(`${at}: accent must be #rrggbb`);
    else if (contrastOnWhite(g.accent) < 4.5) errors.push(`${at}: accent needs contrast 4.5 with white text`);
  }
  if (!g.worker && !g.soon) {
    errors.push(`${at}: worker (the game's Worker name) is missing (or set "soon": true)`);
  }
  for (const field of ['blurb', 'hint']) {
    for (const lang of ['en', 'zh']) {
      const text = g[field]?.[lang];
      if (!text) errors.push(`${at}: ${field}.${lang} is missing`);
      else if (text.toLowerCase().includes(g.name)) errors.push(`${at}: ${field}.${lang} names the game`);
    }
  }
  for (const [ch, list] of Object.entries(g.alias ?? {})) {
    if (!g.name.includes(ch)) errors.push(`${at}: an alias key is not a letter of the name`);
    for (const t of list) {
      if (!/^[a-z0-9]$/.test(t)) errors.push(`${at}: alias tokens must be one of a-z, 0-9`);
    }
  }
  if (g.name && accepted(g.name, g.alias).size > MAX_ACCEPTED) {
    errors.push(`${at}: more than ${MAX_ACCEPTED} accepted sets`);
  }
}

/**
 * { styles: { enabled }, puzzle: { decoys, revision }, analytics?: { token }, games }:
 * all games, also the disabled ones.
 */
export function loadConfig(file = CONFIG) {
  const cfg = JSON.parse(readFileSync(file, 'utf8'));
  const errors = [];
  const unknown = (o, keys, at) => {
    for (const k of Object.keys(o ?? {})) if (!keys.includes(k)) errors.push(`${at}: unknown key "${k}"`);
  };
  unknown(cfg, ['styles', 'puzzle', 'analytics', 'games'], 'config');

  const enabled = cfg.styles?.enabled;
  unknown(cfg.styles, ['enabled'], 'styles');
  if (!enabled || typeof enabled !== 'object' || Array.isArray(enabled)) {
    errors.push('styles.enabled must be an object {"<style id>": true | false}');
  } else {
    for (const [id, on] of Object.entries(enabled)) {
      if (typeof on !== 'boolean') errors.push(`styles.enabled.${id} must be true or false`);
    }
  }

  unknown(cfg.puzzle, ['decoys', 'revision'], 'puzzle');
  if (typeof cfg.puzzle?.decoys !== 'string' || !/^[a-z0-9]*$/.test(cfg.puzzle.decoys)) {
    errors.push('puzzle.decoys must be a string of a-z, 0-9');
  }
  if (!Number.isInteger(cfg.puzzle?.revision) || cfg.puzzle.revision < 0) {
    errors.push('puzzle.revision must be an integer >= 0: raise it whenever an answer changes');
  }

  unknown(cfg.analytics, ['token'], 'analytics');
  const token = cfg.analytics?.token ?? '';
  if (typeof token !== 'string' || (token && !/^[0-9a-z]{16,64}$/i.test(token))) {
    errors.push('analytics.token must be empty (off) or the token of the Web Analytics snippet: '
      + '16-64 letters and digits');
  }

  const games = cfg.games;
  if (!Array.isArray(games)) errors.push('games must be a list');
  else {
    const slugs = new Set();
    const keys = new Map();
    for (const g of games) {
      checkGame(g, errors);
      if (slugs.has(g.slug)) errors.push(`game "${g.slug}": duplicate slug`);
      slugs.add(g.slug);
    }
    const on = active(games);
    if (!on.length) errors.push('games: at least one game must be enabled');
    for (const g of on.filter((x) => /^[a-z]{2,12}$/.test(x.name ?? ''))) { // a letter set opens one door
      for (const k of accepted(g.name, g.alias)) {
        if (keys.has(k) && keys.get(k) !== g.slug) errors.push(`game "${g.slug}": shares an accepted letter set with "${keys.get(k)}"`);
        keys.set(k, g.slug);
      }
    }
  }
  if (errors.length) throw new Error(`portal.config.json:\n- ${[...new Set(errors)].join('\n- ')}`);
  return cfg;
}

/**
 * The Wrangler config, written as wrangler.json by the build: one service binding and two router
 * paths per routed game, so a new game is a config entry only. The custom domain is attached once
 * in the dashboard (Worker -> Settings -> Domains & Routes): no `routes`, no zone permission.
 */
export function wranglerConfig(games, out = 'dist') {
  const live = routed(games);
  return {
    name: 'play-portal',
    main: 'src/worker.js',
    compatibility_date: '2026-10-01',
    workers_dev: false,
    preview_urls: false,
    assets: {
      directory: out,
      binding: 'ASSETS',
      run_worker_first: live.length ? live.flatMap((g) => [`/${g.slug}`, `/${g.slug}/*`]) : false,
    },
    services: live.map((g) => ({ binding: binding(g.slug), service: g.worker })),
  };
}
