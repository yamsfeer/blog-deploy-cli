import * as fs from 'fs';
import * as path from 'path';
import { ArticleEntry } from './types';
import { Issue, issue } from './errors';
import { analyzeImages, buildNameIndex } from './assetflow';
import { isClean, publishedSlugs } from './deploy';
import { planNoteLinks } from './links';

/** 部署仓库的基本可用性检查（路径存在、是 git 仓库、工作区干净） */
export function checkDeployRepo(deployPath: string): Issue[] {
  const errors: Issue[] = [];
  if (!fs.existsSync(deployPath)) {
    errors.push(issue('E_DEPLOY_MISSING', `部署仓库路径不存在: ${deployPath}`));
    return errors;
  }
  if (!fs.existsSync(path.join(deployPath, '.git'))) {
    errors.push(issue('E_DEPLOY_NOT_GIT', `${deployPath} 不是 Git 仓库`));
  }
  return errors;
}

/** 发布某一批文章前的检查，不修改任何文件 */
export function checkPublish(
  sourceDir: string,
  deployPath: string,
  entries: ArticleEntry[],
): { errors: Issue[]; warnings: Issue[] } {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];

  errors.push(...checkDeployRepo(deployPath));

  // 部署仓库必须干净：放在这里检查，保证「预检不过就不改任何文件」
  if (errors.length === 0 && !isClean(deployPath)) {
    errors.push(
      issue(
        'E_DEPLOY_DIRTY',
        `部署仓库有未提交的改动，先处理：cd ${deployPath} && git status`,
      ),
    );
  }

  const seenFileNames = new Map<string, string>();
  const nameIndex = buildNameIndex(sourceDir);

  // 线上已有的文章 + 本批次一起发布的文章，才能作为跨笔记链接的目标
  const published = publishedSlugs(deployPath);
  for (const entry of entries) {
    if (entry.effectiveStatus === 'draft' || entry.effectiveStatus === 'published') {
      published.add(entry.slug);
    }
  }

  for (const entry of entries) {
    const fullPath = path.join(sourceDir, entry.relativePath);

    if (!fs.existsSync(fullPath)) {
      errors.push(issue('E_FILE_NOT_FOUND', `文件不存在: ${entry.relativePath}`, entry.relativePath));
      continue;
    }

    if (entry.effectiveStatus === 'note' || entry.effectiveStatus === 'idea') {
      errors.push(
        issue(
          'E_NOT_PUBLISHABLE',
          `文章状态是 ${entry.effectiveStatus}，不是 draft。先执行 blog draft <文件> 再发布。`,
          entry.relativePath,
        ),
      );
      continue;
    }

    if (!entry.frontmatter.title) {
      errors.push(issue('E_NO_TITLE', '缺少 title，站点上会用文件名当标题', entry.relativePath));
    }

    if (!entry.frontmatter.date) {
      warnings.push(
        issue('W_NO_DATE', '缺少 date，站点会按 1970-01-01 排序', entry.relativePath),
      );
    }

    const content = fs.readFileSync(fullPath, 'utf-8');
    const analysis = analyzeImages(content, fullPath, sourceDir, nameIndex);

    if (analysis.unresolved.length > 0) {
      const list = analysis.unresolved.slice(0, 3).map((u) => u.target).join(', ');
      errors.push(
        issue(
          'E_IMAGE_NOT_FOUND',
          `${analysis.unresolved.length} 张图片找不到：${list}${analysis.unresolved.length > 3 ? ' …' : ''}`,
          entry.relativePath,
        ),
      );
    }

    for (const f of analysis.files) {
      if (f.bytes > 5 * 1024 * 1024) {
        warnings.push(
          issue(
            'W_IMAGE_LARGE',
            `图片超过 5MB：${path.relative(sourceDir, f.source)}（${(f.bytes / 1024 / 1024).toFixed(1)}MB）`,
            entry.relativePath,
          ),
        );
      }
    }
    if (analysis.totalBytes > 15 * 1024 * 1024) {
      warnings.push(
        issue(
          'W_ARTICLE_LARGE',
          `这篇引用的图片合计 ${(analysis.totalBytes / 1024 / 1024).toFixed(1)}MB，读者加载会慢`,
          entry.relativePath,
        ),
      );
    }

    // 跨笔记链接：站点是拍平的，[[笔记]] / [文字](笔记.md) 原样上去会坏
    const links = planNoteLinks({
      content,
      mdPath: fullPath,
      vaultRoot: sourceDir,
      publishedSlugs: published,
      nameIndex,
    });
    for (const link of links) {
      if (link.action === 'broken') {
        errors.push(
          issue(
            'E_NOTE_LINK_BROKEN',
            `跨笔记链接找不到目标：${link.raw}（改成纯文字，或先发布目标笔记）`,
            entry.relativePath,
          ),
        );
      } else if (link.action === 'published') {
        warnings.push(
          issue(
            'W_NOTE_LINK',
            `跨笔记链接 ${link.raw} 将改写成 ${link.slug}.html`,
            entry.relativePath,
          ),
        );
      } else if (link.action === 'sameNote') {
        warnings.push(
          issue(
            'W_NOTE_LINK_PLAIN',
            `页内链接 ${link.raw} 将转成纯文本「${link.label}」`,
            entry.relativePath,
          ),
        );
      } else {
        warnings.push(
          issue(
            'W_NOTE_LINK_PLAIN',
            `跨笔记链接 ${link.raw} 指向未发布笔记，将转成纯文本「${link.label}」`,
            entry.relativePath,
          ),
        );
      }
    }

    const dup = seenFileNames.get(entry.fileName);
    if (dup) {
      errors.push(
        issue(
          'E_BATCH_DUPLICATE',
          `同一批次里有两篇文章文件名相同（${entry.fileName}），会互相覆盖：${dup} 与 ${entry.relativePath}`,
          entry.relativePath,
        ),
      );
    } else {
      seenFileNames.set(entry.fileName, entry.relativePath);
    }

    // 新文章（草稿）与部署仓库里已有文件同名 → 极可能是另一篇文章
    const deployed = path.join(deployPath, 'posts', entry.fileName);
    if (entry.effectiveStatus !== 'published' && fs.existsSync(deployed)) {
      errors.push(
        issue(
          'E_NAME_COLLISION',
          `blog-repo/posts/ 里已有同名文件 ${entry.fileName}，发布后会覆盖它。请改名。`,
          entry.relativePath,
        ),
      );
    }
  }

  return { errors, warnings };
}

