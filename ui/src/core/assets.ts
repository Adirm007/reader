/* Bundled art lives in the reader repository (assets/ui/…, content-hashed names). Sources are tried
 * in the same order as the rest of the runtime: Pages, then raw.githubusercontent and jsDelivr at the
 * pinned commit. An image is shown only after it actually loaded, so a failed source never leaves a
 * broken image; without any source the CSS placeholder stays. A preview can put its own base first
 * through ReaderCoreConfig.uiAssetBase on the host window. */
import manifest from '../../assets.json';
import { exprFor, exprMax } from './expr';

export interface AssetEntry { path: string }
/* The build ships only id -> sha8; paths follow tools/export_ui_assets.py: theme/a/b -> assets/ui/theme/a-b.<sha8>.webp,
 * font/x -> assets/ui/fonts/x.<sha8>.woff2. */
interface Manifest { repository: string; commit: string | null; files: Record<string, string> }

const M = manifest as unknown as Manifest;
const files: Record<string, AssetEntry> = {};
for (const [id, sha] of Object.entries(M.files || {})) {
  const cut = id.indexOf('/'), theme = id.slice(0, cut), rest = id.slice(cut + 1).replace(/\//g, '-');
  files[id] = { path: theme === 'font' ? `assets/ui/fonts/${rest}.${sha}.woff2` : `assets/ui/${theme}/${rest}.${sha}.webp` };
}

let cachedBases: string[] | null = null;
let preferred = 0;
const loads = new Map<string, Promise<string | null>>();

interface HostConfig { uiAssetBase?: unknown; exprAssetBase?: unknown }
function hostConfig(): HostConfig | undefined {
  try { return (window.parent as unknown as { ReaderCoreConfig?: HostConfig }).ReaderCoreConfig; } catch { return undefined; }
}

export function bases(): string[] {
  if (cachedBases) return cachedBases;
  const ref = M.commit || 'main', repo = M.repository || 'Adirm007/reader';
  const list: string[] = [];
  const dev = hostConfig()?.uiAssetBase;
  if (typeof dev === 'string' && dev) list.push(dev.endsWith('/') ? dev : dev + '/');
  list.push('https://adirm007.github.io/reader/', `https://raw.githubusercontent.com/${repo}/${ref}/`, `https://cdn.jsdelivr.net/gh/${repo}@${ref}/`);
  return (cachedBases = list);
}

export const has = (id: string): boolean => !!files[id];
export const entry = (id: string): AssetEntry | undefined => files[id];

function ordered(): string[] {
  const list = bases();
  return preferred > 0 && preferred < list.length ? [list[preferred]!, ...list.filter((_, i) => i !== preferred)] : list;
}

/** Every URL a file may come from, best first (for CSS @font-face src lists). */
export function urls(id: string): string[] {
  const e = files[id];
  return e ? ordered().map(base => base + e.path) : [];
}

function probe(url: string): Promise<boolean> {
  return new Promise(resolve => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
    img.src = url;
  });
}

/** Resolve a manifest id (or an absolute fallback URL) to a URL that has loaded, or null. */
export function load(id: string, fallback?: string): Promise<string | null> {
  const key = id + '|' + (fallback || '');
  let pending = loads.get(key);
  if (pending) return pending;
  pending = (async () => {
    const e = files[id];
    if (e) {
      const list = bases();
      for (const base of ordered()) {
        const url = base + e.path;
        if (await probe(url)) { preferred = list.indexOf(base); return url; }
      }
    }
    if (fallback && /^https:\/\//.test(fallback) && await probe(fallback)) return fallback;
    return null;
  })();
  loads.set(key, pending);
  // A miss is not remembered: the next hydrate (after any click in the lobby, a resize, a page change) tries again.
  void pending.then(url => { if (!url && loads.get(key) === pending) loads.delete(key); });
  return pending;
}

function apply(el: HTMLElement, url: string, attr: 'img' | 'bg'): void {
  if (attr === 'img') {
    const img = el as HTMLImageElement;
    if (img.getAttribute('src') !== url) img.src = url;
  } else {
    el.style.setProperty('--u4-img', `url("${url.replace(/"/g, '%22')}")`);
  }
  if (el.hasAttribute('data-u4-hover')) el.parentElement?.classList.add('has-f2');
  else el.classList.add('is-in');
}

function fill(el: HTMLElement): Promise<void> {
  const isImg = el.hasAttribute('data-u4-img');
  const id = el.getAttribute(isImg ? 'data-u4-img' : 'data-u4-bg') || '';
  el.setAttribute('data-u4-pending', '');
  return load(id, el.getAttribute('data-u4-fallback') || undefined).then(url => {
    if (url && el.isConnected) apply(el, url, isImg ? 'img' : 'bg');
    else if (!url) { el.classList.add('is-missing'); el.removeAttribute('data-u4-pending'); }
  });
}

/** Fill data-u4-img (img src) and data-u4-bg (--u4-img) inside root; data-u4-fallback gives an external URL.
 *  Only what the current layout renders is fetched (a phone never loads the wide plate); things far below
 *  the fold wait for an IntersectionObserver. Call again after a layout change. */
export function hydrate(root: ParentNode & Node): Promise<void> {
  const view = (root.ownerDocument || (root as unknown as Document)).defaultView;
  const height = view?.innerHeight || 800;
  const jobs: Promise<void>[] = [];
  let io: IntersectionObserver | null = null;
  root.querySelectorAll<HTMLElement>('[data-u4-img],[data-u4-bg]').forEach(el => {
    // The standing portrait follows the expression and is loaded by syncHer (reader-ui.ts), never here: a late base
    // image from this pass must not overwrite an expression that has already been drawn.
    if (el.hasAttribute('data-u4-her')) return;
    if (el.classList.contains('is-in') || el.hasAttribute('data-u4-pending')) return;
    const rects = el.getClientRects();
    if (!rects.length) return;
    if (rects[0]!.top > height * 1.6 && view && 'IntersectionObserver' in view) {
      io ||= new view.IntersectionObserver(entries => entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        io?.unobserve(entry.target);
        void fill(entry.target as HTMLElement);
      }), { rootMargin: '300px 0px' });
      io.observe(el);
      return;
    }
    jobs.push(fill(el));
  });
  return Promise.all(jobs).then(() => undefined);
}

