import * as fs from 'fs';
import * as path from 'path';
import {
  AssetPlan,
  ImageRef,
  buildNameIndex,
  collectRefs,
  convertOne,
  resolveTarget,
  safeStem,
  videoHtml,
} from './images';
import { Issue, issue } from './errors';
import { planNoteLinks } from './links';

export { buildNameIndex } from './images';

const CONVERT_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.tif', '.tiff']);

function needsConvert(file: string): boolean {
  return CONVERT_EXT.has(path.extname(file).toLowerCase());
}

/** 每个 URL 片段编码一次，保留 / */
export function encodeUrlPath(p: string): string {
  return p
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

/** vault 内的相对路径：只编码空格，保留中文，方便 Obsidian 阅读 */
export function vaultUrl(mdPath: string, target: string): string {
  const rel = path.relative(path.dirname(mdPath), target).split(path.sep).join('/');
  return rel.replace(/ /g, '%20');
}

function replaceRefs(content: string, replacements: { start: number; end: number; text: string }[]): string {
  let out = content;
  for (const r of replacements.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, r.start) + r.text + out.slice(r.end);
  }
  return out;
}

function refText(ref: ImageRef, plan: AssetPlan, url: string, posterUrl: string): string {
  if (ref.kind === 'attr') {
    // start/end 只覆盖引号内的值，替换时不要再带 attr=
    return ref.attr === 'poster' ? posterUrl || url : url;
  }
  if (plan.kind === 'video') {
    return videoHtml(url, posterUrl, ref.width);
  }
  if (ref.width) {
    return `<img src="${url}" width="${ref.width}" alt="${ref.alt || ''}">`;
  }
  return `![${ref.alt || ''}](${url})`;
}

/** 只分析，不写文件：给 check 用 */
export interface ImageAnalysis {
  localRefs: number;
  unresolved: { target: string; ref: ImageRef }[];
  gifs: number;
  totalBytes: number;
  files: { source: string; bytes: number; convert: boolean }[];
}

export function analyzeImages(
  content: string,
  mdPath: string,
  vaultRoot: string,
  nameIndex?: Map<string, string[]>,
): ImageAnalysis {
  const index = nameIndex ?? buildNameIndex(vaultRoot);
  const refs = collectRefs(content);
  const seen = new Set<string>();
  const files: ImageAnalysis['files'] = [];
  const unresolved: ImageAnalysis['unresolved'] = [];
  let totalBytes = 0;
  let gifs = 0;

  for (const ref of refs) {
    const source = resolveTarget(ref.target, mdPath, vaultRoot, index);
    if (!source) {
      unresolved.push({ target: ref.target, ref });
      continue;
    }
    if (seen.has(source)) continue;
    seen.add(source);
    const bytes = fs.statSync(source).size;
    totalBytes += bytes;
    if (path.extname(source).toLowerCase() === '.gif') gifs += 1;
    files.push({ source, bytes, convert: needsConvert(source) });
  }

  return { localRefs: refs.length, unresolved, gifs, totalBytes, files };
}

