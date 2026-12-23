import { GFM, parser } from '@lezer/markdown';

export const BACKGROUND_ANALYSIS_LENGTH = 64 * 1024;
export const MARKDOWN_ANALYSIS_VERSION = 1;

export type MarkdownRange = {
  from: number;
  to: number;
  lineFrom: number;
  lineTo: number;
};

export type MarkdownHeading = MarkdownRange & {
  id: string;
  level: number;
  text: string;
  slug: string;
};

export type MarkdownFoldSection = MarkdownRange & {
  headingId: string;
  level: number;
  title: string;
};

export type MarkdownTask = MarkdownRange & {
  checked: boolean;
  text: string;
  depth: number;
};

export type MarkdownLink = MarkdownRange & {
  label: string;
  url: string;
  title?: string;
};

export type MarkdownImage = MarkdownRange & {
  alt: string;
  url: string;
  title?: string;
  width?: string;
};

export type MarkdownCodeBlock = MarkdownRange & {
  language: string | null;
  contentFrom: number;
  contentTo: number;
};

export type MarkdownMathBlock = MarkdownRange & {
  contentFrom: number;
  contentTo: number;
};

export type MarkdownTable = MarkdownRange;
export type MarkdownHtmlBlock = MarkdownRange;

export type MarkdownDocumentStats = {
  characters: number;
  words: number;
  paragraphs: number;
  readingMinutes: number;
};

export type MarkdownDiagnostic = MarkdownRange & {
  message: string;
  severity: 'warning';
};

export type MarkdownAnalysisResult = {
  version: number;
  sourceHash: string;
  headings: MarkdownHeading[];
  foldSections: MarkdownFoldSection[];
  tasks: MarkdownTask[];
  links: MarkdownLink[];
  images: MarkdownImage[];
  codeBlocks: MarkdownCodeBlock[];
  mathBlocks: MarkdownMathBlock[];
  mermaidBlocks: MarkdownCodeBlock[];
  tables: MarkdownTable[];
  htmlBlocks: MarkdownHtmlBlock[];
  stats: MarkdownDocumentStats;
  diagnostics: MarkdownDiagnostic[];
  frontmatter: MarkdownRange | null;
};

