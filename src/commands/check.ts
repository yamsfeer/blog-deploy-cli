import { Command } from 'commander';
import { resolveConfig, requireDeployPath } from '../config';
import { scanSourceDir } from '../scanner';
import { markModifiedEntries } from '../diff';
import { checkPublish } from '../preflight';
import { matchByFiles } from '../select';
import { countEntries, entryJson } from '../format';
import { CliError, EXIT, Issue } from '../errors';
import { emit, setJsonMode, text, warn } from '../ui';
import { run } from '../run';

function printIssues(issues: Issue[], label: string): void {
  for (const i of issues) {
    const path = i.path ? `${i.path}: ` : '';
    warn(`${label} [${i.code}] ${path}${i.message}`);
  }
}

export const checkCommand = new Command('check')
  .summary('发布前检查（只读，不修改任何文件）')
  .description(
    '检查指定文章是否满足发布条件：文件存在、状态可发布、有 title、图片都能解析、\n' +
      '  跨笔记链接能落到已发布文章（或会转成纯文本）、文件名不与已发布文章冲突、部署仓库干净。\n' +
      '  有阻塞问题时退出码为 2。\n\n' +
      '  用 --all 检查全部「草稿 + 已修改」。',
  )
  .argument('[files...]', '相对 vault 的 markdown 路径')
  .option('-a, --all', '检查全部草稿和已修改的文章')
  .option('-j, --json', '输出 JSON')
  .action(async (files: string[], options, command: Command) => {
    await run('check', () => {
      const globals = command.parent?.opts() || {};
      setJsonMode(Boolean(options.json || globals.json));

      const { sourceDir, deployPath, siteUrl } = resolveConfig(globals);
      const deploy = requireDeployPath(deployPath);

      const entries = scanSourceDir(sourceDir);
      markModifiedEntries(entries, sourceDir, deploy);

      let selected = entries;
      if (!options.all) {
        if (files.length === 0) {
          throw new CliError(
            'E_USAGE',
            '请指定要检查的文件，或用 --all 检查全部草稿和已修改文章。',
            EXIT.USAGE,
          );
        }
        const { matched, missing } = matchByFiles(entries, files, sourceDir);
        if (missing.length > 0) {
          throw new CliError(
            'E_FILE_NOT_FOUND',
            `找不到文件：${missing.join(', ')}`,
            EXIT.USAGE,
          );
        }
        selected = matched;
      } else {
        selected = entries.filter((e) => e.effectiveStatus === 'draft' || e.isModified);
      }

      const { errors, warnings } = checkPublish(sourceDir, deploy, selected);

      emit({
        ok: errors.length === 0,
        command: 'check',
        source: sourceDir,
        deploy,
        counts: countEntries(entries),
        articles: selected.map((e) => entryJson(e, siteUrl)),
        errors,
        warnings,
      });

      if (errors.length === 0) {
        text(`检查通过：${selected.length} 篇可以发布。`);
      } else {
        text(`检查未通过：${errors.length} 个阻塞问题，${warnings.length} 个警告。`);
      }
      printIssues(warnings, '警告');
      printIssues(errors, '问题');

      if (errors.length > 0) {
        // 已经输出过结果，这里只需要设定退出码
        process.exit(EXIT.PREFLIGHT);
      }
    });
  });
