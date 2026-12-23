// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { markdownToExportHtml } from './markdownExportRenderer';
import { renderMermaidIn } from './mermaidRenderer';
import { resolveLocalImages } from './localImageResolver';

vi.mock('./mermaidRenderer', () => ({ renderMermaidIn: vi.fn(async () => undefined) }));
vi.mock('./localImageResolver', () => ({ resolveLocalImages: vi.fn(async () => undefined) }));

describe('markdownToExportHtml', () => {
  afterEach(() => vi.clearAllMocks());

  it('renders GFM, highlighted code, KaTeX and sanitizes raw HTML without Vditor', async () => {
    const html = await markdownToExportHtml(
      '# 标题\n\n- [x] 完成\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n```ts\nconst value = 1\n```\n\n$E=mc^2$\n\n<script>alert(1)</script>',
      { filePath: 'D:\\docs\\a.md', theme: 'dark' },
    );

    expect(html).toContain('<h1>标题</h1>');
    expect(html).toContain('<input type="checkbox" checked="" disabled="">');
    expect(html).toContain('<table>');
    expect(html).toContain('hljs');
    expect(html).toContain('katex');
    expect(html).not.toContain('<script>');
    expect(renderMermaidIn).toHaveBeenCalledWith(expect.any(HTMLDivElement), { theme: 'dark' });
    expect(resolveLocalImages).toHaveBeenCalledWith(expect.any(HTMLDivElement), 'D:\\docs\\a.md');
  });

  it('renders into an existing target and clears it for empty source', async () => {
    const target = document.createElement('div');
    const html = await markdownToExportHtml('# 预览', { target });
    expect(html).toContain('<h1>预览</h1>');
    expect(target.innerHTML).toBe(html);
    await expect(markdownToExportHtml('', { target })).resolves.toBe('');
    expect(target.innerHTML).toBe('');
  });

  it('exports ==highlight== as mark HTML', async () => {
    await expect(markdownToExportHtml('强调 ==关键词==')).resolves.toContain('<mark>关键词</mark>');
  });

  it('strips leading frontmatter before export', async () => {
    await expect(markdownToExportHtml('---\ntitle: 草稿\n---\n# 正文')).resolves.not.toContain('title: 草稿');
  });

  it('只在普通文本中识别高亮，保留行内代码、围栏内容、原生代码标签和链接地址', async () => {
    const target = document.createElement('div');
    await markdownToExportHtml([
      '==重点== 和 `a == b && c == d`',
      '<code>==原样==</code>',
      '[链接](https://example.com/==value==)',
      '~~~js',
      'if (a == b && c == d)',
      '~~~',
    ].join('\n\n'), { target });
    expect(Array.from(target.querySelectorAll('mark'), (el) => el.textContent)).toEqual(['重点']);
    expect(Array.from(target.querySelectorAll('code'), (el) => el.textContent?.trim())).toEqual([
      'a == b && c == d', '==原样==', 'if (a == b && c == d)',
    ]);
    expect(target.querySelector('a')?.getAttribute('href')).toBe('https://example.com/==value==');
  });
});
