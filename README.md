# zotero-obsidian-to-sci

面向论文阅读的 Zotero 插件。可以翻译选区、围绕论文提问，并把 AI 回答按研究问题、核心方法、实验与证据等主题整理到 Zotero 子笔记。PDF 索引保存在本地，普通对话默认按需读取片段。macOS 支持独立笔记窗置顶，设置页面跟随系统浅色或深色。

## 安装

在 GitHub Actions 下载 `zotero-obsidian-to-sci-xpi`，或从 Releases 下载 `.xpi`。在 Zotero 的「工具 → 插件」里，从文件安装 XPI。已装此分支旧版时可直接升级。打开 PDF 后点击 AI，在 Zotero 设置的「AI 对话」中选择对话连接。

## 连接 Obsidian

Zotero 保管论文 PDF、标注和富文本子笔记。Obsidian 仓库保存 Markdown 文献笔记和跨论文的专题笔记。两边通过 Obsidian 社区插件 **Zotero Annotations**（作者 `bpiwowar`）连接。Zotero 数据目录和 Obsidian 仓库可各自保留原位置。同步使用 Zotero 的本机 API，无需 Zotero Web API 密钥。 [社区插件页面](https://community.obsidian.md/plugins/zotero-annotations)

1. 在桌面端 Zotero 的「设置 → 高级」启用「允许此计算机上的其他应用程序与 Zotero 通信」，并保持 Zotero 运行。先用「我的文库」中的一篇论文测试。
2. 打开目标 Obsidian 仓库，在「设置 → 社区插件 → 浏览」搜索 **Zotero Annotations**，安装并启用。插件设置中打开 **Literature notes**，即可创建与 Zotero 子笔记关联的 Markdown 文献笔记。只想在侧栏查看标注时，这项可以保持关闭。
3. 在 Obsidian 命令面板（macOS 为 `⌘P`）运行 `Search Zotero and insert a link`，按题名搜索并插入链接。将光标放到该链接上，侧栏会显示论文元数据、子笔记和按页分组的 PDF 标注。
4. 在侧栏点 **Note**，或运行 `Open literature note of the paper in the sidebar`，创建该论文的文献笔记。后续可用 `Refresh literature note from Zotero` 手动刷新。侧栏页码或文献笔记的 `zotero-pdf` 属性可跳回 Zotero 看原文。

上游文档列出的版本条件为 Zotero 7+ 可读取，Zotero 10+ 可将文献笔记编辑写回。Obsidian 的最低版本见社区插件页面。插件的同步范围为个人文库。 [上游安装与同步说明](https://github.com/bpiwowar/obsidian-zotero-annotations#literature-notes)

## Zotero 和 Obsidian 协同工作

1. **在 Zotero 阅读和记录证据。** 高亮原文并添加自己的批注。对页码、图号或选区有疑问时，在 AI 侧栏提问。比如「解释图 3 的输入、输出和两个关键步骤，附上 PDF 页码，分别标出作者的说法和你的推断。」
2. **挑选值得保留的 AI 回答。** 点击回答下方的「整理进笔记」，把内容归入当前条目的 `AI 笔记`，按研究问题、核心方法、实验与证据等主题组织。手写判断可放在自己的 Zotero 子笔记里，便于在同步后辨认来源。
3. **在 Obsidian 做跨论文整理。** 打开或刷新该论文的文献笔记，在侧栏检查批注，必要时拖一条批注进专题笔记，保留回到 PDF 的链接。在独立的专题 Markdown 里用 `[[实际文献笔记名]]` 连接多篇论文，再写方法比较、证据和自己的判断。Obsidian 的反向链接会显示哪些专题引用了这篇论文。
4. **按需写回某篇论文。** 在支持写回的 Zotero 版本中，编辑已关联的文献笔记正文（单条子笔记）或对应的 `%%zt-note: …%%` 区块（多条子笔记），然后运行 `Send literature note edits to Zotero`。首次按 Zotero 的提示授权。若两边都改了同一条笔记，先确认冲突提示中的版本，再回 Zotero 打开原子笔记核对。

### 区分原文、AI 和手写内容

| 内容 | 推荐编辑位置 | 如何在另一边看到 |
| --- | --- | --- |
| PDF 全文、原始标注和标注评论 | Zotero 阅读器 | 在 Obsidian 侧栏查看标注，点页码跳回 PDF。Markdown 文献笔记只同步笔记内容，全文仍由 PDF 提供。 |
| AI 总结 | Zotero 的 `AI 笔记` | 刷新 Obsidian 文献笔记后查看对应子笔记。 |
| 我的单篇论文判断 | 单独的 Zotero 子笔记，或 Obsidian 中与其关联的正文或区块 | 通过 Zotero Annotations 在支持的版本间同步。 |
| 跨论文比较、专题和写作提纲 | Obsidian 的独立 Markdown | 通过双链找到相关文献。需要带回 Zotero 的段落可写入已关联的子笔记区块。 |

### 同步检查

- **搜不到论文或侧栏空白**：确认两款桌面应用都在同一台电脑上运行，Zotero 的本机 API 已开启，并用个人文库的论文重新插入链接。
- **看得到批注，但没有 `AI 笔记`**：先在 Zotero 文库确认论文条目下确实有这个子笔记，再在 Obsidian 开启 **Literature notes**，创建或刷新该条目的文献笔记。聊天记录本身不会出现在子笔记里。
- **Obsidian 的文字没回到 Zotero**：检查 Zotero 版本和授权，确认编辑的是该论文关联的正文或区块，并手动运行 `Send literature note edits to Zotero`。独立专题 Markdown 留在仓库里。
- **想沿用 `Paper.md`**：可在 Obsidian 用自己的模板创建阅读或专题笔记，再双链到 Zotero Annotations 生成的文献笔记。保留后者用来关联 Zotero 的属性和区块标记。

## 本地构建与 Codex 接手

使用 Node.js 24。拉取仓库后运行以下命令。

```sh
npm ci
npm run typecheck
npm run build
npm run verify:xpi
```

安装包输出到 `dist/`。构建不需要原版 XPI、Zotero 安装、模型密钥或 Obsidian 仓库。Codex 可以按同样的命令构建和检查。开发时把 XPI 安装到独立 Zotero 配置中，再验证侧栏、笔记窗口或主题样式。

## 发布

推送到 `main` 或提交 PR 会触发构建检查。需要发布时，使用与 `package.json` 的 `config.readingVersion` 相同的版本创建并推送 `v<版本>` 标签。Actions 会从验证通过的构建产物发布 GitHub Release。源码和 XPI 同属这次发布。

## 上游与许可

基于 [xuhan-rgb/zotero-ai-sidebar v0.8.21](https://github.com/xuhan-rgb/zotero-ai-sidebar/tree/v0.8.21)。感谢原作者及贡献者。保留 [AGPL-3.0-or-later](LICENSE) 许可、历史版本记录和[上游说明](UPSTREAM-README.zh-CN.md)。
