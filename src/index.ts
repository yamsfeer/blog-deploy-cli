#!/usr/bin/env node

import { Command } from 'commander';
import { listCommand } from './commands/list';
import { checkCommand } from './commands/check';
import { publishCommand } from './commands/publish';
import { unpublishCommand } from './commands/unpublish';
import { draftCommand } from './commands/draft';
import { ideaCommand } from './commands/idea';
import { statusCommand } from './commands/status';
import { docsCommand } from './commands/docs';
import { imagesCommand } from './commands/images';
import { archiveCommand } from './commands/archive';

const VERSION = '0.6.1';

const program = new Command();

program
  .name('blog')
  .description(
    'Markdown 博客发布 CLI（面向 AI 调用）。\n\n' +
      '  在 Obsidian vault 里挑选文章，发布到 GitHub Pages 部署仓库。\n' +
      '  所有命令都是非交互的：给出文件参数或 --all 即可，没有选择器。\n' +
      '  加 --json 得到机器可读结果；stdout 只含结果，进度和错误走 stderr。',
  )
  .version(VERSION, '-v, --version')
  .option('--source <dir>', 'vault 根目录（必填，除 docs 外的命令）')
  .option('--deploy <dir>', '部署仓库本地路径（发布类命令必填）')
  .option('--site-url <url>', '站点根地址，用于输出文章 URL（可选）')
  .option('-j, --json', '全局 JSON 输出')
  .addHelpText(
    'after',
    '\n常用：\n' +
      '  blog list --source <vault> --deploy <repo> --json   看有哪些可发布\n' +
      '  blog check <文件> --source <vault> --deploy <repo>   发布前预检（只读）\n' +
      '  blog publish <文件> --source <vault> --deploy <repo>  发布（默认连带提交 vault）\n' +
      '  blog publish <文件> ... --dry-run     只预演\n' +
      '  blog publish <文件> ... --wait        发布并等 Actions、验证线上 URL\n' +
      '  blog unpublish <文件> ...            下架\n' +
      '  blog status --source <vault> --json  当前局面总览\n' +
      '  blog docs                            完整使用说明（状态/命令/流程/排错）\n' +
      '  blog docs 状态                       只看某一节\n',
  );

program.addCommand(listCommand);
program.addCommand(checkCommand);
program.addCommand(publishCommand);
program.addCommand(unpublishCommand);
program.addCommand(draftCommand);
program.addCommand(ideaCommand);
program.addCommand(statusCommand);
program.addCommand(docsCommand);
program.addCommand(imagesCommand);
program.addCommand(archiveCommand);

program.action(() => {
  // 没有子命令时不进入任何交互，直接给出帮助并以非 0 退出，避免 AI 卡住
  process.stderr.write(program.helpInformation());
  process.exit(1);
});

program.parseAsync();
