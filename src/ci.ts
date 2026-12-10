import { spawnSync } from 'child_process';
import { CliError, EXIT } from './errors';
import { step, warn } from './ui';
import { runGit } from './deploy';

function sleep(ms: number): void {
  spawnSync('sleep', [String(ms / 1000)]);
}

function ghAvailable(): boolean {
  return spawnSync('gh', ['--version'], { encoding: 'utf-8' }).status === 0;
}

function findRun(deployPath: string, commit: string): { id: number; status: string; conclusion: string } | null {
  const res = spawnSync(
    'gh',
    [
      'run',
      'list',
      '--commit',
      commit,
      '--limit',
      '1',
      '--json',
      'databaseId,status,conclusion',
    ],
    { cwd: deployPath, encoding: 'utf-8' },
  );
  if (res.status !== 0) return null;
  try {
    const runs = JSON.parse(res.stdout || '[]');
    return runs[0] ?? null;
  } catch {
    return null;
  }
}

function httpStatus(url: string): number {
  const res = spawnSync('curl', ['-sS', '-m', '20', '-o', '/dev/null', '-w', '%{http_code}', url], {
    encoding: 'utf-8',
  });
  return Number((res.stdout || '0').trim()) || 0;
}

export interface WaitResult {
  runId: number | null;
  httpStatus: number | null;
  timedOut: boolean;
}

/**
 * 等待本次推送触发的 GitHub Actions 跑完，再确认文章 URL 可访问。
 * 没有 gh 或找不到对应 run 时跳过，不阻塞发布。
 */
export function waitForDeploy(
  deployPath: string,
  commit: string,
  url: string | null,
  timeoutMs = 300_000,
): WaitResult {
  let runId: number | null = null;
  let http: number | null = null;

  if (!ghAvailable()) {
    warn('没有 gh 命令，跳过等待 Actions');
    return { runId: null, httpStatus: null, timedOut: false };
  }

  const repoCheck = spawnSync('gh', ['repo', 'view', '--json', 'name'], {
    cwd: deployPath,
    encoding: 'utf-8',
  });
  if (repoCheck.status !== 0) {
    warn('部署仓库没有可用的 GitHub remote（gh repo view 失败），跳过等待 Actions');
    return { runId: null, httpStatus: null, timedOut: false };
  }

  // gh run list --commit 需要完整 SHA，短 SHA 匹配不到
  const fullCommit = runGit(deployPath, ['rev-parse', 'HEAD']);

  step('等待 GitHub Actions 构建');
  const deadline = Date.now() + timeoutMs;
  let timedOut = false;
  let done = false;

  while (!done) {
    if (Date.now() > deadline) {
      timedOut = true;
      break;
    }
    const run = findRun(deployPath, fullCommit);
    if (run) {
      runId = run.id;
      if (run.status === 'completed') {
        if (run.conclusion !== 'success') {
          throw new CliError(
            'E_CI_FAILED',
            `GitHub Actions 构建失败（run ${run.id}，${run.conclusion}）：gh run view ${run.id} --log-failed`,
            EXIT.DEPLOY,
          );
        }
        done = true;
        break;
      }
    }
    sleep(5000);
  }

  if (timedOut) return { runId, httpStatus: null, timedOut: true };

  if (url) {
    step('验证线上页面');
    for (let i = 0; i < 6; i++) {
      http = httpStatus(url);
      if (http === 200) break;
      sleep(5000);
    }
  }

  return { runId, httpStatus: http, timedOut: false };
}
