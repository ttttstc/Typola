import { useCallback, useRef, useState, type ReactNode } from 'react';
import {
  ChevronDown,
  Bold,
  Code2,
  Eye,
  FileDown,
  FilePlus,
  FileText,
  FolderDown,
  FolderOpen,
  Highlighter,
  Minus,
  MoreHorizontal,
  PackageOpen,
  Paintbrush,
  ImagePlus,
  Italic,
  Link,
  List,
  ListOrdered,
  ListTodo,
  ListTree,
  Newspaper,
  PanelLeft,
  PanelRightClose,
  PanelRightOpen,
  Save,
  SaveAll,
  SlidersHorizontal,
  SquareCode,
  SquareRadical,
  Strikethrough,
  Table2,
  Terminal,
  Quote,
} from 'lucide-react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  FloatingFocusManager,
  FloatingPortal,
  flip,
  offset,
  shift,
  useClick,
  useDismiss,
  useFloating,
  useInteractions,
  useListNavigation,
  useRole,
} from '@floating-ui/react';
import { useSettings } from '../hooks/useSettings';
import { translate } from '../services/i18n';
import { handleTitlebarMouseDown } from '../services/titlebarDrag';
import { DocumentModeSwitcher } from './DocumentModeSwitcher';
import { Tooltip } from './ui/Tooltip';
import type { DocMode } from '../hooks/useDocumentMode';
import type { FormatAction } from './EditorContextMenu';
import { DefineColorToolbarButton } from './defineColor/DefineColorToolbarButton';

export type EditorMode = 'wysiwyg' | 'source';

const TOOLBAR_ICON_SIZE = 18;
const TOOLBAR_STROKE_WIDTH = 1.6;

type SplitMenuItem = {
  key: string;
  label: string;
  icon: ReactNode;
  disabled?: boolean;
  onSelect: () => void;
};

type ToolbarSplitMenuProps = {
  /** 不传 mainIcon 时退化为「只有下拉触发按钮」的纯收纳槽(如「更多格式」)。 */
  mainLabel?: string;
  mainIcon?: ReactNode;
  onMainClick?: () => void;
  mainDisabled?: boolean;
  chevronLabel: string;
  items: SplitMenuItem[];
};

/**
 * 工具栏分组按钮：同类动作共用一个槽位。
 * 主按钮直连高频动作（打开/保存/插入表格），chevron 下拉收纳低频同类项
 * （打开文件夹/另存为/插入图片），功能不丢、工具栏更窄。
 * items 为空时退化为普通单按钮（等价于原独立按钮）；
 * 不传 mainIcon 时退化为纯下拉槽（整组低频动作都收进菜单）。
 */
