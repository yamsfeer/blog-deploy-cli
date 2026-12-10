import { Command } from 'commander';
import { resolveConfig, requireDeployPath } from '../config';
import { scanSourceDir } from '../scanner';
import { markModifiedEntries } from '../diff';
import { countEntries, entryJson } from '../format';
import { emit, setJsonMode, text } from '../ui';
import { run } from '../run';
import { ArticleEntry } from '../types';

export type ListMode = 'compact' | 'all' | 'draft' | 'published' | 'modified' | 'idea';

function filterEntries(entries: ArticleEntry[], mode: ListMode): ArticleEntry[] {
  switch (mode) {
    case 'compact':
      return entries.filter((e) => e.effectiveStatus === 'draft' || e.isModified);
    case 'draft':
      return entries.filter((e) => e.effectiveStatus === 'draft');
    case 'published':
      return entries.filter((e) => e.effectiveStatus === 'published' && !e.isModified);
    case 'modified':
      return entries.filter((e) => e.isModified);
    case 'idea':
      return entries.filter((e) => e.effectiveStatus === 'idea');
    default:
      return entries;
  }
}

export const listCommand = new Command('list')
  .summary('列出文章状态（支持 --json）')
  .description(
    '扫描 vault，按发布状态列出文章。\n' +
      '  默认只显示「草稿」和「已修改」（可以发布的候选）。\n' +
      '  --json 输出机器可读结果，stdout 只含一个 JSON 对象。',
  )
  .option('-a, --all', '显示所有文章')
  .option('--draft', '只看草稿')
  .option('--published', '只看已发布的文章')
  .option('--modified', '只看已发布但内容有修改的文章')
  .option('--idea', '只看想法')
  .option('-j, --json', '输出 JSON')
  .action(async (options, command: Command) => {
    await run('list', () => {
      const globals = command.parent?.opts() || {};
      setJsonMode(Boolean(options.json || globals.json));

      const { sourceDir, deployPath, siteUrl } = resolveConfig(globals);
      requireDeployPath(deployPath);
      const entries = scanSourceDir(sourceDir);
      markModifiedEntries(entries, sourceDir, deployPath);

      let mode: ListMode = 'compact';
      if (options.all) mode = 'all';
      else if (options.draft) mode = 'draft';
      else if (options.published) mode = 'published';
      else if (options.modified) mode = 'modified';
      else if (options.idea) mode = 'idea';

      const filtered = filterEntries(entries, mode).sort((a, b) =>
        a.relativePath.localeCompare(b.relativePath),
      );

      emit({
        ok: true,
        command: 'list',
        source: sourceDir,
        deploy: deployPath,
        counts: countEntries(entries),
        articles: filtered.map((e) => entryJson(e, siteUrl)),
      });

      if (filtered.length === 0) {
        text('没有匹配的文章。');
      } else {
        text();
        for (const e of filtered) {
          const status = e.isModified ? '已修改' : e.effectiveStatus;
          const title = (e.frontmatter.title || e.slug).slice(0, 40);
          text(`[${status}] ${title}  ${e.relativePath}`);
        }
        text();
      }

      const c = countEntries(entries);
      text(
        `已发布 ${c.published} | 已修改 ${c.modified} | 草稿 ${c.draft} | 想法 ${c.idea} | 未分类 ${c.note}`,
      );
    });
  });
