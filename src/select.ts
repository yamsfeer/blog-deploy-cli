import * as path from 'path';
import { ArticleEntry } from './types';

/**
 * 把命令行给的文件参数匹配到扫描结果。
 * 支持相对 vault 的路径、带 ./ 的路径、以及绝对路径。
 */
export function matchByFiles(
  entries: ArticleEntry[],
  files: string[],
  sourceDir: string,
  cwd: string = process.cwd(),
): { matched: ArticleEntry[]; missing: string[] } {
  const byRel = new Map(entries.map((e) => [e.relativePath, e]));
  const matched: ArticleEntry[] = [];
  const missing: string[] = [];
  const seen = new Set<string>();

  for (const raw of files) {
    let entry: ArticleEntry | undefined;
    if (path.isAbsolute(raw)) {
      const rel = path.relative(sourceDir, path.normalize(raw)).split(path.sep).join('/');
      entry = byRel.get(rel);
    } else {
      // 先按「相对当前目录」解析（AI 常从子目录调用），再退回「相对 vault 根」
      for (const base of [cwd, sourceDir]) {
        const rel = path.relative(sourceDir, path.resolve(base, raw)).split(path.sep).join('/');
        entry = byRel.get(rel);
        if (entry) break;
      }
    }

    if (!entry) {
      missing.push(raw);
      continue;
    }
    const rel = entry.relativePath;
    if (seen.has(rel)) continue;
    seen.add(rel);
    matched.push(entry);
  }

  return { matched, missing };
}
