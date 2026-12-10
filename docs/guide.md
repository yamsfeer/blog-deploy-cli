# blog 使用说明

`blog` 是一个发布工具：把 Obsidian vault 里的 Markdown 文章发到 GitHub Pages 部署仓库，由 GitHub Actions 构建、Pages 托管。它是为 AI 调用设计的：没有交互，输出可选 JSON，失败有稳定错误码。

## 它是什么

三个仓库，各管一件事：

```
vault（笔记源，私有）              部署仓库（公开，Pages 源）
  技术杂谈/x.md  ──blog publish──▶  posts/x.md
                                        │ git push
                                        ▼
                          GitHub Actions（build.js）──▶ GitHub Pages

blog-deploy-cli = 本工具 + 站点模板，不参与上线
```

- **vault**：所有笔记。只有 frontmatter 里 `status` 合适的文章才会进入发布候选。
- **部署仓库**：真正上线的文章（`posts/`）和构建脚本。文件名就是 URL。
- **本 CLI**：扫描、预检、改 frontmatter、复制、提交、推送。不生成 HTML。

## 参数（paths）

**没有配置文件。** 路径每次由命令行显式给出，因此可以在任何目录执行，换机器也不用配置。

```
--source <vault>       必填（docs 除外）        笔记仓库根目录
--deploy <部署仓库>     发布类命令必填          部署仓库的本地 clone
--site-url <url>       可选                    站点根地址，用于输出文章 URL
```

- `list`、`check`、`publish`、`unpublish` 需要 `--source` + `--deploy`。
- `draft`、`idea` 只需要 `--source`。
- `status` 需要 `--source`，`--deploy` 可选（不给就只显示 vault 信息）。
- 缺 `--source` 报 `E_CONFIG_NO_SOURCE`，缺 `--deploy` 报 `E_CONFIG_NO_DEPLOY`，退出码 1。

文件参数支持三种写法：相对当前目录、相对 vault 根、绝对路径。

```bash
blog status --source ~/blog/repos/blog-obsidian-vault \
            --deploy ~/blog/repos/blog-repo \
            --site-url https://yamsfeer.github.io
```

## 状态（states）

状态只写在 **vault 里那个 md 的 frontmatter `status` 字段**，这是唯一事实源。部署仓库里有没有同名文件，只表示「线上有没有」。

| 状态 | 写什么 | 含义 | 线上 |
|---|---|---|---|
| 无 status | 不写 | 普通笔记，只写不发 | 无 |
| `idea` | `status: idea` | 想法，明确不发布 | 无 |
| `draft` | `status: draft` | 进了发布候选 | 无（除非发布过） |
| `published` | `status: published` + `published_at` | 已发布 | 有 |

**`draft` 不是「写到一半」**，只是「候选」标签。CLI 不检查文章写完没有。约定：

- 写一半 → 不加 status，`--all` 永远不会带上它；
- 认为可以发了 → `blog draft` 标成候选；
- 真要上线 → `blog publish`。

## 命令（commands）

以下 `$P` 代表公共参数：`--source <vault> --deploy <repo> [--site-url <url>]`。

| 命令 | 写 vault | 写部署仓库 | 说明 |
|---|---|---|---|
| `blog status $P` | — | — | HEAD、dirty、领先远端提交数、各状态数量 |
| `blog list $P [--json]` | — | — | 默认：草稿 + 已修改 |
| `blog list $P --published` | — | — | 线上有什么 |
| `blog check $P <文件...> [--all]` | — | — | 只读预检；不通过退出 2 |
| `blog publish $P <文件...> [--all]` | 改 frontmatter | commit + push | 默认连带提交并推送 vault |
| `blog unpublish $P <文件...>` | 改回 draft | 删除 + commit + push | 见「软下架」 |
| `blog draft --source <vault> <文件...>` | 标 draft（可补 title/date） | — | |
| `blog idea --source <vault> <文件...>` | 标 idea | — | |
| `blog images --source <vault> [--all\|<文件>]` | 转换图片、改写引用 | — | PNG/JPEG→WebP，GIF→MP4 |
| `blog archive --source <vault> [--only 目录]` | 下载外链图、转换、改写 | — | 归档到 images/imported/ |
| `blog docs [主题]` | — | — | 打印本说明 |

发布相关选项：

| 选项 | 作用 |
|---|---|
| `--dry-run` | 只预检并输出计划，不改任何文件 |
| `--json` | stdout 只输出一个 JSON 对象 |
| `--no-vault-commit` | 不自动提交/推送 vault |
| `--wait` | 发布后等 Actions 完成并验证文章 URL |

## 图片（images）

Vault 里的图片统一格式，发布时只复制。