/** Hover frames: fetched after the first frames, only where hover exists. */
export function hydrateHover(root: ParentNode, view: Window): void {
  let fine = false;
  try { fine = view.matchMedia('(hover:hover)').matches; } catch { /* old engines */ }
  if (!fine) return;
  root.querySelectorAll<HTMLElement>('[data-u4-hover]').forEach(el => {
    const id = el.getAttribute('data-u4-hover') || '';
    void load(id).then(url => { if (url && el.isConnected) apply(el, url, 'img'); });
  });
}

/* ---------- Expression sprites (dream=序号, ids 2–47) ----------
 * Id 1 is the base art above (ui/assets.json). The expression art is hundreds of MB in total, so neither its hashes
 * nor its files are in ui/assets.json or this bundle: each outfit has one small manifest,
 * assets/ui/expr/{theme}/{appearance}/manifest.json (tools/export_expr_assets.py), fetched on first use, kept in
 * memory and shared by concurrent callers. Expression art is hosted on Cloudflare Pages (reader-expr.pages.dev) so
 * the main repository stays well below GitHub Pages' 1 GB limit; GitHub Pages and raw stay behind as fallbacks and
 * jsDelivr (50 MB cap) is not used. ReaderCoreConfig.exprAssetBase (a string or a list) goes first, then a preview's
 * uiAssetBase, then EXPR_BASES. Anything missing or failing resolves to the base art, never to a broken image.
 * Outfits get their art in batches; nothing here assumes a full set. */
export const EXPR_BASES: readonly string[] = [
  'https://reader-expr.pages.dev/',
  'https://adirm007.github.io/reader/',
  'https://raw.githubusercontent.com/Adirm007/reader/main/',
];
export type ExprKind = 'standing' | 'avatar';
export interface ExprManifest { base: string; standing: Record<string, string>; avatar: Record<string, string> }

const THEMES = ['cafe', 'summer', 'ink'];
const OUTFIT = /^[a-z0-9_]{1,40}$/;
const EXPR_FILE = /^(\d{3})_[a-z0-9_]+\.[0-9a-f]{8}\.webp$/;
const RETRY_MS = 60000;
let exprBaseList: string[] | null = null;
const exprManifests = new Map<string, Promise<ExprManifest | null>>();
const exprLoads = new Map<string, Promise<string | null>>();
const exprReady = new Map<string, string | null>();
const exprWaiters = new Map<string, Set<() => void>>();

function outfitOf(appearance: string): string { return appearance === 'victoria2' ? 'victoria1' : appearance; }

export function exprBases(): string[] {
  if (exprBaseList) return exprBaseList;
  const list: string[] = [];
  const add = (value: unknown) => {
    if (typeof value !== 'string' || !value) return;
    const base = value.endsWith('/') ? value : value + '/';
    if (list.indexOf(base) < 0) list.push(base);
  };
  const config = hostConfig();
  const own = config?.exprAssetBase;
  (Array.isArray(own) ? own : [own]).forEach(add);
  add(config?.uiAssetBase);
  EXPR_BASES.forEach(add);
  return (exprBaseList = list);
}

