import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import { spawn } from 'child_process';
import { AssetPlan, collectRefs, convertOne, ImageRef, videoHtml } from './images';
import { findMarkdownFiles, vaultUrl } from './assetflow';
import { Issue, issue } from './errors';
import { step } from './ui';

export interface ArchiveOptions {
  vaultRoot: string;
  /** 只处理这些目录/文件（相对 vault） */
  only?: string[];
  dryRun?: boolean;
  /** 最多处理多少个 URL（试跑用） */
  limit?: number;
  concurrency?: number;
  maxBytes?: number;
}

export interface ArchiveReport {
  urls: number;
  unique: number;
  downloaded: number;
  failed: { url: string; error: string }[];
  converted: AssetPlan[];
  rewritten: string[];
  bytesIn: number;
  bytesOut: number;
  issues: Issue[];
}

interface Use {
  mdPath: string;
  ref: ImageRef;
}

interface ManifestEntry {
  url: string;
  file: string;
  poster?: string;
  kind: 'image' | 'video';
  bytesIn: number;
  bytesOut: number;
}

const MANIFEST = '_manifest.json';

function isHttp(target: string): boolean {
  return /^https?:\/\//i.test(target);
}

function sha1(s: string): string {
  return crypto.createHash('sha1').update(s).digest('hex');
}

const EXT_BY_TYPE: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/svg+xml': '.svg',
  'image/bmp': '.bmp',
  'image/tiff': '.tif',
  'image/avif': '.avif',
};

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

interface DownloadResult {
  tmp: string;
  ext: string;
  bytes: number;
}

function sniffExt(buf: Buffer): string | null {
  if (buf.length >= 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return '.png';
  if (buf.length >= 3 && buf.slice(0, 3).toString() === 'GIF') return '.gif';
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8) return '.jpg';
  if (buf.length >= 2 && buf.slice(0, 2).toString() === 'BM') return '.bmp';
  if (buf.length >= 12 && buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return '.webp';
  const head = buf.slice(0, 128).toString('utf-8').trim().toLowerCase();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return '.svg';
  return null;
}

function extFromType(type: string): string | undefined {
  return EXT_BY_TYPE[type];
}

interface Raw {
  buf: Buffer;
  type: string;
}

async function fetchOnce(url: string, maxBytes: number): Promise<Raw> {
  const fetchFn: any = (globalThis as any).fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);
  try {
    const res = await fetchFn(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'user-agent': 'blog-archive/1.0 (+https://yamsfeer.github.io)' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const type = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0) throw new Error('空响应');
    if (buf.length > maxBytes) throw new Error(`超过大小上限 ${(maxBytes / 1048576).toFixed(0)}MB`);
    return { buf, type };
  } finally {
    clearTimeout(timer);
  }
}

function curlOnce(url: string, destFile: string): Promise<Raw> {
  return new Promise((resolve, reject) => {
    const ps = spawn('curl', [
      '-sSL', '--max-time', '60', '--retry', '1',
      '-A', 'blog-archive/1.0 (+https://yamsfeer.github.io)',
      '-o', destFile, '-w', '%{content_type}', url,
    ]);
    let type = '';
    let err = '';
    ps.stdout.on('data', (d) => (type += d.toString()));
    ps.stderr.on('data', (d) => (err += d.toString()));
    ps.on('close', (code) => {
      if (code !== 0) return reject(new Error(err.trim() || `curl 退出码 ${code}`));
      try {
        const buf = fs.readFileSync(destFile);
        if (buf.length === 0) return reject(new Error('空响应'));
        resolve({ buf, type: type.split(';')[0].trim().toLowerCase() });
      } catch (e: any) {
        reject(e);
      }
    });
  });
}

async function download(url: string, destDir: string, maxBytes: number): Promise<DownloadResult> {
  let lastErr: any = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const tmpFile = path.join(destDir, `${sha1(url).slice(0, 16)}.bin`);
    try {
      const raw =
        attempt === 0
          ? await fetchOnce(url, maxBytes)
          : await curlOnce(url, tmpFile);
      if (raw.buf.length > maxBytes) {
        throw new Error(`超过大小上限 ${(maxBytes / 1048576).toFixed(0)}MB`);
      }
      const ext = sniffExt(raw.buf) || extFromType(raw.type);
      if (!ext) throw new Error(`无法识别格式（${raw.type || '无 content-type'}）`);
      const tmp = path.join(destDir, `${sha1(url).slice(0, 16)}${ext}`);
      fs.writeFileSync(tmp, raw.buf);
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      return { tmp, ext, bytes: raw.buf.length };
    } catch (e: any) {
      lastErr = e;
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {}
      if (attempt < 2) await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
    }
  }
  throw lastErr ?? new Error('下载失败');
}

