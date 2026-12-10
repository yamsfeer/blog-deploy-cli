import { CliError } from './errors';
import { emit, fail, isJsonMode } from './ui';

/**
 * 统一的命令包装：
 * - CliError → 结构化 JSON（--json）+ stderr 人类摘要 + 约定退出码
 * - 未知异常 → E_UNKNOWN，退出码 1
 */
export async function run(command: string, fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn();
  } catch (err: any) {
    if (err instanceof CliError) {
      if (isJsonMode()) {
        emit({
          ok: false,
          command,
          error: { code: err.code, message: err.message },
          issues: err.issues,
        });
      }
      fail(err.message);
      for (const i of err.issues) {
        fail(`  [${i.code}]${i.path ? ` ${i.path}` : ''}: ${i.message}`);
      }
      process.exit(err.exitCode);
    }

    const message = err?.message ? String(err.message) : String(err);
    if (isJsonMode()) {
      emit({ ok: false, command, error: { code: 'E_UNKNOWN', message } });
    }
    fail(message);
    process.exit(1);
  }
}
