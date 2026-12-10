import { ArticleEntry } from './types';
import { articleUrl } from './util';

export interface EntryJson {
  path: string;
  slug: string;
  title: string;
  date: string | null;
  status: string;
  modified: boolean;
  url: string | null;
}

function dateString(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) {
    // gray-matter 会把 YAML 的 date 解析成 Date（UTC 零点），用 UTC 取值避免时区串日
    const y = value.getUTCFullYear();
    const m = String(value.getUTCMonth() + 1).padStart(2, '0');
    const d = String(value.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(value);
}

export function entryJson(entry: ArticleEntry, siteUrl: string | null): EntryJson {
  return {
    path: entry.relativePath,
    slug: entry.slug,
    title: entry.frontmatter.title || entry.slug,
    date: dateString(entry.frontmatter.date),
    status: entry.isModified ? 'modified' : entry.effectiveStatus,
    modified: entry.isModified,
    url: articleUrl(siteUrl, entry.slug),
  };
}

export interface Counts {
  published: number;
  modified: number;
  draft: number;
  idea: number;
  note: number;
}

export function countEntries(entries: ArticleEntry[]): Counts {
  const counts: Counts = { published: 0, modified: 0, draft: 0, idea: 0, note: 0 };
  for (const e of entries) {
    if (e.isModified) counts.modified++;
    else counts[e.effectiveStatus]++;
  }
  return counts;
}
