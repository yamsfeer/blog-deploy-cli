import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { parseFrontmatter } from './frontmatter';
import { buildNameIndex, collectRefs, resolveTarget } from './images';

/**
 * 发布基线（manifest）：
 *
 * 部署仓库里的正文已经被改写过（图片路径、跨笔记链接），没法直接和 vault 原文比哈希。
 * 所以每次发布后，在部署仓库记录「这次发布时源文件长什么样」：
 *   - body：源笔记正文（不含 frontmatter）的 SHA256
 *   - images：每张被引用的源图片（相对 vault 的路径）→ 源文件字节的 SHA256
 *
 * 下次 diff 只看源文件有没有偏离这个基线，因此：
 *   - 正文改了 → 已修改
 *   - 只换了图片（路径不变、字节变了）→ 也已修改
 *   - 不再需要 --force
 */
export const MANIFEST_VERSION = 1;
export const MANIFEST_REL_PATH = path.join('posts', '.blog-manifest.json');

export interface ArticleManifest {
  /** 单条记录格式版本，留给以后演进 */
  v: number;
  /** 源笔记正文（不含 frontmatter）的 SHA256 */
  body: string;
  /**
   * 源笔记 frontmatter 的稳定哈希（排除发布流程自己维护的
   * status / published_at / updated_at）。标题、日期、标签变了也能判出来。
   * 旧基线没有这个字段，diff 时跳过这一项。
   */
  meta?: string;
  /** 源图片（相对 vault，/ 分隔）→ 源文件字节 SHA256 */
  images: Record<string, string>;
}

export interface DeployManifest {
  version: number;
  articles: Record<string, ArticleManifest>;
}

export function sha256(data: string | Buffer): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

/** 正文哈希：用 gray-matter 去掉 frontmatter 后再算 */
export function bodyHashOf(content: string): string {
  return sha256(parseFrontmatter(content).body);
}

/** 与发布状态无关的 frontmatter 哈希；键排序，避免 YAML 书写顺序影响 */
export function metaHashOf(content: string): string {
  const { data } = parseFrontmatter(content);
  const stable: Record<string, unknown> = {};
  for (const key of Object.keys(data).sort()) {
    if (key === 'status' || key === 'published_at' || key === 'updated_at') continue;
    stable[key] = data[key];
  }
  return sha256(JSON.stringify(stable));
}

/** 统一成 / 分隔的相对路径，作为 manifest 的 key */
export function relativeKey(root: string, file: string): string {
  return path.relative(root, file).split(path.sep).join('/');
}

export interface Fingerprints {
  images: Record<string, string>;
  /** 解析不到的引用（检查阶段会报错，这里只用于判定「不能证明是最新」） */
  unresolved: string[];
}

/** 计算一篇文章引用的所有本地图片的源哈希 */
export function imageFingerprints(
  content: string,
  mdPath: string,
  sourceDir: string,
  nameIndex?: Map<string, string[]>,
): Fingerprints {
  const index = nameIndex ?? buildNameIndex(sourceDir);
  const images: Record<string, string> = {};
  const unresolved: string[] = [];

  for (const ref of collectRefs(content)) {
    const source = resolveTarget(ref.target, mdPath, sourceDir, index);
    if (!source) {
      unresolved.push(ref.target);
      continue;
    }
    images[relativeKey(sourceDir, source)] = sha256(fs.readFileSync(source));
  }

  return { images, unresolved };
}

/** 发布时生成一篇新基线 */
export function buildArticleManifest(
  content: string,
  mdPath: string,
  sourceDir: string,
  nameIndex?: Map<string, string[]>,
): ArticleManifest {
  const { images } = imageFingerprints(content, mdPath, sourceDir, nameIndex);
  return {
    v: MANIFEST_VERSION,
    body: bodyHashOf(content),
    meta: metaHashOf(content),
    images,
  };
}

export function sameFingerprints(
  stored: Record<string, string> | undefined,
  current: Record<string, string>,
): boolean {
  const a = stored ?? {};
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(current);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (a[key] !== current[key]) return false;
  }
  return true;
}

export function manifestPath(deployPath: string): string {
  return path.join(deployPath, MANIFEST_REL_PATH);
}

/** 读取基线；文件不存在或格式不对时返回空表（diff 会退回旧逻辑） */
export function readDeployManifest(deployPath: string): DeployManifest {
  const empty: DeployManifest = { version: MANIFEST_VERSION, articles: {} };
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestPath(deployPath), 'utf-8'));
    if (
      !parsed ||
      parsed.version !== MANIFEST_VERSION ||
      !parsed.articles ||
      typeof parsed.articles !== 'object'
    ) {
      return empty;
    }
    return parsed as DeployManifest;
  } catch {
    return empty;
  }
}

export function getArticleManifest(
  deployPath: string,
  fileName: string,
): ArticleManifest | null {
  return readDeployManifest(deployPath).articles[fileName] ?? null;
}

/** 写基线：键排序，保证同一状态下重复发布不会产生无意义的 diff */
export function writeDeployManifest(deployPath: string, manifest: DeployManifest): void {
  const articles: Record<string, ArticleManifest> = {};
  for (const fileName of Object.keys(manifest.articles).sort()) {
    const article = manifest.articles[fileName];
    const images: Record<string, string> = {};
    for (const key of Object.keys(article.images ?? {}).sort()) {
      images[key] = article.images[key];
    }
    articles[fileName] = {
      v: article.v ?? MANIFEST_VERSION,
      body: article.body,
      ...(article.meta ? { meta: article.meta } : {}),
      images,
    };
  }

  const target = manifestPath(deployPath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(
    target,
    JSON.stringify({ version: MANIFEST_VERSION, articles }, null, 2) + '\n',
  );
}
