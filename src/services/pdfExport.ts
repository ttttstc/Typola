/**
 * PDF 导出 —— 使用系统 Chrome/Edge 无头浏览器渲染（fork 自 markra）。
 * 先通过统一 Markdown export renderer 渲染 markdown → HTML，再包装为独立 HTML 文档，
 * 交给 Rust 后端用系统浏览器执行 print-to-pdf。
 */
import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import { buildPdfHtmlDocument, exportFileName } from './pdfExportStyles';
import { resolveDefaultExportPath, createExportFileName } from './exportPathService';
import { embedExportImages } from './exportAssetResolver';
import { markdownToExportHtml } from './markdownExportRenderer';

export type PdfExportOptions = {
  content: string;
  fileName: string;
  filePath?: string;
  resolvedPreviewFontFamily: string;
  resolvedPreviewHeadingFontFamily: string;
  previewFontSize: number;
  previewLineHeight: number;
};

export function pdfExportFileName(input: string): string {
  return exportFileName(input, 'pdf');
}

export function createPdfExportFileName(input: string): string {
  const base = input.trim() || 'document';
  if (/\.pdf$/i.test(base)) return base;
  return base.replace(/\.(md|markdown|html|htm)$/iu, '') + '.pdf';
}

/**
 * 渲染 markdown 为独立 HTML 文档，交给系统浏览器导出 PDF。
 */
async function renderExportHtml(options: PdfExportOptions): Promise<string> {
  const bodyHtml = await markdownToExportHtml(options.content, {
    imageMode: 'source',
  });
  return embedExportImages(buildPdfHtmlDocument(bodyHtml, options.fileName), options.filePath);
}

/**
 * 导出 PDF：渲染 markdown 后让用户选择目标文件夹和文件名，再调用系统浏览器导出。
 */
export async function exportToPdf(
  options: PdfExportOptions,
  onProgress?: (progress: number, detail: string) => void,
): Promise<string | null> {
  // 先确认目标位置，取消时不做昂贵的 Mermaid/图片渲染。
  onProgress?.(5, '选择保存位置');
  const defaultPath = await resolveDefaultExportPath({
    fileName: createExportFileName(options.fileName, 'pdf'),
    filePath: options.filePath,
    extension: 'pdf',
  });
  const targetPath = await save({
    defaultPath,
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (!targetPath) return null;

  onProgress?.(18, '解析 Markdown 与本地资源');
  const html = await renderExportHtml(options);
  onProgress?.(62, '完成页面排版');

  // 交给 Rust 后端用系统浏览器导出。
  onProgress?.(72, '生成 PDF 页面');
  await invoke('export_pdf_file', { path: targetPath, html });
  onProgress?.(100, 'PDF 文件已写入');
  return targetPath;
}
