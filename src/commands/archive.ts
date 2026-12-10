import { Command } from 'commander';
import * as path from 'path';
import { resolveConfig } from '../config';
import { archiveExternal } from '../archive';
import { emit, setJsonMode, text, warn } from '../ui';
import { run } from '../run';
import { CliError, EXIT } from '../errors';

export const archiveCommand = new Command('archive')
  .summary('把笔记里的外链图片下载回 vault（转 WebP/MP4 并改写引用）')
  .description(
    '扫描笔记里的 http(s) 图片，下载到 vault 的 images/imported/，\n' +
      '  PNG/JPEG → WebP，GIF → MP4+封面，SVG 原样；把引用改成相对路径。\n' +
      '  失败的链接保持原样并记入报告；已归档的 URL 不会重复下载。',
  )
  .option('--only <dirs...>', '只处理这些目录（相对 vault）')
  .option('--limit <n>', '最多处理多少个 URL（试跑）')
  .option('--concurrency <n>', '并发下载数，默认 6')
  .option('--dry-run', '只统计，不下载、不改文件')
  .option('-j, --json', '输出 JSON')
  .action(async (options, command: Command) => {
    await run('archive', async () => {
      const globals = command.parent?.opts() || {};
      setJsonMode(Boolean(options.json || globals.json));

      const { sourceDir } = resolveConfig(globals);
      const dryRun = Boolean(options.dryRun);
      const limit = options.limit ? Number(options.limit) : undefined;
      const concurrency = options.concurrency ? Number(options.concurrency) : 6;

      if (limit !== undefined && (!Number.isFinite(limit) || limit <= 0)) {
        throw new CliError('E_USAGE', '--limit 必须是正整数', EXIT.USAGE);
      }

      const report = await archiveExternal({
        vaultRoot: sourceDir,
        only: options.only,
        dryRun,
        limit,
        concurrency,
      });

      emit({
        ok: report.failed.length === 0,
        command: 'archive',
        dryRun,
        uniqueUrls: report.unique,
        totalRefs: report.urls,
        downloaded: report.downloaded,
        failed: report.failed,
        rewritten: dryRun ? [] : report.rewritten,
        bytesIn: report.bytesIn,
        bytesOut: report.bytesOut,
      });

      if (dryRun) {
        text(`扫描到 ${report.urls} 处外链，去重后 ${report.unique} 张。`);
        text('dry-run：没有下载、没有修改。去掉 --dry-run 才会执行。');
        return;
      }

      text(`下载 ${report.downloaded} 张，失败 ${report.failed.length} 张。`);
      if (report.bytesIn > 0) {
        text(
          `体积 ${(report.bytesIn / 1048576).toFixed(1)}MB → ${(report.bytesOut / 1048576).toFixed(1)}MB`,
        );
      }
      text(`改写了 ${report.rewritten.length} 个笔记文件。`);
      for (const f of report.failed.slice(0, 10)) {
        warn(`失败：${f.url}（${f.error}）`);
      }
      if (report.failed.length > 10) {
        warn(`……另有 ${report.failed.length - 10} 个失败，见 --json 输出`);
      }
    });
  });
