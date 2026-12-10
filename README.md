# blog-deploy-cli

面向 AI 调用的 Markdown 博客发布 CLI，命令名 `blog`。

把 Obsidian vault 里选中的笔记发布到一个独立的 GitHub Pages 部署仓库；之后由 GitHub Actions 构建、Pages 托管。工具本身不生成 HTML，只负责「挑选、改写 frontmatter、搬运、推送」。

## 三个仓库的关系

```
vault（笔记源，私有）        部署仓库（公开，GitHub Pages 源）
  tech/x.md  ──blog publish──▶  posts/x.md
                                   │ git push
                                   ▼
                     GitHub Actions（跑 build.js）──▶ GitHub Pages

blog-deploy-cli（本仓库）= 提供 `blog` 命令和站点模板，不参与上线
```

## 安装

```bash
git clone https://github.com/yamsfeer/blog-deploy-cli.git
cd blog-deploy-cli
npm ci && npm run build
ln -s "$PWD/bin/index.js" /usr/local/bin/blog   # 或者用包装脚本
```

依赖 Node.js >= 18。

## 参数

**不使用任何配置文件。** 路径每次由命令行给出，所以在任何目录、任何机器上都能直接跑。

| 参数 | 必填 | 作用 |
|---|---|---|
| `--source <vault>` | 是（`docs` 除外） | 笔记仓库根目录 |
| `--deploy <部署仓库>` | `list` / `check` / `publish` / `unpublish` 必填 | 部署仓库本地 clone |
| `--site-url <url>` | 否 | 站点根地址，用于输出文章 URL |

缺 `--source` → `E_CONFIG_NO_SOURCE`；缺 `--deploy` → `E_CONFIG_NO_DEPLOY`；都以退出码 1 结束。

```bash
blog status --source ~/blog/repos/blog-obsidian-vault \
            --deploy ~/blog/repos/blog-repo \
            --site-url https://yamsfeer.github.io
```

文件参数支持相对当前目录、相对 vault 根、绝对路径三种写法。

## 命令

| 命令 | 作用 | 写操作 |
|---|---|---|
| `blog list [--json]` | 列出文章状态（默认：草稿 + 已修改） | 否 |
| `blog check <files...> [--all] [--json]` | 发布前预检 | 否 |
| `blog publish <files...> [--all]` | 发布 | 是 |
| `blog unpublish <files...>` | 下架 | 是 |
| `blog draft <files...>` | 标记为草稿（可补 title/date） | 是 |
| `blog idea <files...>` | 标记为想法（排除出候选） | 是 |
| `blog status [--json]` | 仓库与发布状态总览 | 否 |
| `blog images --source <vault> [--all\|<文件>]` | 统一图片格式（PNG/JPEG→WebP，GIF→MP4） | 是 |
| `blog archive --source <vault> [--only 目录]` | 把外链图片下载回 vault 并改写引用 | 是 |
| `blog docs [主题]` | 打印内置说明（状态/命令/流程/排错） | 否 |

发布相关选项：

| 选项 | 说明 |
|---|---|
| `--dry-run` | 只预检并输出计划，不修改任何文件 |
| `--json` | stdout 只输出一个 JSON 对象 |
| `--no-vault-commit` | 不自动提交/推送 vault（默认会，且只提交本次发布的文件） |
| `--wait` | 发布后等 GitHub Actions 完成，并验证文章 URL 返回 200 |

**没有交互式选择器**。必须给文件参数或 `--all`；不带参数直接报用法错误并以 1 退出。

## 输出契约（给调用方）

- **stdout**：结果。`--json` 时是一个 JSON 对象；否则是人类可读摘要。
- **stderr**：进度、警告、错误。任何模式下都不会污染 stdout。
- **退出码**：

| 码 | 含义 |
|---|---|
| 0 | 成功（包括「无改动，无需发布」） |
| 1 | 用法错误 / 配置缺失 / 找不到文件 |
| 2 | 预检未通过，**没有写入任何文件** |
| 3 | 已产生本地提交，但推送失败（提交保留） |
| 4 | 部署或线上验证失败 |

- **错误码**（在 JSON 的 `error.code` 或 `issues[].code`，按 code 分支，不要匹配文案）：

`E_USAGE` `E_CONFIG_NO_SOURCE` `E_CONFIG_SOURCE_MISSING` `E_CONFIG_NO_DEPLOY`
`E_FILE_NOT_FOUND` `E_NOT_PUBLISHABLE` `E_NOT_PUBLISHED` `E_NO_TITLE`
`E_IMAGE_NOT_FOUND` `E_IMAGE_CONVERT` `E_NOTE_LINK_BROKEN`
`E_NAME_COLLISION` `E_BATCH_DUPLICATE` `E_DEPLOY_MISSING` `E_DEPLOY_NOT_GIT`
`E_DEPLOY_DIRTY` `E_GIT` `E_GIT_PUSH` `E_CI_FAILED`

警告码（不阻塞，出现在 `warnings[].code`）：`W_NO_DATE` `W_IMAGE_LARGE`
`W_ARTICLE_LARGE` `W_NOTE_LINK` `W_NOTE_LINK_PLAIN` `W_NOT_IN_DEPLOY`

### `publish --json` 示例

