# How It Works

`@yams/blog-deploy-cli` 的职责只有一件：从 vault 里挑文章、改写它们的 frontmatter、复制到部署仓库、推送。构建和托管由部署仓库 + GitHub Actions + Pages 完成。

## 为什么是「面向 AI」的设计

最初的版本是给人用的：终端里用方向键 + 空格挑文章，带进度条和彩色表格。现在调用方主要是 agent，于是做了几个方向性调整：

| 问题 | 现在 |
|---|---|
| 交互式选择器会卡住 agent | 删除选择器，必须显式给文件或 `--all` |
| 只能人眼看输出 | `--json` 输出结构化结果，stdout 只放结果 |
| 失败只打印一行字 | 稳定错误码 + 约定退出码 |
| 出错时已改了一半文件 | 预检全部前置，失败不落盘 |
| 发布后 vault 永远是 dirty | 默认自动提交并推送 vault（只含本次文件），可用 `--no-vault-commit` 关闭 |
| 重发会重置首次发布时间 | `published_at` 只在首次写入 |
| 只能从 vault 根目录执行 | 路径每次显式传 `--source` / `--deploy`；文件参数先按当前目录、再按 vault 根解析 |
| 出错后状态不明 | deploy 失败回滚 frontmatter；push 失败保留提交并明确报告 |

## 模块

| 文件 | 职责 |
|---|---|
| `src/index.ts` | 命令注册、全局选项（`--source` / `--deploy` / `--json`） |
| `src/config.ts` | 解析 `--source` / `--deploy` / `--site-url`（不读配置文件） |
| `src/scanner.ts` | 递归扫描 `.md`，跳过隐藏目录和 `node_modules` |
| `src/frontmatter.ts` | 解析/序列化 frontmatter，正文哈希 |
| `src/diff.ts` | 对比发布基线判断正文/图片是否变过（无基线时退回旧逻辑） |
| `src/manifest.ts` | `posts/.blog-manifest.json`：正文哈希 + 源图片哈希 |
| `src/preflight.ts` | 发布/下架前的全部检查（只读） |
| `src/select.ts` | 把命令行文件参数匹配到扫描结果（cwd 优先，vault 根兜底） |
| `src/deploy.ts` | 部署仓库的 git 操作、模板同步、复制/删除文章 |
| `src/vault.ts` | 只提交并推送本次涉及的 vault 文件 |
| `src/ci.ts` | `--wait`：等 Actions 完成并验证线上 URL |
| `src/run.ts` | 统一错误处理：JSON + stderr + 退出码 |
| `src/ui.ts` | stdout/stderr 分离，`--json` 时静默人类输出 |
| `src/format.ts` | JSON 序列化（日期归一化、URL 拼接） |
| `src/errors.ts` | `CliError`、错误码、退出码常量 |
| `src/util.ts` | 图片引用提取、代码块剥离 |
| `src/commands/docs.ts` | `blog docs`：打印内置 `docs/guide.md` |
| `src/images.ts` | 引用解析、sharp/ffmpeg 转换、视频 HTML |
| `src/assetflow.ts` | vault 原地统一、发布时 staging、图片引用改写 |
| `src/links.ts` | 跨笔记链接识别与改写（`[[笔记]]` / `[文字](笔记.md)`） |
| `src/archive.ts` | 外链图下载（fetch + curl 兜底）、去重、manifest |

## `blog publish` 的完整流程

```
1. 解析配置（--source / --deploy）
2. 扫描 vault，标记「已发布但内容变了」
3. 选文章：文件参数，或 --all（draft + 已修改）
4. 预检 checkPublish()：
     文件存在 / 状态可发布 / 有 title / 有 date（警告）
     / 图片都能解析 / 跨笔记链接能处理 / 批次内不重名
     / 新文章不与部署仓库已有文件重名 / 部署仓库干净
   → 有问题：输出 issues，退出码 2，不写任何文件
5. --dry-run 到此为止，输出计划
6. 备份原文件内容 → 改 frontmatter（status / published_at / updated_at）
7. 部署：检查干净 → pull → 同步模板 → 复制 md、转换图片、改写图片和跨笔记链接
   → 写发布基线 posts/.blog-manifest.json → commit → push
   → 失败：还原备份，退出码 3 或 4
8. 提交并推送 vault（只 add 本次文件），失败时保留提交并报告
9. --wait：轮询 gh run、再 curl 文章 URL
10. 输出结果（JSON 或人类摘要）
```

## 发布基线与「只换图片」

部署仓库里的正文和 vault 原文长得不一样（图片路径改成了 `assets/...`，跨笔记链接改成了 `.html`），
所以不能用「源 vs 部署」直接比文本，否则永远判定「已修改」。

每次发布后会把**发布时的源状态**写进 `posts/.blog-manifest.json`：

```json
{
  "version": 1,
  "articles": {
    "某篇文章.md": {
      "v": 1,
      "body": "<正文 SHA256>",
      "meta": "<frontmatter SHA256，排除 status/published_at/updated_at>",
      "images": { "images/foo.png": "<源文件 SHA256>" }
    }
  }
}
```

`status` / `list` / `publish` 比较的是「现在的源文件」和这份基线：

- 正文变了 → 已修改
- 标题、日期、标签等 frontmatter 变了 → 已修改
- 同一路径的图片字节变了 → 已修改（不再需要 `--force`）
- 只有 `status` / `published_at` / `updated_at` 变化 → 不算修改（发布流程自己维护）

升级前发布过的文章没有基线，先退回旧的「源 vs 部署（抹掉图片路径）」比较；下次发布后补上基线。

## 跨笔记链接

发布时会扫描 `[[其他笔记]]` 和 `[文字](其他笔记.md)`（跳过代码块、图片、外链、页内锚点）：

| 目标 | 发布结果 |
|---|---|
| 已发布（或本批次一起发布） | `[文字](<slug>.html)` |
| 未发布 | 纯文字（保留链接文字） |
| 找不到 | 预检报 `E_NOTE_LINK_BROKEN`，阻塞发布 |
| `[[#本页小节]]` | 纯文字 |

改写只发生在部署仓库的复制件里，vault 原文不动。`check` 会把每一处改写报成
`W_NOTE_LINK` / `W_NOTE_LINK_PLAIN` 警告。

## 模板同步规则

每次发布/下架都会把 CLI 自带的模板覆盖到部署仓库：

- 覆盖：`build.js`、`package.json`、`template/index.html`、`template/post.html`、`template/articles.html`、`template/css/`、`.github/workflows/deploy.yml`
- 跳过（用户内容）：`site.json`、`about.md`、`template/about.html`
- 清理：旧版本遗留在部署仓库根目录的 `*.html` 和 `css/`

所以改样式要改本仓库的 `template/`，在部署仓库里手改会在下次发布时被覆盖。

## 部署仓库的构建（build.js）

- `gray-matter` 解析 `posts/*.md` 的 frontmatter
- `marked` 把正文转 HTML
- 按 `date` 倒序生成 `_site/<slug>.html`、`_site/articles.html`、`_site/index.html`
- 从 `about.md` 渲染 `about.html`
- 复制 `template/css/` 到 `_site/css/`
- Actions 上传 `_site/` 到 Pages

## 错误处理约定

`run.ts` 把 `CliError` 转成：

- `--json`：`{ ok:false, command, error:{code,message}, issues:[...] }` 写到 stdout
- 任何模式：一行人类摘要 + 每条 issue 写到 stderr
- 退出码取 `CliError.exitCode`（1/2/3/4）

除 `CliError` 外的异常按 `E_UNKNOWN` 处理，退出码 1。
