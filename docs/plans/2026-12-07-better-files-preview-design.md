# Better Files Preview 设计

日期：2026-12-07
状态：已确认，待实现
分支：`feat/better-files-preview`（从 `master` 切出）

## 背景

Herdr 默认 layout 的右侧 panel 里有两个内置 mod：`files`（当前目录的懒加载文件树，只读源码预览）和 `changes`（未提交文件列表 + diff + Commit 输入框）。两者的局限：

- `changes` 只跑 `git status`，看不到当前分支上已经提交的变更。
- `changes` 的文件列表是平铺的，没有目录树。
- `files` 的预览只是带语法高亮的源码，`.md` 文件没有渲染效果。

目标是一个独立的新 mod `better-files-preview`，替换右侧 panel 的这两个块：文件浏览、当前分支相对基线的全部变更（已提交 + 未提交）以目录树展示、Markdown 渲染预览、Diff 查看。

## 目标

- 新建独立分享包 `herdr-mods/better-files-preview/`，包含 mod `better-files-preview`，零依赖，可单独安装。
- `multi-repo-sidebar` 包不改动一行；两个 mod 各管一侧，互不引用。
- Files 视图：跟随聚焦终端目录的懒加载文件树，未提交文件带 `A` / `M` / `D` 标记。
- Changes 视图：当前分支相对基线的全部变更文件，紧凑目录树，每行显示状态、`+N −N` 和「未提交」小圆点。
- 预览页：`预览 | Diff` 分段切换；`.md` 用 `TextView.markdown` 渲染，其他文本用只读 `Editor`。
- 基线自动检测，可手动切换。
- 不修改 Herdr 内置 mod，不发网络请求，mod 运行时不写文件。

## 非目标

- 不提供 Commit / 暂存 / 文件编辑。
- 不做图片预览。
- 不改动 `multi-repo-sidebar` 的 layout 源文件，也不在仓库里保存第二份整窗 layout。

## 包结构与挂载

```text
herdr-mods/better-files-preview/
  mods/better-files-preview/
    mod.json          # { "version": "0.1.0", "place": "none", "title": "Better Files Preview" }
    main.js           # View：files / changes 两个视图 + 预览页
    lib/
      git-changes.js  # 纯逻辑：基线候选、--name-status -z / --numstat -z 解析、未跟踪合并、状态优先级
      tree.js         # 纯逻辑：路径列表 → 紧凑目录树（聚合数量、折叠过滤）
      links.js        # 纯逻辑：Markdown 相对链接 → 仓库内路径
      location.js     # 纯逻辑：focused()/panes()/spaces() → { cwd, on }
    icons/            # Lucide SVG（folder, file, chevron-down, chevron-right, …）
    THIRD_PARTY.md
  tools/build-layout.mjs  # 输入源 layout JSON，输出替换 panel 两个 block 后的 JSON
  sync.sh            # 安装 mod；把右侧面板加到当前 layout；--uninstall 还原
  tests/*.test.mjs   # node --test，只测纯函数与 build-layout
  README.md
  RECIPE.md
```

Herdr 同一时刻只显示一个 layout，而 layout 是整窗配置，所以新 mod 需要一个 layout 把它放到右侧 panel。Herdr 默认的 `main.json` 与 `Multi-Repo-Sidebar.json` 的右侧结构相同：`panel` → `panel-body`（stack）→ `files` / `changes` 两个 block。内置 `tabs` mod 按 id `panel` / `panel-body` 找节点，并硬编码渲染 Files / Changes 两个按钮，`shared("workspace.panels")` 默认 `["files","changes"]`。

挂载方式（2026-12-07 修订）：初版安装时生成一份新的整窗 layout `Better Files Preview.json`，结果设置里多出一张与 mod 同名的卡片，看起来像一个带左侧栏的新 layout，与「新 mod 只管右侧面板」的定位不符。现在改为：

- `sync.sh` 读取 `shared.json` 里当前的 layout 名。个人 layout：先把原文件备份到 `cache/better-files-preview/`，再用 `tools/build-layout.mjs` 就地把 `panel-body` 下 `files` / `changes` 两个 block 的 content 替换为下面的内容，不新增 layout。
- 内置 layout（`installed.json` 中登记为 `layout:<名字>`，Herdr 每次启动都会还原）：另存为 `<名字> + Better Files Preview.json`。
- `./sync.sh --uninstall` 删除 mod、还原备份的 layout 和生成的副本。

```json
{ "mod": "better-files-preview", "props": { "tab": "files" } }
{ "mod": "better-files-preview", "props": { "tab": "changes" } }
```

个人 layout 就地写回原文件；内置 layout 写到 `$HERDR_APP_HOME/layouts/<名字> + Better Files Preview.json`。

- 用了 `multi-repo-sidebar` 的人：生成的 layout 左侧仍是 `multi-repo-sidebar`。
- 没用的人：生成的 layout 左侧仍是 Herdr 默认的 `spaces` + `agents`。
- 顶部栏 Files 按钮打开文件视图，Changes 按钮打开变更视图；面板按 space 记忆开合等行为沿用 Herdr 自带逻辑。`workspace.panels` 不变。
- 只想装 mod 的人可以按 README 片段把上述 block 手动加进任意 layout。

## 变更计算

所有 git 调用只读，统一前缀 `--no-optional-locks -c core.fsmonitor=false -c diff.autoRefreshIndex=false`，在仓库根目录（`git rev-parse --show-toplevel`）执行，远程仓库通过 `exec` 的 `on` 在对应机器执行。

### 基线检测