/** 发布时：转换/复制到 outDir，并改写正文里的引用 */
export async function stageContent(opts: {
  content: string;
  mdPath: string;
  vaultRoot: string;
  outDir: string;
  urlPrefix: string;
  nameIndex?: Map<string, string[]>;
  /** 已经在线上、或本次一起发布的文章 slug；用于改写跨笔记链接 */
  publishedSlugs?: Set<string>;
  width?: number;
  quality?: number;
  write?: boolean;
}): Promise<{ content: string; assets: AssetPlan[]; issues: Issue[] }> {
  const index = opts.nameIndex ?? buildNameIndex(opts.vaultRoot);
  const refs = collectRefs(opts.content);
  const issues: Issue[] = [];
  const assets: AssetPlan[] = [];
  const plans = new Map<string, AssetPlan>();
  const usedNames = new Map<string, string>();
  const replacements: { start: number; end: number; text: string }[] = [];

  for (const ref of refs) {
    const source = resolveTarget(ref.target, opts.mdPath, opts.vaultRoot, index);
    if (!source) {
      issues.push(
        issue(
          'E_IMAGE_NOT_FOUND',
          `找不到图片：${ref.target}`,
          path.relative(opts.vaultRoot, opts.mdPath),
        ),
      );
      continue;
    }

    let plan = plans.get(source);
    if (!plan) {
      let stem = safeStem(source);
      const taken = usedNames.get(stem);
      if (taken && taken !== source) {
        stem = `${stem}-${Math.abs(hash(source))}`.slice(0, 60);
      }
      usedNames.set(stem, source);

      const result = await convertOne(source, opts.outDir, stem, {
        width: opts.width,
        quality: opts.quality,
      });
      plan = result.plan;
      plans.set(source, plan);
      assets.push(plan);
    }

    const url = `${opts.urlPrefix}/${encodeUrlPath(plan.name)}`;
    const posterUrl = plan.posterName
      ? `${opts.urlPrefix}/${encodeUrlPath(plan.posterName)}`
      : '';
    replacements.push({ start: ref.start, end: ref.end, text: refText(ref, plan, url, posterUrl) });
  }

  // 跨笔记链接：vault 里是 [[笔记]] / [文字](笔记.md)，线上拍平后是 <slug>.html
  if (opts.publishedSlugs) {
    const relative = path.relative(opts.vaultRoot, opts.mdPath);
    for (const link of planNoteLinks({
      content: opts.content,
      mdPath: opts.mdPath,
      vaultRoot: opts.vaultRoot,
      publishedSlugs: opts.publishedSlugs,
      nameIndex: index,
    })) {
      if (link.action === 'broken') {
        issues.push(
          issue(
            'E_NOTE_LINK_BROKEN',
            `链接指向的笔记不存在：${link.target || link.raw}`,
            relative,
          ),
        );
        continue;
      }
      replacements.push({ start: link.start, end: link.end, text: link.replacement });
    }
  }

  return {
    content: replaceRefs(opts.content, replacements),
    assets,
    issues,
  };
}

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}

/** 收集 vault 里所有 md 文件（跳过隐藏目录 / node_modules） */
export function findMarkdownFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    let items: fs.Dirent[];
    try {
      items = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of items) {
      if (item.isDirectory()) {
        if (item.name.startsWith('.') || item.name === 'node_modules') continue;
        walk(path.join(dir, item.name));
      } else if (item.name.endsWith('.md')) {
        out.push(path.join(dir, item.name));
      }
    }
  };
  walk(root);
  return out;
}

/** 找出 vault 里所有图片文件（跳过隐藏目录 / node_modules） */
export function findImageFiles(root: string): string[] {
  const exts = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.mp4', '.webm', '.bmp', '.tif', '.tiff']);
  const out: string[] = [];
  const walk = (dir: string) => {
    let items: fs.Dirent[];
    try {
      items = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of items) {
      if (item.isDirectory()) {
        if (item.name.startsWith('.') || item.name === 'node_modules') continue;
        walk(path.join(dir, item.name));
      } else if (exts.has(path.extname(item.name).toLowerCase())) {
        out.push(path.join(dir, item.name));
      }
    }
  };
  walk(root);
  return out;
}

export interface OptimizeReport {
  converted: AssetPlan[];
  rewrittenFiles: string[];
  deleted: string[];
  issues: Issue[];
}

/**
 * vault 内原地统一：PNG/JPEG → WebP，GIF → MP4+封面，并改写所有引用它的笔记。
 * 只在 dryRun 时不做任何写操作。
 */
