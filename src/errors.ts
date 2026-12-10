/** 退出码约定：AI 调用方可以据此分支处理 */
export const EXIT = {
  OK: 0,
  /** 用法错误、配置缺失 */
  USAGE: 1,
  /** 预检失败，没有写入任何东西 */
  PREFLIGHT: 2,
  /** 已经产生本地改动（提交），但推送失败 */
  GIT: 3,
  /** 部署或线上验证失败 */
  DEPLOY: 4,
} as const;

export interface Issue {
  /** 稳定的错误码，AI 应按 code 分支，不要匹配 message */
  code: string;
  /** 相关文件，相对 vault 的路径 */
  path?: string;
  message: string;
}

export class CliError extends Error {
  constructor(
    public code: string,
    message: string,
    public exitCode: number = EXIT.USAGE,
    public issues: Issue[] = [],
  ) {
    super(message);
    this.name = 'CliError';
  }
}

export function issue(code: string, message: string, path?: string): Issue {
  return path ? { code, path, message } : { code, message };
}
