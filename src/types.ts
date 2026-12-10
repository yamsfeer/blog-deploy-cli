export type ArticleStatus = 'note' | 'idea' | 'draft' | 'published';

export interface Frontmatter {
  title?: string;
  date?: string;
  status?: 'draft' | 'published' | 'idea';
  published_at?: string;
  updated_at?: string;
  [key: string]: any;
}

export interface ArticleEntry {
  /** 相对于源目录的路径，如 "tech/docker.md" */
  relativePath: string;
  /** 文件名，如 "docker.md" */
  fileName: string;
  /** slug，如 "docker"（同时是线上 URL 的文件名） */
  slug: string;
  /** 解析出的 frontmatter 数据 */
  frontmatter: Frontmatter;
  /** 从 frontmatter.status 推导出的有效状态 */
  effectiveStatus: ArticleStatus;
  /** 是否已发布但内容有修改 */
  isModified: boolean;
}

export interface BlogConfig {
  /** 部署仓库的本地路径 */
  deployPath: string;
  /** 站点根地址，如 https://example.github.io，用于输出文章 URL */
  siteUrl?: string;
}

export interface ResolvedConfig {
  /** 源目录（vault 根），始终有值 */
  sourceDir: string;
  /** 部署仓库路径，可能为 null */
  deployPath: string | null;
  /** 站点根地址，可能为 null */
  siteUrl: string | null;
}

/** Git 操作结果 */
export interface GitResult {
  /** 本次生成的提交短 SHA；没有产生提交时为 null */
  commit: string | null;
  /** 是否已推送到远端 */
  pushed: boolean;
  /** 是否因为没有改动而跳过 */
  skipped: boolean;
}
