import * as fs from 'fs';
import * as path from 'path';
import { buildNameIndex, decodeTarget, maskCode } from './images';

/**
 * 跨笔记链接：
 *
 * 站点是拍平的（posts/<slug>.md → _site/<slug>.html），所以 Obsidian 的
 * `[[其他笔记]]` 和 `[文字](其他笔记.md)` 原样复制过去一定会坏：
 *   - [[...]] 不是 Markdown，marked 会原样输出成纯文字
 *   - *.md 链接指向一个不会存在于 _site 的路径
 *
 * 处理策略（发布时改写，vault 原文不动）：
 *   - 目标笔记已发布 → [文字](目标slug.html)
 *   - 目标笔记未发布 → 纯文字（保留可读性，不制造死链）
 *   - 目标笔记找不到 → 阻塞发布，让作者先修（E_NOTE_LINK_BROKEN）
 *
 * check 会把每一处改写都报告出来，publish 内部也会再检查一次。
 */
export type NoteLinkKind = 'wiki' | 'md';

export interface NoteLinkRef {
  kind: NoteLinkKind;
  /** 原文里写的目标（wiki 不含 |alias 和 #heading，md 不含 #fragment） */
  target: string;
  /** # 后的锚点（不含 #） */
  heading?: string;
  /** 链接可见文字：md 的 [text]，wiki 的 alias / target */
  label: string;
  /** 在原文中的起止位置（整段链接） */
  start: number;
  end: number;
  /** 原文片段，用于报错时原样展示 */
  raw: string;
}

export type NoteLinkAction = 'published' | 'plain' | 'sameNote' | 'broken';

export interface NoteLinkPlan extends NoteLinkRef {
  action: NoteLinkAction;
  /** 解析出的目标笔记 slug（未找到时为 undefined） */
  slug?: string;
  /** 解析出的目标笔记绝对路径 */
  notePath?: string;
  /** 发布时用来替换原文的文本 */
  replacement: string;
}

function splitOnce(value: string, sep: string): [string, string | undefined] {
  const i = value.indexOf(sep);
  if (i === -1) return [value, undefined];
  return [value.slice(0, i), value.slice(i + sep.length)];
}

function isExternal(target: string): boolean {
  return (
    /^(https?:)?\/\//i.test(target) ||
    /^(mailto|data|tel|javascript):/i.test(target)
  );
}

/** 解析 Markdown 链接圆括号里的目标；支持 <带 空格.md> 写法，忽略 title */
function parseMdTarget(inner: string): string | null {
  const value = inner.trim();
  if (!value) return null;
  if (value.startsWith('<')) {
    const close = value.indexOf('>');
    if (close === -1) return null;
    return value.slice(1, close);
  }
  return value.split(/\s+/)[0] || null;
}

function isFile(file: string): boolean {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function isInside(root: string, file: string): boolean {
  const rel = path.relative(root, file);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/** 找出正文里的跨笔记链接候选（已排除图片、外链、页内锚点、代码块） */
export function collectNoteLinks(content: string): NoteLinkRef[] {
  const masked = maskCode(content);
  const refs: NoteLinkRef[] = [];
  let m: RegExpExecArray | null;

  const wikiRe = /(!?)\[\[([^\]]+)\]\]/g;
  while ((m = wikiRe.exec(masked)) !== null) {
    if (m[1] === '!') continue;
    const inner = m[2];
    const [beforeAlias, alias] = splitOnce(inner, '|');
    const [target, heading] = splitOnce(beforeAlias, '#');
    const trimmedTarget = target.trim();
    const trimmedHeading = heading?.trim() || undefined;
    refs.push({
      kind: 'wiki',
      target: trimmedTarget,
      heading: trimmedHeading,
      label: (alias ?? '').trim() || trimmedTarget || trimmedHeading || '',
      start: m.index,
      end: m.index + m[0].length,
      raw: content.slice(m.index, m.index + m[0].length),
    });
  }

  const mdRe = /(!?)\[([^\]]*)\]\(([^)]*)\)/g;
  while ((m = mdRe.exec(masked)) !== null) {
    if (m[1] === '!') continue;
    const parsed = parseMdTarget(m[3]);
    if (!parsed || parsed.startsWith('#') || isExternal(parsed)) continue;
    const [target, heading] = splitOnce(parsed, '#');
    if (!target) continue;
    refs.push({
      kind: 'md',
      target,
      heading: heading?.trim() || undefined,
      label: m[2],
      start: m.index,
      end: m.index + m[0].length,
      raw: content.slice(m.index, m.index + m[0].length),
    });
  }

  return refs.sort((a, b) => a.start - b.start);
}

