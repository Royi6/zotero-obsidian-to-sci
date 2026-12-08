import { build } from "esbuild";
import { zipSync } from "fflate";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("./", import.meta.url));
const config = JSON.parse(await readFile(new URL("./package.json", import.meta.url), "utf8"));
const { addonRef, prefsPrefix } = config.config;
const version = config.config.readingVersion;
const output = resolve(process.argv[2] ?? `dist/zotero-obsidian-to-sci-v${version}.xpi`);
const files = Object.create(null);
const release = "https://github.com/xuhan-rgb/zotero-ai-sidebar/releases";
const definitions = {
  __env__: "production",
  __webAgentRuntimeProtocolVersion__: 26,
  __webAgentRuntimeAssetName__: "zai-web-agent-runtime.zip",
  __webAgentRuntimeDownloadUrl__: release + "/download/v0.8.21/zai-web-agent-runtime.zip",
  __webAgentRuntimeReleaseUrl__: release + "/tag/v0.8.21",
  __webAgentRuntimeSha256__: "7d06753a3d471599455abd55f657c3fe77df9e80f3c384a5acf001aafb594aeb",
  __webAgentRuntimeSize__: 3262477,
  "process.env.NODE_ENV": "production",
};
const replacements = {
  ...config.config,
  author: config.author,
  description: config.description,
  homepage: config.homepage,
  buildVersion: version,
};

const encoder = new TextEncoder();
const zipOptions = { mtime: new Date(2020, 0, 1), level: 9 };
function addFile(path, data) {
  files[path] = [typeof data === "string" ? encoder.encode(data) : data, zipOptions];
}

async function addAssets(path = "") {
  const entries = await readdir(resolve(root, "addon", path), { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name, "en"));
  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name.startsWith("._")) continue;
    const relative = posix.join(path, entry.name);
    if (entry.isDirectory()) {
      await addAssets(relative);
    } else if (entry.isFile()) {
      const data = await readFile(resolve(root, "addon", relative));
      if (relative.startsWith("locale/") && relative.endsWith(".ftl")) {
        const name = posix.basename(relative);
        const localized = data.toString("utf8").replace(/^([\w-]+)(\s*=)/gm, `${addonRef}-$1$2`);
        addFile(posix.join(posix.dirname(relative), `${addonRef}-${name}`), localized);
      } else if (relative === "prefs.js") {
        addFile(relative, data.toString("utf8").replace(/^(pref\(")([^"]+)(")/gm,
          (_match, prefix, key, suffix) => prefix + prefsPrefix + "." + key + suffix,
        ));
      } else if (/\.(?:js|json|xhtml|html)$/u.test(relative)) {
        addFile(relative, data.toString("utf8").replace(/__([a-zA-Z]+)__/gu,
          (token, key) => Object.hasOwn(replacements, key) ? replacements[key] : token,
        ));
      } else {
        addFile(relative, data);
      }
    }
  }
}

await addAssets();
const bundle = await build({
  absWorkingDir: root,
  entryPoints: ["src/index.ts"],
  write: false,
  define: Object.fromEntries(Object.entries(definitions).map(([key, value]) => [key, JSON.stringify(value)])),
  bundle: true,
  target: "firefox115",
});
addFile(`content/scripts/${addonRef}.js`, bundle.outputFiles[0].contents);
addFile("LICENSE", await readFile(resolve(root, "LICENSE")));

await mkdir(dirname(output), { recursive: true });
await writeFile(output, zipSync(files));
console.log(output);