| 原格式 | 处理 |
|---|---|
| PNG / JPEG / BMP / TIFF | → WebP（宽 ≤1600，质量 85），原文件删除 |
| GIF | → MP4（H.264，无音频，faststart）+ WebP 封面，原 GIF 删除；正文改写成 `<video controls muted playsinline preload="metadata">`，**不自动播放** |
| SVG | 原样保留 |
| WebP / MP4 | 原样复制 |

`blog images` 在 vault 内原地转换，并改写**所有**引用到这些图片的笔记（包括 Obsidian 双链 `![[...]]`，会转成标准 Markdown 或 `<img>`）。

```bash
blog images --source <vault> --all                 # 全库
blog images --source <vault> "技术杂谈/x.md"        # 只处理这篇文章引用的
blog images --source <vault> --all --dry-run       # 只看计划
blog images --source <vault> --all --orphans       # 连未被引用的图片文件一起转
```

发布时还有兜底：`blog publish` 发现文章里仍是 PNG/JPEG/GIF，会在**复制件**里转换（vault 原件不动）。所以即使忘了跑 `blog images`，线上也不会出现大图或 GIF。

图片会复制到部署仓库的 `posts/assets/<slug>/`，正文路径改写为 `assets/<slug>/<name>`；`build.js` 把它们复制到 `_site/assets/`。下架时连同图片目录一起删除。

### 只换图片也会自动重发

每次发布都会在部署仓库的 `posts/.blog-manifest.json` 记录这篇文章发布时的：

- **正文哈希**（不含 frontmatter）
- **frontmatter 哈希**（标题/日期/标签等；排除发布流程维护的 `status` / `published_at` / `updated_at`）
- **每张源图片的字节哈希**

`status` / `list` / `publish` 会把当前 vault 和这份基线比较。所以只替换了图片、或者只改了标题，也会判定为「已修改」，**不需要额外参数**。升级前发布过的文章没有基线，第一次重发后自动补上。

### 外链图归档

```bash
blog archive --source <vault> --dry-run --json        # 只统计
blog archive --source <vault> --only 前端 --json      # 只处理某个目录
blog archive --source <vault> --limit 20 --json       # 试跑 20 张
```

- 下载到 `images/imported/img-<hash>.<ext>`，GIF 转 MP4 + 封面，PNG/JPEG 转 WebP，SVG 原样。
- 按 URL 去重；记录在 `images/imported/_manifest.json`，重跑不会重复下载。
- 下载失败（404、域名消失、防盗链）保持原链接，写入报告的 `failed`，不中断。
- 默认 6 并发、60 秒超时、最多重试 3 次（第 2 次起用 curl 兜底）。
- 建议按目录分批跑并逐批提交，方便回滚。

## 跨笔记链接（note links）

站点是拍平的，`[[其他笔记]]` 和 `[文字](其他笔记.md)` 原样上线会变成纯文字或死链。发布时会改写（**vault 原文不动**）：

| 目标 | 处理 |
|---|---|
| 已发布（或本批次一起发布） | `[文字](<slug>.html)` |
| 未发布（note / idea / draft） | 纯文字，保留链接文字 |
| 找不到 | 阻塞发布（`E_NOTE_LINK_BROKEN`），先修链接或先发目标笔记 |
| `[[#本页小节]]` | 纯文字（站点标题没有稳定锚点） |

`blog check` 会把每一处改写列成 `W_NOTE_LINK` / `W_NOTE_LINK_PLAIN` 警告。外链、图片（`![[...]]`）、页内 `#anchor` 和代码块里的 `[[...]]` 不算跨笔记链接。

## 发布流程（publish flow）

```
读参数 → 扫描 vault → 选文章（文件参数或 --all）
  → 预检：文件存在 / 状态可发布 / 有 title / 有 date（警告）
          / 图片能解析 / 跨笔记链接能处理 / 批次不重名
          / 不与已发布文章重名 / 部署仓库干净
  → 有问题：输出 issues，退出 2，不写任何文件
  → 备份原文件 → 改 frontmatter（published_at 首次写、重发保留；updated_at 每次更新）
  → 复制到 posts/、转换图片、改写图片和跨笔记链接
  → 写发布基线 posts/.blog-manifest.json → 同步站点模板 → commit + push
  → 失败则回滚 frontmatter
  → 提交并推送 vault（只 add 本次文件）
  → --wait：等 Actions、curl 文章 URL
```

## 软下架与重发（unpublish）

`blog unpublish` 做两件事：

1. 从部署仓库删掉 `posts/<文件>.md` → 线上 404；
2. vault 里改回 `status: draft`、删掉 `published_at`、更新 `updated_at`。

**笔记本身不删**。随时 `blog publish` 可以重新上线（会重新写发布时间）。删掉笔记才是「硬下架」。

## AI 标准动作（workflow）

