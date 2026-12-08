# Working in zotero-obsidian-to-sci

- Use Node.js 24 and npm. Run `npm ci` from the repository root.
- Run `npm run typecheck`, `npm run build`, and `npm run verify:xpi` before delivering an XPI. Build output is in `dist/`. The build uses the repository's own sources and assets.
- `src/modules/sidebar.ts` owns the native Zotero chat. `addon/content/preferences.xhtml` and `preferences.css` define the settings pane. Keep both Chinese and English labels working.
- Keep `zotero-ai-sidebar@local` as the add-on ID and preserve the preference namespace. Existing Zotero installations use this identity for an in-place update.
- Keep Zotero notes and PDF annotations in Zotero. Obsidian synchronization is the separate Zotero Annotations plugin. Keep report drafts and AI-generated notes distinguishable.
- Never commit API keys, personal account data, OAuth state, Zotero profiles, vaults, papers from a personal library, test logs, or generated packages.
- Only publish a release when requested. Set `config.readingVersion` in `package.json`; a pushed tag with the matching `v<version>` publishes the verified XPI.
