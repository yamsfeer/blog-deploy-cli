import { Command } from 'commander';
import * as fs from 'fs';
import * as path from 'path';
import dayjs from 'dayjs';
import { resolveConfig } from '../config';
import { scanSourceDir } from '../scanner';
import { matchByFiles } from '../select';
import { updateFrontmatter, readArticle } from '../frontmatter';
import { entryJson } from '../format';
import { CliError, EXIT } from '../errors';
import { emit, setJsonMode, text } from '../ui';
import { run } from '../run';

export const draftCommand = new Command('draft')
  .summary('把文章标记为草稿（纳入发布候选）')
  .description(
    '把指定文章的状态改为 draft。缺 title 时用文件名补，缺 date 时用文件修改时间补。\n' +
      '  必须显式给出文件。',
  )
  .argument('[files...]', '相对 vault 的 markdown 路径')
  .option('-j, --json', '输出 JSON')
  .action(async (files: string[], options, command: Command) => {
    await run('draft', () => {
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
        const filePath = path.join(sourceDir, entry.relativePath);
        const { fm } = readArticle(filePath);
        const updates: Record<string, any> = { status: 'draft' };

        if (!fm.title) updates.title = path.basename(entry.fileName, '.md');
        if (!fm.date) updates.date = dayjs(fs.statSync(filePath).mtime).format('YYYY-MM-DD');

        updateFrontmatter(filePath, updates);
        entry.effectiveStatus = 'draft';
        entry.frontmatter = { ...fm, status: 'draft' };
      }

      emit({
        ok: true,
        command: 'draft',
        articles: matched.map((e) => entryJson(e, siteUrl)),
      });
      for (const e of matched) text(`已标记为草稿：${e.relativePath}`);
    });
  });
