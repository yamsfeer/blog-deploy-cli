import { Command } from 'commander';
import * as path from 'path';
import { resolveConfig } from '../config';
import { scanSourceDir } from '../scanner';
import { matchByFiles } from '../select';
import { updateFrontmatter } from '../frontmatter';
import { entryJson } from '../format';
import { CliError, EXIT } from '../errors';
import { emit, setJsonMode, text } from '../ui';
import { run } from '../run';

export const ideaCommand = new Command('idea')
  .summary('把文章标记为想法（排除出发布候选）')
  .description('把指定文章状态改为 idea，从发布候选里排除。必须显式给出文件。')
  .argument('[files...]', '相对 vault 的 markdown 路径')
  .option('-j, --json', '输出 JSON')
  .action(async (files: string[], options, command: Command) => {
    await run('idea', () => {
      const globals = command.parent?.opts() || {};
      setJsonMode(Boolean(options.json || globals.json));

      if (files.length === 0) {
        throw new CliError('E_USAGE', '请指定文件。本工具没有交互式选择器。', EXIT.USAGE);
      }

      const { sourceDir, siteUrl } = resolveConfig(globals);
      const entries = scanSourceDir(sourceDir);
      const { matched, missing } = matchByFiles(entries, files, sourceDir);
      if (missing.length > 0) {
        throw new CliError('E_FILE_NOT_FOUND', `找不到文件：${missing.join(', ')}`, EXIT.USAGE);
      }

      for (const entry of matched) {
        updateFrontmatter(path.join(sourceDir, entry.relativePath), { status: 'idea' });
        entry.effectiveStatus = 'idea';
        entry.frontmatter = { ...entry.frontmatter, status: 'idea' };
      }

      emit({
        ok: true,
        command: 'idea',
        articles: matched.map((e) => entryJson(e, siteUrl)),
      });
      for (const e of matched) text(`已标记为想法：${e.relativePath}`);
    });
  });