1. 依次尝试 `origin/HEAD`、`origin/main`、`origin/master`、`main`、`master`、`develop`，第一个存在的 ref 取 `merge-base`，即分支从主干分叉的提交；已提交、已 push 的变更都算在本分支内。
2. 都没有 → 与空树比较，整个仓库显示为新增。
3. 手动切换：头部点击基线名，弹出 `git for-each-ref refs/heads refs/remotes` 的分支列表；选择记在 `shared("better-files-preview.base")`（按仓库根路径索引的 map），选「自动」删除该条目。

修订（2026-12-07）：初稿把分支自身 upstream 的 merge-base 排在第一位。这是错的：分支与它自己的远程副本的公共祖先只反映「推送到哪了」，分支全部推送后基线就是 `HEAD`，已提交的变更全部消失。所以不使用 upstream。

基线检测只在 `HEAD` 变化、手动切换、或 ref 失效时重算。

### 变更文件

```sh
git … diff --name-status -M -z <base>
git … ls-files --others --exclude-standard -z
git … diff --numstat -M -z <base>
git … status --porcelain=v1 -z --untracked-files=all --no-renames
```

- `git diff <base>` 直接比较工作区（含已暂存、未暂存）与基线，已提交和未提交一步到位。
- `ls-files --others` 得到未跟踪文件，状态记为 `?`。
- `numstat` 提供每个文件的 `+N / −N`；二进制文件记为 `binary`。
- `status --porcelain` 与左侧栏使用同一条命令，用来标记「该文件还有未提交改动」。
- 状态优先级：`U` 冲突 > `D` 删除 > `A` / `?` 新增 > `R` 重命名（显示 `旧名 → 新名`）> `M` 修改。
- 上限 2000 个文件，超出时提示并只显示前 2000 个。

### 目录树

`lib/tree.js` 把路径列表转成紧凑树：只保留通往变更文件的目录。文件夹行聚合子树内的文件数与 `+N −N`。默认全部展开，点击折叠；折叠状态只存内存。

## 界面

外观沿用内置面板：圆角 10、`background`、`border`，颜色全部来自 `theme()`。新 mod 在 layout 里有两份实例，用 `props().tab`（`files` | `changes`）区分视图。

### 头部（42px）

预览时显示 `←` 返回；标题为仓库或目录名；Changes 视图多一个可点击的基线名标签；右侧是文件数与汇总的 `+N −N`。

### Files 视图

- 跟随当前聚焦终端的目录；懒加载目录，文件夹优先；点击文件夹展开 / 折叠，点击文件进入预览。
- 目录列表复用内置 `files` 的 `sh` 脚本（含 Windows PowerShell 分支），每目录上限 500、总计 5000。
- 有未提交改动的文件名后带 `A` / `M` / `D` / `U` 标记，着色与内置一致。

### Changes 视图

- 紧凑树。文件行：状态字母（新增 `ansi2`、删除 / 冲突 `ansi1`、修改 `blocked`）、文件名、`+N −N`，有未提交改动时加小圆点。
- 自动滚动到当前聚焦终端目录对应的节点（如果在树里）。
- 不是 git 仓库时显示「不是 git 仓库」。

### 预览页

头部 `预览 | Diff` 分段控件，按扩展名记住上次选择：`.md` / `.markdown` 默认预览，其他默认 Diff。

- **预览**：`.md` / `.markdown` 用 `TextView.markdown(id, text)` 渲染，可选中、可滚动；其他文本用只读 `Editor`（语法配色同内置 `files`）；已删除文件没有预览，自动切到 Diff；二进制或超过 1 MiB（`readTextFile` 上限）的文件显示提示，超过 400k 字符截断。
- **Diff**：等宽字体，行号 + 红 / 绿底色，`v_virtual_list` 只绘制可见行，上限 1500 行、每行 4000 字符。
  - Changes 视图：`git diff <base> --no-ext-diff --no-textconv --no-color -- <path>`；未跟踪文件整文件显示为 `+`。
  - Files 视图：`git diff HEAD … -- <path>`；没有未提交改动时显示「没有未提交的改动」。
  - Markdown 的 Diff 显示原始 diff 文本。
- Markdown 相对链接点击后在面板内打开对应文件的预览（`on_link_click`）；`http(s)` 链接交给系统浏览器。

## 刷新与错误处理

- `watchFolder(仓库根目录)` 监听变化 → 标记脏 → 500ms tick 重算；10s 轮询兜底；窗口不活跃时暂停。
- 切换目录时记新的 context key，旧目录未返回的结果直接丢弃。
- 远程机器上的仓库只靠轮询，不使用 `watchFolder`。
- git 命令失败：保留上一次结果，头部显示一行提示，下一周期重试。
- 手动选择的基线 ref 被删除：清除该仓库的 override，回到自动检测。

## 测试

- `tests/git-changes.test.mjs`：基线候选顺序、`--name-status -z` 解析（含重命名双路径）、未跟踪文件合并、状态优先级、`numstat` 解析、2000 上限。
- `tests/tree.test.mjs`：紧凑树构建、目录聚合、折叠过滤、排序。
- `tests/links.test.mjs`：相对链接解析、越界路径拒绝、`http(s)` 放行。
- `tests/build-layout.test.mjs`：替换两个 block、缺少 `panel-body` 时报错、其他节点原样保留。
- `herdr-app check mods/better-files-preview` 输出 `check passed`。
- 手测：在当前 layout 下按 RECIPE.md 的 Done when 走一遍，包含未安装 `multi-repo-sidebar` 的环境。

## 改动文件

- `herdr-mods/better-files-preview/`（新增，结构见上）
- `README.md`（新增 Better Files Preview 一节与仓库结构说明）
- `docs/plans/2026-12-07-better-files-preview-design.md`（本文）
