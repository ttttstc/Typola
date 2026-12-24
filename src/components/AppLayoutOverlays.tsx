import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { FindReplacePanel } from './FindReplacePanel';
import { GoToLinePopover } from './GoToLinePopover';
import { QuickOpenPanel } from './QuickOpenPanel';
import { UnsavedChangesDialog } from './UnsavedChangesDialog';
import type { RecentFile } from '../services/recentFilesService';
import type { SearchMatch, SearchOptions } from '../services/documentSearchService';

type DiffPreview = {
  path: string;
  hunks: import('../services/textDiffService').DiffHunk[];
} | null;

type AppLayoutOverlaysProps = {
  findVisible: boolean;
  findFocusTarget: 'find' | 'replace';
  findFocusRequestId: number;
  source: string;
  readOnly: boolean;
  onCloseFind: () => void;
  onReplace: (matches: readonly SearchMatch[], replacement: string) => void;
  onNavigate: (match: SearchMatch, query: string, options: SearchOptions, backwards?: boolean) => void;
  quickOpenVisible: boolean;
  recentFiles: RecentFile[];
  onCloseQuickOpen: () => void;
  onQuickOpen: (path: string) => void;
  /** 跳转到行弹窗(Ctrl+G):AppLayout 监听 'typola:goto-line' 后置 true。 */
  gotoLineVisible: boolean;
  onCloseGotoLine: () => void;
  onGotoLine: (line: number, col?: number) => void;
  artifactPreviewNode: ReactNode;
  settingsNode: ReactNode;
  unsavedDialog: { message: string; allowSaveAll?: boolean; allowDiscardAll?: boolean } | null;
  onUnsavedChoice: (decision: 'save' | 'save-all' | 'discard' | 'discard-all' | 'cancel') => void;
  renameDialog: { tabId: string; name: string; error?: string } | null;
  setRenameDialog: Dispatch<SetStateAction<{ tabId: string; name: string; error?: string } | null>>;
  onConfirmRename: () => void;
  diffPreview: DiffPreview;
  setDiffPreview: Dispatch<SetStateAction<DiffPreview>>;
};

/**
 * Presentation-only overlay stack for AppLayout modals, panels, and diff dialogs.
 */
export function AppLayoutOverlays({
  findVisible,
  findFocusTarget,
  findFocusRequestId,
  source,
  readOnly,
  onCloseFind,
  onReplace,
  onNavigate,
  quickOpenVisible,
  recentFiles,
  onCloseQuickOpen,
  onQuickOpen,
  gotoLineVisible,
  onCloseGotoLine,
  onGotoLine,
  artifactPreviewNode,
  settingsNode,
  unsavedDialog,
  onUnsavedChoice,
  renameDialog,
  setRenameDialog,
  onConfirmRename,
  diffPreview,
  setDiffPreview,
}: AppLayoutOverlaysProps) {
  return (
    <>
      <FindReplacePanel
        visible={findVisible}
        focusTarget={findFocusTarget}
        focusRequestId={findFocusRequestId}
        source={source}
        readOnly={readOnly}
        onClose={onCloseFind}
        onReplace={onReplace}
        onNavigate={onNavigate}
      />
      <QuickOpenPanel
        visible={quickOpenVisible}
        files={recentFiles}
        onClose={onCloseQuickOpen}
        onOpen={onQuickOpen}
      />
      <GoToLinePopover
        visible={gotoLineVisible}
        totalLines={source ? source.split('\n').length : 1}
        onClose={onCloseGotoLine}
        onGoToLine={onGotoLine}
      />
      {artifactPreviewNode}
      {settingsNode}
      <UnsavedChangesDialog
        open={unsavedDialog !== null}
        message={unsavedDialog?.message ?? ''}
        allowSaveAll={unsavedDialog?.allowSaveAll}
        allowDiscardAll={unsavedDialog?.allowDiscardAll}
        onChoice={onUnsavedChoice}
      />
      {renameDialog && (
        <div className="rename-dialog-overlay" role="presentation">
          <form
            className="rename-dialog"
            onSubmit={(event) => {
              event.preventDefault();
              onConfirmRename();
            }}
          >
            <h3>重命名文件</h3>
            <input
              autoFocus
              value={renameDialog.name}
              onChange={(event) => setRenameDialog((current) => current
                ? { ...current, name: event.target.value, error: undefined }
                : current)}
            />
            {renameDialog.error && <p>{renameDialog.error}</p>}
            <div className="rename-dialog-actions">
              <button type="button" onClick={() => setRenameDialog(null)}>取消</button>
              <button type="submit">重命名</button>
            </div>
          </form>
        </div>
      )}
      {diffPreview && (
        <div className="diff-preview-overlay" onClick={() => setDiffPreview(null)}>
          <div className="diff-preview-modal" onClick={(event) => event.stopPropagation()}>
            <div className="diff-preview-header">
              <span>差异: {diffPreview.path}</span>
              <button type="button" onClick={() => setDiffPreview(null)} title="关闭">
                ×
              </button>
            </div>
            <div className="diff-preview-body">
              {diffPreview.hunks.map((hunk, index) => (
                <div key={index} className={`diff-hunk diff-hunk-${hunk.op}`}>
                  {hunk.op === 'insert' ? '+ ' : hunk.op === 'delete' ? '- ' : '  '}
                  {hunk.text}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
