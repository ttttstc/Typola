// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFileTabs } from './useFileTabs';
import type { OpenedFile } from '../types/document';

const fileServiceMock = vi.hoisted(() => ({
  openFile: vi.fn(),
  openPath: vi.fn(),
  saveFile: vi.fn(),
  saveFileAs: vi.fn(),
  getDocumentFingerprint: vi.fn(),
}));
const { onFileChanged } = vi.hoisted(() => ({
  onFileChanged: vi.fn(async (_handler: (payload: { path: string }) => Promise<void>) => () => undefined),
}));
const tauriCoreMock = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock('../services/fileService', () => fileServiceMock);
vi.mock('@tauri-apps/api/core', () => tauriCoreMock);
vi.mock('../services/documentWatchService', () => ({
  watchOpenedDocument: vi.fn(async () => undefined),
  unwatchOpenedDocument: vi.fn(async () => undefined),
  onFileChanged,
}));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ onCloseRequested: vi.fn(async () => () => undefined) }),
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type HookValue = ReturnType<typeof useFileTabs>;

function opened(path: string, content: string, fingerprint = { size: content.length, modifiedAt: 1, hash: content }) : OpenedFile {
  return {
    path,
    name: path.split('/').pop() ?? path,
    content,
    dirty: false,
    lastSavedContent: content,
    fileType: 'markdown',
    encoding: 'UTF-8',
    hasBom: false,
    lineEnding: 'LF',
    fingerprint,
  };
}

let disk = new Map<string, OpenedFile>();
let fingerprints = new Map<string, OpenedFile['fingerprint']>();

const noop = () => undefined;
const extractToc = () => [];

function Harness({
  onValue,
  isTauriRuntime = false,
  autoSaveEnabled = false,
  onAutoSaveError = noop,
}: {
  onValue: (value: HookValue) => void;
  isTauriRuntime?: boolean;
  autoSaveEnabled?: boolean;
  onAutoSaveError?: React.Dispatch<React.SetStateAction<string>>;
}) {
  const value = useFileTabs({
    defaultEncoding: 'UTF-8',
    autoSaveEnabled,
    isTauriRuntime,
    setToc: noop,
    setAutoSaveError: onAutoSaveError,
    setDiskChangeMessage: noop,
    setTransientMessage: noop,
    setFindVisible: noop,
    setHtmlPresentationVisible: noop,
    setRightPanelMode: noop,
    setEditorMode: noop,
    onWorkspaceRootChange: noop,
    extractToc,
  });
  onValue(value);
  return null;
}