function ToolbarSplitMenu({ mainLabel, mainIcon, onMainClick, mainDisabled, chevronLabel, items }: ToolbarSplitMenuProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const listRef = useRef<Array<HTMLButtonElement | null>>([]);
  const floating = useFloating({
    open,
    onOpenChange: setOpen,
    placement: 'bottom-start',
    middleware: [offset(4), flip({ padding: 8 }), shift({ padding: 8 })],
  });
  const click = useClick(floating.context);
  const dismiss = useDismiss(floating.context);
  const role = useRole(floating.context, { role: 'menu' });
  // 键盘可达性:菜单打开后首项聚焦、ArrowUp/ArrowDown 在菜单项间移动,
  // Esc/outside 关闭后由 FloatingFocusManager 把焦点还给 chevron trigger。
  const listNavigation = useListNavigation(floating.context, {
    listRef,
    activeIndex,
    onNavigate: setActiveIndex,
    loop: true,
  });
  const { getReferenceProps, getFloatingProps } = useInteractions([click, dismiss, role, listNavigation]);
  const setReferenceRef = useCallback((node: HTMLButtonElement | null) => {
    floating.refs.setReference(node);
  }, [floating.refs.setReference]);

  if (items.length === 0) {
    return (
      <button
        data-no-window-drag="true"
        onClick={onMainClick}
        disabled={mainDisabled}
        data-tooltip={mainLabel}
        aria-label={mainLabel}
      >
        {mainIcon}
      </button>
    );
  }

  const menu = open ? (
    <FloatingPortal>
      <FloatingFocusManager context={floating.context} initialFocus={0}>
        <div
          ref={floating.refs.setFloating}
          style={floating.floatingStyles}
          className="export-menu"
          role="menu"
          aria-label={chevronLabel}
          {...getFloatingProps()}
        >
          {items.map((item, index) => (
            <button
              key={item.key}
              ref={(node) => { listRef.current[index] = node; }}
              type="button"
              role="menuitem"
              data-no-window-drag="true"
              disabled={item.disabled}
              onClick={() => { setOpen(false); item.onSelect(); }}
            >
              <span className="export-menu-icon" aria-hidden="true">{item.icon}</span>
              {item.label}
            </button>
          ))}
        </div>
      </FloatingFocusManager>
    </FloatingPortal>
  ) : null;

  // 纯下拉槽:整组都是低频动作,只渲染一个触发按钮(与分组按钮同尺寸)。
  if (!mainIcon) {
    return (
      <div className="toolbar-split">
        <button
          ref={setReferenceRef}
          data-no-window-drag="true"
          className="split-chevron split-chevron-solo"
          data-tooltip={chevronLabel}
          aria-label={chevronLabel}
          aria-expanded={open}
          aria-haspopup="true"
          disabled={mainDisabled}
          {...getReferenceProps()}
        >
          <MoreHorizontal size={TOOLBAR_ICON_SIZE} strokeWidth={TOOLBAR_STROKE_WIDTH} />
        </button>
        {menu}
      </div>
    );
  }

  return (
    <div className="toolbar-split">
      <button
        data-no-window-drag="true"
        className="split-main"
        onClick={onMainClick}
        disabled={mainDisabled}
        data-tooltip={mainLabel}
        aria-label={mainLabel}
      >
        {mainIcon}
      </button>
      <button
        ref={setReferenceRef}
        data-no-window-drag="true"
        className="split-chevron"
        data-tooltip={chevronLabel}
        aria-label={chevronLabel}
        aria-expanded={open}
        aria-haspopup="true"
        disabled={mainDisabled}
        {...getReferenceProps()}
      >
        <ChevronDown size={10} strokeWidth={TOOLBAR_STROKE_WIDTH} className="split-chevron-icon" />
      </button>
      {menu}
    </div>
  );
}

type ToolbarProps = {
  editorMode: EditorMode;
  workspacePanelVisible: boolean;
  wordPreviewVisible: boolean;
  wechatPreviewVisible: boolean;
  artifactsVisible?: boolean;
  /** 「AI 产物」未读角标计数。0/undefined 不显示。 */
  artifactUnreadCount?: number;
  rightPanelAvailable: boolean;
  /** 右侧面板当前是否有内容（决定常驻开关是「打开」还是「折叠/展开」语义）。 */
  rightPanelOpen: boolean;
  rightPanelCollapsed: boolean;
  terminalVisible: boolean;
  editingDisabled: boolean;
  docMode: DocMode;
  onToggleEditorMode: () => void;
  /** 显式设定编辑模式（渲染/源码）。提供时两个模式按钮各自可直接切换；
   *  未提供时回退为 onToggleEditorMode 的 toggle 行为。 */
  onSelectEditorMode?: (mode: EditorMode) => void;
  onFormat?: (action: FormatAction) => void;
  onToggleWorkspacePanel: () => void;
  onToggleWordPreview: () => void;
  onToggleWechatPreview: () => void;
  onToggleArtifacts?: () => void;
  onToggleRightPanel: () => void;
  onToggleTerminal: () => void;
  onOpenToc?: () => void;
  onSetDocMode: (next: DocMode) => void;
  onNew: () => void;
  onOpen: () => void;
  onOpenFolder?: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  onInsertImage?: () => void;
  onExportPdf?: () => void;
  onExportWord?: () => void;
  onExportHtml?: () => void;
  htmlExporting?: boolean;
  pdfExporting?: boolean;
  wordExporting?: boolean;
  onOpenSettings: () => void;
  onPreloadSettings?: () => void;
};