function cleanManifest(raw: unknown, theme: string, appearance: string, base: string): ExprManifest | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (m.schema !== 1 || m.theme !== theme || m.appearance !== appearance) return null;
  const max = exprMax();
  const pick = (value: unknown): Record<string, string> => {
    const out: Record<string, string> = {};
    if (!value || typeof value !== 'object') return out;
    for (const [key, file] of Object.entries(value as Record<string, unknown>)) {
      const id = Number(key), hit = typeof file === 'string' ? EXPR_FILE.exec(file) : null;
      if (Number.isInteger(id) && id >= 2 && id <= max && hit && Number(hit[1]) === id) out[String(id)] = file as string;
    }
    return out;
  };
  return { base, standing: pick(m.standing), avatar: pick(m.avatar) };
}

async function fetchJson(url: string): Promise<unknown> {
  const control = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = control ? window.setTimeout(() => control.abort(), 9000) : 0;
  try {
    const response = await fetch(url, { credentials: 'omit', signal: control?.signal });
    return response.ok ? await response.json() : null;
  } finally { window.clearTimeout(timer); }
}

/** The outfit's expression manifest from the first source that has a valid one, or null (then only the base art). */
export function loadExprManifest(theme: string, appearance: string): Promise<ExprManifest | null> {
  const outfit = outfitOf(appearance), key = theme + '/' + outfit;
  let pending = exprManifests.get(key);
  if (pending) return pending;
  pending = (async () => {
    if (THEMES.indexOf(theme) < 0 || !OUTFIT.test(outfit) || typeof fetch !== 'function') return null;
    for (const base of exprBases()) {
      try {
        const manifest = cleanManifest(await fetchJson(`${base}assets/ui/expr/${theme}/${outfit}/manifest.json`), theme, outfit, base);
        if (manifest) return manifest;
      } catch { /* next source */ }
    }
    return null;
  })();
  exprManifests.set(key, pending);
  // A miss is retried after a while (a manifest may be published later; a network error may pass).
  void pending.then(found => { if (!found) window.setTimeout(() => { if (exprManifests.get(key) === pending) exprManifests.delete(key); }, RETRY_MS); });
  return pending;
}

/** The URL of one expression image once it has actually loaded, or null when the manifest has no entry or every source failed. */
function exprOnly(theme: string, appearance: string, kind: ExprKind, id: number): Promise<string | null> {
  const outfit = outfitOf(appearance), key = `${theme}/${outfit}/${kind}/${id}`;
  let pending = exprLoads.get(key);
  if (pending) return pending;
  pending = (async () => {
    const manifest = await loadExprManifest(theme, outfit);
    const file = manifest?.[kind][String(id)];
    if (!manifest || !file) return null;
    const path = `assets/ui/expr/${theme}/${outfit}/${kind}/${file}`;
    for (const base of [manifest.base, ...exprBases().filter(item => item !== manifest.base)]) {
      if (await probe(base + path)) return base + path;
    }
    return null;
  })();
  exprLoads.set(key, pending);
  void pending.then(url => {
    exprReady.set(key, url);
    const waiters = exprWaiters.get(key);
    exprWaiters.delete(key);
    if (url) waiters?.forEach(run => { try { run(); } catch { /* a closed letter */ } });
    if (!url) window.setTimeout(() => { if (exprLoads.get(key) === pending) { exprLoads.delete(key); exprReady.delete(key); } }, RETRY_MS);
  });
  return pending;
}

/** Plan 6.4: expression 1 is the base art (load); 2–47 come from the outfit's manifest and fall back to the base art. */
export function loadExprAsset(theme: string, appearance: string, kind: ExprKind, exprId: number, fallbackUrl?: string): Promise<string | null> {
  const base = () => {
    const own = `${theme}/${kind}/${appearance}`;
    return load(has(own) ? own : `${theme}/${kind}/default`, fallbackUrl);
  };
  const id = exprFor(exprId, outfitOf(appearance));
  if (id <= 1) return base();
  return exprOnly(theme, appearance, kind, id).then(url => url || base());
}

/** Synchronous form for the letters and the legacy getters: the loaded expression image, or '' while it is not
 *  (or never will be) available. The first call starts loading; refresh runs once if the image arrives. */
export function exprArt(theme: string, appearance: string, kind: ExprKind, exprId: number, refresh?: () => void): string {
  const id = exprFor(exprId, outfitOf(appearance));
  if (id <= 1) return '';
  const key = `${theme}/${outfitOf(appearance)}/${kind}/${id}`;
  const known = exprReady.get(key);
  if (known !== undefined) return known || '';
  if (refresh) {
    let waiters = exprWaiters.get(key);
    if (!waiters) exprWaiters.set(key, waiters = new Set());
    waiters.add(refresh);
  }
  void exprOnly(theme, appearance, kind, id);
  return '';
}
