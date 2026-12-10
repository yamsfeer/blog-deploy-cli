import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { spawnSync } from 'child_process';
import sharp from 'sharp';
import { Issue, issue } from './errors';

export type RefKind = 'md' | 'wiki' | 'attr';

export interface ImageRef {
  kind: RefKind;
  /** 原样写着的目标（可能 URL 编码） */
  target: string;
  /** 在原文中的起止位置；attr 只覆盖引号内的值 */
  start: number;
  end: number;
  alt: string;
  attr?: string;
  width?: number;
}

export interface AssetPlan {
  source: string;
  kind: 'image' | 'video';
  /** 输出文件名（不带目录） */
  name: string;
  posterName?: string;
  bytesIn: number;
  bytesOut: number;
  converted: boolean;
  from: string;
}

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff']);
const VIDEO_EXT = new Set(['.mp4', '.webm', '.mov']);

/** 把代码块替换成等长空白，保证索引不变 */
export function maskCode(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, (m) => ' '.repeat(m.length))
    .replace(/`[^`\n]*`/g, (m) => ' '.repeat(m.length));
}

export function decodeTarget(target: string): string {
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
}

function isRemote(target: string): boolean {
  return /^(https?:)?\/\//i.test(target) || /^data:/i.test(target) || target.startsWith('#');
}

/** 找出图片/视频引用。默认跳过外链；includeRemote=true 时保留 http(s) 引用（归档用） */
export function collectRefs(content: string, opts: { includeRemote?: boolean } = {}): ImageRef[] {
  const masked = maskCode(content);
  const refs: ImageRef[] = [];

  const mdRe = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let m: RegExpExecArray | null;
  while ((m = mdRe.exec(masked)) !== null) {
    const target = m[2].trim();
    if (isRemote(target) && !opts.includeRemote) continue;
    refs.push({ kind: 'md', target, start: m.index, end: m.index + m[0].length, alt: m[1] });
  }

  const wikiRe = /!\[\[([^\]]+)\]\]/g;
  while ((m = wikiRe.exec(masked)) !== null) {
    const inner = m[1].trim();
    const [rawTarget, size] = inner.split('|');
    if (isRemote(rawTarget.trim())) continue;
    refs.push({
      kind: 'wiki',
      target: rawTarget.trim(),
      start: m.index,
      end: m.index + m[0].length,
      alt: path.basename(rawTarget.trim()).replace(/\.[^.]+$/, ''),
      width: size && /^\d+$/.test(size.trim()) ? Number(size.trim()) : undefined,
    });
  }

  // <video src=... poster=...> / <img src=...> 里的属性值
  const attrRe = /(src|poster)="([^"]+)"/g;
  while ((m = attrRe.exec(masked)) !== null) {
    const target = m[2].trim();
    if (isRemote(target)) continue;
    const valueStart = m.index + m[0].indexOf('"') + 1;
    refs.push({
      kind: 'attr',
      attr: m[1],
      target,
      start: valueStart,
      end: valueStart + m[2].length,
      alt: '',
    });
  }

  return refs.sort((a, b) => a.start - b.start);
}

/** 递归建立「文件名 → 路径列表」索引，模拟 Obsidian 按文件名解析 */
export function buildNameIndex(root: string): Map<string, string[]> {
  const index = new Map<string, string[]>();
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
      } else {
        const list = index.get(item.name) ?? [];
        list.push(path.join(dir, item.name));
        index.set(item.name, list);
      }
    }
  };
  walk(root);
  return index;
}

export function resolveTarget(
  target: string,
  mdPath: string,
  vaultRoot: string,
  nameIndex?: Map<string, string[]>,
): string | null {
  const decoded = decodeTarget(target).split('#')[0].trim();
  if (!decoded) return null;

  for (const c of [
    path.resolve(path.dirname(mdPath), decoded),
    path.resolve(vaultRoot, decoded),
  ]) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }

  if (nameIndex) {
    const hits = nameIndex.get(path.basename(decoded));
    if (hits && hits.length === 1) return hits[0];
  }
  return null;
}

function classify(file: string): 'svg' | 'raster' | 'gif' | 'video' | 'other' {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.svg') return 'svg';
  if (ext === '.gif') return 'gif';
  if (VIDEO_EXT.has(ext)) return 'video';
  if (IMAGE_EXT.has(ext)) return 'raster';
  return 'other';
}

function sha1(file: string): string {
  return crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex').slice(0, 8);
}

/** 输出名：保留 ASCII 安全字符，中文/空格换成 -，空则用哈希 */
export function safeStem(file: string): string {
  const stem = path.basename(file, path.extname(file));
  const safe = stem
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  return safe || `img-${sha1(file)}`;
}

export interface ConvertResult {
  plan: AssetPlan;
}

/**
 * 把一张图/动图转成 WebP 或 MP4，写进 outDir。
 * GIF 一律转 MP4（无音频、faststart），并生成 WebP 封面。
 * 输出名冲突时由调用方保证唯一。
 */
export async function convertOne(
  source: string,
  outDir: string,
  stem: string,
  opts: { width?: number; quality?: number } = {},
): Promise<ConvertResult> {
  const width = opts.width ?? 1600;
  const quality = opts.quality ?? 85;
  const kind = classify(source);
  const bytesIn = fs.statSync(source).size;
  fs.mkdirSync(outDir, { recursive: true });

  if (kind === 'svg' || kind === 'video' || kind === 'other') {
    const ext = kind === 'svg' ? '.svg' : path.extname(source).toLowerCase();
    const name = `${stem}${ext}`;
    fs.copyFileSync(source, path.join(outDir, name));
    return {
      plan: {
        source,
        kind: kind === 'video' ? 'video' : 'image',
        name,
        bytesIn,
        bytesOut: bytesIn,
        converted: false,
        from: ext,
      },
    };
  }

  if (kind === 'gif') {
    const video = `${stem}.mp4`;
    const poster = `${stem}-poster.webp`;
    const videoPath = path.join(outDir, video);
    const posterPath = path.join(outDir, poster);

    const res = spawnSync(
      'ffmpeg',
      [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-i', source,
        '-an',
        '-c:v', 'libx264',
        '-pix_fmt', 'yuv420p',
        '-crf', '23',
        '-preset', 'medium',
        '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
        '-movflags', '+faststart',
        videoPath,
      ],
      { encoding: 'utf-8' },
    );
    if (res.status !== 0) {
      throw new Error(`ffmpeg 转换失败：${source}\n${res.stderr || ''}`);
    }

    await sharp(source, { page: 0 }).webp({ quality }).toFile(posterPath);

    return {
      plan: {
        source,
        kind: 'video',
        name: video,
        posterName: poster,
        bytesIn,
        bytesOut: fs.statSync(videoPath).size + fs.statSync(posterPath).size,
        converted: true,
        from: '.gif',
      },
    };
  }

  // 位图：png/jpeg/bmp/tiff → WebP；已经是 webp 就原样复制，避免二次有损
  if (path.extname(source).toLowerCase() === '.webp') {
    const name = `${stem}.webp`;
    fs.copyFileSync(source, path.join(outDir, name));
    return {
      plan: { source, kind: 'image', name, bytesIn, bytesOut: bytesIn, converted: false, from: '.webp' },
    };
  }

  const name = `${stem}.webp`;
  const dest = path.join(outDir, name);
  await sharp(source)
    .rotate()
    .resize({ width, withoutEnlargement: true })
    .webp({ quality })
    .toFile(dest);

  return {
    plan: {
      source,
      kind: 'image',
      name,
      bytesIn,
      bytesOut: fs.statSync(dest).size,
      converted: true,
      from: path.extname(source).toLowerCase(),
    },
  };
}

/** 生成视频 HTML，默认不自动播放、带控制条 */
export function videoHtml(src: string, poster: string, width?: number): string {
  const w = width ? ` width="${width}"` : '';
  return `<video controls muted playsinline preload="metadata" poster="${poster}"${w}><source src="${src}" type="video/mp4"></video>`;
}
