import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import matter from 'gray-matter';
import { ArticleStatus, Frontmatter } from './types';

/**
 * 解析文件中的 frontmatter
 */
export function parseFrontmatter(content: string): { data: Frontmatter; body: string } {
  const result = matter(content);
  return {
    data: result.data as Frontmatter,
    body: result.content,
  };
}

/**
 * 读取文件并解析 frontmatter
 */
export function readArticle(
  filePath: string,
): { fullContent: string; fm: Frontmatter; body: string } {
  const fullContent = fs.readFileSync(filePath, 'utf-8');
  const { data, body } = parseFrontmatter(fullContent);
  return { fullContent, fm: data, body };
}

/**
 * 计算文件正文的 SHA256（排除 frontmatter），用于判断内容是否变化
 */
export function computeBodyHash(filePath: string): string {
  const { body } = readArticle(filePath);
  return crypto.createHash('sha256').update(body).digest('hex');
}

/** 本地时区的 ISO 时间（带 +08:00 这样的偏移），保留可读性 */
function isoWithOffset(d: Date): string {
  const p = (n: number) => String(Math.abs(n)).padStart(2, '0');
  const offset = -d.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  return (
    `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` +
    `T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}` +
    `${sign}${p(Math.floor(Math.abs(offset) / 60))}:${p(Math.abs(offset) % 60)}`
  );
}

/**
 * 将 frontmatter 值序列化为安全的 YAML 字符串
 * 处理 gray-matter 解析出的 Date 对象等特殊情况
 */
function serializeValue(value: any): string {
  if (value instanceof Date) {
    const y = value.getUTCFullYear();
    const m = String(value.getUTCMonth() + 1).padStart(2, '0');
    const d = String(value.getUTCDate()).padStart(2, '0');
    // 只有日期（YAML 的 date 会被解析成 UTC 零点）→ 输出 YYYY-MM-DD；
    // 带时间的（如 published_at）→ 输出完整 ISO，避免丢掉时间
    const midnight =
      value.getUTCHours() === 0 &&
      value.getUTCMinutes() === 0 &&
      value.getUTCSeconds() === 0 &&
      value.getUTCMilliseconds() === 0;
    return midnight ? `${y}-${m}-${d}` : isoWithOffset(value);
  }
  if (typeof value === 'object') {
    return JSON.stringify(value);
  }
  return String(value);
}

/**
 * 序列化 frontmatter 为 YAML-like 字符串
 */
function serializeFrontmatter(fm: Frontmatter): string {
  const lines: string[] = ['---'];

  const orderedKeys = ['title', 'date', 'status', 'published_at', 'updated_at'];
  const remainingKeys = Object.keys(fm).filter((k) => !orderedKeys.includes(k));

  for (const key of orderedKeys) {
    if (fm[key] !== undefined && fm[key] !== null) {
      lines.push(`${key}: ${serializeValue(fm[key])}`);
    }
  }

  for (const key of remainingKeys) {
    if (fm[key] !== undefined && fm[key] !== null) {
      lines.push(`${key}: ${serializeValue(fm[key])}`);
    }
  }

  lines.push('---');
  return lines.join('\n') + '\n';
}

/**
 * 将 frontmatter 和正文写回文件
 */
export function writeFrontmatter(filePath: string, fm: Frontmatter, body: string): void {
  const yamlBlock = serializeFrontmatter(fm);
  const trimmedBody = body.replace(/^\n+/, '').replace(/\n+$/, '');
  fs.writeFileSync(filePath, yamlBlock + '\n' + trimmedBody + '\n');
}

/**
 * 部分更新文件的 frontmatter
 * - 文件无 frontmatter 时自动创建
 * - 传入 undefined 表示删除该字段
 */
export function updateFrontmatter(filePath: string, update: Partial<Frontmatter>): void {
  let fm: Frontmatter = {};
  let body = '';

  if (fs.existsSync(filePath)) {
    const content = fs.readFileSync(filePath, 'utf-8');
    if (content.trim().startsWith('---')) {
      const parsed = parseFrontmatter(content);
      fm = parsed.data;
      body = parsed.body;
    } else {
      body = content;
    }
  }

  for (const key of Object.keys(update)) {
    const value = (update as any)[key];
    if (value === undefined) {
      delete fm[key];
    } else {
      (fm as any)[key] = value;
    }
  }

  writeFrontmatter(filePath, fm, body);
}

/**
 * 从 frontmatter 推导有效状态
 */
export function resolveEffectiveStatus(fm: Frontmatter): ArticleStatus {
  if (fm.status === 'idea') return 'idea';
  if (fm.status === 'draft') return 'draft';
  if (fm.status === 'published') return 'published';
  return 'note';
}

/** 文件是否存在 */
export function fileExists(...p: string[]): boolean {
  return fs.existsSync(path.join(...p));
}