/** 把链接目标解析成 vault 里真实存在的 .md 文件 */
function resolveNoteFile(
  target: string,
  mdPath: string,
  vaultRoot: string,
  nameIndex?: Map<string, string[]>,
): string | null {
  const decoded = decodeTarget(target).trim();
  if (!decoded) return null;

  const ext = path.extname(decoded).toLowerCase();
  if (ext && ext !== '.md') return null;

  const withMd = ext === '.md' ? decoded : `${decoded}.md`;
  const fromRoot = decoded.startsWith('/');
  const relPath = fromRoot ? withMd.slice(1) : withMd;
  const bases = fromRoot ? [vaultRoot] : [path.dirname(mdPath), vaultRoot];

  for (const base of bases) {
    const candidate = path.resolve(base, relPath);
    if (isInside(vaultRoot, candidate) && isFile(candidate)) return candidate;
  }

  // Obsidian 双链常只写文件名，按 vault 里的文件名索引兜底（同名有歧义时不猜）
  const basename = path.basename(withMd);
  const hits = nameIndex?.get(basename);
  if (hits && hits.length === 1 && isInside(vaultRoot, hits[0]) && isFile(hits[0])) {
    return hits[0];
  }
  return null;
}

/** 站内文章 URL：slug 里的空格、中文、括号都要转义，避免截断 Markdown 链接 */
export function slugHref(slug: string): string {
  return encodeURIComponent(slug)
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29');
}

export interface PlanNoteLinksOptions {
  content: string;
  mdPath: string;
  vaultRoot: string;
  /** 已经在线上、或本次一起发布的文章 slug */
  publishedSlugs: Set<string>;
  nameIndex?: Map<string, string[]>;
}

/** 为每处跨笔记链接算出动作和替换文本 */
export function planNoteLinks(opts: PlanNoteLinksOptions): NoteLinkPlan[] {
  const index = opts.nameIndex ?? buildNameIndex(opts.vaultRoot);
  const plans: NoteLinkPlan[] = [];

  for (const ref of collectNoteLinks(opts.content)) {
    // [[#本页小节]]：页内锚点，转成纯文字最稳（站点标题没有稳定 id）
    if (ref.kind === 'wiki' && !ref.target) {
      plans.push({
        ...ref,
        action: 'sameNote',
        replacement: ref.label || '本节',
      });
      continue;
    }

    const ext = path.extname(ref.target).toLowerCase();
    // 双链指向附件（[[x.pdf]] / [[x.png]]）不属于跨笔记链接，交给图片管线或忽略
    if (ref.kind === 'wiki' && ext && ext !== '.md') continue;

    const notePath = resolveNoteFile(ref.target, opts.mdPath, opts.vaultRoot, index);
    const looksLikeNote = ref.kind === 'wiki' || notePath !== null || ext === '.md';
    if (!looksLikeNote) continue;

    if (!notePath) {
      plans.push({ ...ref, action: 'broken', replacement: ref.raw });
      continue;
    }

    const slug = path.basename(notePath, path.extname(notePath));
    const label = ref.label || slug;

    if (opts.publishedSlugs.has(slug)) {
      plans.push({
        ...ref,
        action: 'published',
        slug,
        notePath,
        replacement: `[${label}](${slugHref(slug)}.html)`,
      });
    } else {
      plans.push({
        ...ref,
        action: 'plain',
        slug,
        notePath,
        replacement: label,
      });
    }
  }

  return plans;
}
