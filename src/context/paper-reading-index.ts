import { readPdfStat } from "../translate/mineru-store";
import { openPdfReadingPages } from "./pdf-locator";
import { detectOutline } from "./pdf-outline";
import { DEFAULT_CONTEXT_POLICY } from "./policy";
import type { IndexedPdfExcerpt } from "./types";

type ReadingPages = NonNullable<Awaited<ReturnType<typeof openPdfReadingPages>>>;
type ReferenceKind = "figure" | "table";
type Reference = { kind: ReferenceKind; number: string; pageIndex: number; offset: number; captionRank: number };
type Request = { kind: ReferenceKind | "page" | "physical"; number: string };
type Fingerprint = { size: number; mtime: number };

interface ReadingIndex {
  version: number;
  fingerprint: Fingerprint;
  labels: string[];
  sections: Array<{ title: string; preview: string; pageIndex: number }>;
  references: Reference[];
}

const VERSION = 3;
const REFERENCE_PATTERN = /(?:(\bfig(?:ure)?\.?|图|圖)|(\btab(?:le)?\.?|表)\s*)\s*[.：:#]?\s*(\d+(?:\.\d+)*(?:[a-z](?=\b))?)(?!\d)/giu;
const MAX_REFERENCES = 600;
const MAX_REFERENCES_PER_KIND_AND_NUMBER = 8;
const MAX_EXCERPTS = 4;
const PAGE_EXCERPT_CHARS = 1600;
const REFERENCE_EXCERPT_CHARS = 850;

const builds = new Map<string, Promise<ReadingIndex>>();

export interface PaperReadingSession {
  guide: string;
  find(request: string, start?: number): Promise<IndexedPdfExcerpt[]>;
}

export function paperReadingRequests(question: string): Request[] {
  const text = question.normalize("NFKC");
  const requests: Request[] = [];
  for (const match of text.matchAll(REFERENCE_PATTERN)) {
    requests.push({ kind: match[1] ? "figure" : "table", number: match[3].toLowerCase() });
  }
  for (const match of text.matchAll(/(?:\b(pdf\s+)?(?:pages?|pp?\.)\s*([\divxlcdm]+)\b|(?:PDF\s*)?第\s*([\divxlcdm]+)\s*[页頁])/giu)) {
    const physical = !!match[1] || /^pdf/i.test(match[0]);
    requests.push({ kind: physical ? "physical" : "page", number: (match[2] || match[3]).toLowerCase() });
  }
  return requests;
}

export async function buildPaperReadingIndex(pages: ReadingPages, fingerprint: Fingerprint): Promise<ReadingIndex> {
  const labels: string[] = [];
  const starts: number[] = [];
  const textPages: string[] = [];
  const referenceBuckets = new Map<string, Reference[]>();
  let offset = 0;
  for (let pageIndex = 0; pageIndex < pages.pageCount; pageIndex++) {
    const pageText = await pages.getText(pageIndex);
    labels.push(pages.pageLabel(pageIndex).slice(0, 32));
    starts.push(offset);
    textPages.push(pageText);
    offset += pageText.length + 1;
    for (const match of pageText.matchAll(REFERENCE_PATTERN)) {
      const kind = match[1] ? "figure" : "table";
      const number = match[3].toLowerCase();
      const key = kind + number;
      const lineStart = pageText.lastIndexOf("\n", match.index - 1) + 1;
      const lineLeading = !pageText.slice(lineStart, match.index).trim();
      const afterLabel = pageText.slice(match.index + match[0].length, match.index + match[0].length + 8);
      const hasCaptionPunctuation = /^\s*[.：:–—]/u.test(afterLabel);
      const captionRank = lineLeading ? (hasCaptionPunctuation ? 2 : 1) : 0;
      const ref = { kind, number, pageIndex, offset: match.index, captionRank } as const;
      const bucket = referenceBuckets.get(key);
      if (!bucket) {
        if (referenceBuckets.size < MAX_REFERENCES) referenceBuckets.set(key, [ref]);
        continue;
      }
      if (bucket.length < MAX_REFERENCES_PER_KIND_AND_NUMBER) bucket.push(ref);
      else {
        const lowerRank = bucket.findIndex((entry) => entry.captionRank < captionRank);
        if (lowerRank >= 0) bucket.splice(lowerRank, 1, ref);
      }
    }
  }
  const outline = detectOutline(textPages.join("\n"), DEFAULT_CONTEXT_POLICY);
  let pageIndex = 0;
  const sections = outline.map(({ title, preview, charStart }) => {
    while (pageIndex + 1 < starts.length && starts[pageIndex + 1] <= charStart) pageIndex++;
    return { title, preview, pageIndex };
  });
  const references = Array.from(referenceBuckets.values())
    .flat()
    .sort((a, b) => b.captionRank - a.captionRank)
    .slice(0, MAX_REFERENCES);
  return { version: VERSION, fingerprint, labels, sections, references };
}

function indexGuide(index: ReadingIndex): string {
  const sections = index.sections.map(({ title, preview, pageIndex }) =>
    `PDF page ${pageIndex + 1} — ${title}${preview ? ` · ${preview}` : ""}`,
  );
  const listed = new Map<string, number>();
  for (const { kind, number, pageIndex } of index.references) {
    const label = `${kind} ${number}`;
    if (!listed.has(label)) listed.set(label, pageIndex);
    if (listed.size === 35) break;
  }
  const guide = [
    `${index.labels.length} physical PDF pages. Section previews and possible figure/table locations:`,
    ...sections,
    ...Array.from(listed, ([label, pageIndex]) => `${label} → PDF page ${pageIndex + 1}`),
  ].join("\n");
  return guide.slice(0, DEFAULT_CONTEXT_POLICY.outlineCharBudget);
}

async function resolveExcerpts(
  index: ReadingIndex,
  pages: ReadingPages,
  request: string,
  start = 0,
): Promise<IndexedPdfExcerpt[]> {
  const results: IndexedPdfExcerpt[] = [];
  const seen = new Set<string>();
  const pageTexts = new Map<number, string>();
  for (const target of paperReadingRequests(request)) {
    const hits = target.kind === "page" || target.kind === "physical"
      ? pageHits(index, target)
      : referenceHits(index, target);
    for (const hit of hits) {
      const key = `${hit.pageIndex}:${hit.offset}`;
      if (seen.has(key)) continue;
      seen.add(key);
      let page = pageTexts.get(hit.pageIndex);
      if (page === undefined) {
        page = await pages.getText(hit.pageIndex);
        pageTexts.set(hit.pageIndex, page);
      }
      const from = hit.offset < 0 ? start : Math.max(0, hit.offset - 160);
      const to = hit.offset < 0 ? from + PAGE_EXCERPT_CHARS : hit.offset + REFERENCE_EXCERPT_CHARS;
      const text = page.slice(from, to).trim();
      if (!text) continue;
      results.push({
        pageIndex: hit.pageIndex,
        pageLabel: index.labels[hit.pageIndex],
        reference: target.kind === "page" || target.kind === "physical" ? undefined : `${target.kind} ${target.number}`,
        text,
        nextOffset: hit.offset < 0 && to < page.length ? to : undefined,
      });
      if (results.length === MAX_EXCERPTS) return results;
    }
  }
  return results;
}

function pageHits(index: ReadingIndex, target: Request) {
  const label = target.kind === "page"
    ? index.labels.findIndex((value) => value.toLowerCase() === target.number)
    : -1;
  const physical = /^\d+$/.test(target.number) ? Number(target.number) - 1 : -1;
  const pageIndex = label >= 0 ? label : physical;
  return pageIndex >= 0 && pageIndex < index.labels.length ? [{ pageIndex, offset: -1 }] : [];
}

function referenceHits(index: ReadingIndex, target: Request) {
  const matches = index.references.filter(({ kind, number }) => kind === target.kind && number === target.number);
  if (!matches.length && /[a-z]$/.test(target.number)) {
    return referenceHits(index, { ...target, number: target.number.slice(0, -1) });
  }
  const byPage = new Map<number, Reference>();
  for (const ref of matches) {
    if (!byPage.has(ref.pageIndex)) byPage.set(ref.pageIndex, ref);
  }
  return Array.from(byPage.values()).slice(0, 2);
}

function matchesPdf(index: ReadingIndex, fingerprint: Fingerprint, pages: ReadingPages): boolean {
  return index?.version === VERSION &&
    index.fingerprint?.size === fingerprint.size &&
    index.fingerprint?.mtime === fingerprint.mtime &&
    Array.isArray(index.labels) && index.labels.length === pages.pageCount &&
    Array.isArray(index.sections) && Array.isArray(index.references);
}

async function loadReadingIndex(
  directory: string,
  fileName: string,
  fingerprint: Fingerprint,
  pages: ReadingPages,
): Promise<ReadingIndex> {
  const path = PathUtils.join(directory, fileName);
  try {
    const cached: ReadingIndex = JSON.parse(await IOUtils.readUTF8(path));
    if (matchesPdf(cached, fingerprint, pages)) return cached;
  } catch {
    // Missing or unreadable cache can be rebuilt from the open Reader.
  }
  const index = await buildPaperReadingIndex(pages, fingerprint);
  try {
    await IOUtils.makeDirectory(directory, { createAncestors: false });
    await IOUtils.writeUTF8(path, JSON.stringify(index), {
      tmpPath: PathUtils.join(directory, `.tmp-${crypto.randomUUID()}`),
    });
  } catch (err) {
    Zotero.debug(`[zai] Could not save PDF reading index: ${String(err)}`);
  }
  return index;
}

export async function openPaperReadingSession(reader: unknown): Promise<PaperReadingSession | null> {
  const pages = await openPdfReadingPages(reader);
  if (!pages) return null;
  const item = await Zotero.Items.getAsync(pages.attachmentID);
  if (!item || !item.isPDFAttachment()) return null;
  const path = await item.getFilePathAsync();
  if (!path) return null;
  const fingerprint = await readPdfStat(path);
  const directory = PathUtils.join(Zotero.DataDirectory.dir, "zotero-ai-sidebar-reading-index");
  const fileName = `${item.id}-${item.key}.json`;
  const buildKey = `${fileName}:${fingerprint.size}:${fingerprint.mtime}`;
  let build = builds.get(buildKey);
  if (!build) {
    build = loadReadingIndex(directory, fileName, fingerprint, pages).finally(() => builds.delete(buildKey));
    builds.set(buildKey, build);
  }
  const index = await build;
  return {
    guide: indexGuide(index),
    find: (request, start) => resolveExcerpts(index, pages, request, start),
  };
}
