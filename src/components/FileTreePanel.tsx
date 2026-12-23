import {
  ChevronRight,
  FileArchive,
  FileCode2,
  FileImage,
  FileText,
  FileType,
  Folder,
  FolderOpen,
  NotebookText,
} from 'lucide-react';
import { memo, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  listWorkspaceEntries,
  pickWorkspaceDirectory,
  workspaceNameFromPath,
  type WorkspaceEntry,
} from '../services/workspaceService';
import { useSettings } from '../hooks/useSettings';
import { translate } from '../services/i18n';

const COPY_FEEDBACK_RESET_MS = 1200;

type FileTreePanelProps = {
  rootPath: string;
  activePath: string;
  dirtyPaths: Set<string>;
  agentChangedPaths?: Set<string>;
  width: number;
  refreshKey?: number;
  onRootChange: (path: string) => void;
  onOpenFile: (path: string) => void;
  onRevealInFolder?: (path: string) => void;
  onOpenExternal?: (path: string) => void;
  /** Issue #283:右键删除工作区文件/文件夹(含二次确认,由上层实现)。 */
  onDeleteEntry?: (entry: WorkspaceEntry) => void;
};

type TreeNodeProps = {
  entry: WorkspaceEntry;
  depth: number;
  activePath: string;
  dirtyPaths: Set<string>;
  agentChangedPaths?: Set<string>;
  refreshKey?: number;
  loadingHint: string;
  onOpenFile: (path: string) => void;
  onRevealInFolder?: (path: string) => void;
  onOpenExternal?: (path: string) => void;
  onDeleteEntry?: (entry: WorkspaceEntry) => void;
  styleIndex?: number;
};

function getFileIconMeta(name: string): { Icon: typeof FileText; className: string } {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (['md', 'markdown', 'mdx'].includes(ext)) return { Icon: NotebookText, className: 'file-tree-icon-md' };
  if (['ts', 'tsx', 'js', 'jsx', 'py', 'rs', 'go', 'java', 'c', 'cpp', 'h', 'hpp', 'sh', 'bash', 'css', 'json', 'yaml', 'yml', 'toml', 'html', 'htm', 'xml'].includes(ext)) return { Icon: FileCode2, className: 'file-tree-icon-code' };
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif'].includes(ext)) return { Icon: FileImage, className: 'file-tree-icon-image' };
  if (['doc', 'docx', 'pdf', 'rtf', 'odt'].includes(ext)) return { Icon: FileType, className: 'file-tree-icon-doc' };
  if (['zip', 'tar', 'gz', '7z', 'rar'].includes(ext)) return { Icon: FileArchive, className: 'file-tree-icon-archive' };
  return { Icon: FileText, className: '' };
}

