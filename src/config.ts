import * as fs from 'fs';
import * as path from 'path';
import { BlogConfig, ResolvedConfig } from './types';
import { CliError, EXIT } from './errors';

const CONFIG_FILE = '.blogrc';

/**
 * 从 start 目录开始向上查找 .blogrc，返回包含它的目录。
 * 这样即使 AI 在 vault 的子目录里执行命令，也能找到配置。
 */
export function findConfigDir(start: string): string | null {
  let dir = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(dir, CONFIG_FILE))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function loadConfig(dir: string): BlogConfig | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, CONFIG_FILE), 'utf-8')) as BlogConfig;
  } catch {
    return null;
  }
}

export function saveConfig(config: BlogConfig, dir: string): void {
  fs.writeFileSync(
    path.join(dir, CONFIG_FILE),
    JSON.stringify(config, null, 2) + '\n',
  );
}

/**
 * 解析配置：命令行参数优先，其次 .blogrc，最后默认值。
 * 返回的路径一律是绝对路径。
 */
export function resolveConfig(cliOpts: {
  source?: string;
  deploy?: string;
}): ResolvedConfig {
  const configDir = findConfigDir(process.cwd());
  const sourceDir = cliOpts.source
    ? path.resolve(cliOpts.source)
    : configDir || process.cwd();

  const config = configDir ? loadConfig(configDir) : null;

  let deployPath: string | null = null;
  if (cliOpts.deploy) {
    deployPath = path.resolve(cliOpts.deploy);
  } else if (config?.deployPath) {
    deployPath = path.resolve(sourceDir, config.deployPath);
  }

  return {
    sourceDir,
    deployPath,
    siteUrl: config?.siteUrl ?? null,
  };
}

/** 需要部署仓库的命令必须先拿到 deployPath，否则按用法错误退出 */
export function requireDeployPath(deployPath: string | null): string {
  if (!deployPath) {
    throw new CliError(
      'E_CONFIG_NO_DEPLOY',
      '未指定部署仓库路径。用 --deploy <path> 指定，或在 vault 根目录执行 blog init --deploy <path>。',
      EXIT.USAGE,
    );
  }
  return deployPath;
}
