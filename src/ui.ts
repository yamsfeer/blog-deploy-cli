import chalk from 'chalk';

/**
 * 输出策略（面向 AI 调用）：
 * - stdout 只放「结果」：--json 时是一个 JSON 对象，否则是人类可读摘要
 * - stderr 放进度、警告、错误
 * - --json 时不输出任何人类格式的内容，保证 stdout 可被 JSON.parse
 */
let jsonMode = false;

export function setJsonMode(on: boolean): void {
  jsonMode = on;
}

export function isJsonMode(): boolean {
  return jsonMode;
}

/** 结果对象：--json 时打印到 stdout */
export function emit(payload: unknown): void {
  if (jsonMode) {
    process.stdout.write(JSON.stringify(payload, null, 2) + '\n');
  }
}

/** 进度信息，始终写 stderr */
export function step(message: string): void {
  if (!jsonMode) process.stderr.write(chalk.dim(`· ${message}`) + '\n');
}

/** 成功信息，始终写 stderr */
export function ok(message: string): void {
  if (!jsonMode) process.stderr.write(chalk.green(`✓ ${message}`) + '\n');
}

/** 警告，始终写 stderr */
export function warn(message: string): void {
  process.stderr.write(chalk.yellow(`! ${message}`) + '\n');
}

/** 错误，始终写 stderr */
export function fail(message: string): void {
  process.stderr.write(chalk.red(`✗ ${message}`) + '\n');
}

/** 人类可读正文（只在非 JSON 模式输出） */
export function text(message = ''): void {
  if (!jsonMode) process.stdout.write(message + '\n');
}
