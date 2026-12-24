import { afterEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { embedExportImages, readExportImage } from './exportAssetResolver';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const documentPath = 'D:\\文稿\\交付.md';

describe('导出图片', () => {
  afterEach(() => {
    vi.resetAllMocks();
    vi.unstubAllGlobals();
  });

  it('按文稿路径读取图片，解码一次，同名图片分别嵌入，不请求远程图片', async () => {
    vi.stubGlobal('fetch', vi.fn());
    vi.mocked(invoke)
      .mockResolvedValueOnce(Uint8Array.of(1, 2, 3).buffer)
      .mockResolvedValueOnce(Uint8Array.of(4, 5, 6).buffer);
    const html = await embedExportImages([
      '<!doctype html><html><head><title>标题</title></head><body>',
      '<img src="./a/%E5%9B%BE%20%2520.png?x#fragment"><img src="./b/图 %20.png">',
      '<img src="https://example.com/a.png"><img src="data:image/png;base64,AA==">',
      '</body></html>',
    ].join(''), documentPath);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenNthCalledWith(1, 'read_export_image', { documentPath, src: './a/图 %20.png' });
    expect(invoke).toHaveBeenNthCalledWith(2, 'read_export_image', { documentPath, src: './b/图  .png' });
    expect(html).toContain('src="data:image/png;base64,AQID"');
    expect(html).toContain('src="data:image/png;base64,BAUG"');
    expect(html).toContain('https://example.com/a.png');
    expect(html).toContain('data:image/png;base64,AA==');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    '../外部.png', '%2E%2E%2F外部.png', '/images/图.png', 'C:\\images\\图.png',
    '\\\\server\\share\\a.png', 'file:///C:/a.png', 'asset://localhost/test.png',
    'https://asset.localhost/D%3A%5Ctest.png', '非图片.txt',
  ])('不将非文稿内图片 %s 传给文件读取命令', async (src) => {
    await expect(readExportImage(documentPath, src)).rejects.toThrow();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('本地图片读取失败时中止导出，不遗留破图', async () => {
    vi.mocked(invoke).mockRejectedValue('denied');
    await expect(embedExportImages('<img src="./cover.png">', documentPath)).rejects.toThrow('cover.png');
  });
});
