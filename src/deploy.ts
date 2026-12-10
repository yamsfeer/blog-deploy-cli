import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { ArticleEntry, GitResult } from './types';
import { CliError, EXIT } from './errors';
import { step } from './ui';
import { AssetPlan } from './images';
import { buildNameIndex, stageContent } from './assetflow';
import {
  buildArticleManifest,
  readDeployManifest,
  writeDeployManifest,
} from './manifest';

export interface DeployResult extends GitResult {
  assets: AssetPlan[];
}

/**
 * 执行 git 命令。用参数数组而不是拼字符串，
 * 避免中文、空格、引号在 shell 里被拆坏。
 */
export function runGit(cwd: string, args: string[]): string {
  const res = spawnSync('git', args, { cwd, encoding: 'utf-8' });
  if (res.error) {
    throw new CliError('E_GIT', `无法执行 git：${res.error.message}`);
  }
  if (res.status !== 0) {
    const detail = (res.stderr || res.stdout || '').trim();
    throw new CliError('E_GIT', `git ${args.join(' ')} 失败：${detail}`);
  }
  return (res.stdout || '').trim();
}

export function head(dir: string): string {
  return runGit(dir, ['rev-parse', '--short', 'HEAD']);
}

export function isClean(dir: string): boolean {
  return runGit(dir, ['status', '--porcelain']) === '';
}

/** 部署仓库 posts/ 里已有的文章 slug（线上可访问的文章） */
export function publishedSlugs(deployPath: string): Set<string> {
  const postsDir = path.join(deployPath, 'posts');
  if (!fs.existsSync(postsDir)) return new Set();
  return new Set(
    fs
      .readdirSync(postsDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry) => entry.name.replace(/\.md$/, '')),
  );
}

/** 领先远端的提交数；没有 upstream 时返回 null */
export function aheadCount(dir: string): number | null {
  try {
    return Number(runGit(dir, ['rev-list', '--count', '@{u}..HEAD']));
  } catch {
    return null;
  }
}

/** 工作区必须干净，否则拒绝发布（避免把别人的改动一起带上去） */
export function requireClean(dir: string, label: string): void {
  if (!isClean(dir)) {
    throw new CliError(
      'E_DEPLOY_DIRTY',
      `${label} 有未提交的改动，请先处理：cd ${dir} && git status`,
      EXIT.PREFLIGHT,
    );
  }
}

function copyDir(src: string, dest: string): void {
  if (!fs.existsSync(src)) return;
  if (!fs.existsSync(dest)) fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(srcPath, destPath);
    else fs.copyFileSync(srcPath, destPath);
  }
}

/**
 * 同步模板文件到部署仓库。
 * 同步：build.js、package.json、.github/workflows/、template/*
 * 跳过（用户内容）：site.json、about.md、template/about.html
 */
export function syncTemplateFiles(deployPath: string): void {
  const templateRoot = path.resolve(__dirname, '..', 'template');

  for (const file of ['build.js', 'package.json']) {
    const src = path.join(templateRoot, file);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(deployPath, file));
      step(`同步 ${file}`);
    }
  }

  const srcTplDir = path.join(templateRoot, 'template');
  const destTplDir = path.join(deployPath, 'template');
  const contentPages = new Set(['about.html']);
  fs.mkdirSync(destTplDir, { recursive: true });

  if (fs.existsSync(srcTplDir)) {
    for (const entry of fs.readdirSync(srcTplDir, { withFileTypes: true })) {
      if (contentPages.has(entry.name)) continue;
      const srcPath = path.join(srcTplDir, entry.name);
      const destPath = path.join(destTplDir, entry.name);
      if (entry.isDirectory()) copyDir(srcPath, destPath);
      else fs.copyFileSync(srcPath, destPath);
      step(`同步 template/${entry.name}`);
    }
  }

  // 部署仓库没有 .gitignore 时补一份，避免 node_modules/_site 被当成改动
  const giSrc = path.join(templateRoot, '.gitignore');
  const giDest = path.join(deployPath, '.gitignore');
  if (fs.existsSync(giSrc) && !fs.existsSync(giDest)) {
    fs.copyFileSync(giSrc, giDest);
    step('补充 .gitignore');
  }

  // 清理旧版本遗留在根目录的模板副本
  for (const file of ['about.html', 'articles.html', 'index.html', 'post.html']) {
    const stale = path.join(deployPath, file);
    if (fs.existsSync(stale)) fs.unlinkSync(stale);
  }
  const staleCss = path.join(deployPath, 'css');
  if (fs.existsSync(staleCss) && fs.existsSync(path.join(destTplDir, 'css'))) {
    fs.rmSync(staleCss, { recursive: true, force: true });
  }

  const wfSrc = path.join(templateRoot, '.github', 'workflows', 'deploy.yml');
  const wfDest = path.join(deployPath, '.github', 'workflows', 'deploy.yml');
  if (fs.existsSync(wfSrc)) {
    fs.mkdirSync(path.dirname(wfDest), { recursive: true });
    fs.copyFileSync(wfSrc, wfDest);
    step('同步 .github/workflows/deploy.yml');
  }
}

