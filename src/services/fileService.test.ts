// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openFolder, openPath, saveFile, saveFileAs } from './fileService';
import type { OpenedFile } from '../types/document';

const tauriCoreMock = vi.hoisted(() => ({
  invoke: vi.fn(),
}));

const tauriFsMock = vi.hoisted(() => ({
  readTextFile: vi.fn(),
  readFile: vi.fn(),
  writeTextFile: vi.fn(),
}));

const dialogMock = vi.hoisted(() => ({
  open: vi.fn(),
  save: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => tauriCoreMock);

vi.mock('@tauri-apps/plugin-fs', () => tauriFsMock);

vi.mock('@tauri-apps/plugin-dialog', () => dialogMock);

function bytesOf(value: string): number[] {
  return Array.from(new TextEncoder().encode(value));
}

function snapshotOf(content: string): ArrayBuffer {
  const bytes = bytesOf(content);
  const header = bytesOf(JSON.stringify({ size: bytes.length, modifiedAt: 1, hash: 'hash' }));
  const result = new Uint8Array(4 + header.length + bytes.length);
  new DataView(result.buffer).setUint32(0, header.length, true);
  result.set(header, 4);
  result.set(bytes, 4 + header.length);
  return result.buffer;
}

describe('fileService', () => {
  afterEach(() => {
    delete (window as typeof window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    vi.clearAllMocks();
  });

  it('reads desktop-opened Markdown paths through the backend in Tauri runtime', async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', {
      configurable: true,
      value: {},
    });
    tauriCoreMock.invoke.mockImplementation(async (command: string) => (
      command === 'read_opened_document_snapshot'
        ? snapshotOf('# 双击打开\n正文')
        : { size: 20, modifiedAt: 1, hash: 'hash' }
    ));
    tauriFsMock.readTextFile.mockRejectedValue(new Error('frontend fs scope denied'));

    const opened = await openPath('/Users/demo/双击打开.md', 'UTF-8');

    expect(tauriCoreMock.invoke).toHaveBeenCalledWith('read_opened_document_snapshot', {
      path: '/Users/demo/双击打开.md',
    });
    expect(tauriFsMock.readTextFile).not.toHaveBeenCalled();
    expect(opened).toMatchObject({
      path: '/Users/demo/双击打开.md',
      name: '双击打开.md',
      content: '# 双击打开\n正文',
      dirty: false,
      lastSavedContent: '# 双击打开\n正文',
      fileType: 'markdown',
      encoding: 'UTF-8',
      hasBom: false,
      lineEnding: 'LF',
    });
    expect(opened.fingerprint).toEqual({ size: bytesOf('# 双击打开\n正文').length, modifiedAt: 1, hash: 'hash' });
  });

  it('openFolder: read_first_level_openable + filter + skip bad files', async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', {
      configurable: true,
      value: {},
    });
    dialogMock.open.mockResolvedValueOnce(['/tmp/sample-dir']);
    tauriCoreMock.invoke.mockImplementation(async (cmd: string, args: { dir?: string; path?: string }) => {
      if (cmd === 'read_first_level_openable') {
        return [`${args.dir}/good.md`, `${args.dir}/nested.txt`, `${args.dir}/doc.html`];
      }
      if (cmd === 'read_opened_document_snapshot') {
        const p = args.path ?? '';
        if (p.endsWith('good.md')) return snapshotOf('# good');
        if (p.endsWith('doc.html')) return snapshotOf('<p>doc</p>');
        throw new Error('not supported');
      }
      return undefined;
    });
    const result = await openFolder('UTF-8');
    expect(result).toHaveLength(2);
    expect(result.map((r) => r.path)).toContain('/tmp/sample-dir/good.md');
    expect(result.map((r) => r.path)).toContain('/tmp/sample-dir/doc.html');
  });

  it('openFolder: returns empty when dialog cancelled', async () => {
    dialogMock.open.mockResolvedValueOnce(null);
    expect(await openFolder('UTF-8')).toEqual([]);
  });

  it('records UTF-8 BOM and CRLF metadata without leaking BOM into editor content', async () => {
    tauriFsMock.readFile.mockResolvedValue(new Uint8Array([
      0xef, 0xbb, 0xbf,
      ...Array.from(new TextEncoder().encode('第一行\r\n第二行')),
    ]));

    const opened = await openPath('/tmp/format.md', 'UTF-8');

    expect(opened.content).toBe('第一行\n第二行');
    expect(opened.lastSavedContent).toBe('第一行\n第二行');
    expect(opened.hasBom).toBe(true);
    expect(opened.lineEnding).toBe('CRLF');
    expect(opened.encoding).toBe('UTF-8');
  });

  it('keeps browser/test fallback on the filesystem plugin outside Tauri runtime', async () => {
    tauriFsMock.readFile.mockResolvedValue(new TextEncoder().encode('# 手动打开'));

    const opened = await openPath('/tmp/manual.md', 'UTF-8');

    expect(tauriCoreMock.invoke).not.toHaveBeenCalled();
    expect(tauriFsMock.readFile).toHaveBeenCalledWith('/tmp/manual.md');
    expect(opened.content).toBe('# 手动打开');
  });

  it('saves existing Markdown files through the backend in Tauri runtime', async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', {
      configurable: true,
      value: {},
    });
    tauriCoreMock.invoke.mockResolvedValue(undefined);
    tauriFsMock.writeTextFile.mockRejectedValue(new Error('frontend fs scope denied'));
    const file: OpenedFile = {
      path: '/Users/demo/双击打开.md',
      name: '双击打开.md',
      content: '# 修改后',
      dirty: true,
      lastSavedContent: '# 修改前',
      fileType: 'markdown',
      fingerprint: { size: 87, modifiedAt: 11, hash: 'original' },
    };

    const saved = await saveFile(file);

    expect(tauriCoreMock.invoke).toHaveBeenCalledWith('write_opened_document', {
      request: {
        path: '/Users/demo/双击打开.md',
        content: '# 修改后',
        encoding: 'UTF-8',
        hasBom: false,
        lineEnding: 'LF',
        expectedFingerprint: file.fingerprint,
      },
    });
    expect(tauriFsMock.writeTextFile).not.toHaveBeenCalled();
    expect(saved.dirty).toBe(false);
    expect(saved.lastSavedContent).toBe('# 修改后');
  });

  it('从同一份快照取得正文和指纹，编辑器使用 LF，保存恢复 BOM 与 CRLF', async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
    tauriCoreMock.invoke.mockResolvedValueOnce(snapshotOf('\ufeffabc\r\nXYZ'));
    const opened = await openPath('/tmp/format.md');
    expect(opened).toMatchObject({ content: 'abc\nXYZ', lastSavedContent: 'abc\nXYZ', lineEnding: 'CRLF', hasBom: true });
    expect(tauriCoreMock.invoke).toHaveBeenCalledTimes(1);
    await saveFile({ ...opened, content: 'abc\nXYZ\n第三行' });
    expect(tauriCoreMock.invoke).toHaveBeenCalledWith('write_opened_document', {
      request: expect.objectContaining({
        content: 'abc\r\nXYZ\r\n第三行', hasBom: true, lineEnding: 'CRLF', expectedFingerprint: opened.fingerprint,
      }),
    });
  });

  it('纯 CR 文档编辑后保存仍使用原有换行', async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
    tauriCoreMock.invoke.mockResolvedValueOnce(snapshotOf('第一行\r第二行'));
    const opened = await openPath('/tmp/cr.md');
    expect(opened).toMatchObject({ content: '第一行\n第二行', lineEnding: 'CR' });
    tauriCoreMock.invoke.mockResolvedValueOnce({ size: 1, modifiedAt: 2, hash: 'next' });
    await saveFile({ ...opened, content: '第一行\n第二行\n新增', dirty: true });
    expect(tauriCoreMock.invoke).toHaveBeenLastCalledWith('write_opened_document', {
      request: expect.objectContaining({
        content: '第一行\r第二行\r新增', lineEnding: 'CR', expectedFingerprint: opened.fingerprint,
      }),
    });
  });

  it('指纹与原始字节长度不符的快照不能打开', async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
    tauriCoreMock.invoke.mockResolvedValueOnce(snapshotOf('abc').slice(0, -1));
    await expect(openPath('/tmp/partial.md')).rejects.toThrow('文档快照不完整');
  });

  it('没有可验证的磁盘指纹时阻止普通保存，避免无条件覆盖', async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
    tauriCoreMock.invoke.mockResolvedValueOnce(snapshotOf('abc'));
    const file = await openPath('/tmp/changed.md');
    await expect(saveFile({ ...file, fingerprint: undefined })).rejects.toThrow('DOCUMENT_CONFLICT');
    expect(tauriCoreMock.invoke).toHaveBeenCalledTimes(1);
  });

  it('另存对话框取消或目标守卫拒绝时不向磁盘写入', async () => {
    tauriFsMock.readFile.mockResolvedValue(new TextEncoder().encode('abc'));
    const file = await openPath('/tmp/changed.md');
    dialogMock.save.mockResolvedValueOnce(null).mockResolvedValueOnce('/tmp/other.md');
    expect(await saveFileAs(file)).toBe(file);
    expect(await saveFileAs(file, 'UTF-8', () => null)).toBe(file);
    expect(tauriFsMock.writeTextFile).not.toHaveBeenCalled();
  });

  it('浏览器回退写入同样校验磁盘内容，并保留 UTF-8 BOM 与 CRLF', async () => {
    const bytes = new TextEncoder().encode('\ufeffabc\r\nXYZ');
    tauriFsMock.readFile.mockResolvedValue(bytes);
    const file = await openPath('/tmp/changed.md');
    tauriFsMock.readFile.mockResolvedValueOnce(new TextEncoder().encode('外部修改'));
    await expect(saveFile(file)).rejects.toThrow('DOCUMENT_CONFLICT');
    expect(tauriFsMock.writeTextFile).not.toHaveBeenCalled();
    tauriFsMock.writeTextFile.mockResolvedValueOnce(undefined);
    await saveFile(file);
    expect(tauriFsMock.writeTextFile).toHaveBeenCalledWith('/tmp/changed.md', '\ufeffabc\r\nXYZ');
  });
});
