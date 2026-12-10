import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { parseFrontmatter } from './frontmatter';
import { buildNameIndex } from './images';
import {
  bodyHashOf,
  getArticleManifest,
  imageFingerprints,
  metaHashOf,
  sameFingerprints,
} from './manifest';
import { ArticleEntry } from './types';

/**
 * 旧版兼容用的正文哈希：抹掉图片/视频引用。
 * 只用于「升级前发布过、还没有 manifest 基线」的文章：
 * 部署仓库里的路径被改写过，直接比文本会永远判定「已修改」。
 */
function legacyBodyHash(filePath: string): string {
  const raw = fs.readFileSync(filePath, 'utf-8');
  const { body } = parseFrontmatter(raw);
  const normalized = body
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '![]()')
    .replace(/!\[\[[^\]]*\]\]/g, '![[]]')
    .replace(/<video[\s\S]*?<\/video>/gi, '')
    .replace(/<img[^>]*>/gi, '');
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

/**
 * 已发布文章是否有变化。
 *
 * 有发布基线（posts/.blog-manifest.json）时，比较「当前源文件」和「上次发布时的源文件」：
 * 正文哈希 + 每张源图片的字节哈希。图片换了、路径没变也能判出来。
 *
 * 没有基线时（旧版本发布的文章）退回「源 vs 部署」的正文对比；
 * 这类文章下一次发布后会自动补上基线。
 */
export function isModified(
  sourcePath: string,
  deployPath: string,
  fileName: string,
  sourceDir: string,
  nameIndex?: Map<string, string[]>,
): boolean {
  const deployFilePath = path.join(deployPath, 'posts', fileName);
  if (!fs.existsSync(deployFilePath)) return true;

  const content = fs.readFileSync(sourcePath, 'utf-8');
  const stored = getArticleManifest(deployPath, fileName);
  if (!stored) {
    return legacyBodyHash(sourcePath) !== legacyBodyHash(deployFilePath);
  }

  if (bodyHashOf(content) !== stored.body) return true;
  // 旧基线没有 meta 字段：跳过这一项，等下次发布补上
  if (stored.meta && metaHashOf(content) !== stored.meta) return true;

  const { images, unresolved } = imageFingerprints(content, sourcePath, sourceDir, nameIndex);
  // 引用的图片解析不到：无法证明是最新，交给 check 报错
  if (unresolved.length > 0) return true;

  return !sameFingerprints(stored.images, images);
}

/** 给已发布状态的条目打 isModified 标记 */
export function markModifiedEntries(
  entries: ArticleEntry[],
  sourceDir: string,
  deployPath?: string | null,
): void {
  if (!deployPath) return;
  const nameIndex = buildNameIndex(sourceDir);
  for (const entry of entries) {
    if (entry.effectiveStatus === 'published') {
      entry.isModified = isModified(
        path.join(sourceDir, entry.relativePath),
        deployPath,
        entry.fileName,
        sourceDir,
        nameIndex,
      );
    }
  }
}
