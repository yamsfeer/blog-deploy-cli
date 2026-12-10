import * as fs from 'fs';
import * as path from 'path';
import { computeBodyHash } from './frontmatter';
import { ArticleEntry } from './types';

/**
 * 源文件与部署仓库中的同名文章正文是否不同。
 * 部署仓库里没有该文件时，同样视为「需要发布」。
 */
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
