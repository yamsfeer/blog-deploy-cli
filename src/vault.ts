import { GitResult } from './types';
import { CliError, EXIT } from './errors';
import { runGit, isClean } from './deploy';
import { step } from './ui';

/**
 * 提交并推送 vault 中的指定文件。
 * 只 add 传进来的相对路径，不会把 vault 里其它未提交改动卷进来。
 */
export function commitVault(
  vaultDir: string,
  relativePaths: string[],
  message: string,
): GitResult {
  if (relativePaths.length === 0) {
    return { commit: null, pushed: false, skipped: true };
  }

  runGit(vaultDir, ['add', '--', ...relativePaths]);
  const staged = runGit(vaultDir, ['diff', '--cached', '--name-only']);
  if (!staged) {
    return { commit: null, pushed: false, skipped: true };
  }

  runGit(vaultDir, ['commit', '-m', message]);
  const commit = runGit(vaultDir, ['rev-parse', '--short', 'HEAD']);

  step(`提交 vault: ${commit}`);

  try {
    runGit(vaultDir, ['push']);
  } catch (err: any) {
    throw new CliError(
      'E_GIT_PUSH',
      `vault 已提交 ${commit}，但推送失败（本地提交保留）：${err.message}`,
      EXIT.GIT,
    );
  }

  return { commit, pushed: true, skipped: false };
}

/** vault 里是否有未提交改动（用于提示） */
export function vaultDirty(vaultDir: string): boolean {
  return !isClean(vaultDir);
}
