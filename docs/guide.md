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

## 配置与路径（config / paths）

**可以在任何目录执行 `blog`。** 路径按下面的优先级解析：

1. 命令行参数 `--source <vault>` / `--deploy <部署仓库>`（最高）
2. 从当前目录向上查找的 `.blogrc`（如果当前在 vault 里）
3. 全局配置 `~/.config/blog/config.json`（`XDG_CONFIG_HOME` 生效时用 `$XDG_CONFIG_HOME/blog/config.json`）

三者都找不到 vault 时，命令以 `E_CONFIG_NO_SOURCE` 退出（码 1），**不会**把当前目录当成 vault 去扫描。

`.blogrc` 和全局配置都是同一个结构：

```json
{
  "deployPath": "/home/yams/blog/repos/blog-repo",
  "siteUrl": "https://yamsfeer.github.io"
}
```

全局配置多一个 `sourceDir`：

```json
{
  "sourceDir": "/home/yams/blog/repos/blog-obsidian-vault",
  "deployPath": "/home/yams/blog/repos/blog-repo",
  "siteUrl": "https://yamsfeer.github.io"
}
```

`blog init --deploy <部署仓库> [--site-url <url>]` 会在当前目录写 `.blogrc`，同时把这两个路径写进全局配置（`--no-global` 可只写本地）。

文件参数支持三种写法：相对当前目录、相对 vault 根、绝对路径。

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

| 命令 | 写 vault | 写部署仓库 | 说明 |
|---|---|---|---|
| `blog status [--json]` | — | — | HEAD、dirty、领先远端提交数、各状态数量 |
| `blog list [--json]` | — | — | 默认：草稿 + 已修改 |
| `blog list --published [--json]` | — | — | 线上有什么 |
| `blog check <文件...> [--all] [--json]` | — | — | 只读预检；不通过退出 2 |
| `blog publish <文件...> [--all]` | 改 frontmatter | commit + push | 默认连带提交并推送 vault |
| `blog unpublish <文件...>` | 改回 draft | 删除 + commit + push | 见「软下架」 |
| `blog draft <文件...>` | 标 draft（可补 title/date） | — | |
| `blog idea <文件...>` | 标 idea | — | |
| `blog init --deploy <路径>` | 写配置 | — | |
| `blog docs [主题]` | — | — | 打印本说明；`blog docs 状态` 只看某节 |

发布相关选项：

| 选项 | 作用 |
|---|---|
| `--dry-run` | 只预检并输出计划，不改任何文件 |
| `--json` | stdout 只输出一个 JSON 对象 |
| `--no-vault-commit` | 不自动提交/推送 vault |
| `--wait` | 发布后等 Actions 完成并验证文章 URL |

## 发布流程（publish flow）

```
解析配置 → 扫描 vault → 选文章（文件参数或 --all）
  → 预检：文件存在 / 状态可发布 / 有 title / 有 date（警告）
          / 无本地图片 / 无 [[双链图片]] / 批次不重名
          / 不与已发布文章重名 / 部署仓库干净
  → 有问题：输出 issues，退出 2，不写任何文件
  → 备份原文件 → 改 frontmatter（published_at 首次写、重发保留；updated_at 每次更新）
  → 复制到 posts/ → 同步站点模板 → commit + push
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

1. 写文章：直接写进 vault，不加 status。
2. 用户说可以发 → `blog draft <文件>`，再 `blog publish <文件> --json --wait`。
3. 改已发布文章 → 改完直接 `blog publish <文件> --json --wait`（`list` 会显示 `modified`）。
4. 下线 → `blog unpublish <文件> --json`。
5. 不确定先看 → `blog status --json`；只想预演 → `--dry-run`。

## 验证（verify）

- `--wait` 会轮询 `gh run`，再 `curl` 文章 URL。
- 手动：`gh run list -R <owner>/<repo> -L 3`，或看 Actions 页面。
- 文章 URL = `<siteUrl>/<URL 编码后的 slug>.html`；`siteUrl` 在配置里。
- 列表页是部署仓库模板生成的 `articles.html`，首页显示最近 5 篇。

## 输出与失败（output / exit codes）

- `--json` 时 **stdout 只有一个 JSON 对象**；进度、警告、错误都在 stderr。
- 退出码：

| 码 | 含义 |
|---|---|
| 0 | 成功（包括无改动、noop） |
| 1 | 用法 / 配置 / 找不到文件 |
| 2 | 预检未通过，没有写入任何文件 |
| 3 | 已产生本地提交，但推送失败（提交保留） |
| 4 | 部署或线上验证失败 |

- 错误码（按 `error.code` / `issues[].code` 分支）：`E_CONFIG_NO_SOURCE`、`E_CONFIG_NO_DEPLOY`、`E_USAGE`、`E_FILE_NOT_FOUND`、`E_NOT_PUBLISHABLE`、`E_NOT_PUBLISHED`、`E_NO_TITLE`（警告）、`E_LOCAL_IMAGE`、`E_WIKILINK_IMAGE`、`E_NAME_COLLISION`、`E_BATCH_DUPLICATE`、`E_DEPLOY_MISSING`、`E_DEPLOY_NOT_GIT`、`E_DEPLOY_DIRTY`、`E_GIT`、`E_GIT_PUSH`、`E_CI_FAILED`。

## 已知限制（limits）

- **不支持图片**：文章里有本地图片 `![](x.png)` 或 `![[x.png]]` 时，`check`/`publish` 报 `E_LOCAL_IMAGE` / `E_WIKILINK_IMAGE` 并拒绝发布。
- **`posts/` 是扁平的，文件名就是 URL**（中文、空格会被编码）。两篇文章同名会覆盖，所以重名是阻塞问题。改名等于换 URL，没有重定向。
- **站点模板以本 CLI 的 `template/` 为准**：每次发布覆盖部署仓库的 `build.js`、`template/`、`template/css/`、`.github/workflows/deploy.yml`；`site.json`、`about.md`、`template/about.html` 不覆盖。
- 构建按 frontmatter 的 `date` 倒序；缺 `date` 会排到最后（`check` 警告）。

## 排错（troubleshooting）

| 现象 | 原因 / 处理 |
|---|---|
| `E_CONFIG_NO_SOURCE` | 当前目录不在 vault 里，也没全局配置。用 `--source`，或在 vault 里 `blog init`。 |
| `E_CONFIG_NO_DEPLOY` | 配置里没有 `deployPath`。`blog init --deploy <路径>` 或 `--deploy`。 |
| `E_DEPLOY_DIRTY` | 部署仓库有未提交改动，先 `cd <部署仓库> && git status` 处理；CLI 不会替你丢弃改动。 |
| `E_NAME_COLLISION` | 新文章与线上已有文件同名。改名后再发。 |
| `E_LOCAL_IMAGE` / `E_WIKILINK_IMAGE` | 文章带图，当前版本不支持。去掉图或等图片方案。 |
| `E_GIT_PUSH` | 推送失败；本地提交保留。检查网络/凭据后手动 `git push`，或用退出码 3 判断。 |
| `E_CI_FAILED` | Actions 构建失败；`gh run view <id> --log-failed` 看日志。 |
| 发布后 URL 404 | 先确认 Actions 跑完；再确认 `siteUrl` 和文件名（URL 用文件名编码）。 |
