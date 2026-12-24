import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { DocumentFingerprint, OpenedFile, TocItem } from '../types/document';
import { createEmptyFile } from '../types/document';
import type { DefaultEncoding } from '../services/settingsService';
import { setLastOpenedPath } from '../services/settingsService';
import { addRecentFile, removeRecentFile } from '../services/recentFilesService';
import { messageDialog } from '../services/dialogService';
import type { UnsavedDecision } from '../components/UnsavedChangesDialog';
import type { EditorMode } from '../components/Toolbar';
import type { RightPanelMode } from './useRightPanel';

export type OpenFileTab = {
  id: string;
  file: OpenedFile;
};

export type SaveVisualState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';
export type DocumentChangeIntent = {
  kind: 'open' | 'open-folder' | 'new' | 'switch-tab' | 'close-tab';
  targetPath?: string;
};

type DocumentTab = OpenFileTab & {
  revision: number;
  conflict?: { path: string; ts: number; fingerprint?: DocumentFingerprint };
};

type SelfWriteState = {
  path: string;
  fingerprint?: DocumentFingerprint;
  at: number;
};

type DiffPreview = {
  path: string;
  hunks: import('../services/textDiffService').DiffHunk[];
} | null;

type UseFileTabsOptions = {
  defaultEncoding: DefaultEncoding;
  autoSaveEnabled: boolean;
  isTauriRuntime: boolean;
  setToc: Dispatch<SetStateAction<TocItem[]>>;
  setAutoSaveError: Dispatch<SetStateAction<string>>;
  setDiskChangeMessage: Dispatch<SetStateAction<string>>;
  setTransientMessage: Dispatch<SetStateAction<string>>;
  setFindVisible: Dispatch<SetStateAction<boolean>>;
  setHtmlPresentationVisible: Dispatch<SetStateAction<boolean>>;
  setRightPanelMode: Dispatch<SetStateAction<RightPanelMode>>;
  setEditorMode: Dispatch<SetStateAction<EditorMode>>;
  onWorkspaceRootChange?: (path: string) => void;
  extractToc: (content: string) => TocItem[];
  beforeDocumentChangeRef?: MutableRefObject<(intent: DocumentChangeIntent) => Promise<boolean>>;
};

type UseFileTabsResult = {
  file: OpenedFile;
  editorDocumentId: string;
  documentPathsVersion: number;
  getOpenTabByPath: (path: string) => OpenFileTab | undefined;
  openTabs: OpenFileTab[];
  activeTabId: string;
  fileRef: MutableRefObject<OpenedFile>;
  documentRevisionRef: MutableRefObject<number>;
  lastSelfWriteRef: MutableRefObject<SelfWriteState>;
  dirtyPaths: Set<string>;
  saveVisualState: SaveVisualState;
  shouldShowTabbar: boolean;
  unsavedDialog: { message: string; allowSaveAll?: boolean; allowDiscardAll?: boolean } | null;
  renameDialog: { tabId: string; name: string; error?: string } | null;
  setRenameDialog: Dispatch<SetStateAction<{ tabId: string; name: string; error?: string } | null>>;
  externalChangeConflict: { path: string; ts: number } | null;
  diffPreview: DiffPreview;
  setDiffPreview: Dispatch<SetStateAction<DiffPreview>>;
  handleUnsavedChoice: (decision: UnsavedDecision) => void;
  confirmCloseWithDirtyFiles: () => Promise<boolean>;
  handleOpen: () => Promise<void>;
  handleOpenFolder: () => Promise<void>;
  handleNewFile: () => void;
  handleOpenPath: (path: string) => Promise<void>;
  handleSwitchTab: (tabId: string) => void;
  handleCloseTab: (tabId: string) => void;
  forceCloseTabsUnder: (deletedPath: string) => void;
  handleRequestRename: (tabId?: string) => void;
  handleConfirmRename: () => Promise<void>;
  handleSave: () => Promise<void>;
  handleSaveAs: () => Promise<void>;
  handleContentChange: (value: string, origin?: 'table-format') => void;
  handleViewDiff: () => Promise<void>;
  handleAcceptExternal: () => Promise<boolean>;
  handleKeepMine: () => Promise<void>;
};

function sameDocumentPath(a: string, b: string): boolean {
  return documentPathKey(a) === documentPathKey(b);
}

// PR #284 review:路径比较仅统一分隔符;大小写只在 Windows(大小写不敏感文件系统)折叠,
// Linux/macOS 上 /ws/Foo 与 /ws/foo 是两个不同文件,无条件 toLowerCase 会误匹配。
const PATH_KEY_CASE_INSENSITIVE = typeof navigator !== 'undefined'
  && /windows/i.test(navigator.userAgent);

function documentPathKey(path: string): string {
  const normalized = path.replace(/\\/g, '/');
  return PATH_KEY_CASE_INSENSITIVE ? normalized.toLowerCase() : normalized;
}

