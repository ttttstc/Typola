import { readFileSync } from 'node:fs';
import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import { writeTextFile } from '@tauri-apps/plugin-fs';
import { markdownToExportHtml } from './markdownExportRenderer';
import { exportToPdf } from './pdfExport';
import { createHtmlExportResult, exportHtmlDocument } from './wechatPreviewService';
import { markdownToDocx } from './word/parser';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
  convertFileSrc: (path: string) => 'http://asset.localhost/' + encodeURIComponent(path),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: vi.fn() }));
vi.mock('@tauri-apps/plugin-fs', () => ({
  exists: async () => false,
  writeTextFile: vi.fn(),
  readFile: async () => { throw new Error('outside fs scope'); },
}));
vi.mock('@tauri-apps/api/path', () => ({ downloadDir: async () => 'D:\\out' }));

const fileName = '交付.md';
const filePath = 'D:\\文稿\\交付.md';
const cover = readFileSync('src-tauri/icons/128x128.png');
const code = 'if (a == b && c == d)';
const source = [
  '---', 'internal: HIDDEN_123', '---', '', '# 中文交付 QA_TITLE', '',
  '![封面](./cover.png)', '', '- [x] 已核对', '- [ ] 待核对', '',
  '~~~js', code, '~~~', '', '正文结束 QA_END',
].join('\n');

function checkWebOutput(html: string) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  expect.soft(doc.doctype?.name).toBe('html');
  expect.soft(doc.documentElement.lang).toBe('zh-CN');
  expect.soft(doc.head.querySelector('meta[charset]')?.getAttribute('charset')?.toLowerCase()).toBe('utf-8');
  expect.soft(doc.title).toContain('交付');
  expect.soft(doc.body.textContent).not.toContain('HIDDEN_123');
  expect.soft(doc.querySelector('h1')?.textContent).toBe('中文交付 QA_TITLE');
  expect.soft(doc.querySelector('pre code')?.textContent?.trim()).toBe(code);
  expect.soft(doc.body.textContent).toContain('正文结束 QA_END');
  const tasks = Array.from(doc.querySelectorAll<HTMLInputElement>('input[type="checkbox"]:disabled'));
  expect.soft(tasks.map((task) => task.checked)).toEqual([true, false]);
  const src = doc.querySelector('img')?.getAttribute('src') ?? '';
  expect.soft(src.startsWith('data:image/png;base64,')).toBe(true);
  expect.soft(Buffer.from(src.split(',')[1] ?? '', 'base64').equals(cover)).toBe(true);
}

describe('交付样稿', () => {
  beforeEach(() => {
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command === 'read_export_image') {
        expect(args).toEqual({ documentPath: filePath, src: './cover.png' });
        return Uint8Array.from(cover).buffer;
      }
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  it('Word 包只包含正文，保留代码、任务和原始封面', async () => {
    const blob = await markdownToDocx(source, undefined, { filePath });
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const xml = await zip.file('word/document.xml')!.async('string');
    const text = new DOMParser().parseFromString(xml, 'application/xml').documentElement.textContent;
    expect.soft(text).not.toContain('HIDDEN_123');
    expect.soft(text).not.toContain('~~~');
    expect.soft(text).toContain('中文交付 QA_TITLE');
    expect.soft(text).toContain(code);
    expect.soft(text).toContain('☑ 已核对');
    expect.soft(text).toContain('☐ 待核对');
    expect.soft(text).toContain('正文结束 QA_END');
    const media = zip.file(/^word\/media\/.+\.png$/u);
    expect(media).toHaveLength(1);
    expect(Buffer.from(await media[0].async('uint8array')).equals(cover)).toBe(true);
    expect(xml).toContain('<a:blip');
  });

  it('HTML 写入完整文档，保留任务状态、代码和可移交的封面', async () => {
    vi.mocked(save).mockResolvedValue('D:\\out\\稿件.html');
    const rendered = await markdownToExportHtml(source, { filePath, imageMode: 'source' });
    const result = createHtmlExportResult(source, rendered, { title: fileName });
    await exportHtmlDocument(result.clipboardHtml, fileName, undefined, filePath);
    checkWebOutput(vi.mocked(writeTextFile).mock.calls[0][1]);
  });

  it('图片拒读时不写出文件，也不启动缺图的打印任务', async () => {
    vi.mocked(save).mockResolvedValue('D:\\out\\稿件.html');
    vi.mocked(invoke).mockRejectedValue('outside document directory');
    const html = '<!doctype html><html><body><img src="./cover.png"></body></html>';
    await expect(exportHtmlDocument(html, fileName, undefined, filePath)).rejects.toThrow('cover.png');
    expect(writeTextFile).not.toHaveBeenCalled();
    vi.mocked(save).mockResolvedValue('D:\\out\\稿件.pdf');
    await expect(exportToPdf({
      content: source, filePath, fileName,
      resolvedPreviewFontFamily: 'Arial', resolvedPreviewHeadingFontFamily: 'Arial',
      previewFontSize: 16, previewLineHeight: 1.6,
    })).rejects.toThrow('cover.png');
    expect(invoke).not.toHaveBeenCalledWith('export_pdf_file', expect.anything());
    await expect(markdownToDocx(source, undefined, { filePath })).rejects.toThrow('cover.png');
  });

  it('向 PDF 打印浏览器提供可独立加载的图片和原始代码', async () => {
    vi.mocked(save).mockResolvedValue('D:\\out\\稿件.pdf');
    await exportToPdf({
      content: source, filePath, fileName,
      resolvedPreviewFontFamily: 'Arial', resolvedPreviewHeadingFontFamily: 'Arial',
      previewFontSize: 16, previewLineHeight: 1.6,
    });
    const print = vi.mocked(invoke).mock.calls.find(([command]) => command === 'export_pdf_file');
    checkWebOutput((print![1] as { html: string }).html);
  });
});