function makeCommitMessage(entries: ArticleEntry[], action: string): string {
  const titles = entries
    .map((e) => e.frontmatter.title || e.slug)
    .slice(0, 3)
    .join(', ');
  const more = entries.length > 3 ? ` 等 ${entries.length} 篇` : '';
  return `${action}: ${entries.length} 篇文章 — ${titles}${more}`;
}

function commitAndPush(deployPath: string, message: string): GitResult {
  runGit(deployPath, ['add', '-A']);
  const staged = runGit(deployPath, ['diff', '--cached', '--name-only']);
  if (!staged) return { commit: null, pushed: false, skipped: true };

  runGit(deployPath, ['commit', '-m', message]);
  const commit = head(deployPath);

  try {
    runGit(deployPath, ['push', 'origin', 'HEAD']);
  } catch (err: any) {
    throw new CliError(
      'E_GIT_PUSH',
      `已提交 ${commit}，但推送失败（本地提交保留）：${err.message}`,
      EXIT.GIT,
    );
  }

  return { commit, pushed: true, skipped: false };
}

/** 把文章（含图片）复制进部署仓库并推送 */
export async function deployArticles(
  sourceDir: string,
  deployPath: string,
  entries: ArticleEntry[],
): Promise<DeployResult> {
  requireClean(deployPath, '部署仓库');
  step('拉取部署仓库最新代码');
  runGit(deployPath, ['pull', 'origin', 'main']);

  step('同步模板文件');
  syncTemplateFiles(deployPath);

  const postsDir = path.join(deployPath, 'posts');
  fs.mkdirSync(postsDir, { recursive: true });
  const assetsRoot = path.join(postsDir, 'assets');
  const nameIndex = buildNameIndex(sourceDir);
  const assets: AssetPlan[] = [];

  // 跨笔记链接要判断目标是否在线上；本批次一起发布的文章也算
  const published = publishedSlugs(deployPath);
  for (const entry of entries) published.add(entry.slug);
  const manifest = readDeployManifest(deployPath);

  for (const entry of entries) {
    const sourcePath = path.join(sourceDir, entry.relativePath);
    const slugDir = path.join(assetsRoot, entry.slug);
    fs.rmSync(slugDir, { recursive: true, force: true });

    const content = fs.readFileSync(sourcePath, 'utf-8');
    const staged = await stageContent({
      content,
      mdPath: sourcePath,
      vaultRoot: sourceDir,
      outDir: slugDir,
      urlPrefix: `assets/${entry.slug}`,
      nameIndex,
      publishedSlugs: published,
    });

    if (staged.issues.length > 0) {
      throw new CliError(
        staged.issues[0]?.code ?? 'E_STAGE',
        `文章 ${entry.relativePath} 有无法处理的引用，未推送`,
        EXIT.PREFLIGHT,
        staged.issues,
      );
    }

    if (staged.assets.length === 0) {
      fs.rmSync(slugDir, { recursive: true, force: true });
    } else {
      assets.push(...staged.assets);
    }

    fs.writeFileSync(path.join(postsDir, entry.fileName), staged.content);
    manifest.articles[entry.fileName] = buildArticleManifest(
      content,
      sourcePath,
      sourceDir,
      nameIndex,
    );
    step(`复制 ${entry.fileName}（图片 ${staged.assets.length} 张）`);
  }

  // 记录本次发布时的源状态：下次 diff 靠它判断正文/图片有没有变化
  writeDeployManifest(deployPath, manifest);

  step('提交并推送部署仓库');
  const result = commitAndPush(deployPath, makeCommitMessage(entries, 'publish'));
  return { ...result, assets };
}

/** 从部署仓库删除文章并推送 */
export function removeArticles(
  deployPath: string,
  entries: ArticleEntry[],
): GitResult {
  requireClean(deployPath, '部署仓库');
  step('拉取部署仓库最新代码');
  runGit(deployPath, ['pull', 'origin', 'main']);

  const removed: ArticleEntry[] = [];
  for (const entry of entries) {
    const filePath = path.join(deployPath, 'posts', entry.fileName);
    if (fs.existsSync(filePath)) {
      runGit(deployPath, ['rm', '--quiet', `posts/${entry.fileName}`]);
      step(`删除 posts/${entry.fileName}`);
      removed.push(entry);
    }
    const assetsDir = path.join(deployPath, 'posts', 'assets', entry.slug);
    if (fs.existsSync(assetsDir)) {
      fs.rmSync(assetsDir, { recursive: true, force: true });
      step(`删除 posts/assets/${entry.slug}`);
      if (!removed.includes(entry)) removed.push(entry);
    }
  }

  if (removed.length === 0) {
    return { commit: null, pushed: false, skipped: true };
  }

  const manifest = readDeployManifest(deployPath);
  for (const entry of removed) delete manifest.articles[entry.fileName];
  writeDeployManifest(deployPath, manifest);

  step('提交并推送部署仓库');
  return commitAndPush(deployPath, makeCommitMessage(removed, 'unpublish'));
}
