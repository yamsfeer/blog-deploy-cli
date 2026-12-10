import * as fs from 'fs';
import * as path from 'path';
import { ResolvedConfig } from './types';
import { CliError, EXIT } from './errors';

/**
 * 解析路径。不读取任何配置文件：
 *   --source / --deploy / --site-url 全部由调用方每次显式给出。
 */
export function resolveConfig(cliOpts: {
  source?: string;
  deploy?: string;
  siteUrl?: string;
}): ResolvedConfig {
  if (!cliOpts.source) {
    throw new CliError(
      'E_CONFIG_NO_SOURCE',
      '必须用 --source <vault 路径> 指定笔记仓库。',
      EXIT.USAGE,
    );
  }

  const sourceDir = path.resolve(cliOpts.source);
  if (!fs.existsSync(sourceDir) || !fs.statSync(sourceDir).isDirectory()) {
    throw new CliError(
      'E_CONFIG_SOURCE_MISSING',
      `vault 路径不存在或不是目录: ${sourceDir}`,
      EXIT.USAGE,
    );
  }

  const deployPath = cliOpts.deploy ? path.resolve(cliOpts.deploy) : null;

  return {
    sourceDir,
    deployPath,
    siteUrl: cliOpts.siteUrl ? String(cliOpts.siteUrl).replace(/\/+$/, '') : null,
  };
}

/** 需要部署仓库的命令必须先拿到 deployPath，否则按用法错误退出 */
export function requireDeployPath(deployPath: string | null): string {
  if (!deployPath) {
    throw new CliError(
      'E_CONFIG_NO_DEPLOY',
      '必须用 --deploy <部署仓库路径> 指定部署仓库。',
      EXIT.USAGE,
    );
  }
  return deployPath;
}
