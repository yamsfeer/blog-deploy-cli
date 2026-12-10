import { Command } from 'commander';
import * as fs from 'fs';
import * as path from 'path';
import dayjs from 'dayjs';
import { resolveConfig, requireDeployPath } from '../config';
import { scanSourceDir } from '../scanner';
import { markModifiedEntries } from '../diff';
import { checkPublish } from '../preflight';
import { matchByFiles } from '../select';
import { updateFrontmatter } from '../frontmatter';
import { deployArticles, DeployResult } from '../deploy';
import { commitVault } from '../vault';
import { waitForDeploy } from '../ci';
import { entryJson } from '../format';
import { articleUrl } from '../util';
import { CliError, EXIT, Issue } from '../errors';
import { emit, setJsonMode, step, text, warn } from '../ui';
import { run } from '../run';
import { ArticleEntry, GitResult } from '../types';

function printIssues(issues: Issue[], label: string): void {
  for (const i of issues) {
    warn(`${label} [${i.code}] ${i.path ? i.path + ': ' : ''}${i.message}`);
  }
}

export const publishCommand = new Command('publish')
  .summary('发布文章到线上博客（AI 优先，非交互）')
  .description(
    '把草稿或已修改的文章发布到线上：\n' +
      '  1. 预检（不改文件）；2. 改 frontmatter 为 published；3. 复制到部署仓库并推送；\n' +
      '  4. 提交并推送 vault（只提交这次发布的文件，--no-vault-commit 可关闭）。\n\n' +
      '  必须显式给出文件或用 --all；没有交互式选择。\n' +
      '  --json 输出结构化结果，--dry-run 只预演不落盘。',
  )
  .argument('[files...]', '相对 vault 的 markdown 路径')
  .option('-a, --all', '发布全部草稿和已修改文章')
  .option('--dry-run', '只检查并输出计划，不修改任何文件')
  .option('--no-vault-commit', '不自动提交并推送 vault')
  .option('--force', '即使正文没变也重发（用于只改了图片的情况）')
  .option('--wait', '等待 Actions 完成并验证线上 URL')
  .option('-j, --json', '输出 JSON')
  .action(async (files: string[], options, command: Command) => {
    await run('publish', async () => {
      const globals = command.parent?.opts() || {};
      setJsonMode(Boolean(options.json || globals.json));

      const { sourceDir, deployPath, siteUrl } = resolveConfig(globals);
      const deploy = requireDeployPath(deployPath);
      const dryRun = Boolean(options.dryRun);

      const entries = scanSourceDir(sourceDir);
      markModifiedEntries(entries, sourceDir, deploy);

      let selected: ArticleEntry[];
      let skipped: ArticleEntry[] = [];

      if (options.all) {
        selected = entries.filter((e) => e.effectiveStatus === 'draft' || e.isModified);
      } else if (files.length > 0) {
        const { matched, missing } = matchByFiles(entries, files, sourceDir);
        if (missing.length > 0) {
          throw new CliError(
            'E_FILE_NOT_FOUND',
            `找不到文件：${missing.join(', ')}`,
            EXIT.USAGE,
          );
        }
        if (options.force) {
          selected = matched;
        } else {
          skipped = matched.filter(
            (e) => e.effectiveStatus === 'published' && !e.isModified,
          );
          selected = matched.filter(
            (e) => !(e.effectiveStatus === 'published' && !e.isModified),
          );
        }
      } else {
        throw new CliError(
          'E_USAGE',
          '请指定要发布的文件，或使用 --all。本工具没有交互式选择器。',
          EXIT.USAGE,
        );
      }

      if (selected.length === 0) {
        emit({
          ok: true,
          command: 'publish',
          dryRun,
          noop: true,
          articles: [],
          skipped: skipped.map((e) => entryJson(e, siteUrl)),
        });
        text(skipped.length > 0 ? '文章已是最新，无需发布。' : '没有需要发布的文章。');
        return;
      }

      const { errors, warnings } = checkPublish(sourceDir, deploy, selected);
      printIssues(warnings, '警告');

      if (errors.length > 0) {
        emit({
          ok: false,
          command: 'publish',
          dryRun,
          error: { code: 'E_PREFLIGHT', message: '预检未通过，未做任何修改。' },
          issues: errors,
          warnings,
        });
        printIssues(errors, '问题');
        process.exit(EXIT.PREFLIGHT);
      }

      const plan = selected.map((e) => entryJson(e, siteUrl));
      const skippedJson = skipped.map((e) => entryJson(e, siteUrl));

      if (dryRun) {
        emit({
          ok: true,
          command: 'publish',
          dryRun: true,
          articles: plan,
          skipped: skippedJson,
          warnings,
        });
        text(`将发布 ${plan.length} 篇（dry-run，未修改任何文件）：`);
        for (const p of plan) text(`  ${p.path}${p.url ? ` → ${p.url}` : ''}`);
        for (const s of skippedJson) text(`  （跳过，已是最新）${s.path}`);
        return;
      }

      // 记录原始内容：部署失败时回滚 frontmatter，避免「本地已标记已发布、线上没发」的半截状态
      const originals = new Map<string, string>();
      for (const entry of selected) {
        const filePath = path.join(sourceDir, entry.relativePath);
        originals.set(filePath, fs.readFileSync(filePath, 'utf-8'));
      }

      const now = dayjs().format('YYYY-MM-DDTHH:mm:ssZ');
      for (const entry of selected) {
        updateFrontmatter(path.join(sourceDir, entry.relativePath), {
          status: 'published',
          // 重发旧文时保留首次发布时间
          published_at: entry.frontmatter.published_at || now,
          updated_at: now,
        });
        step(`更新 frontmatter: ${entry.relativePath}`);
      }

      step('部署到 blog-repo');
      let dep: DeployResult;
      try {
        dep = await deployArticles(sourceDir, deploy, selected);
      } catch (err) {
        for (const [filePath, content] of originals) fs.writeFileSync(filePath, content);
        step('部署失败，已把 frontmatter 还原');
        throw err;
      }

      let vault: GitResult = { commit: null, pushed: false, skipped: true };
      if (options.vaultCommit !== false) {
        const titles = selected
          .map((e) => e.frontmatter.title || e.slug)
          .slice(0, 3)
          .join(', ');
        const more = selected.length > 3 ? ` 等 ${selected.length} 篇` : '';
        // 连同文章引用的图片一起提交，否则图片会留在 vault 的未跟踪区
        const assetPaths = dep.assets
          .map((a) => path.relative(sourceDir, a.source))
          .filter((p) => p && !p.startsWith('..'));
        try {
          vault = commitVault(
            sourceDir,
            [...selected.map((e) => e.relativePath), ...assetPaths],
            `note: 发布 ${selected.length} 篇文章 — ${titles}${more}`,
          );
        } catch (err: any) {
          if (err instanceof CliError) {
            throw new CliError(
              err.code,
              `部署仓库已推送 ${dep.commit}，但 ${err.message}`,
              err.exitCode,
              [{ code: 'E_VAULT_NOT_PUSHED', message: err.message }],
            );
          }
          throw err;
        }
      }

      const resultArticles = selected.map((e) => ({
        ...entryJson(e, siteUrl),
        status: 'published',
      }));

      let ci: { runId: number | null; httpStatus: number | null; timedOut: boolean } | null = null;
      if (options.wait && dep.commit) {
        const url = articleUrl(siteUrl, selected[0].slug);
        ci = waitForDeploy(deploy, dep.commit, url);
      }

      emit({
        ok: true,
        command: 'publish',
        dryRun: false,
        articles: resultArticles,
        skipped: skippedJson,
        deploy: { path: deploy, commit: dep.commit, pushed: dep.pushed },
        images: dep.assets.map((a) => ({
          source: a.source,
          output: a.name,
          from: a.from,
          bytesIn: a.bytesIn,
          bytesOut: a.bytesOut,
        })),
        vault: {
          path: sourceDir,
          commit: vault.commit,
          pushed: vault.pushed,
          skipped: vault.skipped,
        },
        ...(ci ? { ci } : {}),
      });

      text(`已发布 ${resultArticles.length} 篇：`);
      for (const p of resultArticles) {
        text(`  ${p.title}${p.url ? `\n    ${p.url}` : ''}`);
      }
      text();
      text(`blog-repo：${dep.commit ?? '无改动'}${dep.pushed ? '（已推送）' : ''}`);
      if (dep.assets.length > 0) {
        const before = dep.assets.reduce((n, a) => n + a.bytesIn, 0);
        const after = dep.assets.reduce((n, a) => n + a.bytesOut, 0);
        text(`图片 ${dep.assets.length} 张：${(before / 1024).toFixed(0)}KB → ${(after / 1024).toFixed(0)}KB`);
        for (const a of dep.assets) {
          text(`  ${a.name}  ${(a.bytesIn / 1024).toFixed(0)}KB → ${(a.bytesOut / 1024).toFixed(0)}KB`);
        }
      }
      text(
        `vault：${vault.skipped ? '无改动，跳过' : `${vault.commit}（已推送）`}`,
      );
      if (ci) {
        text(`Actions：run ${ci.runId ?? '?'}${ci.httpStatus ? `，页面 HTTP ${ci.httpStatus}` : ''}`);
      }
    });
  });
