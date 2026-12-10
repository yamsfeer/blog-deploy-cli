import { Command } from 'commander';
import * as fs from 'fs';
import * as path from 'path';
import dayjs from 'dayjs';
import { resolveConfig, requireDeployPath } from '../config';
import { scanSourceDir } from '../scanner';
import { markModifiedEntries } from '../diff';
import { checkUnpublish } from '../preflight';
import { matchByFiles } from '../select';
import { updateFrontmatter } from '../frontmatter';
import { removeArticles } from '../deploy';
import { commitVault } from '../vault';
import { entryJson } from '../format';
import { CliError, EXIT, Issue } from '../errors';
import { emit, setJsonMode, step, text, warn } from '../ui';
import { run } from '../run';
import { GitResult } from '../types';

function printIssues(issues: Issue[], label: string): void {
  for (const i of issues) {
    warn(`${label} [${i.code}] ${i.path ? i.path + ': ' : ''}${i.message}`);
  }
}

export const unpublishCommand = new Command('unpublish')
  .summary('下架已发布文章（AI 优先，非交互）')
  .description(
    '把已发布文章从线上移除：从部署仓库删除文件并推送，本地状态改回 draft、\n' +
      '  移除 published_at，然后提交并推送 vault（--no-vault-commit 可关闭）。\n' +
      '  必须显式给出文件。',
  )
  .argument('[files...]', '相对 vault 的 markdown 路径')
  .option('--dry-run', '只检查并输出计划，不修改任何文件')
  .option('--no-vault-commit', '不自动提交并推送 vault')
  .option('-j, --json', '输出 JSON')
  .action(async (files: string[], options, command: Command) => {
    await run('unpublish', async () => {
      const globals = command.parent?.opts() || {};
      setJsonMode(Boolean(options.json || globals.json));

      const { sourceDir, deployPath, siteUrl } = resolveConfig(globals);
      const deploy = requireDeployPath(deployPath);
      const dryRun = Boolean(options.dryRun);

      if (files.length === 0) {
        throw new CliError(
          'E_USAGE',
          '请指定要下架的文件。本工具没有交互式选择器。',
          EXIT.USAGE,
        );
      }

      const entries = scanSourceDir(sourceDir);
      markModifiedEntries(entries, sourceDir, deploy);

      const { matched, missing } = matchByFiles(entries, files, sourceDir);
      if (missing.length > 0) {
        throw new CliError('E_FILE_NOT_FOUND', `找不到文件：${missing.join(', ')}`, EXIT.USAGE);
      }

      const { errors, warnings } = checkUnpublish(sourceDir, deploy, matched);
      printIssues(warnings, '警告');

      if (errors.length > 0) {
        emit({
          ok: false,
          command: 'unpublish',
          dryRun,
          error: { code: 'E_PREFLIGHT', message: '预检未通过，未做任何修改。' },
          issues: errors,
          warnings,
        });
        printIssues(errors, '问题');
        process.exit(EXIT.PREFLIGHT);
      }

      const plan = matched.map((e) => entryJson(e, siteUrl));

      if (dryRun) {
        emit({ ok: true, command: 'unpublish', dryRun: true, articles: plan, warnings });
        text(`将下架 ${plan.length} 篇（dry-run，未修改任何文件）：`);
        for (const p of plan) text(`  ${p.path}`);
        return;
      }

      // 部署失败时回滚 frontmatter，避免半截状态
      const originals = new Map<string, string>();
      for (const entry of matched) {
        const filePath = path.join(sourceDir, entry.relativePath);
        originals.set(filePath, fs.readFileSync(filePath, 'utf-8'));
      }

      const now = dayjs().format('YYYY-MM-DDTHH:mm:ssZ');
      for (const entry of matched) {
        updateFrontmatter(path.join(sourceDir, entry.relativePath), {
          status: 'draft',
          published_at: undefined,
          updated_at: now,
        });
        step(`改回 draft: ${entry.relativePath}`);
      }

      step('从 blog-repo 删除');
      let dep: GitResult;
      try {
        dep = removeArticles(deploy, matched);
      } catch (err) {
        for (const [filePath, content] of originals) fs.writeFileSync(filePath, content);
        step('下架失败，已把 frontmatter 还原');
        throw err;
      }

      let vault: GitResult = { commit: null, pushed: false, skipped: true };
      if (options.vaultCommit !== false) {
        const titles = matched
          .map((e) => e.frontmatter.title || e.slug)
          .slice(0, 3)
          .join(', ');
        try {
          vault = commitVault(
            sourceDir,
            matched.map((e) => e.relativePath),
            `note: 下架 ${matched.length} 篇文章 — ${titles}`,
          );
        } catch (err: any) {
          if (err instanceof CliError) {
            throw new CliError(
              err.code,
              `部署仓库已处理（${dep.commit ?? '无改动'}），但 ${err.message}`,
              err.exitCode,
            );
          }
          throw err;
        }
      }

      const resultArticles = matched.map((e) => ({ ...entryJson(e, siteUrl), status: 'draft' }));

      emit({
        ok: true,
        command: 'unpublish',
        dryRun: false,
        articles: resultArticles,
        deploy: { path: deploy, commit: dep.commit, pushed: dep.pushed, skipped: dep.skipped },
        vault: {
          path: sourceDir,
          commit: vault.commit,
          pushed: vault.pushed,
          skipped: vault.skipped,
        },
      });

      text(`已下架 ${resultArticles.length} 篇：`);
      for (const p of resultArticles) text(`  ${p.title}`);
      text(`blog-repo：${dep.commit ?? '无改动'}${dep.pushed ? '（已推送）' : ''}`);
      text(`vault：${vault.skipped ? '无改动，跳过' : `${vault.commit}（已推送）`}`);
    });
  });
