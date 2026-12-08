import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { unzipSync, strFromU8 } from "fflate";

const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const version = pkg.config.readingVersion;
const path = process.argv[2] ?? `dist/zotero-obsidian-to-sci-v${version}.xpi`;
const contents = unzipSync(await readFile(path));
const required = [
  "manifest.json",
  "bootstrap.js",
  "prefs.js",
  "LICENSE",
  "content/preferences.css",
  "content/preferences.xhtml",
  "content/sidebar.css",
  "content/icons/ai-chat.svg",
  "content/scripts/zotero-ai-sidebar.js",
  "locale/en-US/zotero-ai-sidebar-preferences.ftl",
  "locale/zh-CN/zotero-ai-sidebar-preferences.ftl",
];
for (const entry of required) assert.ok(contents[entry]?.length, `Missing XPI entry ${entry}`);
const manifest = JSON.parse(strFromU8(contents["manifest.json"]));
assert.equal(manifest.version, version);
assert.equal(manifest.applications.zotero.id, pkg.config.addonID);
assert.match(manifest.applications.zotero.update_url, /\/v0\.8\.21\/update\.json$/);
assert.match(strFromU8(contents["prefs.js"]), /extensions\.zotero-ai-sidebar\.enable/);
assert.doesNotMatch(strFromU8(contents["content/preferences.xhtml"]), /__addonRef__|__buildVersion__/);
assert.match(strFromU8(contents["locale/zh-CN/zotero-ai-sidebar-preferences.ftl"]), /zotero-ai-sidebar-pref-title/);
console.log(`Verified ${path}`);