describe('useFileTabs 保存可靠性', () => {
  let host: HTMLDivElement;
  let root: Root;
  let value!: HookValue;

  beforeEach(() => {
    disk = new Map([
      ['/docs/a.md', opened('/docs/a.md', 'A')],
      ['/docs/b.md', opened('/docs/b.md', 'B')],
    ]);
    fingerprints = new Map([...disk].map(([path, file]) => [path, file.fingerprint]));
    fileServiceMock.openPath.mockImplementation(async (path: string) => ({ ...disk.get(path)! }));
    fileServiceMock.getDocumentFingerprint.mockImplementation(async (path: string) => fingerprints.get(path));
    fileServiceMock.saveFile.mockImplementation(async (file: OpenedFile) => ({
      ...file,
      dirty: false,
      lastSavedContent: file.content,
      fingerprint: { size: file.content.length, modifiedAt: 2, hash: file.content },
    }));
    tauriCoreMock.invoke.mockReset();
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('保存 A 后切换 B，A 的延迟结果不污染当前标签', async () => {
    await act(async () => root.render(<Harness onValue={(next) => { value = next; }} />));
    await act(async () => value.handleOpenPath('/docs/a.md'));
    let resolveSave!: (file: OpenedFile) => void;
    fileServiceMock.saveFile.mockImplementationOnce(() => new Promise<OpenedFile>((resolve) => {
      resolveSave = resolve;
    }));

    let saving!: Promise<void>;
    await act(async () => {
      value.handleContentChange('A changed');
      saving = value.handleSave();
      await Promise.resolve();
    });
    await act(async () => value.handleOpenPath('/docs/b.md'));
    const snapshot = fileServiceMock.saveFile.mock.calls[0]?.[0] as OpenedFile;
    await act(async () => {
      resolveSave({ ...snapshot, dirty: false, lastSavedContent: snapshot.content });
      await saving;
    });

    expect(value.file.path).toBe('/docs/b.md');
    expect(value.file.content).toBe('B');
    expect(value.openTabs.find((tab) => tab.file.path === '/docs/a.md')?.file.dirty).toBe(false);
  });

  it('自动保存期间切换 B，A 的延迟结果不污染当前标签', async () => {
    vi.useFakeTimers();
    await act(async () => root.render(<Harness autoSaveEnabled onValue={(next) => { value = next; }} />));
    await act(async () => value.handleOpenPath('/docs/a.md'));
    let resolveSave!: () => void;
    fileServiceMock.saveFile.mockImplementationOnce((file: OpenedFile) => new Promise<OpenedFile>((resolve) => {
      resolveSave = () => resolve({ ...file, dirty: false, lastSavedContent: file.content });
    }));

    await act(async () => value.handleContentChange('A auto-saved'));
    await act(async () => {
      vi.advanceTimersByTime(800);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fileServiceMock.saveFile).toHaveBeenCalledTimes(1);

    await act(async () => value.handleOpenPath('/docs/b.md'));
    await act(async () => {
      resolveSave();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(value.file.path).toBe('/docs/b.md');
    expect(value.file.content).toBe('B');
    expect(value.openTabs.find((tab) => tab.file.path === '/docs/a.md')?.file.dirty).toBe(false);
  });

  it('自动保存短暂失败后重试，成功时保留最新内容并清除未保存状态', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const onAutoSaveError = vi.fn();
    await act(async () => root.render(<Harness autoSaveEnabled onAutoSaveError={onAutoSaveError} onValue={(next) => { value = next; }} />));
    await act(async () => value.handleOpenPath('/docs/a.md'));
    fileServiceMock.saveFile.mockRejectedValueOnce(new Error('临时写入失败'));
    await act(async () => value.handleContentChange('A 已修改'));

    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(fileServiceMock.saveFile).toHaveBeenCalledTimes(1);
    expect(value.file.dirty).toBe(true);
    expect(onAutoSaveError).toHaveBeenLastCalledWith('自动保存失败（1/3），稍后将自动重试。');

    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(fileServiceMock.saveFile).toHaveBeenCalledTimes(2);
    expect(value.file).toMatchObject({ content: 'A 已修改', lastSavedContent: 'A 已修改', dirty: false });
    expect(onAutoSaveError).toHaveBeenLastCalledWith('');
  });

  it('自动保存连续失败三次后暂停，继续编辑可恢复保存', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const onAutoSaveError = vi.fn();
    await act(async () => root.render(<Harness autoSaveEnabled onAutoSaveError={onAutoSaveError} onValue={(next) => { value = next; }} />));
    await act(async () => value.handleOpenPath('/docs/a.md'));
    fileServiceMock.saveFile.mockRejectedValueOnce(new Error('失败 1'))
      .mockRejectedValueOnce(new Error('失败 2'))
      .mockRejectedValueOnce(new Error('失败 3'));
    await act(async () => value.handleContentChange('A 已修改'));

    for (let i = 0; i < 3; i++) {
      await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    }
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(fileServiceMock.saveFile).toHaveBeenCalledTimes(3);
    expect(value.file.dirty).toBe(true);
    expect(onAutoSaveError).toHaveBeenLastCalledWith('自动保存失败，已暂停本次内容的自动重试，请手动保存或继续编辑后再试。');

    await act(async () => value.handleContentChange('A 继续修改'));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(fileServiceMock.saveFile).toHaveBeenCalledTimes(4);
    expect(value.file).toMatchObject({ content: 'A 继续修改', lastSavedContent: 'A 继续修改', dirty: false });
  });

  it('切换标签后取消旧文档尚未开始的自动保存重试', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await act(async () => root.render(<Harness autoSaveEnabled onValue={(next) => { value = next; }} />));
    await act(async () => value.handleOpenPath('/docs/a.md'));
    fileServiceMock.saveFile.mockRejectedValueOnce(new Error('临时写入失败'));
    await act(async () => value.handleContentChange('A 已修改'));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    await act(async () => value.handleOpenPath('/docs/b.md'));
    await act(async () => { await vi.advanceTimersByTimeAsync(2400); });
    expect(fileServiceMock.saveFile).toHaveBeenCalledTimes(1);
    expect(value.file.path).toBe('/docs/b.md');
    expect(value.openTabs.find((tab) => tab.file.path === '/docs/a.md')?.file.dirty).toBe(true);
  });

  it('不同标签各自暂停自动保存，切回时恢复对应提醒', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const onAutoSaveError = vi.fn();
    await act(async () => root.render(<Harness autoSaveEnabled onAutoSaveError={onAutoSaveError} onValue={(next) => { value = next; }} />));
    await act(async () => value.handleOpenPath('/docs/a.md'));
    fileServiceMock.saveFile.mockRejectedValue(new Error('写入失败'));
    await act(async () => value.handleContentChange('A 已修改'));
    for (let i = 0; i < 3; i++) {
      await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    }
    const tabA = value.activeTabId;

    await act(async () => value.handleOpenPath('/docs/b.md'));
    await act(async () => value.handleContentChange('B 已修改'));
    for (let i = 0; i < 3; i++) {
      await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    }
    expect(fileServiceMock.saveFile).toHaveBeenCalledTimes(6);
    await act(async () => value.handleSwitchTab(tabA));
    expect(value.file).toMatchObject({ path: '/docs/a.md', content: 'A 已修改', dirty: true });
    expect(value.saveVisualState).toBe('error');
    expect(onAutoSaveError).toHaveBeenLastCalledWith('自动保存失败，已暂停本次内容的自动重试，请手动保存或继续编辑后再试。');
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(fileServiceMock.saveFile).toHaveBeenCalledTimes(6);
  });

  it('保存期间继续编辑，旧快照完成后仍保留最新内容并保持 dirty', async () => {
    await act(async () => root.render(<Harness onValue={(next) => { value = next; }} />));
    await act(async () => value.handleOpenPath('/docs/a.md'));
    let resolveSave!: (file: OpenedFile) => void;
    fileServiceMock.saveFile.mockImplementationOnce((file: OpenedFile) => new Promise<OpenedFile>((resolve) => {
      resolveSave = () => resolve({ ...file, dirty: false, lastSavedContent: file.content });
    }));

    let saving!: Promise<void>;
    await act(async () => {
      value.handleContentChange('old snapshot');
      saving = value.handleSave();
      await Promise.resolve();
      value.handleContentChange('latest edit');
    });
    await act(async () => {
      resolveSave(value.file);
      await saving;
    });

    expect(value.file.content).toBe('latest edit');
    expect(value.file.lastSavedContent).toBe('old snapshot');
    expect(value.file.dirty).toBe(true);
    expect(value.saveVisualState).toBe('dirty');
  });

  it('同一路径的第二次保存等待第一次完成，避免乱序覆盖', async () => {
    await act(async () => root.render(<Harness onValue={(next) => { value = next; }} />));
    await act(async () => value.handleOpenPath('/docs/a.md'));
    const resolvers: Array<() => void> = [];
    fileServiceMock.saveFile.mockImplementation((file: OpenedFile) => new Promise<OpenedFile>((resolve) => {
      resolvers.push(() => resolve({ ...file, dirty: false, lastSavedContent: file.content }));
    }));

    let first!: Promise<void>;
    let second!: Promise<void>;
    await act(async () => {
      value.handleContentChange('first');
      first = value.handleSave();
      await Promise.resolve();
      value.handleContentChange('second');
      second = value.handleSave();
      await Promise.resolve();
    });
    expect(fileServiceMock.saveFile).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolvers[0]!();
      await first;
      await Promise.resolve();
    });
    expect(fileServiceMock.saveFile).toHaveBeenCalledTimes(2);
    await act(async () => {
      resolvers[1]!();
      await second;
    });
    expect(fileServiceMock.saveFile.mock.calls.map(([file]) => (file as OpenedFile).content)).toEqual(['first', 'second']);
  });

  it('后台干净标签重新激活前检查 fingerprint 并重载磁盘版本', async () => {
    await act(async () => root.render(<Harness isTauriRuntime onValue={(next) => { value = next; }} />));
    await act(async () => value.handleOpenPath('/docs/a.md'));
    await act(async () => value.handleOpenPath('/docs/b.md'));
    disk.set('/docs/a.md', opened('/docs/a.md', 'A from disk', { size: 11, modifiedAt: 3, hash: 'changed' }));
    fingerprints.set('/docs/a.md', disk.get('/docs/a.md')!.fingerprint);
    const aId = value.openTabs.find((tab) => tab.file.path === '/docs/a.md')!.id;

    await act(async () => {
      value.handleSwitchTab(aId);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(value.file.content).toBe('A from disk');
    expect(value.file.dirty).toBe(false);
  });

  it('重命名跨 Markdown/HTML 扩展名时同步更新 fileType', async () => {
    await act(async () => root.render(<Harness isTauriRuntime onValue={(next) => { value = next; }} />));
    await act(async () => value.handleOpenPath('/docs/a.md'));
    await act(async () => {
      value.setRenameDialog({ tabId: value.activeTabId, name: 'a.html' });
    });
    tauriCoreMock.invoke.mockResolvedValueOnce({ path: '/docs/a.html', name: 'a.html' });

    const id = value.activeTabId;
    await act(async () => value.handleConfirmRename());
    expect(value.activeTabId).toBe(id);

    expect(value.file.path).toBe('/docs/a.html');
    expect(value.file.fileType).toBe('html');
    expect(value.openTabs[0]?.file.fileType).toBe('html');
  });

  // PR #284 review 回归:大小写敏感文件系统上 /ws/Note.md 与 /ws/note.md 是两个文件,
  // 删除前者的路径不得把后者(可能带未保存修改)误判为待删除而静默关闭。
  // jsdom 环境的 userAgent 不含 Windows,documentPathKey 走大小写敏感分支。
  it('forceCloseTabsUnder 在大小写敏感平台只关闭精确匹配的标签', async () => {
    disk = new Map([
      ['/ws/Note.md', opened('/ws/Note.md', 'Upper')],
      ['/ws/note.md', opened('/ws/note.md', 'lower with edits')],
    ]);
    await act(async () => root.render(<Harness isTauriRuntime onValue={(next) => { value = next; }} />));
    await act(async () => value.handleOpenPath('/ws/Note.md'));
    await act(async () => value.handleOpenPath('/ws/note.md'));

    const upperTabId = value.openTabs.find((tab) => tab.file.path === '/ws/Note.md')!.id;
    const lowerTab = value.openTabs.find((tab) => tab.file.path === '/ws/note.md')!;

    act(() => {
      value.forceCloseTabsUnder('/ws/Note.md');
    });

    expect(value.openTabs.some((tab) => tab.id === upperTabId)).toBe(false);
    const surviving = value.openTabs.find((tab) => tab.id === lowerTab.id);
    expect(surviving?.file.path).toBe('/ws/note.md');
    expect(surviving?.file.content).toBe('lower with edits');
  });

  async function mountDesktop(autoSaveEnabled = false) {
    await act(async () => root.render(
      <Harness isTauriRuntime autoSaveEnabled={autoSaveEnabled} onValue={(next) => { value = next; }} />,
    ));
    await act(async () => value.handleOpenPath('/docs/a.md'));
  }

  function changeDisk(content: string) {
    const path = '/docs/a.md';
    disk.set(path, opened(path, content));
    fingerprints.set(path, disk.get(path)!.fingerprint);
  }

  async function triggerConflict() {
    await act(async () => value.handleContentChange('A 本地'));
    changeDisk('A 外部');
    await act(async () => onFileChanged.mock.calls.at(-1)![0]({ path: '/docs/a.md' }));
    expect(value.externalChangeConflict?.path).toBe('/docs/a.md');
  }

  it('空白页首次输入沿用编辑器身份，新建后仍可找回草稿，关闭后不沿用历史', async () => {
    await act(async () => root.render(<Harness onValue={(next) => { value = next; }} />));
    const blankId = value.editorDocumentId;
    expect(value.openTabs).toHaveLength(0);
    await act(async () => value.handleContentChange('初稿'));
    expect(value.openTabs).toHaveLength(1);
    expect(value.activeTabId).toBe(blankId);
    await act(async () => value.handleNewFile());
    expect(value.openTabs).toHaveLength(2);
    expect(value.file.path).toBe('');
    expect(value.activeTabId).not.toBe(blankId);
    await act(async () => value.handleCloseTab(value.activeTabId));
    expect(value.file.content).toBe('初稿');
    expect(value.file.dirty).toBe(true);
    await act(async () => value.handleCloseTab(value.activeTabId));
    await act(async () => value.handleUnsavedChoice('discard'));
    expect(value.openTabs).toHaveLength(0);
    expect(value.editorDocumentId).not.toBe(blankId);
  });

  it('文件树和打开对话框重复选中旧稿只激活，保留手写内容、修订和未保存标志', async () => {
    await mountDesktop();
    const id = value.activeTabId;
    await act(async () => value.handleContentChange('A 本地'));
    const revision = value.documentRevisionRef.current;
    await act(async () => value.handleOpenPath('/docs/a.md'));
    expect(value.file.content).toBe('A 本地');
    await act(async () => value.handleOpenPath('/docs/b.md'));
    fileServiceMock.openFile.mockResolvedValueOnce(disk.get('/docs/a.md'));
    await act(async () => value.handleOpen());
    expect(value.activeTabId).toBe(id);
    expect(value.file.content).toBe('A 本地');
    expect(value.file.dirty).toBe(true);
    expect(value.documentRevisionRef.current).toBe(revision);
    expect(value.openTabs).toHaveLength(2);
  });

  it('另存后原稿拥有独立身份，副本的后续修改不丢失', async () => {
    await mountDesktop();
    const id = value.activeTabId;
    const beforeSave = value.documentPathsVersion;
    fileServiceMock.saveFileAs.mockResolvedValueOnce(opened('/docs/copy.md', 'A'));
    await act(async () => value.handleSaveAs());
    expect(value.activeTabId).toBe(id);
    expect(value.documentPathsVersion).toBe(beforeSave + 1);
    await act(async () => value.handleContentChange('副本追加文字'));
    await act(async () => value.handleOpenPath('/docs/a.md'));
    expect(value.openTabs.filter((tab) => tab.id === value.activeTabId)).toHaveLength(1);
    expect(value.activeTabId).not.toBe(id);
    expect(value.file.content).toBe('A');
    expect(value.openTabs.find((tab) => tab.id === id)?.file).toMatchObject({
      path: '/docs/copy.md', content: '副本追加文字', dirty: true,
    });
  });

  it('冲突、差异和过期按钮不作用于别的稿件，返回原稿时仍须确认', async () => {
    await mountDesktop();
    await triggerConflict();
    await act(async () => value.handleViewDiff());
    expect(value.diffPreview?.hunks.map((hunk) => hunk.text)).toEqual(expect.arrayContaining(['A 本地', 'A 外部']));
    const oldAccept = value.handleAcceptExternal;
    await act(async () => value.handleOpenPath('/docs/b.md'));
    await act(async () => value.handleContentChange('B 本地'));
    expect(value.externalChangeConflict).toBeNull();
    expect(value.diffPreview).toBeNull();
    await act(async () => oldAccept());
    expect(value.file.content).toBe('B 本地');
    await act(async () => value.handleCloseTab(value.activeTabId));
    await act(async () => value.handleUnsavedChoice('discard'));
    expect(value.externalChangeConflict?.path).toBe('/docs/a.md');
    await act(async () => value.handleSave());
    expect(fileServiceMock.saveFile).not.toHaveBeenCalled();
    expect(value.file.content).toBe('A 本地');
  });

  it('采纳外部版本读取期间继续输入时，不得覆盖后续修改', async () => {
    await mountDesktop();
    await triggerConflict();
    let complete!: (file: OpenedFile) => void;
    fileServiceMock.openPath.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }));
    let accepting!: Promise<void>;
    await act(async () => { accepting = value.handleAcceptExternal(); });
    await act(async () => value.handleContentChange('A 继续改'));
    await act(async () => {
      complete(disk.get('/docs/a.md')!);
      await accepting;
    });
    expect(value.file.content).toBe('A 继续改');
    expect(value.file.dirty).toBe(true);
    expect(value.externalChangeConflict?.path).toBe('/docs/a.md');
  });

  it('冲突期间暂停自动保存，关闭时保存全部也不能覆盖', async () => {
    vi.useFakeTimers();
    await mountDesktop(true);
    await triggerConflict();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(fileServiceMock.saveFile).not.toHaveBeenCalled();
    await act(async () => value.handleOpenPath('/docs/b.md'));
    await act(async () => value.handleContentChange('B 本地'));
    let close!: Promise<boolean>;
    await act(async () => { close = value.confirmCloseWithDirtyFiles(); });
    await act(async () => value.handleUnsavedChoice('save-all'));
    expect(await close).toBe(false);
    expect(fileServiceMock.saveFile).not.toHaveBeenCalled();
    expect(value.openTabs.filter((tab) => tab.file.dirty)).toHaveLength(2);
  });

  it('关闭时保存仍在进行，后续输入不能被关掉', async () => {
    await mountDesktop();
    await act(async () => value.handleContentChange('A 本地'));
    let complete!: () => void;
    fileServiceMock.saveFile.mockImplementationOnce((file) => new Promise((resolve) => {
      complete = () => resolve({ ...file, dirty: false, lastSavedContent: file.content });
    }));
    await act(async () => value.handleCloseTab(value.activeTabId));
    await act(async () => value.handleUnsavedChoice('save'));
    await act(async () => value.handleContentChange('A 继续改'));
    await act(async () => complete());
    expect(value.file).toMatchObject({ content: 'A 继续改', dirty: true });
    expect(value.openTabs).toHaveLength(1);
  });

  it('关闭活动标签回到后台稿时检查磁盘变动', async () => {
    await mountDesktop();
    await act(async () => value.handleContentChange('A 本地'));
    await act(async () => value.handleOpenPath('/docs/b.md'));
    changeDisk('A 外部');
    await act(async () => value.handleCloseTab(value.activeTabId));
    expect(value.externalChangeConflict?.path).toBe('/docs/a.md');
    expect(value.file.content).toBe('A 本地');
  });

  it('未收到文件事件时，后端拒写进入冲突流程并保留手稿', async () => {
    await mountDesktop();
    await act(async () => value.handleContentChange('A 本地'));
    changeDisk('A 外部');
    fileServiceMock.saveFile.mockRejectedValueOnce('DOCUMENT_CONFLICT');
    await act(async () => value.handleSave());
    expect(value.file).toMatchObject({ content: 'A 本地', dirty: true });
    expect(value.externalChangeConflict?.path).toBe('/docs/a.md');
    await act(async () => value.handleKeepMine());
    expect(value.externalChangeConflict).toBeNull();
    await act(async () => value.handleSave());
    expect(fileServiceMock.saveFile.mock.calls.at(-1)![0].fingerprint).toEqual(disk.get('/docs/a.md')!.fingerprint);
  });

  it('冲突解决时必须再次确认新出现的磁盘版本，成功后才通知调用方', async () => {
    await mountDesktop();
    await triggerConflict();
    changeDisk('另一次外部修改');
    await act(async () => value.handleKeepMine());
    expect(value.externalChangeConflict?.path).toBe('/docs/a.md');
    expect(value.file.content).toBe('A 本地');
    let accepted!: boolean;
    await act(async () => { accepted = await value.handleAcceptExternal(); });
    expect(accepted).toBe(true);
    expect(value.file).toMatchObject({ content: '另一次外部修改', dirty: false });
    expect(value.externalChangeConflict).toBeNull();
  });

  it('打开原路径触发干净文稿刷新，异步读取完成时保护刚输入的内容', async () => {
    await mountDesktop();
    changeDisk('外部');
    let complete!: (file: OpenedFile) => void;
    fileServiceMock.openPath.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }));
    let reopening!: Promise<void>;
    await act(async () => { reopening = value.handleOpenPath('/docs/a.md'); });
    await act(async () => value.handleContentChange('读取中追加'));
    await act(async () => {
      complete(disk.get('/docs/a.md')!);
      await reopening;
    });
    expect(value.file).toMatchObject({ content: '读取中追加', dirty: true });
    expect(value.externalChangeConflict?.path).toBe('/docs/a.md');
  });

  it('另存选中其他已打开的目标时，原稿和目标稿都保留', async () => {
    await mountDesktop();
    await act(async () => value.handleContentChange('A 本地'));
    await act(async () => value.handleOpenPath('/docs/b.md'));
    await act(async () => value.handleContentChange('B 本地'));
    fileServiceMock.saveFileAs.mockImplementationOnce(async (file, _encoding, checkTarget) => {
      if (!checkTarget('/docs/a.md')) return file;
      disk.set('/docs/a.md', opened('/docs/a.md', file.content));
      return disk.get('/docs/a.md');
    });
    await act(async () => value.handleSaveAs());
    expect(value.getOpenTabByPath('/docs/a.md')?.file).toMatchObject({ content: 'A 本地', dirty: true });
    expect(value.file).toMatchObject({ path: '/docs/b.md', content: 'B 本地', dirty: true });
    expect(disk.get('/docs/a.md')?.content).toBe('A');
  });

  it('另存进行中拒绝将其他文档重命名到同一目标', async () => {
    await mountDesktop();
    const originalId = value.activeTabId;
    await act(async () => value.handleNewFile());
    await act(async () => value.handleContentChange('另一份草稿'));
    let finishSave!: () => void;
    fileServiceMock.saveFileAs.mockImplementationOnce(async (file, _encoding, checkTarget) => {
      expect(checkTarget('/docs/target.md')).not.toBeNull();
      return new Promise((resolve) => { finishSave = () => resolve(opened('/docs/target.md', file.content)); });
    });
    let saving!: Promise<void>;
    await act(async () => { saving = value.handleSaveAs(); await Promise.resolve(); await Promise.resolve(); });
    await act(async () => value.setRenameDialog({ tabId: originalId, name: 'target.md' }));
    await act(async () => value.handleConfirmRename());
    expect(tauriCoreMock.invoke).not.toHaveBeenCalledWith('rename_opened_document', expect.anything());
    expect(value.renameDialog?.error).toContain('正在保存');
    expect(value.getOpenTabByPath('/docs/a.md')?.file.content).toBe('A');
    await act(async () => { finishSave(); await saving; });
    expect(value.openTabs.filter((tab) => tab.file.path === '/docs/target.md')).toHaveLength(1);
    expect(value.getOpenTabByPath('/docs/target.md')?.file.content).toBe('另一份草稿');
  });

  it('重命名进行中拒绝另存到同一目标', async () => {
    await mountDesktop();
    const originalId = value.activeTabId;
    await act(async () => value.handleNewFile());
    await act(async () => value.handleContentChange('另一份草稿'));
    let finishRename!: () => void;
    tauriCoreMock.invoke.mockImplementation((command: string) => {
      if (command === 'rename_opened_document') {
        return new Promise((resolve) => { finishRename = () => resolve({ path: '/docs/target.md', name: 'target.md' }); });
      }
      return Promise.resolve(undefined);
    });
    await act(async () => value.setRenameDialog({ tabId: originalId, name: 'target.md' }));
    let renaming!: Promise<void>;
    await act(async () => { renaming = value.handleConfirmRename(); await Promise.resolve(); });
    fileServiceMock.saveFileAs.mockImplementationOnce(async (file, _encoding, checkTarget) => {
      expect(checkTarget('/docs/target.md')).toBeNull();
      return file;
    });
    await act(async () => value.handleSaveAs());
    expect(value.file).toMatchObject({ path: '', content: '另一份草稿', dirty: true });
    await act(async () => { finishRename(); await renaming; });
    expect(value.getOpenTabByPath('/docs/target.md')?.id).toBe(originalId);
    expect(value.openTabs.filter((tab) => tab.file.path === '/docs/target.md')).toHaveLength(1);
  });

  it('自动保存等待重命名，重命名失败后仍保存未修改路径的文稿', async () => {
    vi.useFakeTimers();
    await act(async () => root.render(<Harness autoSaveEnabled onValue={(next) => { value = next; }} />));
    await act(async () => value.handleOpenPath('/docs/a.md'));
    await act(async () => {
      value.setRenameDialog({ tabId: value.activeTabId, name: 'target.md' });
      value.handleContentChange('A 已修改');
    });
    let failRename!: (error: Error) => void;
    tauriCoreMock.invoke.mockImplementation((command: string) => command === 'rename_opened_document'
      ? new Promise((_resolve, reject) => { failRename = reject; }) : Promise.resolve(undefined));
    let renaming!: Promise<void>;
    await act(async () => { renaming = value.handleConfirmRename(); await Promise.resolve(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(fileServiceMock.saveFile).not.toHaveBeenCalled();
    await act(async () => { failRename(new Error('重命名失败')); await renaming; });
    expect(fileServiceMock.saveFile).toHaveBeenCalledTimes(1);
    expect(value.file).toMatchObject({ path: '/docs/a.md', content: 'A 已修改', dirty: false });
  });

  it('重命名期间手动保存，完成后把请求的内容写入新路径', async () => {
    await mountDesktop();
    await act(async () => {
      value.setRenameDialog({ tabId: value.activeTabId, name: 'target.md' });
      value.handleContentChange('A 已修改');
    });
    let finishRename!: () => void;
    tauriCoreMock.invoke.mockImplementation((command: string) => command === 'rename_opened_document'
      ? new Promise((resolve) => { finishRename = () => resolve({ path: '/docs/target.md', name: 'target.md' }); })
      : Promise.resolve(undefined));
    let renaming!: Promise<void>;
    let saving!: Promise<void>;
    await act(async () => { renaming = value.handleConfirmRename(); await Promise.resolve(); });
    await act(async () => { saving = value.handleSave(); await Promise.resolve(); });
    expect(fileServiceMock.saveFile).not.toHaveBeenCalled();
    await act(async () => { finishRename(); await renaming; await saving; });
    expect(fileServiceMock.saveFile).toHaveBeenCalledWith(expect.objectContaining({ path: '/docs/target.md', content: 'A 已修改' }));
    expect(value.file).toMatchObject({ path: '/docs/target.md', content: 'A 已修改', dirty: false });
  });

  it('重命名期间连续保存两次，按顺序把最新内容写入新路径', async () => {
    await mountDesktop();
    await act(async () => {
      value.setRenameDialog({ tabId: value.activeTabId, name: 'target.md' });
      value.handleContentChange('第一次修改');
    });
    let finishRename!: () => void;
    tauriCoreMock.invoke.mockImplementation((command: string) => command === 'rename_opened_document'
      ? new Promise((resolve) => { finishRename = () => resolve({ path: '/docs/target.md', name: 'target.md' }); })
      : Promise.resolve(undefined));
    let renaming!: Promise<void>;
    let firstSave!: Promise<void>;
    let secondSave!: Promise<void>;
    await act(async () => { renaming = value.handleConfirmRename(); await Promise.resolve(); });
    await act(async () => { firstSave = value.handleSave(); await Promise.resolve(); });
    await act(async () => value.handleContentChange('第二次修改'));
    await act(async () => { secondSave = value.handleSave(); await Promise.resolve(); });
    await act(async () => { finishRename(); await renaming; await firstSave; await secondSave; });
    expect(fileServiceMock.saveFile.mock.calls.map(([file]) => ({ path: file.path, content: file.content }))).toEqual([
      { path: '/docs/target.md', content: '第一次修改' },
      { path: '/docs/target.md', content: '第二次修改' },
    ]);
    expect(value.file).toMatchObject({ path: '/docs/target.md', content: '第二次修改', dirty: false });
  });

  it('重命名期间先保存再另存，仍可写入选定副本', async () => {
    await mountDesktop();
    await act(async () => {
      value.setRenameDialog({ tabId: value.activeTabId, name: 'target.md' });
      value.handleContentChange('草稿');
    });
    let finishRename!: () => void;
    tauriCoreMock.invoke.mockImplementation((command: string) => command === 'rename_opened_document'
      ? new Promise((resolve) => { finishRename = () => resolve({ path: '/docs/target.md', name: 'target.md' }); })
      : Promise.resolve(undefined));
    let renaming!: Promise<void>;
    let saving!: Promise<void>;
    let savingAs!: Promise<void>;
    await act(async () => { renaming = value.handleConfirmRename(); await Promise.resolve(); });
    await act(async () => { saving = value.handleSave(); await Promise.resolve(); });
    fileServiceMock.saveFileAs.mockImplementationOnce(async (file, _encoding, checkTarget) => {
      expect(checkTarget('/docs/copy.md')).not.toBeNull();
      return opened('/docs/copy.md', file.content);
    });
    await act(async () => { savingAs = value.handleSaveAs(); await Promise.resolve(); });
    await act(async () => { finishRename(); await renaming; await saving; await savingAs; });
    expect(fileServiceMock.saveFileAs).toHaveBeenCalledTimes(1);
    expect(value.file).toMatchObject({ path: '/docs/copy.md', content: '草稿', dirty: false });
  });

  it('普通保存失败可以手动重试，失败不改正文或未保存标记', async () => {
    await mountDesktop();
    await act(async () => value.handleContentChange('A 本地'));
    fileServiceMock.saveFile.mockRejectedValueOnce(new Error('磁盘空间不足'));
    await act(async () => { await expect(value.handleSave()).rejects.toThrow('磁盘空间不足'); });
    expect(value.file).toMatchObject({ content: 'A 本地', dirty: true });
    expect(value.saveVisualState).toBe('error');
    await act(async () => value.handleSave());
    expect(value.saveVisualState).toBe('saved');
    expect(value.file).toMatchObject({ content: 'A 本地', dirty: false });
  });

  it('关闭后重开同一路径获得新文稿身份，旧文稿延迟读取不能覆盖新手稿', async () => {
    await mountDesktop();
    const id = value.activeTabId;
    changeDisk('外部');
    let complete!: (file: OpenedFile) => void;
    fileServiceMock.openPath.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }));
    let reading!: Promise<void>;
    await act(async () => { reading = onFileChanged.mock.calls.at(-1)![0]({ path: '/docs/a.md' }); });
    expect(complete).toBeTypeOf('function');
    await act(async () => value.handleCloseTab(id));
    await act(async () => value.handleOpenPath('/docs/a.md'));
    expect(value.activeTabId).not.toBe(id);
    await act(async () => value.handleContentChange('新手稿'));
    await act(async () => {
      complete(opened('/docs/a.md', '早已过期的版本'));
      await reading;
    });
    expect(value.file).toMatchObject({ content: '新手稿', dirty: true });
    expect(value.externalChangeConflict).toBeNull();
  });
});