export function Toolbar({
  editorMode, workspacePanelVisible, wordPreviewVisible, wechatPreviewVisible, artifactsVisible, artifactUnreadCount,
  rightPanelAvailable, rightPanelOpen, rightPanelCollapsed,
  terminalVisible, editingDisabled, docMode,
  onToggleEditorMode, onSelectEditorMode, onFormat, onToggleWorkspacePanel, onToggleWordPreview, onToggleWechatPreview, onToggleArtifacts,
  onToggleRightPanel, onToggleTerminal, onOpenToc, onSetDocMode,
  onNew, onOpen, onOpenFolder, onSave, onSaveAs, onInsertImage, onExportPdf, onExportWord, onExportHtml, htmlExporting,
  pdfExporting, wordExporting, onOpenSettings, onPreloadSettings,
}: ToolbarProps) {
  const settings = useSettings();
  const t = (key: Parameters<typeof translate>[1]) => translate(settings.locale, key);
  const workspacePanelTooltip = workspacePanelVisible ? t('toolbarCollapseFileTree') : t('toolbarOpenFileTree');
  const [toolbarTooltip, setToolbarTooltip] = useState<{ label: string; reference: HTMLElement } | null>(null);
  const handleToolbarTooltipOver = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-tooltip]');
    if (!button || !event.currentTarget.contains(button)) return;
    const label = button.dataset.tooltip;
    if (!label) return;
    setToolbarTooltip({ label, reference: button });
  }, []);
  const handleToolbarTooltipFocus = useCallback((event: React.FocusEvent<HTMLDivElement>) => {
    const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-tooltip]');
    const label = button?.dataset.tooltip;
    if (!button || !label) return;
    setToolbarTooltip({ label, reference: button });
  }, []);
  const clearToolbarTooltip = useCallback(() => setToolbarTooltip(null), []);

  // 导出下拉菜单(用 @floating-ui/react 挂到 body 规避 motion 引入后的 stacking trap)
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportActiveIndex, setExportActiveIndex] = useState<number | null>(null);
  const exporting = pdfExporting || wordExporting || htmlExporting;
  const exportListRef = useRef<Array<HTMLButtonElement | null>>([]);
  const exportFloating = useFloating({
    open: exportMenuOpen,
    onOpenChange: setExportMenuOpen,
    placement: 'bottom-end',
    middleware: [offset(4), flip({ padding: 8 }), shift({ padding: 8 })],
  });
  const exportClick = useClick(exportFloating.context);
  const exportDismiss = useDismiss(exportFloating.context);
  const exportRole = useRole(exportFloating.context, { role: 'menu' });
  // 与 ToolbarSplitMenu 同一焦点管线:首项聚焦 + 方向键导航 + Esc 返回 trigger。
  const exportListNavigation = useListNavigation(exportFloating.context, {
    listRef: exportListRef,
    activeIndex: exportActiveIndex,
    onNavigate: setExportActiveIndex,
    loop: true,
  });
  const { getReferenceProps: getExportReferenceProps, getFloatingProps: getExportFloatingProps } = useInteractions([
    exportClick,
    exportDismiss,
    exportRole,
    exportListNavigation,
  ]);
  const setExportButtonRef = useCallback((node: HTMLButtonElement | null) => {
    exportFloating.refs.setReference(node);
  }, [exportFloating.refs.setReference]);

  const handleMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!('__TAURI_INTERNALS__' in window)) return;
    void handleTitlebarMouseDown(event.nativeEvent, getCurrentWindow())
      .catch((error) => console.warn('Failed to start window drag:', error));
  };

  return (
    <div
      className="app-toolbar"
      data-window-drag-fallback="manual"
      onMouseDownCapture={handleMouseDown}
      onPointerOverCapture={handleToolbarTooltipOver}
      onPointerLeave={clearToolbarTooltip}
      onFocusCapture={handleToolbarTooltipFocus}
      onBlurCapture={clearToolbarTooltip}
      // 点击后 tooltip 必须消失(标准 UX);受控 open 不会因 click 自动关闭,
      // 否则按钮动作触发面板开合后 tooltip 长期滞留屏幕。
      onClickCapture={clearToolbarTooltip}
    >
      <div className="toolbar-left">
        <div className="toolbar-group toolbar-nav-actions" aria-label="导航">
          <button
            data-no-window-drag="true"
            className={workspacePanelVisible ? 'active' : ''}
            onClick={onToggleWorkspacePanel}
            data-tooltip={workspacePanelTooltip}
            aria-label={workspacePanelTooltip}
            aria-pressed={workspacePanelVisible}
          >
            <PanelLeft size={TOOLBAR_ICON_SIZE} strokeWidth={TOOLBAR_STROKE_WIDTH} />
          </button>
          {onOpenToc && (
            <button data-no-window-drag="true" onClick={onOpenToc} data-tooltip={t('openTocHint')} aria-label={t('openTocHint')}>
              <ListTree size={TOOLBAR_ICON_SIZE} strokeWidth={TOOLBAR_STROKE_WIDTH} />
            </button>
          )}
        </div>
        <div className="toolbar-group toolbar-file-actions" aria-label={t('toolbarFileGroup')}>
          <button data-no-window-drag="true" onClick={onNew} data-tooltip={t('toolbarNewLabel')} aria-label={t('toolbarNewLabel')}>
            <FilePlus size={TOOLBAR_ICON_SIZE} strokeWidth={TOOLBAR_STROKE_WIDTH} />
          </button>
          <ToolbarSplitMenu
            mainLabel={t('toolbarOpenLabel')}
            mainIcon={<FolderDown size={TOOLBAR_ICON_SIZE} strokeWidth={TOOLBAR_STROKE_WIDTH} />}
            onMainClick={onOpen}
            chevronLabel={t('toolbarOpenMenuLabel')}
            items={onOpenFolder ? [{
              key: 'open-folder',
              label: t('toolbarOpenFolderLabel'),
              icon: <FolderOpen size={15} strokeWidth={TOOLBAR_STROKE_WIDTH} />,
              onSelect: onOpenFolder,
            }] : []}
          />
          <ToolbarSplitMenu
            mainLabel={t('toolbarSaveLabel')}
            mainIcon={<Save size={TOOLBAR_ICON_SIZE} strokeWidth={TOOLBAR_STROKE_WIDTH} />}
            onMainClick={onSave}
            mainDisabled={editingDisabled}
            chevronLabel={t('toolbarSaveMenuLabel')}
            items={[{
              key: 'save-as',
              label: t('toolbarSaveAsLabel'),
              icon: <SaveAll size={15} strokeWidth={TOOLBAR_STROKE_WIDTH} />,
              disabled: editingDisabled,
              onSelect: onSaveAs,
            }]}
          />
          {onExportPdf && (
            <div className="toolbar-export-dropdown">
              <button
                ref={setExportButtonRef}
                data-no-window-drag="true"
                disabled={editingDisabled || exporting}
                aria-label={t('toolbarExportLabel')}
                data-tooltip={t('toolbarExportLabel')}
                aria-expanded={exportMenuOpen}
                aria-haspopup="true"
                {...getExportReferenceProps()}
              >
                <FileDown size={TOOLBAR_ICON_SIZE} strokeWidth={TOOLBAR_STROKE_WIDTH} />
                <ChevronDown size={10} strokeWidth={TOOLBAR_STROKE_WIDTH} className="export-chevron" />
              </button>
              {exportMenuOpen && (
                <FloatingPortal>
                  <FloatingFocusManager context={exportFloating.context} initialFocus={0}>
                    <div
                      ref={exportFloating.refs.setFloating}
                      style={exportFloating.floatingStyles}
                      className="export-menu"
                      role="menu"
                      aria-label={t('toolbarExportMenuLabel')}
                      {...getExportFloatingProps()}
                    >
                      <button
                        ref={(node) => { exportListRef.current[0] = node; }}
                        type="button"
                        role="menuitem"
                        data-no-window-drag="true"
                        onClick={() => { setExportMenuOpen(false); onExportPdf(); }}
                        disabled={editingDisabled}
                      >
                        {t('toolbarExportPdfLabel')}
                      </button>
                      {onExportWord && (
                        <button
                          ref={(node) => { exportListRef.current[1] = node; }}
                          type="button"
                          role="menuitem"
                          data-no-window-drag="true"
                          onClick={() => { setExportMenuOpen(false); onExportWord(); }}
                          disabled={editingDisabled}
                        >
                          {t('toolbarExportWordLabel')}
                        </button>
                      )}
                      {onExportHtml && (
                        <button
                          ref={(node) => { exportListRef.current[onExportWord ? 2 : 1] = node; }}
                          type="button"
                          role="menuitem"
                          data-no-window-drag="true"
                          onClick={() => { setExportMenuOpen(false); onExportHtml(); }}
                          disabled={editingDisabled}
                        >
                          {t('toolbarExportHtmlLabel')}
                        </button>
                      )}
                    </div>
                  </FloatingFocusManager>
                </FloatingPortal>
              )}
            </div>
          )}
        </div>
        {(onFormat || onInsertImage) && (
          <div className="toolbar-group toolbar-insert-actions" aria-label={t('toolbarInsertGroup')}>
            {onFormat && (
              <ToolbarSplitMenu
                mainLabel={t('toolbarInsertTableLabel')}
                mainIcon={<Table2 size={TOOLBAR_ICON_SIZE} strokeWidth={TOOLBAR_STROKE_WIDTH} />}
                onMainClick={() => onFormat({ type: 'table-insert', rows: 2, cols: 3 })}
                mainDisabled={editingDisabled}
                chevronLabel={t('toolbarInsertMenuLabel')}
                items={onInsertImage ? [{
                  key: 'insert-image',
                  label: t('toolbarInsertImageLabel'),
                  icon: <ImagePlus size={15} strokeWidth={TOOLBAR_STROKE_WIDTH} />,
                  disabled: editingDisabled,
                  onSelect: onInsertImage,
                }] : []}
              />
            )}
            {!onFormat && onInsertImage && (
              <button
                data-no-window-drag="true"
                onClick={onInsertImage}
                disabled={editingDisabled}
                data-tooltip={t('toolbarInsertImageLabel')}
                aria-label={t('toolbarInsertImageLabel')}
              >
                <ImagePlus size={TOOLBAR_ICON_SIZE} strokeWidth={TOOLBAR_STROKE_WIDTH} />
              </button>
            )}
          </div>
        )}
        {onFormat && (
          <div className="toolbar-group toolbar-format-actions" aria-label="Markdown 格式">
            <button data-no-window-drag="true" disabled={editingDisabled} onClick={() => onFormat({ type: 'bold' })} data-tooltip={t('toolbarBoldLabel')} aria-label={t('toolbarBoldLabel')}><Bold size={TOOLBAR_ICON_SIZE} strokeWidth={TOOLBAR_STROKE_WIDTH} /></button>
            <button data-no-window-drag="true" disabled={editingDisabled} onClick={() => onFormat({ type: 'italic' })} data-tooltip={t('toolbarItalicLabel')} aria-label={t('toolbarItalicLabel')}><Italic size={TOOLBAR_ICON_SIZE} strokeWidth={TOOLBAR_STROKE_WIDTH} /></button>
            <button data-no-window-drag="true" disabled={editingDisabled} onClick={() => onFormat({ type: 'link' })} data-tooltip={t('toolbarLinkLabel')} aria-label={t('toolbarLinkLabel')}><Link size={TOOLBAR_ICON_SIZE} strokeWidth={TOOLBAR_STROKE_WIDTH} /></button>
            <button data-no-window-drag="true" disabled={editingDisabled} onClick={() => onFormat({ type: 'codeblock' })} data-tooltip={t('toolbarCodeBlockLabel')} aria-label={t('toolbarCodeBlockLabel')}><SquareCode size={TOOLBAR_ICON_SIZE} strokeWidth={TOOLBAR_STROKE_WIDTH} /></button>
            <button data-no-window-drag="true" disabled={editingDisabled} onClick={() => onFormat({ type: 'ul' })} data-tooltip={t('toolbarUnorderedListLabel')} aria-label={t('toolbarUnorderedListLabel')}><List size={TOOLBAR_ICON_SIZE} strokeWidth={TOOLBAR_STROKE_WIDTH} /></button>
            <button data-no-window-drag="true" disabled={editingDisabled} onClick={() => onFormat({ type: 'ol' })} data-tooltip={t('toolbarOrderedListLabel')} aria-label={t('toolbarOrderedListLabel')}><ListOrdered size={TOOLBAR_ICON_SIZE} strokeWidth={TOOLBAR_STROKE_WIDTH} /></button>
            {/* 低频格式收进「更多格式」下拉:13 个独立按钮让工具栏内容约需 1531px,
                而默认窗口只有 980px 且无最小宽度限制,右端(设置/文档模式/右栏开关)会被裁掉。 */}
            <ToolbarSplitMenu
              mainDisabled={editingDisabled}
              chevronLabel={t('toolbarMoreFormatLabel')}
              items={[
                { key: 'strike', label: t('toolbarStrikethroughLabel'), icon: <Strikethrough size={15} strokeWidth={TOOLBAR_STROKE_WIDTH} />, disabled: editingDisabled, onSelect: () => onFormat({ type: 'strike' }) },
                { key: 'highlight', label: t('toolbarHighlightLabel'), icon: <Highlighter size={15} strokeWidth={TOOLBAR_STROKE_WIDTH} />, disabled: editingDisabled, onSelect: () => onFormat({ type: 'highlight' }) },
                { key: 'math-block', label: t('toolbarMathBlockLabel'), icon: <SquareRadical size={15} strokeWidth={TOOLBAR_STROKE_WIDTH} />, disabled: editingDisabled, onSelect: () => onFormat({ type: 'math-block' }) },
                { key: 'quote', label: t('toolbarQuoteLabel'), icon: <Quote size={15} strokeWidth={TOOLBAR_STROKE_WIDTH} />, disabled: editingDisabled, onSelect: () => onFormat({ type: 'quote' }) },
                { key: 'task', label: t('toolbarTaskListLabel'), icon: <ListTodo size={15} strokeWidth={TOOLBAR_STROKE_WIDTH} />, disabled: editingDisabled, onSelect: () => onFormat({ type: 'task' }) },
                { key: 'hr', label: t('toolbarHorizontalRuleLabel'), icon: <Minus size={15} strokeWidth={TOOLBAR_STROKE_WIDTH} />, disabled: editingDisabled, onSelect: () => onFormat({ type: 'hr' }) },
                { key: 'format-painter', label: t('toolbarFormatPainterLabel'), icon: <Paintbrush size={15} strokeWidth={TOOLBAR_STROKE_WIDTH} />, disabled: editingDisabled, onSelect: () => onFormat({ type: 'format-painter' }) },
              ]}
            />
          </div>
        )}
      </div>
      <div className="toolbar-title" data-tauri-drag-region aria-hidden="true" />
      <div className="toolbar-spacer" data-tauri-drag-region aria-hidden="true" />
      <div className="toolbar-right">
        <div className="toolbar-group toolbar-view-actions" aria-label={t('toolbarViewGroup')}>
          {/* 渲染/源码成对按钮:渲染按钮是从源码模式切回的显式入口(此前只有
              源码按钮一个 toggle,切回不可发现)。源码按钮保留 toggle 语义
              (源码态再点一次也切回渲染),兼容既有习惯与测试。 */}
          <button
            className={editorMode === 'wysiwyg' ? 'active' : ''}
            onClick={() => {
              if (editorMode === 'wysiwyg') return;
              if (onSelectEditorMode) onSelectEditorMode('wysiwyg');
              else onToggleEditorMode();
            }}
            disabled={editingDisabled}
            data-no-window-drag="true"
            data-tooltip={t('toolbarRenderLabel')}
            aria-label={t('toolbarRenderLabel')}
            aria-pressed={editorMode === 'wysiwyg'}
          >
            <Eye size={TOOLBAR_ICON_SIZE} strokeWidth={TOOLBAR_STROKE_WIDTH} />
          </button>
          <button
            className={editorMode === 'source' ? 'active' : ''}
            onClick={onToggleEditorMode}
            disabled={editingDisabled}
            data-no-window-drag="true"
            data-tooltip={t('toolbarSourceLabel')}
            aria-label={t('toolbarSourceLabel')}
            aria-pressed={editorMode === 'source'}
          >
            <Code2 size={TOOLBAR_ICON_SIZE} strokeWidth={TOOLBAR_STROKE_WIDTH} />
          </button>
          <button
            className={wordPreviewVisible ? 'active' : ''}
            onClick={onToggleWordPreview}
            disabled={editingDisabled}
            data-no-window-drag="true"
            data-tooltip={t('toolbarWordPreviewLabel')}
            aria-label={t('toolbarWordPreviewLabel')}
            aria-pressed={wordPreviewVisible}
          >
            <FileText size={TOOLBAR_ICON_SIZE} strokeWidth={TOOLBAR_STROKE_WIDTH} />
          </button>
          <button
            className={wechatPreviewVisible ? 'active' : ''}
            onClick={onToggleWechatPreview}
            disabled={editingDisabled}
            data-no-window-drag="true"
            data-tooltip={t('toolbarWechatPreviewLabel')}
            aria-label={t('toolbarWechatPreviewLabel')}
            aria-pressed={wechatPreviewVisible}
          >
            {/* lucide 无 wechat 品牌图标,沿用 Newspaper(评审已确认) */}
            <Newspaper size={TOOLBAR_ICON_SIZE} strokeWidth={TOOLBAR_STROKE_WIDTH} />
          </button>
          {onToggleArtifacts && (
            <button
              className={artifactsVisible ? 'active' : ''}
              onClick={onToggleArtifacts}
              disabled={editingDisabled}
              data-no-window-drag="true"
              data-tooltip={t('toolbarArtifactsLabel')}
              aria-label={t('toolbarArtifactsLabel')}
              aria-pressed={Boolean(artifactsVisible)}
            >
              <PackageOpen size={TOOLBAR_ICON_SIZE} strokeWidth={TOOLBAR_STROKE_WIDTH} />
              {artifactUnreadCount ? (
                <span className="toolbar-artifact-badge" aria-label={`${artifactUnreadCount} 个新制品`}>
                  {artifactUnreadCount > 99 ? '99+' : artifactUnreadCount}
                </span>
              ) : null}
            </button>
          )}
          <button
            className={terminalVisible ? 'active' : ''}
            onClick={onToggleTerminal}
            data-no-window-drag="true"
            data-tooltip={t('toolbarTerminalLabel')}
            aria-label={t('toolbarTerminalLabel')}
            aria-pressed={terminalVisible}
          >
            <Terminal size={TOOLBAR_ICON_SIZE} strokeWidth={TOOLBAR_STROKE_WIDTH} />
          </button>
          <DefineColorToolbarButton settings={settings} />
        </div>
        <div className="toolbar-group toolbar-navigation-actions" aria-label={t('toolbarNavGroup')}>
          <button
            data-no-window-drag="true"
            className="toolbar-settings-btn"
            onPointerEnter={onPreloadSettings}
            onFocus={onPreloadSettings}
            onClick={onOpenSettings}
            data-tooltip={t('toolbarSettingsLabel')}
            aria-label={t('toolbarSettingsLabel')}
          >
            <SlidersHorizontal size={TOOLBAR_ICON_SIZE} strokeWidth={TOOLBAR_STROKE_WIDTH} />
          </button>
        </div>
        <div className="toolbar-group toolbar-mode-group" aria-label="文档模式">
          <DocumentModeSwitcher
            mode={docMode}
            onChange={onSetDocMode}
            disabled={editingDisabled}
          />
        </div>
        {/* 右栏开关:常驻在工具栏最右端(此前埋在 view 组中间、且只在右栏已打开时才出现,找不到)。
            无右栏时点它打开上次用过的右栏,已打开时折叠/展开 —— 与最左端「文件树」开关首尾对称。 */}
        {rightPanelAvailable && (
          <div className="toolbar-group toolbar-panel-actions" aria-label="右侧面板">
            <button
              className={!rightPanelOpen || rightPanelCollapsed ? 'active' : ''}
              onClick={onToggleRightPanel}
              data-no-window-drag="true"
              data-tooltip={rightPanelOpen
                ? (rightPanelCollapsed ? t('toolbarExpandRightPanel') : t('toolbarCollapseRightPanel'))
                : t('toolbarOpenRightPanel')}
              aria-label={rightPanelOpen
                ? (rightPanelCollapsed ? t('toolbarExpandRightPanel') : t('toolbarCollapseRightPanel'))
                : t('toolbarOpenRightPanel')}
              aria-pressed={!rightPanelOpen || rightPanelCollapsed}
            >
              {rightPanelOpen && !rightPanelCollapsed
                ? <PanelRightClose size={TOOLBAR_ICON_SIZE} strokeWidth={TOOLBAR_STROKE_WIDTH} />
                : <PanelRightOpen size={TOOLBAR_ICON_SIZE} strokeWidth={TOOLBAR_STROKE_WIDTH} />}
            </button>
          </div>
        )}
      </div>
      <Tooltip
        label={toolbarTooltip?.label ?? ''}
        reference={toolbarTooltip?.reference ?? null}
        placement="bottom"
        open={toolbarTooltip !== null}
      />
    </div>
  );
}

