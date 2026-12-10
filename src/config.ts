import * as fs from 'fs';
import * as path from 'path';
import { BlogConfig, ResolvedConfig } from './types';
import { CliError, EXIT } from './errors';

const CONFIG_FILE = '.blogrc';

/** 全局配置：让 `blog` 在任意目录都能找到 vault / 部署仓库 */
export interface GlobalConfig {
  sourceDir?: string;
  deployPath?: string;
  siteUrl?: string;
}

export function globalConfigDir(): string {
  const base = process.env.XDG_CONFIG_HOME || path.join(process.env.HOME || '', '.config');
  return path.join(base, 'blog');
}

export function globalConfigPath(): string {
  return path.join(globalConfigDir(), 'config.json');
}

export function loadGlobalConfig(): GlobalConfig | null {
  try {
    return JSON.parse(fs.readFileSync(globalConfigPath(), 'utf-8')) as GlobalConfig;
  } catch {
    return null;
  }
}

export function saveGlobalConfig(config: GlobalConfig): void {
  fs.mkdirSync(globalConfigDir(), { recursive: true });
  fs.writeFileSync(globalConfigPath(), JSON.stringify(config, null, 2) + '\n');
}

/**
 * 从 start 目录开始向上查找 .blogrc，返回包含它的目录。
 * 这样在 vault 的子目录里执行命令，也能找到 vault 根。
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
 * 解析配置，优先级：
 *   1. 命令行 --source / --deploy
 *   2. 从当前目录向上找到的 .blogrc
 *   3. 全局配置 ~/.config/blog/config.json
 * 找不到 vault 时明确报错，不把当前目录当 vault。
 */
export function resolveConfig(cliOpts: {
  source?: string;
  deploy?: string;
}): ResolvedConfig {
  const cwd = process.cwd();
  const localDir = findConfigDir(cwd);
  const local = localDir ? loadConfig(localDir) : null;
  const global = loadGlobalConfig();

  const sourceDir = cliOpts.source
    ? path.resolve(cliOpts.source)
    : localDir || global?.sourceDir || null;

  if (!sourceDir) {
    throw new CliError(
      'E_CONFIG_NO_SOURCE',
      '找不到 vault。用 --source <vault 路径> 指定，或在 vault 里执行 blog init --deploy <部署仓库> 写全局配置。',
      EXIT.USAGE,
    );
  }

  if (!fs.existsSync(sourceDir) || !fs.statSync(sourceDir).isDirectory()) {
    throw new CliError(
      'E_CONFIG_SOURCE_MISSING',
      `vault 路径不存在或不是目录: ${sourceDir}`,
      EXIT.USAGE,
    );
  }

  let deployPath: string | null = null;
  if (cliOpts.deploy) {
    deployPath = path.resolve(cliOpts.deploy);
  } else if (local?.deployPath) {
    deployPath = path.resolve(sourceDir, local.deployPath);
  } else if (global?.deployPath) {
    deployPath = path.resolve(global.deployPath);
  }

  return {
    sourceDir,
    deployPath,
    siteUrl: local?.siteUrl ?? global?.siteUrl ?? null,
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