function TreeNodeInner({
  entry,
  depth,
  activePath,
  dirtyPaths,
  agentChangedPaths,
  refreshKey,
  loadingHint,
  onOpenFile,
  onRevealInFolder,
  onOpenExternal,
  onDeleteEntry,
  styleIndex = 0,
}: TreeNodeProps) {
  const [{ expanded, childrenMounted }, setExpansion] = useState({
    expanded: false,
    childrenMounted: false,
  });
  const [children, setChildren] = useState<WorkspaceEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<'copied' | 'failed' | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const active = !entry.isDir && activePath === entry.path;
  const isAgentChanged = !entry.isDir && Boolean(agentChangedPaths?.has(entry.path));
  const fileMeta = !entry.isDir ? getFileIconMeta(entry.name) : null;

  // refreshKey 变化或首次展开 → 重新拉子目录
  useEffect(() => {
    if (!entry.isDir || !expanded) return;
    setLoading(true);
    void listWorkspaceEntries(entry.path)
      .then(setChildren)
      .catch(() => setChildren([]))
      .finally(() => setLoading(false));
  }, [entry.isDir, entry.path, expanded, refreshKey]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('blur', close);
    window.addEventListener('keydown', onKey);
    const menuNode = menuRef.current;
    if (menuNode) {
      // 视口钳位：菜单尺寸超出屏幕右/下缘时回拉（同 EditorContextMenu）
      const rect = menuNode.getBoundingClientRect();
      const padding = 6;
      const left = Math.max(padding, Math.min(menu.x, window.innerWidth - rect.width - padding));
      const top = Math.max(padding, Math.min(menu.y, window.innerHeight - rect.height - padding));
      menuNode.style.left = `${left}px`;
      menuNode.style.top = `${top}px`;
      // 打开后聚焦第一个菜单项，保证键盘可达
      menuNode.querySelector<HTMLButtonElement>('[role="menuitem"]:not([disabled])')?.focus();
    }
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  useEffect(() => {
    if (!copyFeedback) return;
    const timer = window.setTimeout(() => {
      setCopyFeedback(null);
      setMenu(null);
    }, COPY_FEEDBACK_RESET_MS);
    return () => window.clearTimeout(timer);
  }, [copyFeedback]);

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const menuNode = menuRef.current;
    if (!menuNode) return;
    const items = Array.from(menuNode.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])'));
    if (items.length === 0) return;
    const currentIndex = items.findIndex((item) => item === document.activeElement);
    const direction = event.key === 'ArrowDown' ? 1 : -1;
    const nextIndex = currentIndex === -1
      ? (direction === 1 ? 0 : items.length - 1)
      : (currentIndex + direction + items.length) % items.length;
    items[nextIndex].focus();
  };

  const copyPath = async () => {
    try {
      await navigator.clipboard?.writeText(entry.path);
      setCopyFeedback('copied');
    } catch (error) {
      console.warn('Failed to copy workspace path:', error);
      setCopyFeedback('failed');
    }
  };

  const toggleExpanded = () => {
    const reduceMotion = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    setExpansion((current) => {
      const nextExpanded = !current.expanded;
      return {
        expanded: nextExpanded,
        childrenMounted: nextExpanded || (!reduceMotion && current.childrenMounted),
      };
    });
  };

  return (
    <div
      className="file-tree-node"
      data-expanded={expanded ? 'true' : 'false'}
      style={{ '--file-tree-stagger-index': Math.min(styleIndex, 8) } as CSSProperties}
    >
      <button
        type="button"
        className={`file-tree-item ${active ? 'active' : ''} ${isAgentChanged ? 'agent-changed' : ''} ${dirtyPaths.has(entry.path) ? 'dirty' : ''}`}
        style={{ paddingLeft: `${10 + depth * 14}px` }}
        onClick={() => {
          if (entry.isDir) toggleExpanded();
          else onOpenFile(entry.path);
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setCopyFeedback(null);
          setMenu({ x: event.clientX, y: event.clientY });
        }}
        title={entry.path}
      >
        {entry.isDir ? (
          <span className="file-tree-folder-chevron" data-expanded={expanded ? 'true' : 'false'}>
            <ChevronRight size={13} />
          </span>
        ) : (
          <span className="file-tree-spacer" />
        )}
        {entry.isDir ? (
          expanded ? <FolderOpen size={14} /> : <Folder size={14} />
        ) : (
          fileMeta ? (
            <span className={fileMeta.className}>
              <fileMeta.Icon size={14} />
            </span>
          ) : <FileText size={14} />
        )}
        <span className="file-tree-name">{dirtyPaths.has(entry.path) ? `*${entry.name}` : entry.name}</span>
      </button>
      {menu && createPortal(
        <div
          ref={menuRef}
          className="file-tree-context-menu"
          style={{ left: menu.x, top: menu.y }}
          role="menu"
          onPointerDown={(event) => event.stopPropagation()}
          onKeyDown={handleMenuKeyDown}
        >
          {entry.isDir ? (
            <button type="button" role="menuitem" onClick={() => { toggleExpanded(); setMenu(null); }}>
              {expanded ? '收起文件夹' : '展开文件夹'}
            </button>
          ) : (
            <>
              <button type="button" role="menuitem" onClick={() => { onOpenFile(entry.path); setMenu(null); }}>
                在 Typola 打开
              </button>
              {onOpenExternal && (
                <button type="button" role="menuitem" onClick={() => { onOpenExternal(entry.path); setMenu(null); }}>
                  用系统默认应用打开
                </button>
              )}
            </>
          )}
          {onRevealInFolder && (
            <button type="button" role="menuitem" onClick={() => { onRevealInFolder(entry.path); setMenu(null); }}>
              打开所在文件夹
            </button>
          )}
          {onDeleteEntry && (
            <button type="button" role="menuitem" className="file-tree-menu-delete" onClick={() => { onDeleteEntry(entry); setMenu(null); }}>
              删除
            </button>
          )}
          <button type="button" role="menuitem" onClick={() => { void copyPath(); }}>
            {copyFeedback === 'copied' ? '已复制' : copyFeedback === 'failed' ? '复制失败' : '复制路径'}
          </button>
        </div>,
        document.body,
      )}
      {childrenMounted && (
        <div
          className="file-tree-children"
          onTransitionEnd={(event) => {
            if (event.target !== event.currentTarget || event.propertyName !== 'grid-template-rows') return;
            setExpansion((current) => current.expanded
              ? current
              : { ...current, childrenMounted: false });
          }}
        >
          <div className="file-tree-children-inner">
            {loading && <div className="file-tree-loading" style={{ paddingLeft: `${24 + depth * 14}px` }}>{loadingHint}</div>}
            {!loading && children.map((child, index) => (
              <TreeNode
                key={child.path}
                entry={child}
                depth={depth + 1}
                activePath={activePath}
                dirtyPaths={dirtyPaths}
                agentChangedPaths={agentChangedPaths}
                refreshKey={refreshKey}
                loadingHint={loadingHint}
                onOpenFile={onOpenFile}
                onRevealInFolder={onRevealInFolder}
                onOpenExternal={onOpenExternal}
                onDeleteEntry={onDeleteEntry}
                styleIndex={index}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// memo:打字期 AppLayout 每键重渲染,树节点 props(entry/dirtyPaths 等)不变时跳过;
// dirtyPaths/agentChangedPaths 必须是稳定引用(上层 useMemo),否则 memo 失效
const TreeNode = memo(TreeNodeInner);

export function FileTreePanel({
  rootPath,
  activePath,
  dirtyPaths,
  agentChangedPaths,
  width,
  refreshKey,
  onRootChange,
  onOpenFile,
  onRevealInFolder,
  onOpenExternal,
  onDeleteEntry,
}: FileTreePanelProps) {
  const settings = useSettings();
  const t = (key: Parameters<typeof translate>[1]) => translate(settings.locale, key);

  const [entries, setEntries] = useState<WorkspaceEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!rootPath) {
      setEntries([]);
      return;
    }
    setLoading(true);
    setError('');
    void listWorkspaceEntries(rootPath)
      .then(setEntries)
      .catch((reason) => {
        // 界面只显示友好兜底文案，原始错误保留在控制台便于排查
        console.warn('Failed to list workspace entries:', reason);
        setEntries([]);
        setError('读取文件夹失败');
      })
      .finally(() => setLoading(false));
  }, [refreshKey, rootPath]);

  const handlePickRoot = async () => {
    try {
      const selected = await pickWorkspaceDirectory();
      if (selected) onRootChange(selected);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  return (
    <aside className="workspace-sidebar" style={{ width }} aria-label={t('fileTreeAriaLabel')}>
      <div className="workspace-sidebar-header">
        <div>
          <span>{t('fileTreeWorkspace')}</span>
          <strong>{rootPath ? workspaceNameFromPath(rootPath) : t('fileTreeNoDirectory')}</strong>
        </div>
        <button type="button" onClick={() => void handlePickRoot()} title={t('fileTreeOpenDirectoryTitle')}>
          <FolderOpen size={15} />
        </button>
      </div>
      {rootPath && <div className="workspace-root-path" title={rootPath}>{rootPath}</div>}
      <div className="file-tree-list">
        {!rootPath && <button type="button" className="workspace-empty" onClick={() => void handlePickRoot()}>{t('fileTreePickDirectory')}</button>}
        {loading && <div className="file-tree-loading">{t('fileTreeLoading')}</div>}
        {error && <div className="file-tree-error">{error}</div>}
        {!loading && entries.map((entry, index) => (
          <TreeNode
            key={entry.path}
            entry={entry}
            depth={0}
            activePath={activePath}
            dirtyPaths={dirtyPaths}
            agentChangedPaths={agentChangedPaths}
            refreshKey={refreshKey}
            loadingHint={t('fileTreeLoadingChild')}
            onOpenFile={onOpenFile}
            onRevealInFolder={onRevealInFolder}
            onOpenExternal={onOpenExternal}
            onDeleteEntry={onDeleteEntry}
            styleIndex={index}
          />
        ))}
      </div>
    </aside>
  );
}