function createTab(file: OpenedFile): DocumentTab {
  return { id: crypto.randomUUID(), file, revision: 0 };
}

function sameFingerprint(a?: DocumentFingerprint, b?: DocumentFingerprint): boolean {
  return !!a && !!b && a.size === b.size && a.hash === b.hash;
}

function fileTypeForName(name: string): OpenedFile['fileType'] {
  const ext = name.split('.').pop()?.toLowerCase();
  if (ext === 'docx') return 'docx';
  if (ext === 'html' || ext === 'htm') return 'html';
  return 'markdown';
}

function autoSaveFailureMessage(count: number): string {
  return count >= 3
    ? '自动保存失败，已暂停本次内容的自动重试，请手动保存或继续编辑后再试。'
    : `自动保存失败（${count}/3），稍后将自动重试。`;
}

function dirname(path: string): string {
  const normalized = path.replace(/\\/g, '/');
  const index = normalized.lastIndexOf('/');
  return index >= 0 ? path.slice(0, index) : '';
}

// 打开/另存文档时把它的目录加入 asset protocol scope,允许 webview 渲染该目录的本地图片。
// 失败不阻断流程(权限或非 Tauri 环境)。
async function allowAssetDirectoryForPath(path: string): Promise<void> {
  const dir = dirname(path);
  if (!dir || !('__TAURI_INTERNALS__' in window)) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('allow_asset_directory', { dir });
  } catch (error) {
    console.warn('Failed to allow asset directory:', error);
  }
}

