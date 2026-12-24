# Typola 架构

Typola 是基于 Tauri v2 的桌面 Markdown 编辑器，技术栈：React 19、TypeScript、Vite 8、CodeMirror 6、remark/rehype 导出渲染器、Rust 后端。

## 编辑、分析和持久化的边界

- 每个打开的文档使用稳定的标签 ID。写作和源码共享 CM6 事务、选区和撤销历史。切换时保存会话，恢复时核对源文，关闭时释放。React 持有标签、版本、保存状态和冲突，后台写入完成只能更新发起写入的版本。候选稿保存历史快照后再次核对路径与正文。
- 自动保存默认关闭。开启后，编辑停止 800 毫秒尝试保存；同一版本失败后每隔 800 毫秒重试，连续三次失败则暂停并保留未保存状态。切换文档或继续编辑时取消旧版本尚未开始的重试。
- 另存为和重命名在进程内预占相关目标路径，重命名同时预占原路径，避免不同标签的文件操作互相覆盖。文件系统仍可能被其他进程修改，冲突检查不构成跨进程锁。
- 更新检查保留 Tauri updater 的版本查询。由于 Windows 安装器会直接退出应用，当前更新入口提示用户先保存、关闭 Typola，再前往发行页面手动下载安装；应用内不调用安装或重启命令。
- 统计、目录和折叠共用标题位置。达到 65,536 个 UTF-16 代码单元时，停输 180 毫秒后交给模块 Worker 处理，文档变更会取消旧任务。只接收同一文档、同一输入的结果。等待期间由 CM6 映射已有标题位置。Worker 不可用时回到同步分析。超长差异先剥离公共前后缀，剩余范围仍过大时按块展示，避免构造完整二次方矩阵。
- Vite 的 `config/vite-plugin-atomic-viewport.ts` 适配固定版本的 atomic-editor 和 codemirror-markdown-tables。行内预览按视口遍历，表格展示层的列宽填充与未编辑单元格源码分离。上游表格模型无法保留超过表头列数的单元格，这类内容保留为可编辑 Markdown，修正表头后再使用表格控件。上游代码匹配失败会中止构建。升级时核对选择、滚动、输入、表格和逐字保存回归。
- `read_opened_document_snapshot` 一次返回 4 字节小端头长度、JSON 指纹头与原文件字节。普通保存、制品覆盖与撤销校验预期指纹。Rust 在临时文件落盘后、原子替换前再次核对磁盘，冲突返回 `DOCUMENT_CONFLICT`。进程内串行提交无法锁住其他程序的写入。另存与重命名成功直接刷新工作区树，无需扩大 AI 输出目录的监听范围。
- 工具栏与右栏的 HTML 导出使用相同的渲染器、预设与图片嵌入服务。桌面端 `read_export_image` 校验路径范围和图片文件签名。WebView2 通过 Tauri IPC 读取本地二进制资源。

## Core Shape

- `src/app/AppLayout.tsx` owns the document lifecycle, lightweight opened-file tab state, editor mode, preview panels, update flow, and terminal panel visibility.

- `src/components/FileTreePanel.tsx` provides the left workspace file tree. It opens a user-selected directory, lazily expands folders, and delegates file reads back to the same controlled open path used by dialogs and OS file association. The workspace file tree is collapsed by default.

- CM6 表格的多选、行列手柄、导航、剪贴板、撤销和行列事务均由 `codemirror-markdown-tables` 持有；`TableContextMenu` 统一呈现 Obsidian 风格中文表格右键菜单，`tableInteractionExtension` 将菜单动作转发给上游行/列手柄，不维护表格选区、序列化或行列事务模型。整表删除通过 CM6 GFM 语法树定位 `Table` 源码节点并提交单笔 transaction；表格尾部退格先选中整表、再次退格才删除。表格内右键通过当前单元格反查上游行/列手柄，因此无需先手动框选整行或整列。非表格区域的 TSV/CSV/HTML 粘贴仍走兼容适配，表格 widget 内的粘贴和快捷键完全交给上游。

- `src/components/editor/cm6/Cm6MarkdownEditorPane.tsx` is the only Markdown writing entry. `src/components/EditorPane.tsx` provides its CM6 source and transaction bridge, while `src/components/editor/cm6/createMarkdownExtensions.ts` centralizes extension construction. Writing mode enables atomic-editor task/image/inline-preview widgets plus the open-source `codemirror-markdown-tables` table widget, and Typola-owned KaTeX and Mermaid widgets; source mode keeps live preview disabled. The table widget owns cell/range selection, row/column controls, clipboard operations, navigation, and cell-level CM6 editors while synchronizing edits back to the raw Markdown source. Typola's `footnoteExtension`, `hardBreakExtension`, `highlightExtension`, `htmlPreviewExtension`, and `imagePathExtension` add source-preserving decorations for footnotes, parser-recognized hard breaks, `==highlight==`, sanitized raw HTML, and image destinations containing spaces/CJK characters. `markdownSyntaxRanges` gates those decorations with the current Markdown syntax tree, excluding inline/fenced/indented code; entering a special image's source range reveals the original Markdown for editing. `EditorPanePaperBackground` wraps the CM6 editor with an optional static `@paper-design/shaders-react` paper texture; it supplies an opaque theme-colored base image because the package's empty image is transparent and otherwise produces a transparent framebuffer. `settingsService.editorPaperBackground` persists the toggle, maps `--theme-canvas` / `--theme-paper` to shader colors, and deliberately disables the effect for `night-current` and `abstract`. Math and Mermaid blocks use a shared source-hash/theme cache, render only when CM6 materializes the widget in the viewport, preserve source while the cursor is inside a block, and display a non-blocking error card on render failure. Preview synchronization and Mermaid IDs are scoped to each editor extension instance. `previewSyncExtension` supplies active heading indexes to the floating TOC, and `reviewMarkExtension` resolves review anchors and decorates their CM6 source lines without mutating editor DOM. `src/types/editorCore.ts` defines the stable `TypolaEditorKernel` contract for Markdown source reads/writes, selection, range replacement, current-document search, anchor validation, and search reveal commands.

