/** 由 slug 和站点根地址拼出文章线上 URL */
export function articleUrl(siteUrl: string | null, slug: string): string | null {
  if (!siteUrl) return null;
  const base = siteUrl.replace(/\/+$/, '');
  return `${base}/${encodeURIComponent(slug)}.html`;
}

/** 去掉围栏代码块和行内代码，避免把示例代码里的图片语法当成真实引用 */
export function stripCode(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, '')
    .replace(/```[\s\S]*$/g, '')
    .replace(/`[^`\n]*`/g, '');
}

/** 把 markdown 里的本地图片引用抽出来（排除 http(s) 和 data:） */
export function localImageRefs(markdown: string): string[] {
  const refs: string[] = [];
  const re = /!\[[^\]]*\]\(([^)]+)\)/g;
  const body = stripCode(markdown);
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    const target = m[1].trim().split(/\s+/)[0];
    if (!target || target.startsWith('http://') || target.startsWith('https://')) continue;
    if (target.startsWith('data:')) continue;
    refs.push(target);
  }
  return refs;
}

/** 抽出 Obsidian 双链图片 ![[x.png]] */
export function wikiImageRefs(markdown: string): string[] {
  const refs: string[] = [];
  const re = /!\[\[([^\]]+)\]\]/g;
  const body = stripCode(markdown);
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) refs.push(m[1].trim());
  return refs;
}

/** 章节标题，用于列表页摘要等场景的简单清洗 */
export function firstHeading(markdown: string): string | null {
  const m = stripCode(markdown).match(/^#{1,2}\s+(.+)$/m);
  return m ? m[1].trim() : null;
}
