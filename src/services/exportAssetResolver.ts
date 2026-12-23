import { invoke } from '@tauri-apps/api/core';

export type ExportImage = {
  data: Uint8Array<ArrayBuffer>;
  type: 'png' | 'jpg' | 'gif' | 'bmp' | 'webp';
};

export class ExportImageError extends Error {}

export function isRemoteExportImage(src: string): boolean {
  if (!/^(?:https?:)?\/\//iu.test(src)) return false;
  const url = new URL(src, 'https://localhost/');
  return url.hostname !== 'asset.localhost';
}

export async function readExportImage(documentPath: string | undefined, rawSrc: string): Promise<ExportImage> {
  if (!documentPath) throw new ExportImageError('请先保存文稿，再导出本地图片。');
  let src: string;
  try {
    src = decodeURIComponent(rawSrc.split(/[?#]/u, 1)[0]).replaceAll('\\', '/');
  } catch {
    throw new ExportImageError('图片路径编码无效，请检查文稿中的图片地址。');
  }
  if (!src || src.startsWith('/') || src.includes(':') || src.split('/').includes('..')) {
    throw new ExportImageError('请使用文稿目录内图片的相对路径。');
  }
  const ext = src.slice(src.lastIndexOf('.') + 1).toLowerCase();
  const type = ext === 'jpeg' ? 'jpg' : ext;
  if (type !== 'png' && type !== 'jpg' && type !== 'gif' && type !== 'bmp' && type !== 'webp') {
    throw new ExportImageError(`不支持导出图片“${src}”，请使用 PNG、JPEG、GIF、BMP 或 WebP。`);
  }
  try {
    const bytes = await invoke<ArrayBuffer>('read_export_image', { documentPath, src });
    return { data: new Uint8Array(bytes), type };
  } catch (cause) {
    throw new ExportImageError(`无法读取图片“${src}”。请检查文件位置、格式和大小。`, { cause });
  }
}

function toDataUrl({ data, type }: ExportImage): Promise<string> {
  const reader = new FileReader();
  return new Promise((resolve, reject) => {
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob([data], { type: `image/${type === 'jpg' ? 'jpeg' : type}` }));
  });
}

export async function embedExportImages(html: string, documentPath?: string): Promise<string> {
  if (!/<img\b/iu.test(html)) return html;
  // 无浏览上下文的文档只重写 src，不触发远程图片加载。
  const doc = document.implementation.createHTMLDocument();
  const body = html.match(/^([\s\S]*?<body\b[^>]*>)([\s\S]*)(<\/body>[\s\S]*)$/iu);
  doc.body.innerHTML = body?.[2] ?? html;
  const cache = new Map<string, string>();
  for (const image of doc.images) {
    const src = image.getAttribute('src')?.trim();
    if (!src || /^data:image\//iu.test(src) || isRemoteExportImage(src)) continue;
    const url = cache.get(src) ?? await toDataUrl(await readExportImage(documentPath, src));
    cache.set(src, url);
    image.setAttribute('src', url);
  }
  return body ? body[1] + doc.body.innerHTML + body[3] : doc.body.innerHTML;
}
