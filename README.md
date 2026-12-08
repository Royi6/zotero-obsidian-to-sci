# zotero-obsidian-to-sci

面向论文阅读的 Zotero 插件。可以翻译选区、围绕论文提问，并把 AI 回答按研究问题、核心方法、实验与证据等主题整理到 Zotero 子笔记。PDF 索引保存在本地，普通对话默认按需读取片段。macOS 支持独立笔记窗置顶，设置页面跟随系统浅色或深色。

Zotero 与 Obsidian 的笔记同步由 Obsidian 社区插件 Zotero Annotations 提供。[同步插件说明](https://community.obsidian.md/plugins/zotero-annotations)

## 安装

在 GitHub Actions 下载 `zotero-obsidian-to-sci-xpi`，或从 Releases 下载 `.xpi`。在 Zotero 的「工具 → 插件」里，从文件安装 XPI。已装此分支旧版时可直接升级。打开 PDF 后点击 AI，在 Zotero 设置的「AI 对话」中选择对话连接。

## 本地构建与 Codex 接手

使用 Node.js 24。拉取仓库后运行：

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
