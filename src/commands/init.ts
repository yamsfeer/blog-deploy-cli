import { Command } from 'commander';
import * as fs from 'fs';
import * as path from 'path';
import { saveConfig, saveGlobalConfig, globalConfigPath } from '../config';
import { CliError, EXIT } from '../errors';
import { emit, setJsonMode, text } from '../ui';
import { run } from '../run';

export const initCommand = new Command('init')
  .summary('把当前目录设为 vault，并关联部署仓库')
  .description(
    '在当前目录写入 .blogrc，记录部署仓库路径和站点地址。\n' +
      '  之后在这个目录（或其子目录）执行 blog list / publish 都会自动找到配置。',
  )
  .option('--site-url <url>', '站点根地址，如 https://user.github.io，用于输出文章 URL')
  .option('--no-global', '只写本地 .blogrc，不写全局配置')
  .option('-j, --json', '输出 JSON')
  .action(async (options, command: Command) => {
    await run('init', () => {
      const globals = command.parent?.opts() || {};
      setJsonMode(Boolean(options.json || globals.json));

      const deployArg = options.deploy || globals.deploy;
      if (!deployArg) {
        throw new CliError(
          'E_USAGE',
          '请用 --deploy <部署仓库路径> 指定部署仓库。',
          EXIT.USAGE,
        );
      }
      const deployPath = path.resolve(deployArg);

      if (!fs.existsSync(deployPath)) {
        throw new CliError(
          'E_DEPLOY_MISSING',
          `部署仓库路径不存在: ${deployPath}，请先 clone`,
          EXIT.USAGE,
        );
      }
      if (!fs.existsSync(path.join(deployPath, '.git'))) {
        throw new CliError('E_DEPLOY_NOT_GIT', `${deployPath} 不是 Git 仓库`, EXIT.USAGE);
      }

      const cwd = process.cwd();
      saveConfig(
        {
          deployPath,
          ...(options.siteUrl ? { siteUrl: String(options.siteUrl) } : {}),
        },
        cwd,
      );

      const siteUrl = options.siteUrl ? String(options.siteUrl) : undefined;

      if (options.global !== false) {
        saveGlobalConfig({ sourceDir: cwd, deployPath, ...(siteUrl ? { siteUrl } : {}) });
      }

      emit({
        ok: true,
        command: 'init',
        source: cwd,
        deploy: deployPath,
        siteUrl: siteUrl ?? null,
        globalConfig: options.global !== false ? globalConfigPath() : null,
      });
      text(`已写入 ${path.join(cwd, '.blogrc')}`);
      text(`部署仓库：${deployPath}`);
      if (siteUrl) text(`站点地址：${siteUrl}`);
      if (options.global !== false) {
        text(`全局配置：${globalConfigPath()}`);
        text('现在可以在任意目录执行 blog，会自动找到这个 vault 和部署仓库。');
      }
      text('提示：.blogrc 是本地配置，建议加入 .git/info/exclude，不要提交。');
    });
  });
