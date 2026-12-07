# tree-agent-tools

Agent 工具集合，目前包含 Herdr Desktop 的侧边栏 mod。

## Herdr mods

### Multi-Repo Sidebar

把 Herdr 的 space 组织成「需求 → 工作区仓库 → 代码仓库 → Agent / 子 Agent」的侧边栏。需求行展示工作区仓库；直接子 Agent 按其 git 仓库聚类，仓库名作为弱化描述，Agent 作为视觉主体；分支单独一行，并显示 powerlevel10k 风格的 git 状态（`!N`、`+N`、`?N`、`✘N`、`⇡N`、`⇣N`）。

顶部可在「需求」和「Agents」两个视图间切换。Agents 视图对齐 Herdr 默认的 agent 列表，展示程序图标、状态、相对时间、子 Agent 树和置顶，并支持按需求分组与按优先级排序；窄栏下显示紧凑的 agent 状态行。

![Multi-Repo Sidebar](herdr-mods/multi-repo-sidebar/preview.png)

- 源码和分享包：`herdr-mods/multi-repo-sidebar/`
- 构建说明：`herdr-mods/multi-repo-sidebar/RECIPE.md`
- 分享 layout：`herdr-mods/multi-repo-sidebar/layouts/Multi-Repo-Sidebar.json`
- 安装：

```bash
cd herdr-mods/multi-repo-sidebar
./sync.sh        # 安装 mod，并把 Multi-Repo-Sidebar layout 放进 Herdr 设置
./sync.sh --use  # 安装后直接切换
```

Herdr 设置只列 `layouts/`，不列 `mods/`。`sync.sh` 会同时安装 layout，因此安装完成后可以在 `Settings → Look → Layout` 看到名为 `Multi-Repo-Sidebar` 的卡片（缩略图使用 Herdr 默认样式）；也可以直接执行：

```bash
herdr-app do layout.switch '{"name":"Multi-Repo-Sidebar"}'
```

如果要接入自己的 layout，把侧边栏里的 `spaces` 和 `agents` 换成一个 block：

```json
{
  "id": "requirements",
  "type": "block",
  "size": { "weight": 1 },
  "min": 90,
  "content": { "mod": "multi-repo-sidebar" }
}
```

注意：该 mod 会通过 `exec("git")` 读取仓库状态，并用 `watchFolder` 监听本地仓库目录；不发起网络请求。详见 `RECIPE.md` 的 **Watch out**。

### Better Files Preview

替换 Herdr 右侧面板内置的 Files 和 Changes。Files 以文件树浏览当前终端所在目录，并标出有未提交改动的文件；Changes 以目录树展示当前分支相对基线的全部变更文件（含已提交和未提交），每个文件显示状态和 `+N −N`；点击文件可预览，Markdown 会渲染显示，其他文件显示只读源码，并可切换查看 Diff。对比基线自动检测（与 `origin/HEAD`、`main`、`master` 等主干分支的公共祖先），也可以手动指定。

- 源码和分享包：`herdr-mods/better-files-preview/`
- 构建说明：`herdr-mods/better-files-preview/RECIPE.md`
- 安装：

```bash
cd herdr-mods/better-files-preview
./sync.sh              # 安装 mod，并把右侧面板加到当前使用的 layout
./sync.sh --uninstall  # 卸载 mod，还原原来的 layout
```

`sync.sh` 只修改当前 layout 里右侧面板的 `files` 和 `changes` 两个 block，不新增 layout，设置里不会多出卡片；窗口其余部分（例如左侧的 Multi-Repo Sidebar）保持不变，因此这两个 mod 可以同时使用。详见 `herdr-mods/better-files-preview/README.md`。

## 仓库结构

```text
herdr-mods/
  multi-repo-sidebar/      # Herdr mod 分享包
    layouts/               # Herdr 设置里可见的 layout 卡片
    mods/multi-repo-sidebar/
    RECIPE.md
    preview.png
    sync.sh
    tests/
  better-files-preview/    # Herdr mod 分享包
    mods/better-files-preview/
    tools/                 # 安装时生成 layout 的脚本
    RECIPE.md
    sync.sh
    tests/
docs/plans/                # 设计与实施计划
```

## 开发

```bash
cd herdr-mods/multi-repo-sidebar
node --test tests/*.test.mjs
herdr-app check mods/multi-repo-sidebar

cd ../better-files-preview
node --test tests/*.test.mjs
herdr-app check mods/better-files-preview
```

## License

Apache License 2.0，见 `LICENSE`。
