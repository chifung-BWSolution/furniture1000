/**
 * Read-only catalog for 系統設定 → 產品說明書.
 * - 置頂：docs/Sitemap.md（總覽與 Sitemap）
 * - 功能說明書：docs/functions/<模塊>/<功能>.md（依資料夾分組）
 * - 版本與專題 PRD：docs/prd/**\/*.md
 * - 渲染前自動過濾含「【未實現】」的行。
 */
import prdMtimes from 'virtual:prd-mtimes';
import sitemapRaw from '../../docs/Sitemap.md?raw';

const functionModules = import.meta.glob(
  '/docs/functions/**/*.md',
  { query: '?raw', import: 'default', eager: true },
) as Record<string, string>;

const prdModules = import.meta.glob(
  '/docs/prd/**/*.md',
  { query: '?raw', import: 'default', eager: true },
) as Record<string, string>;

export type PrdHeading = {
  id: string;
  level: 2 | 3;
  text: string;
};

export type PrdDoc = {
  id: string;
  path: string;
  shortPath: string;
  slug: string;
  title: string;
  group: string;
  date: string | null;
  route: string | null;
  routes: string[];
  menu: string | null;
  files: string | null;
  content: string;
  headings: PrdHeading[];
};

const SITEMAP_GROUP = '總覽與 Sitemap';
const PRD_GROUP = '版本與專題 PRD';

function titleFromPath(path: string) {
  const file = path.split('/').pop() ?? path;
  return file
    .replace(/\.md$/i, '')
    .replace(/_zh-HK$/i, '')
    .replace(/[-_]/g, ' ')
    .trim();
}

function pad(value: number) {
  return String(value).padStart(2, '0');
}

function normalizeDate(year: string, month: string, day: string): string | null {
  const m = Number(month);
  const d = Number(day);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return `${year}-${pad(m)}-${pad(d)}`;
}

function dateFromPath(path: string) {
  const match = path.match(/(20\d{2})-(\d{1,2})-(\d{1,2})/);
  return match ? normalizeDate(match[1], match[2], match[3]) : null;
}

function dateFromContent(content: string) {
  const dashed = content.match(
    /(?:最後更新|更新日期|日期)\s*\**\s*[:：]\s*\**\s*(20\d{2})-(\d{1,2})-(\d{1,2})/,
  );
  if (dashed) return normalizeDate(dashed[1], dashed[2], dashed[3]);
  const cjk = content.match(
    /(?:最後更新|更新日期|日期)\s*\**\s*[:：]\s*\**\s*(20\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/,
  );
  if (cjk) return normalizeDate(cjk[1], cjk[2], cjk[3]);
  return null;
}

/** 過濾含【未實現】的行，避免產品說明書誤導使用者。 */
export function stripUnimplementedLines(markdown: string): string {
  return markdown
    .split(/\r?\n/)
    .filter((line) => !line.includes('【未實現】'))
    .join('\n');
}

function extractMetaCellRaw(markdown: string, label: string): string | null {
  const re = new RegExp(`^\\|\\s*${label}\\s*\\|\\s*([^|\\n]+)\\|`, 'm');
  const match = markdown.match(re);
  if (!match) return null;
  return match[1].trim() || null;
}

function extractMetaCell(markdown: string, label: string): string | null {
  const raw = extractMetaCellRaw(markdown, label);
  if (!raw) return null;
  const cleaned = raw.replace(/`/g, '').trim();
  return cleaned || null;
}

/**
 * 檔頭的「路由」可列出主路由與別名（各自用反引號包住）。
 * 說明書頁面的「前往頁面」只開主路由，取第一個反引號路徑。
 */
function primaryRouteFromCell(raw: string | null): string | null {
  const routes = routesFromCell(raw);
  if (routes.length > 0) return routes[0];
  if (!raw) return null;
  const trimmed = raw.replace(/`/g, '').trim();
  return trimmed.startsWith('/') ? trimmed : null;
}

function routesFromCell(raw: string | null): string[] {
  if (!raw) return [];
  const routes = Array.from(raw.matchAll(/`(\/[^`\s]*)`/g), (m) => m[1]);
  return Array.from(new Set(routes));
}

/** Prefix for same-page document links rewritten from relative `.md` links. */
export const PRD_DOC_LINK_PREFIX = '#prd-doc=';

function normalizeRelativeDocPath(currentPath: string, relative: string): string | null {
  const pathOnly = relative.split('#')[0].split('?')[0];
  if (!/\.md$/i.test(pathOnly)) return null;
  let decoded = pathOnly;
  try {
    decoded = decodeURIComponent(pathOnly);
  } catch {
    /* keep the original text when a link is not valid percent-encoding */
  }
  const parts = currentPath
    .replace(/\\/g, '/')
    .split('/')
    .slice(0, -1)
    .filter(Boolean);
  for (const segment of decoded.replace(/\\/g, '/').replace(/\.md$/i, '').split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      parts.pop();
      continue;
    }
    parts.push(segment);
  }
  return `${parts.join('/')}.md`;
}

/**
 * Resolve a relative `.md` link in a document (for example the Sitemap's
 * `functions/<module>/<page>.md`) to the doc id used by the viewer.
 */
export function resolvePrdDocHref(currentPath: string, href: string): string | null {
  const raw = String(href || '').trim();
  if (!raw) return null;
  if (/^(?:https?:|mailto:|tel:|data:)/i.test(raw)) return null;
  if (raw.startsWith('/') || raw.startsWith('#')) return null;
  return normalizeRelativeDocPath(currentPath, raw);
}

/**
 * Rewrite relative document links (Sitemap → page doc) to same-page anchors.
 * The viewer intercepts these anchors and opens the target doc without leaving
 * 系統設定 → 產品說明書. External links and in-page anchors are left untouched.
 */
export function rewritePrdDocLinks(markdown: string, currentPath: string): string {
  return markdown.replace(
    /\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g,
    (match, label: string, href: string) => {
      const target = resolvePrdDocHref(currentPath, href);
      if (!target) return match;
      return `[${label}](${PRD_DOC_LINK_PREFIX}${encodeURIComponent(target)})`;
    },
  );
}

export function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .replace(/[`*_~]/g, '')
    .trim()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-');
}