- 编辑器右键菜单（`EditorContextMenu`）的命令语义遵循 Typora 惯例：右键落点不在当前选区内时，`handleContextMenu` 先把光标 dispatch 到落点再打开菜单，使"段落/格式/编辑语言/编辑链接"作用于右键所在块；落点在选区内则保留选区（剪切/复制仍可用）。"编辑语言"通过 CM6 语法树的 `FencedCode` 节点（覆盖光标位置）定位代码块，语法树不可用时回退 fence 行扫描，保存时只重写开 fence 行；"复制为 SVG" 仅在右键命中 `.typola-cm6-mermaid` widget 且其内部已渲染 svg 时出现，点击经 `clipboardService` 写入 SVG 源码文本。菜单"粘贴"与键盘 `onPaste` 共用 `cm6FormatService.applyClipboardData` 智能链路（表格 TSV/CSV/HTML → 结构化 HTML 转 Markdown → 纯文本），菜单侧优先 `navigator.clipboard.read()` 同时取 HTML 与纯文本，不可用时回退 `readText`。标题升降级（`heading-up`/`heading-down`，Ctrl+= / Ctrl+-）：H2-H6 逐级升、正文升为 H2、H1 保持；降低时 H1 回正文、H2-H5 逐级降、H6 与正文保持。

- CM6 performance-sensitive extensions are isolated in `Compartment`s created by `createLivePreviewExtensions`: mode/theme preview widgets, zoom, preview sync, review marks, task/link interactions, image assets, and heading folding have independent lifecycles. Prop changes reconfigure only affected compartments; `EditorPane` keeps the `EditorView` in a ref and binds selection/scroll listeners when the view is created, so editor creation does not trigger a React tree rerender. Preview scroll reads cached headings and throttles only viewport changes; document changes update synchronously. Heading fold decorations reuse a doc-change-only `StateField`, inline math rebuilds only when selection crosses a known math range, and Markdown analysis cache hits refresh true LRU recency.

- `src/components/FindReplacePanel.tsx`, `QuickOpenPanel.tsx`, and `EditAssistPanel.tsx` provide on-demand editing utilities. Their matching, recent-file, statistics, and snippet logic lives in small service modules so the main editor path stays light.

- `src/components/WordPaperPreviewPane.tsx`, `src/services/word/*`, and `src/services/wordExportService.ts` provide Word-style preview and in-process `.docx` export through the bundled TypeScript `docx` library. Word export has no Pandoc or other external executable dependency; the frontend reports parsing, layout, packaging, and file-write progress. Export paths are derived automatically from the current document path, with unsaved documents falling back to the user downloads directory.

- `src/components/WechatPreviewPane.tsx` is the HTML preview compatibility component. User-facing copy is generic rich HTML export/copy.

- `src/components/HtmlPreviewPane.tsx` and `src/services/htmlPreviewService.ts` provide a read-only HTML preview pane for AI-generated HTML artifacts. The right-side panel reads the file via `plugin-fs`, inlines local CSS/JS/images/media referenced from the artifact directory into a sandboxed iframe `srcDoc`, and exposes refresh / open-in-system-browser / return-to-artifact-center / close actions. `htmlPresentationService` reuses the same generic HTML build/inline helpers from `htmlPreviewService`, keeping the presentation bridge script separate.

- `src/services/pdfExport.ts` renders the current Markdown into a PDF-specific HTML document, opens the native save dialog, and sends the selected path to Rust. `src-tauri/src/export.rs` launches an installed Chrome, Chromium, or Edge binary in headless print mode with a temporary isolated profile, polls for stable non-empty output, then copies the completed PDF to the chosen path. Browser discovery is cached for the app session; export progress and results are reported through a non-blocking top-right progress toast.

- `src/services/markdownExportRenderer.ts` is the shared remark/rehype Markdown-to-export-HTML pipeline. HTML preview, Word paper preview, WeChat preview, and PDF export call it with Markdown source, then run their format-specific wrapping/export steps. It provides GFM, code highlighting, KaTeX, Mermaid SVG post-rendering, local image resolution, and AST-level HTML sanitization without Vditor. `wechatPreviewService` adds shared table CSS before each public HTML preset so Markdown tables remain visible in WeChat/HTML previews while preset-specific rules can still override the baseline. PDF export uses the same native save dialog as Word, so users choose its target file/folder before browser printing begins.

- HTML file export resolves local image `src` values against the source Markdown file, copies readable assets to the saved HTML file's configured sibling directory, and rewrites only copied references. Remote/data URLs and failed copies retain their original source, so export remains fail-open.

- CM6 live preview additionally owns source-preserving YAML frontmatter, footnote, and raw HTML decorations. The raw HTML widget is sanitized before DOM insertion and falls back to Markdown source while its range is selected; HTML-looking code examples are left literal by the syntax-tree boundary. Exported HTML continues through the shared AST sanitizer.

- `src/components/TerminalPanel.tsx` uses xterm.js for the bottom terminal panel.

- `src/components/motion/MotionProvider.tsx` provides the shared motion duration/easing tokens to Motion components and sets the app-wide Reduced Motion policy. Layout transitions remain interruptible; CSS-only surfaces share the same tokens and disable transitions in their Reduced Motion media rules. Panel width animations have a single Motion owner; pointer-driven resizing and tab indicator measurements are coalesced to one update per animation frame.

- `src/services/themeRegistry.ts` defines the Typola theme registry. The app ships five complete appearance themes: `plain-paper`, `night-current`, `ink-basin`, `abstract`, and `brutalist` (shown as 素笺 / 深海 / 墨韵 / 抽象 / 粗野). Settings persist `themeId` plus `themeOptions`; unknown ids fall back to `plain-paper`, while legacy `theme: "dark"` settings migrate to `night-current`. `brutalist` is a Neo-brutalism × vintage tool-manual theme — 0 border-radius, 1px pure-black borders, 5×5px hard shadow on interactive surfaces with hover/active translate feedback, a 30px grid paper background, and Source Han Serif SC / SF Mono font token overrides. The shared UI font is the self-hosted Source Han Serif SC variable-font subset under `public/fonts/`, with system fallbacks documented beside the asset.

