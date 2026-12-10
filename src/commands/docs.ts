import { Command } from 'commander';
import * as fs from 'fs';
import * as path from 'path';
import { CliError, EXIT } from '../errors';
import { run } from '../run';

function guidePath(): string {
  const candidates = [
    path.resolve(__dirname, '..', 'docs', 'guide.md'), // 编译后：bin/commands → bin/../docs
    path.resolve(__dirname, '..', '..', 'docs', 'guide.md'), // tsx 开发：src/commands → src/../../docs
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new CliError('E_DOCS_MISSING', '找不到内置说明文件 docs/guide.md', EXIT.USAGE);
}

/** 按 `## ` 标题切分，返回 [{heading, body}] */
function sections(markdown: string): { heading: string; body: string }[] {
  const lines = markdown.split('\n');
  const result: { heading: string; body: string }[] = [];
  let current: { heading: string; body: string[] } | null = null;

  for (const line of lines) {
    const m = line.match(/^##\s+(.+)$/);
    if (m) {
      if (current) result.push({ heading: current.heading, body: current.body.join('\n') });
      current = { heading: m[1].trim(), body: [] };
    } else if (current) {
      current.body.push(line);
    }
  }
  if (current) result.push({ heading: current.heading, body: current.body.join('\n') });
  return result;
}

export const docsCommand = new Command('docs')
  .summary('查看内置使用说明（状态、命令、流程、排错）')
  .description(
    '打印 CLI 自带的使用说明，不依赖任何外部文档。\n' +
      '  不带参数打印全文；带参数只看匹配的那一节。\n' +
      '  例：blog docs 状态 / blog docs 配置 / blog docs 排错',
  )
  .argument('[topic]', '只看标题包含该词的一节')
  .action(async (topic: string | undefined) => {
    await run('docs', () => {
      const content = fs.readFileSync(guidePath(), 'utf-8');

      if (!topic) {
        process.stdout.write(content.endsWith('\n') ? content : content + '\n');
        return;
      }

      const all = sections(content);
      const key = topic.toLowerCase();
      const hit = all.find((s) => s.heading.toLowerCase().includes(key));

      if (!hit) {
        process.stderr.write(
          `没有匹配「${topic}」的章节。可用章节：\n` +
            all.map((s) => `  - ${s.heading}`).join('\n') +
            '\n',
        );
        process.exit(EXIT.USAGE);
      }

      process.stdout.write(`## ${hit.heading}\n${hit.body}`.trimEnd() + '\n');
    });
  });
