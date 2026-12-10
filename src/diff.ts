import * as fs from 'fs';
import * as path from 'path';
import { parseFrontmatter } from './frontmatter';
import { ArticleEntry } from './types';

/**
 * 比较用的正文哈希：先抹掉图片/视频引用。
 * 部署仓库里的路径会被改写成 assets/<slug>/<name>，直接比文本会永远判定「已修改」。
 */
function computeBodyHash(filePath: string): string {
  const raw = fs.readFileSync(filePath, 'utf-8');
  const { body } = parseFrontmatter(raw);
  const normalized = body
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '![]()')
    .replace(/!\[\[[^\]]*\]\]/g, '![[]]')
    .replace(/<video[\s\S]*?<\/video>/gi, '')
    .replace(/<img[^>]*>/gi, '');
  return require('crypto').createHash('sha256').update(normalized).digest('hex');
}

export function isModified(
  sourcePath: string,
  deployPath: string,
  fileName: string,
): boolean {
  const deployFilePath = path.join(deployPath, 'posts', fileName);
  if (!fs.existsSync(deployFilePath)) return true;
  return computeBodyHash(sourcePath) !== computeBodyHash(deployFilePath);
}

/** 给已发布状态的条目打 isModified 标记 */
export function markModifiedEntries(
  entries: ArticleEntry[],
  sourceDir: string,
  deployPath?: string | null,
): void {
  if (!deployPath) return;
  for (const entry of entries) {
    if (entry.effectiveStatus === 'published') {
      entry.isModified = isModified(
        path.join(sourceDir, entry.relativePath),
        deployPath,
        entry.fileName,
      );
    }
  }
}