- `src/components/conversation/ConversationPanel.tsx` provides the left AI Workbench conversation surface for Skill OS M1.

- `src/hooks/useAgentSession.ts` and `src/services/agent/*` bridge AI Provider headless stdout into typed message state and UI-friendly diagnostics. Claude Code and OpenCode are sendable providers; Codex CLI is registered for detection only until a parser/execution path exists.

- `src/services/documentWatchService.ts` bridges file watcher commands/events for the active document.

- `src-tauri/src/lib.rs` owns system file open/read/write commands, directory listing, document watching, single-instance forwarding, terminal PTY commands, AI CLI detection (`agent_detect`), and the headless AI Provider session commands used by the AI Workbench.

## Desktop File Flow

- File open paths can come from the native open dialog, drag/drop, OS file association, second-instance forwarding, or reopen-last-file.

- `read_opened_document`, `stat_opened_document`, and `write_opened_document` are controlled Rust commands for supported document types. The editor normalizes text internally and preserves uniform LF, CRLF, or CR line endings along with encoding and BOM metadata when saving. Mixed line-ending files are normalized to one detected style. The write command writes a same-directory temporary file, preserves the existing Unix mode when replacing an existing target, flushes it, and atomically replaces the target. `saveFileAs` uses the same command with the current default encoding in Tauri builds, so unsupported extensions are rejected consistently.

- `rename_opened_document` renames an already-saved writable document within its current directory. The frontend exposes it from the title/tab rename dialog and syncs the resulting path, file type, recent files, and active document state.

- Tauri plugin capabilities constrain plugin APIs such as dialog and plugin-fs scopes, including common user document locations and dialog-granted paths. They do not constrain custom Rust commands by themselves: every custom command must be registered in the command manifest and perform its own path/type validation. The desktop CSP allows Vditor renderer requirements, but does not allow `script-src 'unsafe-inline'`.

- Opening another document creates or switches to a lightweight file tab instead of replacing the active document. Dirty state is stored per opened tab; the active tab is marked by an accent underline plus bolder text, an open tab with unsaved changes shows an accent dot next to the file name (the two states coexist), and matching file-tree entries keep a leading `*`. Save requests carry tab identity, content snapshot, and revision, and same-path writes are serialized. A completed write only updates its originating tab; newer edits keep dirty state and their latest content. The active file state is mirrored into refs before editor content changes, so opening or switching files cannot write content into a stale tab identity. CodeMirror change events preserve their origin: the table extension's automatic formatting is accepted as the clean in-memory baseline only while the document is still clean, while formatting that follows a real edit remains dirty. Document transitions reset the active save-status indicator from the target tab. Closing dirty documents uses the save / discard / cancel decision model; multiple dirty tabs offer `全部保存` and `全部不保存`, and any failed save or cancelled Save As aborts closing. The Tauri close-request listener is registered once and reads that live dirty ref. After the decisions Typola explicitly calls `window.destroy()`, allows repeated close events while destruction is in progress, and falls back to the Rust `force_close_main_window` command if the frontend close API fails. The tab bar is hidden while only one file is open.

- `list_directory_entries` lists a user-selected workspace directory for the file tree. It includes directories and supported document files, excludes hidden/build-heavy folders such as `.git`, `node_modules`, `dist`, and `target`, and sorts folders before files.

- The left workspace tree and right preview panel are width-adjustable. The right Word preview can shrink to a compact width and keeps paper pages close to the resizer to reduce dead space. The review-mode sidebar (document + review workbench split) reuses the same right-rail resizer: it defaults to a 50/50 split, remembers dragged widths across restarts via `reviewPanelWidth` (null = default), and double-clicking the resizer clears the persisted value. The pinned floating TOC column is also drag-resizable (200–480px, persisted as `tocPanelWidth`), and the diff-review baseline/candidate columns use a draggable split resizer with a 360px per-side minimum (ratio persisted as `diffReviewSplitRatio`, clamped to 0.15–0.85). Both resizers share `src/hooks/usePaneResize.ts` — one rAF-coalesced pointer pipeline with cleanup on pointerup/pointercancel — so new panes must not grow their own drag logic; user-adjusted layout state is persisted through `settingsService`. The CM6 writing pane keeps breathing room between prose and the editor boundary via `--editor-inline-breathing` (clamped with viewport width), and the reading measure is widened by the same amount so the 70ch line length is not compressed. The right preview/workflow panel is also collapsible via a toolbar button: collapsing keeps the panel mounted (DOM not unmounted) but zeroes its layout width and disables interaction (`aria-hidden` + `inert`); expanding reuses the same node. Switching panel mode automatically un-collapses. The collapse toggle lives in `useRightPanel` (`rightPanelCollapsed` / `toggleRightPanelCollapsed`), and the toolbar button only renders when `rightPanelAvailable` is true (a non-`none` mode on a non-docx document).

