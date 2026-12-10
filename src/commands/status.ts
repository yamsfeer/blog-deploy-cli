import { Command } from 'commander';
import * as fs from 'fs';
import { resolveConfig } from '../config';
import { scanSourceDir } from '../scanner';
import { markModifiedEntries } from '../diff';
import { countEntries, entryJson } from '../format';
import { head, isClean, aheadCount } from '../deploy';
import { emit, setJsonMode, text } from '../ui';
import { run } from '../run';

interface RepoState {
  path: string;
  head: string | null;
  dirty: boolean | null;
  ahead: number | null;
}

function repoState(dir: string | null): RepoState | null {
  if (!dir || !fs.existsSync(dir) || !fs.existsSync(`${dir}/.git`)) return null;
  try {
    return {
      path: dir,
      head: head(dir),
      dirty: !isClean(dir),
      ahead: aheadCount(dir),
    };
  } catch {
    return null;
  }
}

export const statusCommand = new Command('status')
  .summary('查看仓库与发布状态（AI 用于判断当前局面）')
  .description(
    '汇总：vault 和部署仓库的 HEAD / 是否有未提交改动 / 是否有未推送提交，\n' +
      '  以及各状态文章数量、线上已发布文章列表和 URL。',
  )
  .option('-j, --json', '输出 JSON')
  .action(async (options, command: Command) => {
    await run('status', () => {
      const globals = command.parent?.opts() || {};
      setJsonMode(Boolean(options.json || globals.json));

      const { sourceDir, deployPath, siteUrl } = resolveConfig(globals);
      const entries = scanSourceDir(sourceDir);
      markModifiedEntries(entries, sourceDir, deployPath);

      const published = entries
        .filter((e) => e.effectiveStatus === 'published')
        .map((e) => ({
          ...entryJson(e, siteUrl),
          deployed: deployPath
            ? fs.existsSync(`${deployPath}/posts/${e.fileName}`)
            : null,
        }));

      const payload = {
        ok: true,
        command: 'status',
        siteUrl,
        vault: repoState(sourceDir),
        deploy: repoState(deployPath),
        counts: countEntries(entries),
        published,
      };

      emit(payload);

      const c = countEntries(entries);
      text(`vault：${payload.vault?.head ?? '?'}${payload.vault?.dirty ? '（有未提交改动）' : ''}`);
      text(
        `部署仓库：${payload.deploy?.head ?? '未配置'}${payload.deploy?.dirty ? '（有未提交改动）' : ''}`,
      );
      text(
        `已发布 ${c.published} | 已修改 ${c.modified} | 草稿 ${c.draft} | 想法 ${c.idea} | 未分类 ${c.note}`,
      );
      if (c.modified > 0) {
        text();
        text('需要重新发布：');
        for (const e of entries.filter((x) => x.isModified)) {
          text(`  ${e.relativePath}`);
        }
      }
    });
  });