export function useFileTabs({
  defaultEncoding,
  autoSaveEnabled,
  isTauriRuntime,
  setToc,
  setAutoSaveError,
  setDiskChangeMessage,
  setTransientMessage,
  setFindVisible,
  setHtmlPresentationVisible,
  setRightPanelMode,
  setEditorMode,
  onWorkspaceRootChange,
  extractToc,
  beforeDocumentChangeRef,
}: UseFileTabsOptions): UseFileTabsResult {
  // 空白页先拥有编辑器身份，首次编辑再把同一份文稿放入标签栏。
  const [documentPathsVersion, setDocumentPathsVersion] = useState(0);
  const [session, setSession] = useState(() => ({
    tabs: [] as DocumentTab[],
    active: createTab(createEmptyFile()),
  }));
  const sessionRef = useRef(session);
  const { active, tabs: openTabs } = session;
  const { file, id: editorDocumentId } = active;
  const activeTabId = openTabs.length ? editorDocumentId : '';
  const externalChangeConflict = active.conflict ?? null;
  const fileRef = useRef(file);
  const documentRevisionRef = useRef(0);
  const defaultEncodingRef = useRef(defaultEncoding);
  const autoSaveFailuresRef = useRef(new Map<string, { revision: number; count: number }>());
  const lastSelfWriteRef = useRef<SelfWriteState>({ path: '', at: 0 });
  const saveQueuesRef = useRef(new Map<string, Promise<void>>());
  const saveTargetsRef = useRef(new Set<string>());
  const renameReservationsRef = useRef(new Map<string, Promise<string | undefined>>());
  const [saveVisualState, setSaveVisualState] = useState<SaveVisualState>('idle');
  const saveVisualTimerRef = useRef<number | null>(null);
  const untitledCounterRef = useRef(1);
  const windowCloseInProgressRef = useRef(false);
  const unsavedResolverRef = useRef<((decision: UnsavedDecision) => void) | null>(null);

  const [unsavedDialog, setUnsavedDialog] = useState<{
    message: string;
    allowSaveAll?: boolean;
    allowDiscardAll?: boolean;
  } | null>(null);
  const [renameDialog, setRenameDialog] = useState<{ tabId: string; name: string; error?: string } | null>(null);
  const [diffPreview, setDiffPreview] = useState<DiffPreview>(null);

  const canChangeDocument = useCallback(async (intent: DocumentChangeIntent) => {
    const targetPath = intent.targetPath;
    if (targetPath && fileRef.current.path && sameDocumentPath(targetPath, fileRef.current.path)) return true;
    return beforeDocumentChangeRef ? beforeDocumentChangeRef.current(intent) : true;
  }, [beforeDocumentChangeRef]);

  const getTab = useCallback((id: string) => {
    const { active, tabs } = sessionRef.current;
    return active.id === id ? active : tabs.find((tab) => tab.id === id);
  }, []);

  const getOpenTabByPath = useCallback((path: string) => (
    sessionRef.current.tabs.find((tab) => !!path && sameDocumentPath(path, tab.file.path))
  ), []);

  const publish = useCallback((tabs: DocumentTab[], active: DocumentTab) => {
    if (sessionRef.current.active !== active) setDiffPreview(null);
    const next = { tabs, active };
    sessionRef.current = next;
    fileRef.current = active.file;
    documentRevisionRef.current = active.revision;
    setSession(next);
  }, []);

  const updateTab = useCallback((tab: DocumentTab) => {
    const { tabs, active } = sessionRef.current;
    const updated = tabs.length ? tabs.map((item) => item.id === tab.id ? tab : item) : [tab];
    publish(updated, active.id === tab.id ? tab : active);
  }, [publish]);

  useEffect(() => {
    defaultEncodingRef.current = defaultEncoding;
  }, [defaultEncoding]);

  useEffect(() => {
    return () => {
      if (saveVisualTimerRef.current !== null) {
        window.clearTimeout(saveVisualTimerRef.current);
        saveVisualTimerRef.current = null;
      }
    };
  }, []);

  const clearSaveVisualTimer = useCallback(() => {
    if (saveVisualTimerRef.current !== null) {
      window.clearTimeout(saveVisualTimerRef.current);
      saveVisualTimerRef.current = null;
    }
  }, []);

  const markSavedSoon = useCallback(() => {
    clearSaveVisualTimer();
    setSaveVisualState('saved');
    saveVisualTimerRef.current = window.setTimeout(() => {
      setSaveVisualState('idle');
      saveVisualTimerRef.current = null;
    }, 900);
  }, [clearSaveVisualTimer]);

  const showTab = useCallback((tab: DocumentTab, tabs: DocumentTab[]) => {
    publish(tabs, tab);
    clearSaveVisualTimer();
    const { file } = tab;
    const failure = autoSaveFailuresRef.current.get(tab.id);
    const autoSaveError = autoSaveEnabled && file.dirty && !tab.conflict && failure?.revision === tab.revision
      ? autoSaveFailureMessage(failure.count) : '';
    setSaveVisualState(autoSaveError ? 'error' : file.dirty ? 'dirty' : 'idle');
    setToc(file.fileType === 'docx' ? [] : extractToc(file.content));
    setDiskChangeMessage('');
    setTransientMessage('');
    setAutoSaveError(autoSaveError);
    setFindVisible(false);
    setHtmlPresentationVisible(file.fileType === 'html');
    if (file.fileType === 'docx') setRightPanelMode('none');
  }, [
    autoSaveEnabled, clearSaveVisualTimer, extractToc, publish, setAutoSaveError, setDiskChangeMessage,
    setFindVisible, setHtmlPresentationVisible, setRightPanelMode, setToc, setTransientMessage,
  ]);

  const reportConflict = useCallback((tab: DocumentTab, fingerprint?: DocumentFingerprint) => {
    updateTab({ ...tab, conflict: { path: tab.file.path, ts: Date.now(), fingerprint } });
    if (sessionRef.current.active.id === tab.id) {
      clearSaveVisualTimer();
      setSaveVisualState(tab.file.dirty ? 'dirty' : 'idle');
    }
  }, [clearSaveVisualTimer, updateTab]);

  const reloadTab = useCallback((tab: DocumentTab, opened: OpenedFile) => {
    autoSaveFailuresRef.current.delete(tab.id);
    updateTab({ id: tab.id, revision: tab.revision + 1, file: opened });
    if (sessionRef.current.active.id !== tab.id) return;
    clearSaveVisualTimer();
    setSaveVisualState('idle');
    setToc(opened.fileType === 'docx' ? [] : extractToc(opened.content));
    setDiskChangeMessage('');
    setAutoSaveError('');
  }, [clearSaveVisualTimer, extractToc, setAutoSaveError, setDiskChangeMessage, setToc, updateTab]);

  const checkDisk = useCallback(async (id: string) => {
    if (!isTauriRuntime) return;
    const pending = saveQueuesRef.current.get(id);
    if (pending) await pending;
    const tab = getTab(id);
    if (!tab?.file.path) return;
    const { path, fingerprint, encoding } = tab.file;
    const unchangedBase = () => {
      const current = getTab(id);
      if (current?.file.path === path && current.file.fingerprint === fingerprint) return current;
    };
    try {
      const { getDocumentFingerprint, openPath } = await import('../services/fileService');
      const disk = await getDocumentFingerprint(path);
      const current = unchangedBase();
      if (!current || sameFingerprint(disk, fingerprint)) return;
      if (current.file.dirty || current.conflict) {
        if (!sameFingerprint(disk, current.conflict?.fingerprint)) reportConflict(current, disk);
        return;
      }
      const opened = await openPath(path, encoding ?? defaultEncodingRef.current);
      const latest = unchangedBase();
      if (!latest) return;
      if (latest.file.dirty || latest.conflict) {
        reportConflict(latest, opened.fingerprint);
        return;
      }
      reloadTab(latest, opened);
      if (sessionRef.current.active.id === id) setTransientMessage('已自动从磁盘重新加载。');
    } catch (error) {
      const current = unchangedBase();
      if (!current) return;
      if (current.file.dirty) reportConflict(current);
      if (sessionRef.current.active.id === id) {
        setDiskChangeMessage(`检查磁盘文件失败：${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }, [getTab, isTauriRuntime, reloadTab, reportConflict, setDiskChangeMessage, setTransientMessage]);

  const activateTab = useCallback(async (tab: DocumentTab) => {
    if (sessionRef.current.active.id !== tab.id) showTab(tab, sessionRef.current.tabs);
    if (tab.file.path) await checkDisk(tab.id);
  }, [checkDisk, showTab]);

  const applyOpenedFile = useCallback(async (opened: OpenedFile) => {
    const existing = getOpenTabByPath(opened.path);
    if (existing) return activateTab(existing);
    if (saveTargetsRef.current.has(documentPathKey(opened.path))) {
      setTransientMessage('此文件正在保存，请稍后打开。');
      return;
    }
    const tab = createTab(opened);
    showTab(tab, [...sessionRef.current.tabs, tab]);
    if (opened.path) {
      setLastOpenedPath(opened.path);
      addRecentFile(opened.path, opened.name);
    }
    if (opened.fileType !== 'docx') setEditorMode('wysiwyg');
  }, [activateTab, getOpenTabByPath, setEditorMode, setTransientMessage, showTab]);

  const handleOpen = useCallback(async () => {
    const { openFile } = await import('../services/fileService');
    const opened = await openFile(defaultEncodingRef.current);
    if (!opened || !await canChangeDocument({ kind: 'open', targetPath: opened.path })) return;
    if (opened.path) await allowAssetDirectoryForPath(opened.path);
    await applyOpenedFile(opened);
  }, [applyOpenedFile, canChangeDocument]);

  const handleOpenFolder = useCallback(async () => {
    try {
      const { pickWorkspaceDirectory } = await import('../services/workspaceService');
      const selected = await pickWorkspaceDirectory();
      if (!selected) return;
      onWorkspaceRootChange?.(selected);
    } catch (error) {
      setTransientMessage(`工作区打开失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }, [onWorkspaceRootChange, setTransientMessage]);

  const nextUntitledName = useCallback(() => {
    const index = untitledCounterRef.current++;
    return index === 1 ? '未命名.md' : `未命名 ${index}.md`;
  }, []);

  const handleNewFile = useCallback(() => {
    void canChangeDocument({ kind: 'new' }).then((allowed) => {
      if (allowed) void applyOpenedFile(createEmptyFile(nextUntitledName()));
    });
  }, [applyOpenedFile, canChangeDocument, nextUntitledName]);

  const handleOpenPath = useCallback(async (path: string) => {
    if (!await canChangeDocument({ kind: 'open', targetPath: path })) return;
    const existing = getOpenTabByPath(path);
    if (existing) return activateTab(existing);
    const { openPath } = await import('../services/fileService');
    try {
      const opened = await openPath(path, defaultEncodingRef.current);
      await allowAssetDirectoryForPath(path);
      await applyOpenedFile(opened);
    } catch (error) {
      removeRecentFile(path);
      setTransientMessage('打开失败，已从最近文件移除。');
      throw error;
    }
  }, [activateTab, applyOpenedFile, canChangeDocument, getOpenTabByPath, setTransientMessage]);

  const handleSwitchTab = useCallback((tabId: string) => {
    const tab = getTab(tabId);
    if (!tab || tab === sessionRef.current.active) return;
    void canChangeDocument({ kind: 'switch-tab', targetPath: tab.file.path }).then((allowed) => {
      const latest = getTab(tabId);
      if (allowed && latest) void activateTab(latest);
    });
  }, [activateTab, canChangeDocument, getTab]);

  const closeTypolaWindow = useCallback((appWindow: ReturnType<typeof getCurrentWindow>) => {
    windowCloseInProgressRef.current = true;
    void appWindow.destroy().catch(async (error) => {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('force_close_main_window');
      } catch (fallbackError) {
        windowCloseInProgressRef.current = false;
        console.warn('Failed to close Typola window:', error, fallbackError);
      }
    });
  }, []);

  const enqueueSave = useCallback((snapshot: DocumentTab, saveAs = false) => {
    const { id } = snapshot;
    const pendingRename = renameReservationsRef.current.get(documentPathKey(snapshot.file.path));
    const previous = saveQueuesRef.current.get(id) ?? Promise.resolve();
    const operation = previous.then(async () => {
      const { saveFile, saveFileAs } = await import('../services/fileService');
      const renamedPath = pendingRename ? await pendingRename : undefined;
      const base = getTab(id);
      if (!base || (base.file.path !== snapshot.file.path
        && (!renamedPath || !sameDocumentPath(base.file.path, renamedPath)))) return false;
      if (base.file.path && saveTargetsRef.current.has(documentPathKey(base.file.path))) {
        setTransientMessage('文档正在重命名，请稍后保存。');
        return false;
      }
      if (!saveAs && base.conflict) {
        setTransientMessage(`请先处理“${base.file.name}”的外部修改，或将手稿另存为新文件。`);
        return false;
      }
      // 队列中的下一次保存使用前一次成功写入的指纹，正文仍取用户请求保存时的版本。
      const file = {
        ...snapshot.file,
        path: base.file.path,
        name: base.file.name,
        fileType: base.file.fileType,
        fingerprint: base.file.fingerprint,
      };
      let reservedPath = '';
      const checkTarget = (path: string) => {
        const current = getTab(id);
        if (!current || current.file.path !== file.path) return null;
        const owner = getOpenTabByPath(path);
        if (owner?.id === id && current.conflict) {
          setTransientMessage('请先处理外部修改，或选择其他文件名。');
          return null;
        }
        const key = documentPathKey(path);
        if ((owner && owner.id !== id) || saveTargetsRef.current.has(key)) {
          setTransientMessage('目标文件已在其他标签中打开或正在保存，请选择其他文件名。');
          return null;
        }
        reservedPath = key;
        saveTargetsRef.current.add(key);
        return { expectedFingerprint: owner?.file.fingerprint };
      };
      try {
        const updated = saveAs
          ? await saveFileAs(file, defaultEncodingRef.current, checkTarget)
          : file.path ? await saveFile(file) : await saveFile(file, file.encoding ?? defaultEncodingRef.current, checkTarget);
        if (updated === file) return false;
        if (updated.path !== file.path) setDocumentPathsVersion(version => version + 1);
        lastSelfWriteRef.current = { path: updated.path, fingerprint: updated.fingerprint, at: Date.now() };
        const current = getTab(id);
        if (!current || current.file.path !== file.path) return false;
        if (autoSaveFailuresRef.current.get(id)?.revision === snapshot.revision) autoSaveFailuresRef.current.delete(id);
        const nextFile = {
          ...updated,
          content: current.file.content,
          dirty: current.file.content !== updated.lastSavedContent,
        };
        updateTab({ id, revision: current.revision, file: nextFile });
        if (sessionRef.current.active.id === id) {
          if (nextFile.path) setLastOpenedPath(nextFile.path);
          if (nextFile.dirty) setSaveVisualState('dirty');
          else markSavedSoon();
          setAutoSaveError('');
          setDiskChangeMessage('');
        }
        if (updated.path && updated.path !== file.path) await allowAssetDirectoryForPath(updated.path);
        return true;
      } catch (error) {
        if (!String(error).includes('DOCUMENT_CONFLICT')) throw error;
        const { getDocumentFingerprint } = await import('../services/fileService');
        const disk = await getDocumentFingerprint(file.path).catch(() => undefined);
        const current = getTab(id);
        if (current?.file.path === file.path) reportConflict(current, disk);
        return false;
      } finally {
        if (reservedPath) saveTargetsRef.current.delete(reservedPath);
      }
    });
    const settled = operation.then(() => undefined, () => undefined);
    saveQueuesRef.current.set(id, settled);
    void settled.finally(() => {
      if (saveQueuesRef.current.get(id) === settled) saveQueuesRef.current.delete(id);
    });
    return operation;
  }, [
    getOpenTabByPath, getTab, markSavedSoon, reportConflict, setAutoSaveError,
    setDiskChangeMessage, setTransientMessage, updateTab,
  ]);

  const requestUnsavedChoice = useCallback((
    message: string,
    options: { allowSaveAll?: boolean; allowDiscardAll?: boolean } = {},
  ) => {
    return new Promise<UnsavedDecision>((resolve) => {
      unsavedResolverRef.current?.('cancel');
      unsavedResolverRef.current = resolve;
      setUnsavedDialog({ message, ...options });
    });
  }, []);

  const handleUnsavedChoice = useCallback((decision: UnsavedDecision) => {
    setUnsavedDialog(null);
    const resolve = unsavedResolverRef.current;
    unsavedResolverRef.current = null;
    resolve?.(decision);
  }, []);

  const confirmClose = useCallback(async (tabId?: string) => {
    const queues = saveQueuesRef.current;
    if (queues.size) await (tabId ? queues.get(tabId) : Promise.all(queues.values()));
    const dirtyTabs = sessionRef.current.tabs.filter((tab) => (
      (!tabId || tab.id === tabId) && tab.file.dirty && tab.file.fileType !== 'docx'
    ));
    const discarded = new Set<DocumentTab>();
    for (const [index, tab] of dirtyTabs.entries()) {
      const position = tabId ? '' : `（${index + 1} / ${dirtyTabs.length}）`;
      const choice = await requestUnsavedChoice(
        `“${tab.file.name}” 有未保存的修改${position}，是否保存后关闭？`,
        { allowSaveAll: index < dirtyTabs.length - 1, allowDiscardAll: index < dirtyTabs.length - 1 },
      );
      if (choice === 'cancel') return false;
      const all = choice === 'save-all' || choice === 'discard-all';
      for (const target of all ? dirtyTabs.slice(index) : [tab]) {
        if (choice === 'discard' || choice === 'discard-all') {
          discarded.add(target);
          continue;
        }
        try {
          if (getTab(target.id) !== target || !await enqueueSave(target)) return false;
          if (getTab(target.id)?.file.dirty) return false;
        } catch (error) {
          console.warn('Failed to save before closing:', error);
          const action = tabId ? '关闭标签页' : '关闭';
          await messageDialog(`保存失败，已取消${action}。请检查文件权限或磁盘状态后重试。`, { title: '保存失败' });
          return false;
        }
      }
      if (all) break;
    }
    return !sessionRef.current.tabs.some((tab) => (
      (!tabId || tab.id === tabId) && tab.file.dirty && !discarded.has(tab)
    ));
  }, [enqueueSave, getTab, requestUnsavedChoice]);

  const confirmCloseWithDirtyFiles = useCallback(() => confirmClose(), [confirmClose]);

  useEffect(() => {
    if (!isTauriRuntime) return undefined;
    const appWindow = getCurrentWindow();
    if (typeof appWindow.onCloseRequested !== 'function') return undefined;
    let unlisten: (() => void) | undefined;
    void appWindow.onCloseRequested((event) => {
      if (windowCloseInProgressRef.current) return;
      event.preventDefault();
      void confirmCloseWithDirtyFiles().then((shouldClose) => {
        if (shouldClose) {
          closeTypolaWindow(appWindow);
        }
      });
    }).then((listener) => {
      unlisten = listener;
    });
    return () => unlisten?.();
  }, [closeTypolaWindow, confirmCloseWithDirtyFiles, isTauriRuntime]);

  const removeTabs = useCallback((matches: (tab: DocumentTab) => boolean) => {
    const { tabs, active } = sessionRef.current;
    const removedIndex = tabs.findIndex(matches);
    if (removedIndex < 0) return;
    for (const tab of tabs) {
      if (matches(tab)) autoSaveFailuresRef.current.delete(tab.id);
    }
    const remaining = tabs.filter((tab) => !matches(tab));
    if (!matches(active)) {
      publish(remaining, active);
      return;
    }
    const next = remaining[Math.max(0, removedIndex - 1)] ?? remaining[0];
    showTab(next ?? createTab(createEmptyFile()), remaining);
    if (next?.file.path) void checkDisk(next.id);
  }, [checkDisk, publish, showTab]);

  const handleCloseTab = useCallback((tabId: string) => {
    void (async () => {
      if (sessionRef.current.active.id === tabId && !await canChangeDocument({ kind: 'close-tab' })) return;
      if (!await confirmClose(tabId)) return;
      removeTabs((tab) => tab.id === tabId);
    })();
  }, [canChangeDocument, confirmClose, removeTabs]);

  // 删除确认已提示将丢弃未保存修改，删除后直接关闭目标及其子目录中的文稿。
  const forceCloseTabsUnder = useCallback((deletedPath: string) => {
    const key = documentPathKey(deletedPath).replace(/\/+$/, '');
    removeTabs((tab) => {
      const path = documentPathKey(tab.file.path);
      return !!path && (path === key || path.startsWith(`${key}/`));
    });
  }, [removeTabs]);

  const handleRequestRename = useCallback((tabId = sessionRef.current.active.id) => {
    const target = getTab(tabId);
    if (!target) return;
    const { path, name } = target.file;
    setRenameDialog({ tabId, name, error: path ? undefined : '未保存文档请先保存后再重命名。' });
  }, [getTab]);

  const handleConfirmRename = useCallback(async () => {
    if (!renameDialog) return;
    const { tabId, name } = renameDialog;
    const target = getTab(tabId);
    if (!target?.file.path) return;
    if (saveQueuesRef.current.has(tabId)) {
      setRenameDialog({ ...renameDialog, error: '文档正在保存，请稍后重试。' });
      return;
    }
    const newName = name.trim();
    if (!newName || /[\\/]/u.test(newName)) {
      setRenameDialog({ ...renameDialog, error: '请输入有效的文件名。' });
      return;
    }
    const oldKey = documentPathKey(target.file.path);
    const separator = Math.max(target.file.path.lastIndexOf('/'), target.file.path.lastIndexOf('\\'));
    const newPath = `${target.file.path.slice(0, separator + 1)}${newName}`;
    const newKey = documentPathKey(newPath);
    const owner = getOpenTabByPath(newPath);
    if (saveTargetsRef.current.has(oldKey) || saveTargetsRef.current.has(newKey) || (owner && owner.id !== tabId)) {
      setRenameDialog({ ...renameDialog, error: '目标文件已打开或正在保存，请选择其他文件名。' });
      return;
    }
    const reserved = new Set([oldKey, newKey]);
    let renamedPath: string | undefined;
    let releaseRename!: (path: string | undefined) => void;
    const renameFinished = new Promise<string | undefined>((resolve) => { releaseRename = resolve; });
    for (const key of reserved) {
      saveTargetsRef.current.add(key);
      renameReservationsRef.current.set(key, renameFinished);
    }
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const result = await invoke<{ path: string; name: string }>('rename_opened_document', {
        request: { path: target.file.path, newName: name },
      });
      setDocumentPathsVersion(version => version + 1);
      const current = getTab(tabId);
      if (!current || current.file.path !== target.file.path) return;
      const updatedFile = {
        ...current.file,
        path: result.path,
        name: result.name,
        fileType: fileTypeForName(result.name),
      };
      updateTab({
        ...current, file: updatedFile,
        conflict: current.conflict && { ...current.conflict, path: result.path },
      });
      renamedPath = result.path;
      if (sessionRef.current.active.id === tabId) setLastOpenedPath(result.path);
      addRecentFile(result.path, result.name);
      setRenameDialog(null);
      setTransientMessage('已重命名文件。');
    } catch (error) {
      setRenameDialog((current) => current
        ? { ...current, error: error instanceof Error ? error.message : String(error) }
        : current);
    } finally {
      for (const key of reserved) {
        saveTargetsRef.current.delete(key);
        renameReservationsRef.current.delete(key);
      }
      releaseRename(renamedPath);
    }
  }, [getOpenTabByPath, getTab, renameDialog, setTransientMessage, updateTab]);

  const saveActive = useCallback(async (saveAs: boolean) => {
    const tab = sessionRef.current.active;
    if (tab.file.fileType === 'docx') return;
    clearSaveVisualTimer();
    setSaveVisualState('saving');
    try {
      if (!await enqueueSave(tab, saveAs) && sessionRef.current.active.id === tab.id) {
        setSaveVisualState(fileRef.current.dirty ? 'dirty' : 'idle');
      }
    } catch (error) {
      if (sessionRef.current.active.id === tab.id) setSaveVisualState('error');
      throw error;
    }
  }, [clearSaveVisualTimer, enqueueSave]);

  const handleSave = useCallback(() => saveActive(false), [saveActive]);
  const handleSaveAs = useCallback(() => saveActive(true), [saveActive]);

  const handleContentChange = useCallback((value: string, origin?: 'table-format') => {
    const { active, tabs } = sessionRef.current;
    if (value === active.file.content) return;
    autoSaveFailuresRef.current.delete(active.id);
    setAutoSaveError('');
    setDiskChangeMessage('');
    setTransientMessage('');
    clearSaveVisualTimer();
    const acceptAutomaticFormat = origin === 'table-format' && !active.file.dirty;
    const nextFile = {
      ...active.file,
      name: tabs.length ? active.file.name : nextUntitledName(),
      content: value,
      lastSavedContent: acceptAutomaticFormat ? value : active.file.lastSavedContent,
      dirty: !acceptAutomaticFormat && value !== active.file.lastSavedContent,
    };
    updateTab({ ...active, file: nextFile, revision: active.revision + 1 });
    setSaveVisualState(nextFile.dirty ? 'dirty' : 'idle');
  }, [clearSaveVisualTimer, nextUntitledName, setAutoSaveError, setDiskChangeMessage, setTransientMessage, updateTab]);

  useEffect(() => {
    if (!autoSaveEnabled || !file.path || !file.dirty || file.fileType === 'docx' || active.conflict) return;
    const failure = autoSaveFailuresRef.current.get(active.id);
    if (failure?.revision === active.revision && failure.count >= 3) return;

    let cancelled = false;
    let timeout: number;
    const attempt = () => {
      if (cancelled || sessionRef.current.active !== active) return;
      clearSaveVisualTimer();
      setSaveVisualState('saving');
      void enqueueSave(active).catch((error) => {
        if (cancelled || sessionRef.current.active !== active) return;
        const current = autoSaveFailuresRef.current.get(active.id);
        const count = current?.revision === active.revision ? current.count + 1 : 1;
        const suspended = count >= 3;
        autoSaveFailuresRef.current.set(active.id, { revision: active.revision, count });
        setAutoSaveError(autoSaveFailureMessage(count));
        setSaveVisualState('error');
        console.error('Auto-save failed:', error);
        if (!suspended) timeout = window.setTimeout(attempt, 800);
      });
    };
    timeout = window.setTimeout(attempt, 800);
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [active, autoSaveEnabled, clearSaveVisualTimer, enqueueSave, file, setAutoSaveError]);

  useEffect(() => {
    if (!isTauriRuntime || !file.path) return;
    const watchedPath = file.path;
    let cancelled = false;

    void import('../services/documentWatchService')
      .then(({ watchOpenedDocument, unwatchOpenedDocument }) => {
        if (cancelled) return undefined;
        void watchOpenedDocument(watchedPath).catch((error) => console.warn('Failed to watch document:', error));
        return () => {
          void unwatchOpenedDocument(watchedPath).catch((error) => console.warn('Failed to unwatch document:', error));
        };
      })
      .then((cleanup) => {
        if (cancelled) cleanup?.();
      });

    return () => {
      cancelled = true;
      void import('../services/documentWatchService')
        .then(({ unwatchOpenedDocument }) => unwatchOpenedDocument(watchedPath))
        .catch((error) => console.warn('Failed to unwatch document:', error));
    };
  }, [file.path, isTauriRuntime]);

  useEffect(() => {
    if (!isTauriRuntime) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;

    void import('../services/documentWatchService')
      .then(({ onFileChanged }) => onFileChanged(async ({ path }) => {
        if (cancelled) return;
        const tab = getOpenTabByPath(path);
        if (tab) await checkDisk(tab.id);
      }))
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch((error) => console.warn('Failed to bind document watcher:', error));

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [checkDisk, getOpenTabByPath, isTauriRuntime]);

  const readConflict = useCallback(async () => {
    if (!active.conflict || active !== sessionRef.current.active) return;
    try {
      const { openPath } = await import('../services/fileService');
      const opened = await openPath(active.conflict.path, active.file.encoding ?? defaultEncoding);
      if (active !== sessionRef.current.active) return;
      if (!sameFingerprint(active.conflict.fingerprint, opened.fingerprint)) {
        reportConflict(active, opened.fingerprint);
        setTransientMessage('外部文件再次变化，请重新确认。');
        return;
      }
      return opened;
    } catch (error) {
      if (active === sessionRef.current.active) {
        setDiskChangeMessage(`无法读取磁盘版本，可将手稿另存为新文件。${String(error)}`);
      }
    }
  }, [active, defaultEncoding, reportConflict, setDiskChangeMessage, setTransientMessage]);

  const handleViewDiff = useCallback(async () => {
    const { diffTexts } = await import('../services/textDiffService');
    const opened = await readConflict();
    if (!opened || active !== sessionRef.current.active) return;
    setDiffPreview({ path: opened.path, ...diffTexts(active.file.content, opened.content) });
  }, [active, readConflict]);

  const handleAcceptExternal = useCallback(async () => {
    const opened = await readConflict();
    if (!opened || active !== sessionRef.current.active) return false;
    reloadTab(active, opened);
    setTransientMessage('已采用磁盘版本。');
    return true;
  }, [active, readConflict, reloadTab, setTransientMessage]);

  const handleKeepMine = useCallback(async () => {
    const opened = await readConflict();
    if (!opened || active !== sessionRef.current.active) return;
    const nextFile = {
      ...active.file,
      fingerprint: opened.fingerprint,
      lastSavedContent: opened.content,
      dirty: active.file.content !== opened.content,
    };
    updateTab({ ...active, file: nextFile, conflict: undefined });
    setSaveVisualState(nextFile.dirty ? 'dirty' : 'idle');
    setTransientMessage('保存时将用你的版本覆盖已确认的外部修改。');
  }, [active, readConflict, setTransientMessage, updateTab]);

  // dirtyPaths 的 memo 依赖用序列化 key(而非 openTabs 引用):打字期 openTabs 每键
  // 换引用,但 dirty 集合通常不变;序列化 key 相同则复用旧 Set,让 TreeNode memo 生效。
  const dirtyKey = openTabs
    .filter((tab) => tab.file.dirty && tab.file.path)
    .map((tab) => tab.file.path)
    .join('\u0000');
  const dirtyPaths = useMemo(() => new Set(dirtyKey ? dirtyKey.split('\u0000') : []), [dirtyKey]);

  const shouldShowTabbar = openTabs.length > 1 || (openTabs.length === 1 && activeTabId !== '');

  return {
    file,
    editorDocumentId,
    documentPathsVersion,
    getOpenTabByPath,
    openTabs,
    activeTabId,
    fileRef,
    documentRevisionRef,
    lastSelfWriteRef,
    dirtyPaths,
    saveVisualState,
    shouldShowTabbar,
    unsavedDialog,
    renameDialog,
    setRenameDialog,
    externalChangeConflict,
    diffPreview,
    setDiffPreview,
    handleUnsavedChoice,
    confirmCloseWithDirtyFiles,
    handleOpen,
    handleOpenFolder,
    handleNewFile,
    handleOpenPath,
    handleSwitchTab,
    handleCloseTab,
    forceCloseTabsUnder,
    handleRequestRename,
    handleConfirmRename,
    handleSave,
    handleSaveAs,
    handleContentChange,
    handleViewDiff,
    handleAcceptExternal,
    handleKeepMine,
  };
}