```json
{
  "ok": true,
  "command": "publish",
  "dryRun": false,
  "articles": [
    {
      "path": "技术杂谈/x.md",
      "slug": "x",
      "title": "标题",
      "date": "2026-12-11",
      "status": "published",
      "modified": false,
      "url": "https://yamsfeer.github.io/x.html"
    }
  ],
  "skipped": [],
  "deploy": { "path": "/…/blog-repo", "commit": "abc1234", "pushed": true },
  "vault":  { "path": "/…/blog-obsidian-vault", "commit": "def5678", "pushed": true, "skipped": false }
}
```

文章已是最新时返回 `{ "ok": true, "noop": true, "articles": [], "skipped": [...] }`。
预检失败返回 `{ "ok": false, "error": { "code": "E_PREFLIGHT", … }, "issues": [...] }`。

## AI 典型流程

**发布一篇新文章**

```bash
V=~/blog/repos/blog-obsidian-vault
D=~/blog/repos/blog-repo

blog draft   --source $V "技术杂谈/x.md"                 # 补 title/date，标记为 draft
blog check   --source $V --deploy $D "技术杂谈/x.md"      # 预检（publish 内部也会做）
blog publish --source $V --deploy $D "技术杂谈/x.md" --json --wait
```

**修改已发布文章后重发**

```bash
V=~/blog/repos/blog-obsidian-vault
D=~/blog/repos/blog-repo

blog list    --source $V --deploy $D --json          # 看到 status = "modified"
blog publish --source $V --deploy $D "技术杂谈/x.md" --json --wait
```

**下架**

```bash
blog unpublish --source $V --deploy $D "技术杂谈/x.md" --json
```

**先看会发生什么**

```bash
blog publish --source $V --deploy $D "技术杂谈/x.md" --dry-run --json
```

**接手前看局面**

```bash
blog status --source $V --deploy $D --json
```

## 行为保证

1. **预检先于写入**：所有检查（文件、状态、标题、图片、跨笔记链接、重名、部署仓库干净）在改任何文件之前完成。不过就以退出码 2 结束，本地和远端都不变。
2. **部署失败会回滚 frontmatter**：不会留下「本地已标记已发布、线上没发」的半截状态。
3. **vault 只提交本次涉及的文件**：`git add -- <本次文件>`，不会把 vault 里其它未提交改动卷进提交。
4. **重发保留首次发布时间**：`published_at` 只在第一次发布时写入，之后保持不变；`updated_at` 每次更新。
5. **内容变更自动检测**：部署仓库的 `posts/.blog-manifest.json` 记录每篇已发布文章的正文、frontmatter（标题/日期/标签）和源图片哈希；只换图片、只改标题也会判定为「已修改」，不需要 `--force`。
6. **跨笔记链接不会静默坏掉**：`[[其他笔记]]` 和 `[文字](其他笔记.md)` 会按目标是否已发布改写成 `.html` 或纯文本；找不到目标会阻塞发布。
7. **无交互**：任何命令都不读 stdin，适合 agent 直接调用。

## 图片

- vault 里统一：`blog images` 把 PNG/JPEG 转 WebP（宽 ≤1600、q85），GIF 转 MP4 + WebP 封面，SVG 不动；原文件删除，引用自动改写。
- 发布时兜底：`publish` 遇到残留的 PNG/GIF，在复制件里转换，vault 不动。
- 图片复制到 `posts/assets/<slug>/`，正文改写为 `assets/<slug>/<name>`；`build.js` 复制到 `_site/assets/`。
- GIF 一律输出 `<video controls muted playsinline preload="metadata">`，**不自动播放**；下架时连同图片删除。
- 发布基线：`posts/.blog-manifest.json` 记录正文、frontmatter 和源图片字节哈希，因此「只换图」「只改标题」都会触发重发。

## 跨笔记链接

站点是拍平的，Obsidian 的双链和 `.md` 链接原样上线会坏。发布时会在**复制件**里改写（vault 原文不动）：

| 目标 | 处理 |
|---|---|
| 已发布（或本批次一起发布） | `[文字](<slug>.html)` |
| 未发布（note / idea / draft） | 纯文字，保留链接文字 |
| 找不到 | 阻塞发布（`E_NOTE_LINK_BROKEN`） |
| `[[#本页小节]]` | 纯文字 |

`blog check` 会把每一处改写列成 `W_NOTE_LINK` / `W_NOTE_LINK_PLAIN` 警告；代码块、图片、外链和页内 `#anchor` 不算跨笔记链接。

## 已知限制

- **图片进公开仓库后永久存在**：git 历史删不掉，带敏感信息的截图不要发布。
- **`posts/` 是扁平的，文件名就是 URL**（中文、空格都会出现在 URL 里）。两篇文章同名会互相覆盖，所以 `check` 把重名当阻塞问题。改名等于换 URL，没有重定向。
- **站点模板以本仓库为准**。每次发布会用 `template/` 覆盖部署仓库的 `build.js`、`template/`、CI workflow；`site.json`、`about.md`、`template/about.html` 不会被覆盖。
- 构建结果按 frontmatter 的 `date` 倒序排列；缺 `date` 的文章会排到最后（`check` 给警告）。

## 开发

```bash
npm run build     # tsc → bin/
npm test          # build + node:test（config/diff/images/links/发布集成）
npm run dev       # tsx src/index.ts
```

源码结构见 [how-it-works.md](how-it-works.md)。