/** 下架前的检查，不修改任何文件 */
export function checkUnpublish(
  sourceDir: string,
  deployPath: string,
  entries: ArticleEntry[],
): { errors: Issue[]; warnings: Issue[] } {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];

  errors.push(...checkDeployRepo(deployPath));

  if (errors.length === 0 && !isClean(deployPath)) {
    errors.push(
      issue(
        'E_DEPLOY_DIRTY',
        `部署仓库有未提交的改动，先处理：cd ${deployPath} && git status`,
      ),
    );
  }

  for (const entry of entries) {
    const fullPath = path.join(sourceDir, entry.relativePath);
    if (!fs.existsSync(fullPath)) {
      errors.push(issue('E_FILE_NOT_FOUND', `文件不存在: ${entry.relativePath}`, entry.relativePath));
      continue;
    }
    if (entry.effectiveStatus !== 'published') {
      errors.push(
        issue(
          'E_NOT_PUBLISHED',
          `文章状态是 ${entry.effectiveStatus}，只有 published 的文章才能下架`,
          entry.relativePath,
        ),
      );
    }
    if (!fs.existsSync(path.join(deployPath, 'posts', entry.fileName))) {
      warnings.push(
        issue(
          'W_NOT_IN_DEPLOY',
          `部署仓库里没有 ${entry.fileName}，将只把本地状态改回 draft`,
          entry.relativePath,
        ),
      );
    }
  }

  return { errors, warnings };
}
