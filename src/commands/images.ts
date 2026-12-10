import { Command } from 'commander';
import * as fs from 'fs';
import * as path from 'path';
import { resolveConfig } from '../config';
import { optimizeVault } from '../assetflow';
import { emit, setJsonMode, text, warn } from '../ui';
import { run } from '../run';
import { CliError, EXIT } from '../errors';

function resolveMd(sourceDir: string, raw: string): string {
  const abs = path.isAbsolute(raw) ? path.normalize(raw) : path.resolve(process.cwd(), raw);
  if (fs.existsSync(abs)) return abs;
  const alt = path.resolve(sourceDir, raw);
  if (fs.existsSync(alt)) return alt;
  throw new CliError('E_FILE_NOT_FOUND', `找不到文件：${raw}`, EXIT.USAGE);
}

export const imagesCommand = new Command('images')
  .summary('统一 vault 里的图片：PNG/JPEG→WebP，GIF→MP4')
  .description(
    '把笔记引用的图片转换成发布友好的格式，并改写笔记里的引用：\n' +
      '  PNG/JPEG/BMP/TIFF → WebP（宽 ≤1600，质量 85）\n' +
      '  GIF → MP4（不自动播放，带控制条）+ WebP 封面；原 GIF 删除\n' +
      '  SVG / WebP / MP4 原样保留\n\n' +
      '  会同时改写所有引用到这些图片的笔记。--dry-run 只报告不改动。',
  )
  .argument('[files...]', '只处理这些笔记引用的图片')
  .option('-a, --all', '处理全库笔记引用的图片')
  .option('--orphans', '连同没有被引用的图片文件一起转换（配合 --all）')
  .option('--dry-run', '只报告，不修改任何文件')
  .option('-j, --json', '输出 JSON')
  .action(async (files: string[], options, command: Command) => {
    await run('images', async () => {
      const globals = command.parent?.opts() || {};
      setJsonMode(Boolean(options.json || globals.json));

      const { sourceDir } = resolveConfig(globals);
      const dryRun = Boolean(options.dryRun);

      let targets: string[] | undefined;
      if (!options.all) {
        if (files.length === 0) {
          throw new CliError(
            'E_USAGE',
            '请指定笔记文件，或用 --all 处理全库。',
            EXIT.USAGE,
          );
        }
        targets = files.map((f) => resolveMd(sourceDir, f));
      }

      const report = await optimizeVault({
        vaultRoot: sourceDir,
        files: targets,
        orphans: Boolean(options.orphans),
        dryRun,
      });

      emit({
        ok: report.issues.length === 0,
        command: 'images',
        dryRun,
        converted: report.converted.map((a) => ({
          source: a.source,
          output: a.name,
          from: a.from,
          bytesIn: a.bytesIn,
          bytesOut: a.bytesOut,
        })),
        rewritten: dryRun ? [] : report.rewrittenFiles,
        deleted: dryRun ? [] : report.deleted,
        issues: report.issues,
      });

      if (report.converted.length === 0 && report.issues.length === 0) {
        text('没有需要转换的图片。');
        return;
      }

      text(`${dryRun ? '将转换' : '已转换'} ${report.converted.length} 张：`);
      for (const a of report.converted) {
        const before = (a.bytesIn / 1024).toFixed(0);
        const after = a.bytesOut ? (a.bytesOut / 1024).toFixed(0) : '?';
        text(`  ${path.basename(a.source)} → ${a.name}  ${before}KB → ${after}KB`);
      }
      if (!dryRun && report.rewrittenFiles.length > 0) {
        text(`改写了 ${report.rewrittenFiles.length} 个笔记文件。`);
      }
      for (const i of report.issues) warn(`[${i.code}] ${i.path ? i.path + ': ' : ''}${i.message}`);
    });
  });