export async function optimizeVault(opts: {
  vaultRoot: string;
  files?: string[];
  /** 连没有被任何笔记引用的图片文件也一起转换 */
  orphans?: boolean;
  dryRun?: boolean;
  width?: number;
  quality?: number;
}): Promise<OptimizeReport> {
  const index = buildNameIndex(opts.vaultRoot);
  const allMd = findMarkdownFiles(opts.vaultRoot);
  const targetSet = opts.files ? new Set(opts.files.map((f) => path.resolve(f))) : null;

  // 读取所有 md 的引用，按图片源分组
  interface Use {
    mdPath: string;
    ref: ImageRef;
    source: string;
  }
  const uses: Use[] = [];
  const mdContent = new Map<string, string>();

  for (const md of allMd) {
    const content = fs.readFileSync(md, 'utf-8');
    mdContent.set(md, content);
    for (const ref of collectRefs(content)) {
      const source = resolveTarget(ref.target, md, opts.vaultRoot, index);
      if (source) uses.push({ mdPath: md, ref, source });
    }
  }

  // 需要转换的源：目标文件里引用的，或全部（--all）
  const wanted = new Set<string>();
  for (const u of uses) {
    if (targetSet && !targetSet.has(u.mdPath)) continue;
    if (needsConvert(u.source)) wanted.add(u.source);
  }
  if (opts.orphans) {
    for (const f of findImageFiles(opts.vaultRoot)) {
      if (needsConvert(f)) wanted.add(f);
    }
  }

  const plans = new Map<string, AssetPlan>();
  const converted: AssetPlan[] = [];
  const issues: Issue[] = [];

  for (const source of wanted) {
    if (opts.dryRun) {
      // 预演：不真正转码，只报告体积
      const kind = path.extname(source).toLowerCase() === '.gif' ? 'video' : 'image';
      const stem = path.basename(source, path.extname(source));
      const plan: AssetPlan = {
        source,
        kind,
        name: kind === 'video' ? `${stem}.mp4` : `${stem}.webp`,
        posterName: kind === 'video' ? `${stem}-poster.webp` : undefined,
        bytesIn: fs.statSync(source).size,
        bytesOut: 0,
        converted: true,
        from: path.extname(source).toLowerCase(),
      };
      plans.set(source, plan);
      converted.push(plan);
      continue;
    }
    try {
      const outDir = path.dirname(source);
      const stem = path.basename(source, path.extname(source));
      const result = await convertOne(source, outDir, stem, {
        width: opts.width,
        quality: opts.quality,
      });
      plans.set(source, result.plan);
      converted.push(result.plan);
    } catch (err: any) {
      issues.push(issue('E_IMAGE_CONVERT', String(err?.message || err), path.relative(opts.vaultRoot, source)));
    }
  }

  // 改写所有引用这些源的 md
  const byMd = new Map<string, { start: number; end: number; text: string }[]>();
  for (const u of uses) {
    let plan = plans.get(u.source);
    // 没转换的图片：只把「本次选中的笔记」里的双链转成标准写法
    const inScope = !targetSet || targetSet.has(u.mdPath);
    if (!plan && u.ref.kind === 'wiki' && inScope) {
      const ext = path.extname(u.source).toLowerCase();
      plan = {
        source: u.source,
        kind: ['.mp4', '.webm', '.mov'].includes(ext) ? 'video' : 'image',
        name: path.basename(u.source),
        bytesIn: 0,
        bytesOut: 0,
        converted: false,
        from: ext,
      };
    }
    if (!plan) continue;
    const outPath = path.join(path.dirname(u.source), plan.name);
    const url = vaultUrl(u.mdPath, outPath);
    const posterUrl = plan.posterName
      ? vaultUrl(u.mdPath, path.join(path.dirname(u.source), plan.posterName))
      : '';
    const list = byMd.get(u.mdPath) ?? [];
    list.push({ start: u.ref.start, end: u.ref.end, text: refText(u.ref, plan, url, posterUrl) });
    byMd.set(u.mdPath, list);
  }

  const rewrittenFiles: string[] = [];
  const deleted: string[] = [];

  if (!opts.dryRun) {
    for (const [md, reps] of byMd) {
      const updated = replaceRefs(mdContent.get(md) ?? fs.readFileSync(md, 'utf-8'), reps);
      if (updated !== mdContent.get(md)) {
        fs.writeFileSync(md, updated);
        rewrittenFiles.push(md);
      }
    }
    for (const source of plans.keys()) {
      if (fs.existsSync(source) && needsConvert(source)) {
        fs.unlinkSync(source);
        deleted.push(source);
      }
    }
  }

  return { converted, rewrittenFiles, deleted, issues };
}