export async function archiveExternal(opts: ArchiveOptions): Promise<ArchiveReport> {
  const vaultRoot = opts.vaultRoot;
  const concurrency = opts.concurrency ?? 6;
  const maxBytes = opts.maxBytes ?? 20 * 1024 * 1024;
  const importedDir = path.join(vaultRoot, 'images', 'imported');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-archive-'));

  const files = findMarkdownFiles(vaultRoot).filter((f) => {
    if (!opts.only || opts.only.length === 0) return true;
    const rel = path.relative(vaultRoot, f);
    return opts.only.some((o) => rel === o || rel.startsWith(o.replace(/\/+$/, '') + '/'));
  });

  const uses = new Map<string, Use[]>();
  const mdContent = new Map<string, string>();
  for (const md of files) {
    const content = fs.readFileSync(md, 'utf-8');
    mdContent.set(md, content);
    for (const ref of collectRefs(content, { includeRemote: true })) {
      if (ref.kind !== 'md' || !isHttp(ref.target)) continue;
      const list = uses.get(ref.target) ?? [];
      list.push({ mdPath: md, ref });
      uses.set(ref.target, list);
    }
  }

  let urls = [...uses.keys()];
  const totalRefs = [...uses.values()].reduce((n, l) => n + l.length, 0);
  if (opts.limit) urls = urls.slice(0, opts.limit);

  const report: ArchiveReport = {
    urls: totalRefs,
    unique: urls.length,
    downloaded: 0,
    failed: [],
    converted: [],
    rewritten: [],
    bytesIn: 0,
    bytesOut: 0,
    issues: [],
  };

  if (opts.dryRun) return report;

  fs.mkdirSync(importedDir, { recursive: true });
  const manifestPath = path.join(importedDir, MANIFEST);
  let manifest: Record<string, ManifestEntry> = {};
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')).entries ?? {};
  } catch {
    manifest = {};
  }

  const plans = new Map<string, ManifestEntry>();

  await mapLimit(urls, concurrency, async (url, i) => {
    const stem = `img-${sha1(url).slice(0, 12)}`;
    const existing = manifest[url];
    if (existing && fs.existsSync(path.join(importedDir, existing.file))) {
      plans.set(url, existing);
      return;
    }

    try {
      const dl = await download(url, tmpDir, maxBytes);
      const plan = await convertOne(dl.tmp, importedDir, stem, { width: 1600, quality: 85 });
      fs.unlinkSync(dl.tmp);

      const entry: ManifestEntry = {
        url,
        file: plan.plan.name,
        poster: plan.plan.posterName,
        kind: plan.plan.kind,
        bytesIn: dl.bytes,
        bytesOut: plan.plan.bytesOut,
      };
      plans.set(url, entry);
      manifest[url] = entry;
      report.downloaded += 1;
      report.bytesIn += entry.bytesIn;
      report.bytesOut += entry.bytesOut;
      report.converted.push(plan.plan);
    } catch (err: any) {
      report.failed.push({ url, error: String(err?.message || err) });
    }

    if ((i + 1) % 25 === 0) step(`归档进度 ${i + 1}/${urls.length}`);
  });

  // 改写笔记
  const byMd = new Map<string, { start: number; end: number; text: string }[]>();
  for (const url of urls) {
    const entry = plans.get(url);
    if (!entry) continue;
    const usesForUrl = uses.get(url) ?? [];
    for (const u of usesForUrl) {
      const target = path.join(importedDir, entry.file);
      const rel = vaultUrl(u.mdPath, target);
      const posterRel = entry.poster ? vaultUrl(u.mdPath, path.join(importedDir, entry.poster)) : '';
      const text =
        entry.kind === 'video'
          ? videoHtml(rel, posterRel, u.ref.width)
          : `![${u.ref.alt || ''}](${rel})`;
      const list = byMd.get(u.mdPath) ?? [];
      list.push({ start: u.ref.start, end: u.ref.end, text });
      byMd.set(u.mdPath, list);
    }
  }

  for (const [md, reps] of byMd) {
    const original = mdContent.get(md) ?? fs.readFileSync(md, 'utf-8');
    let out = original;
    for (const r of reps.sort((a, b) => b.start - a.start)) {
      out = out.slice(0, r.start) + r.text + out.slice(r.end);
    }
    if (out !== original) {
      fs.writeFileSync(md, out);
      report.rewritten.push(md);
    }
  }

  fs.writeFileSync(
    manifestPath,
    JSON.stringify(
      { version: 1, updatedAt: new Date().toISOString(), entries: manifest },
      null,
      2,
    ) + '\n',
  );

  for (const f of report.failed) {
    report.issues.push(issue('E_ARCHIVE_FAILED', `${f.url}：${f.error}`));
  }

  fs.rmSync(tmpDir, { recursive: true, force: true });
  return report;
}