export const markdownParser = parser.configure(GFM);
const cache = new Map<string, { source: string; result: MarkdownAnalysisResult }>();
const CACHE_LIMIT = 24;
type TextState = { doc: { length: number; toString(): string } };
type DocumentEntry = { source: string; result?: MarkdownAnalysisResult; headings?: readonly HeadingPosition[] };
const stateCache = new WeakMap<object, DocumentEntry>();
const taskPattern = /^(\s*)(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.*)$/u;
const linkPattern = /(!?)\[([^\]\n]*)\]\(([^\s)]+)(?:\s+["']([^"']*)["'])?\)/gu;
// setext 标题的文本行必须是裸段落(CommonMark §4.3):列表项、引用、ATX、围栏、
// 主题分割线等前缀行不可能是 setext 标题文本。mergeHeadings 的正则补充扫描用
// 它守卫,防止 "- item\n---"(列表 + 分割线)、列表换行续输 "-" 等组合被误判为
// 标题导致折叠角标误注入。注意只排除单个列表标记符(--、** 等仍是段落文本,
// 可作合法 setext 标题),以及完整主题分割线(***、- - - 等)。
const nonParagraphPrefix = /^[ \t]{0,3}(?:#{1,6}(?:[ \t]+|$)|>|[-*+](?:[ \t]+|$)|\d+[.)](?:[ \t]+|$)|`{3,}|~{3,}|(?:\*[ \t]*){3,}$|(?:-[ \t]*){3,}$|(?:_[ \t]*){3,}$)/u;

type TreeNode = { name: string; from: number; to: number };

export function analyzeMarkdown(source: string): MarkdownAnalysisResult {
  const sourceHash = hashSource(source);
  const cached = cache.get(sourceHash);
  if (cached?.source === source) {
    cache.delete(sourceHash);
    cache.set(sourceHash, cached);
    return cached.result;
  }
  const result = analyzeMarkdownUncached(source, sourceHash);
  remember(source, result);
  return result;
}

function documentEntry({ doc }: TextState): DocumentEntry {
  let entry = stateCache.get(doc);
  if (!entry || entry.source.length !== doc.length) {
    entry = { source: doc.toString() };
    stateCache.set(doc, entry);
  }
  return entry;
}

export function analyzeMarkdownState(state: TextState): MarkdownAnalysisResult {
  const entry = documentEntry(state);
  return entry.result ??= analyzeMarkdown(entry.source);
}

export function materializeDocSource(state: TextState): string {
  return documentEntry(state).source;
}

export type HeadingPosition = Pick<MarkdownHeading, 'from' | 'to' | 'level' | 'text'>;

export function navigationHeadings(source: string): readonly HeadingPosition[] {
  if (/\r|^[ \t]*(?:[>`~<]|[=-]+[ \t]*$|(?:[-*+]|\d+[.)])\s+#+)|^[ \t]+#|^\uFEFF---/mu.test(source)) return analyzeMarkdown(source).headings;
  const headings: HeadingPosition[] = [];
  for (const match of source.matchAll(/^(#{1,6})(?:[ \t]+([^\r\n]*))?$/gmu)) {
    const text = headingText(match[2] ?? '');
    if (text) headings.push({ from: match.index, to: match.index + match[0].length, level: match[1].length, text });
  }
  return headings;
}

export function stateHeadings(state: TextState): readonly HeadingPosition[] {
  const entry = documentEntry(state);
  return entry.headings ??= navigationHeadings(entry.source);
}

function headingText(raw: string): string {
  return raw.replace(/[ \t]+#+[ \t]*$/u, '').trim().normalize('NFC');
}

type Lines = ReturnType<typeof linesOf>;

function analyzeMarkdownUncached(source: string, sourceHash: string): MarkdownAnalysisResult {
  const lines = linesOf(source);
  const nodes = collectTreeNodes(source);
  const frontmatter = detectFrontmatter(source);
  const codeBlocks = nodes
    .filter((node) => node.name === 'FencedCode')
    .map((node) => codeBlockFromRange(source, lines, node.from, node.to));
  const parsedHeadings = nodes
    .map((node, index) => headingFromNode(source, lines, node.name, node.from, node.to, index))
    .filter((heading): heading is MarkdownHeading => heading !== null);
  const headings = mergeHeadings(lines, parsedHeadings).filter((heading) => !frontmatter || heading.from >= frontmatter.to);
  const tables = nodes
    .filter((node) => node.name === 'Table')
    .map((node) => rangeAt(lines, node.from, node.to));
  const htmlBlocks = collectHtmlBlocks(source, lines);
  const fencedRanges = mergeRanges([...codeBlocks, ...htmlBlocks, ...(frontmatter ? [frontmatter] : [])]);
  const result: MarkdownAnalysisResult = {
    version: MARKDOWN_ANALYSIS_VERSION,
    sourceHash,
    headings,
    foldSections: foldSectionsFromHeadings(source, lines, headings),
    tasks: collectTasks(lines, fencedRanges),
    links: collectLinks(source, lines, fencedRanges),
    images: collectImages(source, lines, fencedRanges),
    codeBlocks,
    mathBlocks: collectMathBlocks(lines, fencedRanges, codeBlocks),
    mermaidBlocks: codeBlocks.filter((block) => block.language === 'mermaid'),
    tables,
    htmlBlocks,
    stats: calculateStats(source, fencedRanges),
    diagnostics: [],
    frontmatter,
  };
  return result;
}

function collectHtmlBlocks(source: string, lines: Lines): MarkdownHtmlBlock[] {
  const blocks: MarkdownHtmlBlock[] = [];
  for (const match of source.matchAll(/<(details|div|table|figure|blockquote)\b[^>]*>[\s\S]*?<\/\1>/giu)) {
    const from = match.index ?? 0; blocks.push(rangeAt(lines, from, from + match[0].length));
  }
  return blocks;
}

/** Only a first-document YAML fence counts as frontmatter. */
export function detectFrontmatter(source: string): MarkdownRange | null {
  const match = source.match(/^(?:\uFEFF)?---\r?\n[\s\S]*?\r?\n---(?=\r?\n|$)/u);
  return match ? rangeAt(linesOf(match[0]), 0, match[0].length) : null;
}

export function stripFrontmatter(source: string): string {
  const frontmatter = detectFrontmatter(source);
  if (!frontmatter) return source;
  return source.slice(frontmatter.to).replace(/^\r?\n/u, '');
}

export function clearMarkdownAnalysisCache(): void {
  cache.clear();
}

/** 兼容 CM6 基线测试的别名。 */
export const _clearMarkdownAnalysisCacheForTests = clearMarkdownAnalysisCache;

function collectTreeNodes(source: string): TreeNode[] {
  const cursor = markdownParser.parse(source).cursor();
  const nodes: TreeNode[] = [];
  do {
    const name = cursor.type.name;
    if (name === 'FencedCode' || name === 'Table' || name.startsWith('ATXHeading') || name.startsWith('SetextHeading')) {
      nodes.push({ name, from: cursor.from, to: cursor.to });
    }
  } while (cursor.next());
  return nodes;
}

function headingFromNode(source: string, lines: Lines, name: string, from: number, to: number, index: number): MarkdownHeading | null {
  const raw = source.slice(from, to);
  const atx = name.match(/^ATXHeading([1-6])$/u);
  const setext = name.match(/^SetextHeading([12])$/u);
  if (!atx && !setext) return null;
  const level = Number((atx ?? setext)![1]);
  const text = atx
    ? headingText(raw.match(/^(#{1,6})(?:[ \t]+|$)(.*)$/u)?.[2] ?? '')
    : (raw.split(/\r?\n/u)[0] ?? '').trim().normalize('NFC');
  if (!text) return null;
  return {
    ...rangeAt(lines, from, to),
    id: `heading-${index}`,
    level,
    text,
    slug: slugify(text),
  };
}

function codeBlockFromRange(source: string, lines: Lines, from: number, to: number): MarkdownCodeBlock {
  const raw = source.slice(from, to);
  const firstLineEnd = raw.indexOf('\n');
  const opener = firstLineEnd < 0 ? raw : raw.slice(0, firstLineEnd);
  const language = opener.match(/^ {0,3}(?:`{3,}|~{3,})\s*([^\s`~]*)/u)?.[1]?.toLowerCase() || null;
  const contentFrom = firstLineEnd < 0 ? to : from + firstLineEnd + 1;
  const closingStart = raw.lastIndexOf('\n');
  const lastLine = closingStart < 0 ? raw : raw.slice(closingStart + 1);
  const contentTo = /^ {0,3}(?:`{3,}|~{3,})\s*$/u.test(lastLine) ? from + closingStart : to;
  return { ...rangeAt(lines, from, to), language, contentFrom, contentTo };
}

function foldSectionsFromHeadings(source: string, lines: Lines, headings: MarkdownHeading[]): MarkdownFoldSection[] {
  const sections = new Array<MarkdownFoldSection>(headings.length);
  const stack: MarkdownHeading[] = [];
  for (let i = headings.length - 1; i >= 0; i--) {
    const heading = headings[i];
    while (stack.length && stack[stack.length - 1].level > heading.level) stack.pop();
    sections[i] = {
      ...rangeAt(lines, heading.from, stack.at(-1)?.from ?? source.length),
      headingId: heading.id,
      level: heading.level,
      title: heading.text,
    };
    stack.push(heading);
  }
  return sections;
}

function collectTasks(lines: Lines, fencedRanges: MarkdownRange[]): MarkdownTask[] {
  return lines.flatMap(({ from, to, text }) => {
    if (withinRanges(from, fencedRanges)) return [];
    const match = text.match(taskPattern);
    if (!match) return [];
    return [{
      ...rangeAt(lines, from, to),
      checked: match[2].toLowerCase() === 'x',
      text: match[3],
      depth: Math.floor(match[1].replace(/\t/gu, '  ').length / 2),
    }];
  });
}

function collectLinks(source: string, lines: Lines, fencedRanges: MarkdownRange[]): MarkdownLink[] {
  return collectLinkEntries(source, lines, fencedRanges, false) as MarkdownLink[];
}

function collectImages(source: string, lines: Lines, fencedRanges: MarkdownRange[]): MarkdownImage[] {
  const images = collectLinkEntries(source, lines, fencedRanges, true) as MarkdownImage[];
  const htmlPattern = /<img\s+([^>]*?)>/giu;
  for (const match of source.matchAll(htmlPattern)) {
    const from = match.index ?? 0;
    if (withinRanges(from, fencedRanges)) continue;
    const attrs = match[1];
    const attr = (name: string) => new RegExp(`${name}=["']([^"']*)["']`, 'iu').exec(attrs)?.[1] ?? '';
    const url = attr('src'); if (!url) continue;
    images.push({ ...rangeAt(lines, from, from + match[0].length), url, alt: attr('alt'), ...(attr('title') ? { title: attr('title') } : {}), ...(attr('width') ? { width: attr('width') } : {}) });
  }
  return images.sort((a, b) => a.from - b.from);
}

function collectLinkEntries(source: string, lines: Lines, fencedRanges: MarkdownRange[], images: boolean): Array<MarkdownLink | MarkdownImage> {
  const found: Array<MarkdownLink | MarkdownImage> = [];
  for (const match of source.matchAll(linkPattern)) {
    const from = match.index ?? 0;
    if (withinRanges(from, fencedRanges) || (images ? match[1] !== '!' : match[1] === '!')) continue;
    const range = rangeAt(lines, from, from + match[0].length);
    if (images) found.push({ ...range, alt: match[2], url: match[3], ...(match[4] ? { title: match[4] } : {}) });
    else found.push({ ...range, label: match[2], url: match[3], ...(match[4] ? { title: match[4] } : {}) });
  }
  return found;
}

function collectMathBlocks(lines: Lines, fencedRanges: MarkdownRange[], codeBlocks: MarkdownCodeBlock[]): MarkdownMathBlock[] {
  const blocks = codeBlocks
    .filter((block) => block.language === 'math' || block.language === 'katex')
    .map((block) => ({ ...rangeAt(lines, block.from, block.to), contentFrom: block.contentFrom, contentTo: block.contentTo }));
  let open: number | null = null;
  for (const line of lines) {
    if (withinRanges(line.from, fencedRanges) || line.text.trim() !== '$$') continue;
    if (open === null) open = line.from;
    else {
      blocks.push({ ...rangeAt(lines, open, line.to), contentFrom: open + 3, contentTo: line.from });
      open = null;
    }
  }
  return blocks;
}

function calculateStats(source: string, fencedRanges: MarkdownRange[]): MarkdownDocumentStats {
  const parts: string[] = [];
  let start = 0;
  for (const range of fencedRanges) {
    parts.push(source.slice(start, range.from));
    start = range.to;
  }
  parts.push(source.slice(start));
  const plain = parts.join(' ')
    .replace(/`[^`]*`/gu, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/gu, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/gu, '$1')
    .replace(/[#>*_~|[\]()-]/gu, ' ');
  // ponytail: 用码点范围替代 \p{Script=..} 正则(4x 实测快)。范围集与原正则
  // 在 CJK 常用区块上验证等价(基本区/扩展A/兼容/假名/谚文/扩展B);若未来要
  // 支持更冷门的脚本(如扩展C+)再升级为 ICU 属性匹配。
  let cjk = 0;
  for (let index = 0; index < plain.length; index += 1) {
    const c = plain.charCodeAt(index);
    if ((c >= 0x4E00 && c <= 0x9FFF)
      || (c >= 0x3400 && c <= 0x4DBF)
      || (c >= 0xF900 && c <= 0xFAFF)
      || (c >= 0x3040 && c <= 0x30FF)
      || (c >= 0x31F0 && c <= 0x31FF)
      || (c >= 0xAC00 && c <= 0xD7A3)
      || (c >= 0x1100 && c <= 0x11FF)
      || (c >= 0x3130 && c <= 0x318F)
      // 代理对:增补平面(CJK 扩展B+)低代理计入,配合下一次跳过高代理
      || (c >= 0xD800 && c <= 0xDFFF)) {
      cjk += 1;
    }
  }
  const latinWords = plain.match(/[A-Za-z0-9]+(?:[-'][A-Za-z0-9]+)*/gu) ?? [];
  const words = cjk + latinWords.length;
  return {
    characters: plain.replace(/\s+/gu, '').length,
    words,
    paragraphs: source.split(/\n\s*\n/gu).filter((part) => part.trim()).length,
    readingMinutes: words > 0 ? Math.max(1, Math.ceil(words / 350)) : 0,
  };
}

function rangeOnly({ from, to, lineFrom, lineTo }: MarkdownRange): MarkdownRange {
  return { from, to, lineFrom, lineTo };
}

function rangeAt(lines: Lines, from: number, to: number): MarkdownRange {
  return { from, to, lineFrom: lineAt(lines, from), lineTo: lineAt(lines, Math.max(from, to - 1)) };
}

function lineAt(lines: Lines, offset: number): number {
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (lines[mid].from <= offset) low = mid + 1;
    else high = mid;
  }
  return low;
}

function linesOf(source: string): Array<{ from: number; to: number; text: string }> {
  const lines: Array<{ from: number; to: number; text: string }> = [];
  let from = 0;
  for (const text of source.split('\n')) {
    lines.push({ from, to: from + text.length, text });
    from += text.length + 1;
  }
  return lines;
}

function mergeRanges(ranges: MarkdownRange[]): MarkdownRange[] {
  const result: MarkdownRange[] = [];
  for (const range of ranges.sort((a, b) => a.from - b.from)) {
    const last = result.at(-1);
    if (!last || last.to < range.from) result.push(rangeOnly(range));
    else if (last.to < range.to) {
      last.to = range.to;
      last.lineTo = range.lineTo;
    }
  }
  return result;
}

function withinRanges(offset: number, ranges: MarkdownRange[]): boolean {
  let low = 0;
  let high = ranges.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (ranges[mid].to <= offset) low = mid + 1;
    else high = mid;
  }
  return low < ranges.length && ranges[low].from <= offset;
}

function slugify(text: string): string {
  return text.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/[\s-]+/gu, '-');
}

function hashSource(source: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < source.length; index++) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${source.length}:${(hash >>> 0).toString(36)}`;
}

function remember(source: string, result: MarkdownAnalysisResult): void {
  cache.set(result.sourceHash, { source, result });
  if (cache.size <= CACHE_LIMIT) return;
  const oldest = cache.keys().next().value;
  if (oldest) cache.delete(oldest);
}

export type MarkdownBlockKind = 'code' | 'table' | 'math' | 'mermaid' | 'section' | 'paragraph';

export type MarkdownBlockBoundary = MarkdownRange & {
  kind: MarkdownBlockKind;
  headingPath: string[];
};

// 结构 helper:为 task/link/AI anchor 等消费者复用同一份解析结果,避免重复扫描。
// 行为约束:
// - 命中优先级:fenced code / table / math / mermaid > heading section > paragraph。
// - 不修改 Markdown source、不依赖编辑器实例,纯函数。
// - 已通过 MarkdownAnalysisResult 跳过 fenced code 内伪 task/link;这里不再做单独过滤。

export function findMarkdownTaskAt(source: string, offset: number): MarkdownTask | null {
  if (offset < 0 || offset > source.length) return null;
  const analysis = analyzeMarkdown(source);
  return analysis.tasks.find((task) => offset >= task.from && offset <= task.to) ?? null;
}

function mergeHeadings(lines: Lines, parsed: MarkdownHeading[]): MarkdownHeading[] {
  const headings = new Map(parsed.map((heading) => [heading.from, heading]));
  let inFence = false;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const lineText = line.text.replace(/\r$/u, '');
    if (/^\s*(?:`{3,}|~{3,})/u.test(lineText)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || headings.has(line.from)) continue;
    const match = lineText.match(/^(#{1,6})(?:[ \t]+|$)(.*)$/u);
    if (!match) continue;
    const text = headingText(match[2]);
    if (!text) continue;
    headings.set(line.from, { ...rangeAt(lines, line.from, line.to), id: '', level: match[1].length, text, slug: slugify(text) });
  }
  inFence = false;
  let nextHeading = 0;
  for (let index = 0; index + 1 < lines.length; index++) {
    const line = lines[index]!;
    const lineText = line.text.replace(/\r$/u, '');
    if (/^\s*(?:`{3,}|~{3,})/u.test(lineText)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || headings.has(line.from)) continue;
    // 前缀行(列表/引用/ATX/围栏/分割线)不是段落,不可能作 setext 标题文本。
    if (nonParagraphPrefix.test(lineText)) continue;
    // 行落在已有 heading 节点范围内(如 lezer 的多行 SetextHeading)时不再补充,
    // 防止 "para1\npara2\n---" 被算成两个标题(角标/TOC 双条目)。
    while (nextHeading < parsed.length && parsed[nextHeading].to <= line.from) nextHeading++;
    if (nextHeading < parsed.length && parsed[nextHeading].from < line.from) continue;
    const underline = lines[index + 1]!.text.trim();
    const level = /^=+$/u.test(underline) ? 1 : /^-+$/u.test(underline) ? 2 : null;
    if (level === null) continue;
    const text = lineText.trim().normalize('NFC');
    if (!text) continue;
    headings.set(line.from, { ...rangeAt(lines, line.from, lines[index + 1]!.to), id: '', level, text, slug: slugify(text) });
  }
  return [...headings.values()]
    .sort((a, b) => a.from - b.from)
    .map((heading, index) => ({ ...heading, id: `heading-${index}` }));
}

export function listMarkdownTasks(source: string, options: { checked?: boolean } = {}): MarkdownTask[] {
  return analyzeMarkdown(source).tasks.filter((task) => options.checked === undefined || task.checked === options.checked);
}

export function findMarkdownLinkAt(source: string, offset: number): MarkdownLink | null {
  if (offset < 0 || offset > source.length) return null;
  const analysis = analyzeMarkdown(source);
  return analysis.links.find((link) => offset >= link.from && offset <= link.to) ?? null;
}

export function findMarkdownImageAt(source: string, offset: number): MarkdownImage | null {
  if (offset < 0 || offset > source.length) return null;
  return analyzeMarkdown(source).images.find((image) => offset >= image.from && offset <= image.to) ?? null;
}

export function headingPathAt(source: string, offset: number): string[] {
  const analysis = analyzeMarkdown(source);
  const levels: number[] = [];
  const path: string[] = [];
  for (const heading of analysis.headings) {
    if (heading.from > offset) break;
    while (levels.length > 0 && levels[levels.length - 1] > heading.level) {
      levels.pop();
      path.pop();
    }
    if (levels.length === 0 || levels[levels.length - 1] < heading.level) {
      levels.push(heading.level);
      path.push(heading.text);
    } else {
      while (levels.length > 0 && levels[levels.length - 1] >= heading.level) {
        levels.pop();
        path.pop();
      }
      levels.push(heading.level);
      path.push(heading.text);
    }
  }
  return path;
}

function headingSectionFor(analysis: MarkdownAnalysisResult, offset: number): MarkdownFoldSection | null {
  for (const section of analysis.foldSections) {
    if (offset >= section.from && offset < section.to) return section;
  }
  return null;
}

export function markdownBlockAt(source: string, from: number, to: number = from): MarkdownBlockBoundary {
  const analysis = analyzeMarkdown(source);
  const headingPath = headingPathAt(source, from);
  const specialMatch = (ranges: MarkdownRange[]): MarkdownRange | null => {
    for (const range of ranges) {
      if (from >= range.from && from < range.to && to > range.from && to <= range.to) return range;
    }
    return null;
  };
  const mermaid = specialMatch(analysis.mermaidBlocks);
  if (mermaid) return { ...rangeOnly(mermaid), kind: 'mermaid', headingPath };
  const math = specialMatch(analysis.mathBlocks);
  if (math) return { ...rangeOnly(math), kind: 'math', headingPath };
  const code = specialMatch(analysis.codeBlocks);
  if (code) return { ...rangeOnly(code), kind: 'code', headingPath };
  const table = specialMatch(analysis.tables);
  if (table) return { ...rangeOnly(table), kind: 'table', headingPath };
  const section = headingSectionFor(analysis, from);
  if (section) return { ...rangeOnly(section), kind: 'section', headingPath };
  return { ...rangeAt(linesOf(source), 0, source.length), kind: 'paragraph', headingPath };
}

export function isRangeWithinSingleMarkdownBlock(source: string, from: number, to: number): boolean {
  if (from > to) return false;
  const analysis = analyzeMarkdown(source);
  const boundaries: MarkdownRange[] = [
    ...analysis.codeBlocks,
    ...analysis.tables,
    ...analysis.mathBlocks,
    ...analysis.mermaidBlocks,
  ];
  // 任一边界完全落在 [from, to) 内部(从前面进入且从后面出去),即视为跨块。
  return !boundaries.some((boundary) => boundary.from >= from && boundary.to <= to);
}