function extractHeadings(markdown: string): PrdHeading[] {
  const out: PrdHeading[] = [];
  let inCode = false;
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('```')) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    const match = line.match(/^(#{2,3})\s+(.+)$/);
    if (!match) continue;
    const level = match[1].length as 2 | 3;
    const text = match[2].replace(/`/g, '').trim();
    if (!text) continue;
    out.push({ id: slugifyHeading(text) || `section-${out.length + 1}`, level, text });
  }
  return out;
}

function titleFromContentOrPath(content: string, path: string): string {
  const h1 = content.match(/^#\s+(.+)$/m);
  if (h1 && h1[1].trim()) return h1[1].trim();
  return titleFromPath(path);
}

function buildDoc(path: string, rawContent: string, group: string): PrdDoc {
  const clean = path.replace(/^\//, '');
  const file = clean.split('/').pop() ?? clean;
  const content = stripUnimplementedLines(rawContent);
  const routeCell = extractMetaCellRaw(content, '路由');
  const route = primaryRouteFromCell(routeCell);
  return {
    id: clean,
    path: clean,
    shortPath: clean.replace(/^docs\//, ''),
    slug: file.replace(/\.md$/i, ''),
    title: group === PRD_GROUP ? titleFromPath(clean) : titleFromContentOrPath(content, clean),
    group,
    date: prdMtimes[clean] ?? dateFromContent(content) ?? dateFromPath(clean),
    route,
    routes: routesFromCell(routeCell),
    menu: extractMetaCell(content, '一級選單'),
    files: extractMetaCell(content, '主要檔案'),
    content,
    headings: extractHeadings(content),
  };
}

const sitemapDoc: PrdDoc = buildDoc('docs/Sitemap.md', sitemapRaw, SITEMAP_GROUP);

const functionDocs: PrdDoc[] = Object.entries(functionModules)
  .map(([path, content]) => {
    const clean = path.replace(/^\//, '');
    const parts = clean.split('/');
    const folder = parts.length >= 4 ? parts[2] : '其他功能';
    return buildDoc(clean, content, folder);
  })
  .sort((a, b) => a.group.localeCompare(b.group, 'zh-Hant') || a.title.localeCompare(b.title, 'zh-Hant'));

const legacyPrdDocs: PrdDoc[] = Object.entries(prdModules)
  .map(([path, content]) => buildDoc(path, content, PRD_GROUP))
  .sort((a, b) => {
    if (a.date && b.date && a.date !== b.date) return a.date < b.date ? 1 : -1;
    if (a.date && !b.date) return -1;
    if (!a.date && b.date) return 1;
    return a.title.localeCompare(b.title, 'zh-Hant');
  });

export const prdDocs: PrdDoc[] = [sitemapDoc, ...functionDocs, ...legacyPrdDocs];

export const prdDocGroups: string[] = [
  SITEMAP_GROUP,
  ...Array.from(new Set(functionDocs.map((d) => d.group))).sort((a, b) =>
    a.localeCompare(b, 'zh-Hant'),
  ),
  ...(legacyPrdDocs.length > 0 ? [PRD_GROUP] : []),
];