- `tauri-plugin-single-instance` forwards secondary process argv paths to the running window through the existing `opened-paths` event. The NSIS installer also registers an Explorer context-menu entry (`用 Typola 打开`) for directories and directory backgrounds (Issue #283); the path filter keeps supported documents plus directories, and the frontend routes directory paths to workspace-root open instead of the document open flow. Because the left rail's `initialMode` only resolves at first render, setting the workspace root at runtime (argv directory launch or manual `打开文件夹`) also brings the left rail from `none` to `workspace`, so the file tree is visible immediately instead of requiring a restart.

- The active file is watched by Rust `notify` through `watch_opened_document` / `unwatch_opened_document`. External changes emit `file-changed`; the frontend compares the event fingerprint with the fingerprint returned by its own write instead of using a fixed time window. When a background tab becomes active, its fingerprint is checked first: clean tabs reload from disk, while dirty tabs enter the existing conflict flow. The workspace tree is loaded lazily and `打开文件夹` only changes the workspace root; it does not open every first-level document as a tab.

- If reopen-last-file fails, the stale path is cleared so the next launch does not retry a permanently missing document.

- Recently opened files are stored as lightweight local metadata in `localStorage` and filtered in memory for `Ctrl+Shift+P`; Typola does not scan the filesystem or workspace during quick open.

- Pasted clipboard images are written through the Rust `write_attachment_file` command into a sibling `assets/` directory for the current document, returning a relative Markdown image path to the editor.

## Editing Utilities

- File search uses `documentSearchService` with debounced panel input. It supports plain text, regex, case-sensitive, and whole-word matching, with a hard match cap to keep very large documents responsive.

- Document statistics use `documentStatsService` on a debounced copy of the current document, so typing does not synchronously recompute counts.

- Both writing and source modes expose precise CM6 transaction-backed insert, replace, undo, and reveal operations through `TypolaEditorKernel`. Find/replace supplies source ranges to `replaceRanges`, so single and all replacements each become one CM6 history entry instead of a React-side content rewrite.

- Toolbar controls, Markdown shortcuts, and the editor context menu all call `TypolaEditorKernel.format`; the sole CM6 formatter dispatches each document change, including quote depth, link URL, format clearing, and fenced-code language edits. Typora-aligned shortcuts cover code blocks (Ctrl+Shift+K), tables (Ctrl+T), math blocks (Ctrl+Shift+M), images (Ctrl+Shift+I), inline code (Ctrl+Shift+`), links (Ctrl+K), body text (Ctrl+0), jump-to-line (Ctrl+G via `kernel.gotoLine`), and list Tab/Shift-Tab indentation gated to list-item lines only.

- The CM6 formatter also provides paired inline toggles for underline, superscript, subscript, and source-preserved `==highlight==`; the export pipeline converts the latter to sanitized `<mark>` markup.

- External document sync is owned by `EditorPane` instead of the @uiw/react-codemirror controlled-replacement path: any whole-document change (AI candidate apply, agent disk reload, tab switch) is dispatched once with the selection remapped by longest-common-prefix/suffix alignment, so the cursor stays at the corresponding content. Per-document selection and scroll positions are saved and restored across tab switches. The `basicSetup` prop is reference-stabilized so typing re-renders never dispatch `StateEffect.reconfigure` (which would rebuild all widgets and interrupt IME composition). The find panel only auto-navigates on query/option/index changes, never on content-driven match recomputation.

- Typora high-frequency additions: a typewriter-scrolling extension (setting `editorTypewriterMode`, keeps the cursor line near 40% of the viewport with wheel/touch suppression windows), a fenced-code copy-button widget extension, and an HTML-rich-paste pipeline (`htmlPasteService`, turndown + GFM) that only converts when structural tags are present — table paste keeps its dedicated path and plain wrappers fall through to plain text.

- Local image resolution only expands asset scope for absolute paths inside the current document directory; metadata serialization escapes user text before creating HTML image markup. CM6 editing dialogs are dismissible by Escape, outside click, and trapped Tab navigation.

- Mermaid rendering is centralized in `mermaidRenderer`. It lazy-loads the Mermaid library, converts `language-mermaid` code blocks to SVG for preview and export renderers, and leaves syntax failures as source plus an inline error message. The same renderer feeds Markdown preview, AI/review previews, HTML preview output, and Word preview artifacts. Shared `ensureMermaidInitialized` keeps the CM6 and preview/export pipelines from overwriting each other's theme; after DOM insertion, `normalizeMermaidSvgViewport` uses the actual SVG drawing bounds to recover from release WebView2 builds that report an inflated `viewBox`, while preserving a small diagram padding; the CM6 widget extension polls `ensureSyntaxTree` until background parsing completes (large documents otherwise leave diagrams unrendered until the next interaction) and sanitizes SVG with a foreignObject-aware DOMPurify config; the Vditor preview pane short-circuits Vditor's bundled mermaid 11.6 pipeline via a pre-inserted placeholder script so Typola's strict pipeline renders exclusively; `sanitizeService` whitelists the SVG tags/attributes Mermaid output requires for Word paper preview, and strips `<style>` elements that live outside the `svg` subtree so the Mermaid compatibility does not widen the generic HTML CSS-injection surface.

## Terminal

The terminal is implemented with Tauri commands plus event streaming:

- `terminal_create` resolves a working directory and shell, creates a `portable-pty` PTY, and emits terminal output through `terminal_data`.

- `terminal_write`, `terminal_resize`, `terminal_kill`, and `terminal_clear` are exposed as front-end commands.

- `terminal_data` carries raw bytes from Rust. The frontend decodes bytes with `TextDecoder` using the current default encoding, which avoids Rust-side lossy UTF-8 replacement on Windows shells.

- Terminal registry locks are held only while resolving session handles. PTY write/resize/kill operations run outside the global registry lock so one blocked session does not freeze other sessions.

- `terminal_clear` writes `ESC[3J ESC[2J ESC[H` to the PTY in addition to clearing the xterm viewport.

- The bottom terminal is rendered inside an always-mounted animated shell owned by `AppLayout.tsx`. The shell animates height and opacity while `TerminalPanel` keeps its xterm host DOM and PTY runtime mounted, so hiding and showing the terminal preserves cursor/history. The shell re-fits the active xterm after the show animation completes, so its rows/columns match the restored viewport. The shell is inert and pointer-disabled while hidden; resizer pointer moves use zero-duration updates to avoid drag lag, and Reduced Motion disables the transition.

- Windows shell resolution prefers `pwsh.exe`, then `powershell.exe`, then `cmd.exe`. Current release documentation and distribution target Windows.

- The front end derives terminal cwd from the selected workspace tree first, then the opened file path; otherwise Rust falls back to the user home directory.

## Theme System

- Typola has two persisted appearance systems selected by `appearanceColorSystem`: `static-theme` and `define-color`. `AppLayout` is the only runtime owner and calls `applyAppearanceToDocument`; the dispatcher applies either the existing registry theme or the Define system and sets `html[data-color-system]`. New installations default to `define-color` with a white unselected base; Settings exposes explicit custom/theme mode controls, while choosing any theme card switches to `static-theme` without deleting the last Define configuration.

- `AppLayout` reapplies the persisted Define color settings on startup and whenever the settings snapshot changes; this prevents the color picker state from being stored but visually lost after relaunch.

- Static themes keep `themeId`, `themeOptions`, `themeRegistry.ts`, and generated `themes.css`. Define state lives in `defineColorSettings`, `src/services/defineColorSystem/*`, `src/components/defineColor/*`, and `define-color-system.css`. Define continues to own the `--dc-*` palette; a scoped `html[data-color-system='define-color']` semantic bridge maps application-wide `--theme-*` consumers onto that palette so existing controls follow the custom color without importing static theme values into Define derivation.

- The Define system ports the reference application's OKLCH palette derivation: one base color produces heavy/light bases, hue-adjusted neutral scales, text/icon/border/background aliases, optional ±25° gradient stops, and pattern composition. During hue drag, the wheel handle and mask receive the current pointer coordinate immediately while a separate visual hue ref prevents throttled React state from rolling the handle backward; app-wide token application remains rate-limited to prevent global style recalculation on every pointer event. Pointer release and clicks persist normalized settings.

- The Define popover is mounted through Floating UI Portal and contains the fixed-radius Hue Wheel, three-state saturation cycle (soft/balanced/vivid, balanced by default), 50 ordered presets, Solid/Gradient toggle, nine-pattern cycle, pattern-opacity slider, and bounded Surprise me randomizer. Persisted settings rehydrate the editor after loading, so reopening retains the exact selected color. Its two editor textures are byte-identical local assets and the eight Pattern files are official `demo.define.app` PNGs, so runtime use remains offline.

- The floating outline is an edge-triggered drawer: it stays visually hidden at the left edge until pointer or keyboard activation, and the toolbar can request it to open without pinning or covering the file tree. The hue wheel keeps its primary and gradient auxiliary handles on one immediate visual coordinate, while settings and Skill Hub surfaces use Define-specific contrast overrides rather than generic control backgrounds.

- `src/services/windowChrome.ts` converts the selected OKLCH base to sRGB and coalesces native chrome updates. On Windows, the Tauri `set_title_bar_color` command calls DWM caption/text color attributes so the native title bar follows custom selection with readable light/dark caption text; browser and non-Windows runtimes safely no-op.

- Theme colors are intentionally restrained: `plain-paper` preserves the classic light warm-white / warm-orange system, `night-current` uses a deep neutral stack with one cool accent, `ink-basin` is monochrome black/white/gray, and `abstract` is a Mondrian De Stijl palette (white canvas, pure black grid borders, Mondrian red / blue / yellow as accent / inserted / warning). `ink-basin` enforces that all canvas / surface / border / selection values are pure gray (`R = G = B`) so no chroma leaks into the monochrome stack. `plain-paper`'s warm tokens (selection, danger, ai-deleted, ai-primary, review-mark, warning) are tuned toward the Claude warm-light palette — selection is a near-neutral warm gray (`#dad6c9`), danger/ai-deleted are Claude-style sienna (`#bd6240`), and warning/ai-primary lean warm-amber / warm-taupe — so no token reads as pink against the cream background. `night-current` keeps a cool blue identity while pushing its warm tokens clearly into the orange/amber half of OKLCH (`#b17a5a` for danger/ai-deleted, `#c8985e` for warning) so they harmonize with the cool palette instead of clashing as pink-rose. `abstract` keeps its primaries pure and remaps terminal green/cyan/magenta aliases back to red or blue so the theme stays in red / blue / yellow / black / white. Shared panel/control/status colors are derived from the active theme tokens to avoid unrelated card and panel colors on the same page. SkillHub scene cards ignore per-scene category colors in ordinary themes and use neutral paper/border layers; only `abstract` restores per-scene accents, constrained to red, blue, yellow, black, and white. App-wide pink-prone OKLCH hardcodes (`.skill-hub-error`, `.selection-result-card-error`, `.diff-hunk-delete`, `.review-sidebar-item-tool-danger:hover`, `.file-tree-icon-doc`) have been moved to `--theme-danger` / non-pink OKLCH hues so no error / hover / focus state reintroduces pink.

- `npm run build:themes` generates `src/styles/themes.css` from the TypeScript registry. The generated file defines the `--theme-*` variable namespace for shell surfaces, paper, text, borders, accents, AI colors, review marks, editor colors, and terminal colors; `src/styles/app.css` imports it instead of carrying hand-written theme token blocks.

- `npm run audit:theme-contrast` checks the five theme registries against the WCAG relative-luminance thresholds used by editor text, secondary text, accents, status colors, paper, and canvas. The screenshot coverage in `e2e/editor-paper-bg.spec.ts` exercises all five themes and both toggle states while keeping three representative visual baselines.

- CodeMirror uses CSS variables in `createMarkdownExtensions`, so theme changes do not require rebuilding the editor. Vditor preview mode, Mermaid, AI floating surfaces, review marks, and xterm derive their host-specific theme values from the same theme registry. Existing xterm tabs refresh their options when `themeId` changes.

- `applyThemeToDocument` mounts `html[data-theme-transition='true']` during real theme switches and removes it after 260ms, letting app surfaces crossfade without changing the persisted theme contract.

- `themeOptions.reviewEnhanceMarks` controls stronger review markings when `html[data-doc-mode='review']` is active.

- Word / HTML / PDF export output does not follow the application theme. Export appearance remains controlled by export presets and export-specific renderers.

## AI Workbench

- The AI Workbench is provider-shaped. An AI Provider is a CLI backend such as Claude Code or OpenCode; each provider owns its executable path, optional model string, argument builder, stdout parser, diagnostics, and resume/session behavior.

- The right-rail `ConversationPanel` and `ConversationComposer` derive their backgrounds from `--theme-paper`, not from a hardcoded light tint, so the AI Workbench surface follows the active theme (warm cream under `plain-paper`, deep blue-black under `night-current`, pure white under `ink-basin`).

- `agent_detect` runs the selected provider's version command through Rust and supports either PATH lookup or a user-configured executable path. On Windows, bare commands should resolve to `.cmd` / `.exe` wrappers before `.ps1`, so npm-installed CLIs work without PowerShell execution-policy failures. When a npm `.cmd` wrapper points at a real executable such as `opencode.exe`, Rust starts that executable directly; only unresolved wrappers fall back to `cmd.exe` with forced argument quoting. Child processes spawn with `CREATE_NO_WINDOW` so wrappers do not flash a console.

- The Settings → AI CLI section surfaces runtime-specific availability and version checks. Claude Code keeps an optional Claude model string; OpenCode adds the same optional path and model shape plus install/docs guidance. Codex CLI is registered as a detection-only runtime: Typola can detect `codex --version`, but Codex is intentionally excluded from the Composer sendable provider list until a parser/execution path exists. Empty path values use the runtime default command (`claude`, `opencode`, or `codex`), and empty model values let executable CLIs choose their default model. OpenCode run and detect failures are mapped into user-facing diagnostics for missing CLI installs, bad executable paths, invalid `provider/model` strings, and auth failures.

- The active provider switcher lives in the AI Workbench composer footer as a compact pill button group, not as the primary control in Settings. Changing the active provider confirms the switch and starts a new provider-bound conversation.

- Skill OS M1 uses separate headless commands (`agent_session_start`, `agent_session_resume`, and `agent_session_cancel`) instead of the PTY terminal. Rust spawns the selected provider with ordinary pipes, writes prompts through stdin or the provider's matching non-interactive input path, and forwards each stdout line as the `agent-stdout` Tauri event.

- Claude Code currently runs with `claude -p --input-format text --output-format stream-json --verbose`, plus session, model, plugin directory, and allowed-directory arguments. OpenCode follows the same integration style with `opencode run --format json`, an optional model argument, the selected working directory, and permission flags only where they match OpenCode's documented CLI behavior. OpenCode session ids are CLI-owned `ses_...` values, so Typola does not pass its internal UUID as `--session`; later turns use `--continue` from the conversation artifact directory.

- Conversation sessions are provider-bound. Switching editor files does not reset message history, but switching between Claude Code and OpenCode cancels any active run, silences late stdout for that run, waits for the exit event or timeout, and then starts a new AI conversation instead of resuming the previous provider's CLI session.

- Frontend parsing is isolated in provider parser modules under `src/services/agent/`. The Claude Code parser maps stream-json into assistant text, thinking deltas, tool cards, usage summaries, and diagnostics. The OpenCode parser maps verified JSON events into the same UI event vocabulary: `text` parts become assistant text, `tool_use` parts become tool cards and tool results, `step_finish` becomes completion/usage state, and reasoning/thinking text is surfaced when the OpenCode stream includes it.

- The AI Workbench effective workspace root is resolved in this order: the user-selected `aiWorkspaceRoot`, then the user's default home directory. It does not fall back to the file-tree root or the current document directory. This root is used for provider cwd, allowed/read directories, `.typola-output`, artifact generation/scanning, and the Composer working-directory display. Choosing a workspace in the Composer WorkingDirPicker persists `aiWorkspaceRoot` and takes precedence over the default directory.

- Changing the AI workspace starts a new conversation: the frontend confirms the change, cancels any active headless run, clears local messages, and lets the next prompt create/resume a fresh in-memory Claude session for the new cwd.

- Composer context chips are prompt context for Claude Code: the current document and attached files are appended to stdin text as reference paths when they need to be introduced. The current document chip is removable for the current file, and switching files restores a new current-document chip without resetting the global conversation. The active conversation records the current-document path that was last injected, so Claude follow-up sends avoid repeating the same document in prompt text but inject a newly opened editor file.

- Visible context chips also produce provider reference paths on every send. Claude receives these paths through prompt text and allowed-directory arguments. OpenCode freeform chat keeps the prompt text unchanged and receives repeated `--file <path>` arguments each turn while the user's actual message stays the `opencode run` message argument. OpenCode SkillHub command conversations additionally append the same `参考以下文件` prompt block as Claude so command prompts can see the reference-file intent while still receiving `--file` paths. On Windows, npm `.cmd` wrappers are resolved to the real target executable where possible so shell metacharacters in the prompt are not reparsed by `cmd.exe`. OpenCode runs with its process cwd in the conversation artifact directory, but its `--dir` project directory points at the effective AI workspace root so file discovery matches the selected/default workbench directory instead of the empty `.typola-output` conversation folder.

- The Composer `+` menu exposes three Claude-native integrations for M1: file attachment, `.mcp.json` editing under the selected cwd, and Plugin directories. Plugin directories are persisted as `aiPluginDirs` and forwarded to Rust so `build_claude_headless_args` appends repeated `--plugin-dir <path>` pairs.

- SkillHub system templates and user-added local skills are scoped by AI Provider before rendering install actions. Claude scans `.claude/skills` and keeps the slash-command prompt flow; OpenCode scans global and project `.opencode/commands` / `.opencode/command` Markdown commands plus `opencode.jsonc` `command` entries, stores those additions as OpenCode-capable, shows a natural-language Composer prefill, and invokes them through `opencode run --command <name>` instead of injecting a Claude-style `/skill` prompt. In OpenCode command conversations, the text the user leaves in Composer is passed as the positional `<prompt>` after `--command <name>`; command templates may consume it through their own argument placeholders, while Typola still passes visible context files separately through `--file`. Built-in scene templates can declare OpenCode support; when a scanned local command matches a built-in template name, the scene card is immediately selectable without a separate custom scene addition. SkillHub install prompts and reload/error labels are provider-aware so OpenCode command setup is not described as Claude skill installation.

- For M2 artifact return, headless requests can pass provider-specific allowed-directory arguments where supported. Typola runs providers from `<effective-workspace-root>/.typola-output/<conversation>/` and appends a lightweight write guard to the CLI prompt, so newly generated artifacts are directed to the current conversation folder instead of the workspace root or source document directory. Provider-specific read/write access to the effective workspace root should be added only through documented CLI flags.

- Provider parsers may emit an `artifact_file` event when JSON output reports Write/Edit-style tool calls with a file path. The workspace watcher listens only to the effective `.typola-output/` directory as a provider-neutral fallback, avoiding recursive watches on the whole home/workspace tree. The artifact center scans `.typola-output/` through the Rust `scan_artifacts` command, which only accepts a canonical `.typola-output` root and returns manifest metadata plus legacy files without relying on frontend `fs:scope` grants for arbitrary workspaces. The UI shows artifacts as right-bottom filename chips and right-panel list entries; clicking a chip opens the file in the central editor, and `archive_artifact_to_workspace` moves a temporary artifact into the workspace with automatic name de-duplication. The artifact center persists lightweight `artifact.json` manifests and can overwrite or undo-overwrite a source document; those commands are guarded in Rust by canonical path checks, so the target must match the manifest/current document expectation or remain inside the explicit workspace root.

- Artifacts are session-bound temporary material by design; only explicit user action promotes them into workspace assets. Generating an artifact auto-opens the right artifact panel (setting `autoOpenArtifactPanel`, default on), and the toolbar entry shows an unread badge driven by the persisted `artifactSeenCount` high-water mark. New manifests derive a semantic title from content (`deriveArtifactTitle`: HTML `<title>`/first `<h1>`, Markdown first ATX heading, 40-char cap). The promote action ("存为文件") asks for a name via `PromptDialog` (default = derived title; `archive_artifact_to_workspace` accepts `target_name`, sanitizes illegal characters, keeps the original extension, and de-duplicates), then `markArtifactArchived` rewrites the manifest in place: `status: archived`, `primaryFile` = new workspace path. All three archive entry points (artifact-center card, artifact chips, post-generation toast) funnel through this one naming prompt; markdown/revision artifacts also expose an "插入文档" action reusing the segment-diff merge flow. Archived cards hide the promote/insert/delete actions, since their primary file has left `.typola-output` and `delete_artifact_file` only accepts paths inside it. Because archiving moves the primary file out of the scanned tree, `scan_artifacts` additionally collects orphaned `artifact.json` manifests with `status: archived` so promoted cards remain visible and open the workspace file. Closing a conversation cleans up its `conv-N` directory: `conversation_output_status` reports pending artifact/backup counts, the frontend blocks running conversations and confirms when counts are non-zero (undo-overwrite backups die with the directory), then `cleanup_conversation_output` removes the directory after re-validating it is a single-level child of the canonical `.typola-output` root. Watcher events are filtered by ignore rules applied to the path *relative to the watched root* (a dot-prefixed watch root like `.typola-output` must not blanket-ignore its own contents), and emitted paths strip the Windows `\\?\` verbatim prefix so frontend prefix matching works. Only extension-bearing files surface as artifact chips — the `conv-N` directory's own mkdir event and the `artifact.json` manifest are metadata, not products.

- The headless workbench coexists with the terminal-based flow-mode agent path. The left rail is a single state machine (`none` / `workspace` / `aiWorkbench`), so file tree and AI Workbench are mutually exclusive and never create a fourth column. The existing bottom PTY terminal remains unchanged and flow mode no longer auto-opens it.

历史设计快照（2026-06-16，标为历史节点）：[`docs/AI_WORKBENCH_SPEC.md`](./AI_WORKBENCH_SPEC.md)。事实以本 ARCHITECTURE.md 为准，AI_WORKBENCH_SPEC.md 仅供回查设计动机。

## AI Review and Revision

- Review mode owns one unified comment list. Human comments keep their original text and have no required category; AI comments carry an optional review basis (`style.md`, Skill, or user requirement). Review comments and their `active` / `ignored` / `applied` state persist in versioned local storage keyed by normalized document path, with host-specific case sensitivity; a damaged record does not block opening the document, and deleting a workspace file or directory clears its records. Ignored comments are terminal records kept for history, excluded from default display, revision prompts, and review-export output, with no restore action in the product path.

- Review actions derive their gates independently: export is available when any non-ignored comment remains, including applied history; AI revision is available only when pending comments remain. The panel does not use a single mixed count for these actions.

- AI inspection and revision reuse the active provider-bound conversation. Conversation messages, active conversation id, and the Provider session UUID are persisted locally; after an application restart, Rust rebuilds its in-memory session registry from that UUID before resuming the native CLI session. Switching documents keeps generic conversation history but sends an explicit document-context boundary: the previous source, anchors, candidate, and local requirements become invalid, while the newly active file is passed as the only source document.

- A revision never writes directly to the source. `useDiffReview` persists one candidate per conversation and document, renders the baseline and editable candidate side by side, tracks accept/reject decisions and self-check status, and blocks apply when the candidate is stale or the self-check is blocked. Manual candidate edits mark self-check stale without starting another model run.

- Initial revision scope is resolved from the editor selection, active Markdown fold section, or full document. High-impact requests such as full rewrites, section deletion/merge, structural reorganization, or conclusion changes require confirmation before the single agent run starts.

- Applying a candidate first writes the baseline to `.typola-output/<conversation>/history/<document-key>/`, then commits one editor transaction. Save-as keeps the source unchanged and makes the new file active. History restore enters the same candidate/Diff flow instead of overwriting the document directly.

- `useFileTabs` calls a document-change guard while a candidate is open. The user must apply, save as, discard, or cancel before leaving the source document. External source changes mark the candidate stale; Typola never auto-merges them and offers reset-to-latest or recompare-on-latest actions.

- Review Markdown export appends readable comments plus versioned hidden metadata to a new `-检视版N.md` file. Typola can rehydrate that metadata into the visual list. Comment navigation uses unique text anchors; displayed Markdown line numbers are only an aid. Source mode uses the CodeMirror gutter, while WYSIWYG mode shows source block-start line numbers through an optional right-click view setting.

## Product Rules

- Product name is `Typola`.

- Auto-save exists as a setting but defaults to off.

- Custom Word and HTML export presets are open by default with an 8-slot cap.

- Legal-industry-only UX, beta authorization UI, and complex-table original-view workflows are not part of the rewritten product.

## Packaging

- `VERSION` is the only human-maintained release version. Tag and manual release workflows run `scripts/sync-version.mjs` inside CI before validation and signed builds, so derived package, Tauri, Cargo, and lock versions do not need manual edits or release commits. Tests, development, and `tauri:build:local` intentionally do not run this check.

- `npm run tauri dev` 运行时，Vite 会忽略 `src-tauri/target/**`，避免前端 dev server 监听 Rust 构建产物并在 Windows 上撞到 `app_lib.dll` 文件锁。

- Installer builds continue to use `tauri build` and produce Windows NSIS setup packages from `src-tauri/target/release/bundle/nsis/` plus MSI packages from `src-tauri/target/release/bundle/msi/`.

- Windows installer builds set `bundle.windows.webviewInstallMode=skip` and bundle `resources/MicrosoftEdgeWebview2Setup.exe` into both installer formats. NSIS also runs `src-tauri/windows/hooks.nsh` after installation; MSI relies on the app startup preflight to run the installed bootstrapper before the first WebView is created. This keeps both installer files compact, avoids Tauri bundler network timeouts, and repairs machines that do not already have WebView2 available; the target machine needs network access for the bootstrapper to download the Evergreen Runtime.

- MSI uses `src-tauri/windows/main.wxs`, a lightly customized Tauri WiX template. It keeps the `WixUI_InstallDir` directory chooser and explicitly declares elevated per-machine installation so Program Files installs request the required Windows permission instead of failing later with a directory-access error. NSIS is explicitly configured with `installMode=currentUser`, so the setup.exe path remains the no-admin default.

- Release builds initialize `tauri-plugin-log` for both debug and release, so startup/runtime failures can be diagnosed from the app log directory instead of disappearing behind the Windows GUI subsystem.

- On Windows, `main()` performs a WebView2 Runtime preflight before entering Tauri setup or constructing any WebView. It checks the per-user and per-machine WebView2 registry keys, attempts to run a bundled `MicrosoftEdgeWebview2Setup.exe` from the executable directory, `resources/`, or `TAURI_RESOURCE_DIR`, and exits with a clear message plus the official download page if the runtime is still unavailable.

- Signed release builds use `src-tauri/tauri.updater.conf.json`, Tauri updater keys, and a strict `windows-x86_64` manifest. `scripts/create-updater-manifest.mjs` accepts exactly one signed NSIS setup executable; GitHub Actions keeps the release in draft until NSIS, MSI, Portable, signatures, and `latest.json` are present.

- Tag releases require `vX.Y.Z` to match `VERSION` and a commit in `main` history. The tagged commit must change `VERSION` relative to its first parent; unchanged commit/version pairs fail before build. CI synchronizes all derived versions from `VERSION`, verifies them, then builds. The manual package workflow can publish only the latest `main` commit, applies the same version-change rule, refuses existing tags/releases, and otherwise remains available for build-only artifacts.

- 手动发布时，流水线要求存在对应的 `docs/version-notes/v<版本号>.md`，并在草稿公开前将其写入发行说明；文件缺失或写入失败会停止发布。

- The frontend update state machine handles checking, available, ignored and error states. Automatic checks surface a non-modal update card; the About section also offers download/ignore actions. Both distribution types direct users to the release page after advising them to save their documents and close Typola. GitHub release metadata checks use a 30-second request timeout; network errors remain visible in the About section. Settings toggles share `SettingsToggle`, exposing both `aria-pressed` and a localized visible On/Off state.

- Portable builds are produced by `scripts/build-portable.mjs` and include `.typola-portable`; the read-only `get_distribution_kind` command checks this marker beside the executable.

- On Windows, the portable packager copies `typola.exe`, `.typola-portable`, `MicrosoftEdgeWebview2Setup.exe`, a runtime note, and `Start-Typola.cmd` into a staging folder and emits `bundle/portable/*_windows-x64_portable.zip`. Users can launch `Typola.exe` directly: the Rust startup preflight checks the WebView2 Runtime before creating the app window, runs the bundled bootstrapper when the runtime is missing, and shows a visible error plus the official WebView2 download page if installation still fails. Portable update prompts open GitHub Releases instead of invoking the installer. `Start-Typola.cmd` remains as a diagnostic fallback with the same preflight.

- The inner Windows `typola.exe` is an implementation detail of the installer / portable package, not a supported standalone release artifact. Official Windows distribution artifacts are the installer and the portable zip.

## 本地验证能力

- `.nimo/verification/SKILL.md` 是项目验证入口，`.nimo/verification/features/` 是从用户入口、稳定句柄到可观察终态的 Feature Map。验证状态必须区分已在真实桌面 exe 执行、仅有渲染器回归和受外部条件阻塞的路径。
- 真实二进制验证使用 `.nimo/verification/tauri-verification.conf.json` 构建独立标识的 debug exe：`& '.\\node_modules\\.bin\\tauri.cmd' build --debug --no-bundle --config '.nimo/verification/tauri-verification.conf.json'`。这仍执行仓库的 `npm run build`，但不生成安装包，也不与正式单实例共享标识。
- `npm run verify:all` 直接启动 `src-tauri/target/debug/typola.exe`（单次），为 WebView2 注入一次性 profile 和动态 CDP 端口，通过 `http://tauri.localhost/` 的真实页面串行驱动 `.nimo/verification/features/` 中 15 个核心用户面的可达路径：smoke 段 fail-fast，deep 段 continue-on-failure；`npm run verify:core` 只跑 smoke 层核心用例。`features/index.md` 同时维护 27 个主要 exe 场景的目标矩阵，并在 `.nimo/verification/evidence/<run-id>-exe-core/` 保存版本、Git 工作树标识、动作（含 tier）、跳过原因、ARIA、截图和日志；`npm run verify:exe-editor` 保留旧的单一编辑器聚焦配方。
- Vite `npm run dev` 与 `npm run test:e2e` 仍用于快速渲染器回归；它们不是 Tauri IPC、WebView2、单实例或 Windows 文件对话框的证明。涉及文件、导出、终端、AI 或产物的验证必须同时核对其真实副作用，并遵守 Feature Map 的未验证/受阻状态。