设 `V=~/blog/repos/blog-obsidian-vault`、`D=~/blog/repos/blog-repo`。

1. 写文章：直接写进 vault，不加 status。
2. 用户说可以发 → `blog draft --source $V <文件>`，再 `blog publish --source $V --deploy $D <文件> --json --wait`。
3. 改已发布文章 → 改完直接重发（`list` 会显示 `modified`；只换了图片也会显示）。
4. 下线 → `blog unpublish --source $V --deploy $D <文件> --json`。
5. 不确定先看 → `blog status --source $V --deploy $D --json`；只想预演 → `--dry-run`。

## 验证（verify）

- `--wait` 会轮询 `gh run`，再 `curl` 文章 URL。
- 手动：`gh run list -R <owner>/<repo> -L 3`，或看 Actions 页面。
- 文章 URL = `<siteUrl>/<URL 编码后的 slug>.html`；没给 `--site-url` 时 JSON 里的 `url` 为 null。
- 列表页是部署仓库模板生成的 `articles.html`，首页显示最近 5 篇。

## 输出与失败（output / exit codes）

- `--json` 时 **stdout 只有一个 JSON 对象**；进度、警告、错误都在 stderr。
- 退出码：

| 码 | 含义 |
|---|---|
| 0 | 成功（包括无改动、noop） |
| 1 | 用法 / 缺少路径参数 / 找不到文件 |
| 2 | 预检未通过，没有写入任何文件 |
| 3 | 已产生本地提交，但推送失败（提交保留） |
| 4 | 部署或线上验证失败 |

- 错误码（按 `error.code` / `issues[].code` 分支）：`E_CONFIG_NO_SOURCE`、`E_CONFIG_SOURCE_MISSING`、`E_CONFIG_NO_DEPLOY`、`E_USAGE`、`E_FILE_NOT_FOUND`、`E_NOT_PUBLISHABLE`、`E_NOT_PUBLISHED`、`E_NO_TITLE`、`E_IMAGE_NOT_FOUND`、`E_IMAGE_CONVERT`、`E_NOTE_LINK_BROKEN`、`E_NAME_COLLISION`、`E_BATCH_DUPLICATE`、`E_DEPLOY_MISSING`、`E_DEPLOY_NOT_GIT`、`E_DEPLOY_DIRTY`、`E_GIT`、`E_GIT_PUSH`、`E_CI_FAILED`。
- 警告码：`W_NO_DATE`、`W_IMAGE_LARGE`、`W_ARTICLE_LARGE`、`W_NOTE_LINK`、`W_NOTE_LINK_PLAIN`、`W_NOT_IN_DEPLOY`。

## 已知限制（limits）

- **图片会进公开仓库**：发布后图片在 git 历史里永久存在，删不掉。带敏感信息的截图不要发布。
- **`posts/` 是扁平的，文件名就是 URL**（中文、空格会被编码）。两篇文章同名会覆盖，所以重名是阻塞问题。改名等于换 URL，没有重定向。
- **站点模板以本 CLI 的 `template/` 为准**：每次发布覆盖部署仓库的 `build.js`、`template/`、`template/css/`、`.github/workflows/deploy.yml`；`site.json`、`about.md`、`template/about.html` 不覆盖。
- 构建按 frontmatter 的 `date` 倒序；缺 `date` 会排到最后（`check` 警告）。

## 排错（troubleshooting）

| 现象 | 原因 / 处理 |
|---|---|
| `E_CONFIG_NO_SOURCE` | 没给 `--source`。加上 vault 路径。 |
| `E_CONFIG_SOURCE_MISSING` | `--source` 指向的目录不存在。 |
| `E_CONFIG_NO_DEPLOY` | 没给 `--deploy`。发布类命令必须给部署仓库路径。 |
| `E_DEPLOY_DIRTY` | 部署仓库有未提交改动，先 `cd <部署仓库> && git status` 处理；CLI 不会替你丢弃改动。 |
| `E_NAME_COLLISION` | 新文章与线上已有文件同名。改名后再发。 |
| `E_IMAGE_NOT_FOUND` | 文章引用的图片找不到。补图或改路径；`--dry-run` 可先看。 |
| `E_IMAGE_CONVERT` | 图片转换失败（sharp/ffmpeg）。看 stderr 的具体错误。 |
| `E_ARCHIVE_FAILED` | 外链图下载失败；保持原链接，见于 `archive` 的 `failed` 列表。 |
| `E_GIT_PUSH` | 推送失败；本地提交保留。检查网络/凭据后手动 `git push`，或按退出码 3 判断。 |
| `E_CI_FAILED` | Actions 构建失败；`gh run view <id> --log-failed` 看日志。 |
| 发布后 URL 404 | 先确认 Actions 跑完；再确认 `--site-url` 和文件名（URL 用文件名编码）。 |
