// 目录、预览与折叠共用标题位置，同名标题按顺序区分。
// 仅在视口内创建折叠按钮，折叠范围仍覆盖整节，避免滚动时漏出正文。
import { StateEffect, StateField, Transaction, type EditorState, type Extension, type Range } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate, WidgetType } from '@codemirror/view';
import { foldKey, type FoldKey } from '../../../services/headingFoldService';
import { BACKGROUND_ANALYSIS_LENGTH, type HeadingPosition, stateHeadings } from '../../../services/markdownAnalysisService';

const FOLD_TOGGLE_CLASS = 'typola-heading-fold-toggle';
const FOLDED_LINE_CLASS = 'typola-cm-line-folded';

const toggleFoldEffect = StateEffect.define<FoldKey>();
const setFoldedEffect = StateEffect.define<ReadonlySet<FoldKey>>();

const foldedField = StateField.define<ReadonlySet<FoldKey>>({
  create: () => new Set<FoldKey>(),
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(toggleFoldEffect)) {
        const next = new Set(value);
        if (next.has(e.value)) next.delete(e.value);
        else next.add(e.value);
        return next;
      }
      if (e.is(setFoldedEffect)) return e.value;
    }
    return value;
  },
});

type HeadingFoldOptions = {
  initial?: ReadonlySet<FoldKey>;
  /** 折叠集合变化时回调(用于把 editor 内的折叠镜像到 React state)。 */
  onChange?: (folded: ReadonlySet<FoldKey>) => void;
};

export const resolveHeadings = StateEffect.define<readonly HeadingPosition[]>();

function initialHeadings(state: EditorState): readonly HeadingPosition[] {
  return state.doc.length >= BACKGROUND_ANALYSIS_LENGTH ? [] : stateHeadings(state);
}

// 大文档沿用同一份后台分析结果。输入期间只映射已有位置，避免同步重解析全文。
export const headingsField = StateField.define<readonly HeadingPosition[]>({
  create: initialHeadings,
  update(headings, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(resolveHeadings)) return effect.value;
    }
    if (!transaction.docChanged) return headings;
    if (transaction.newDoc.length < BACKGROUND_ANALYSIS_LENGTH) return stateHeadings(transaction.state);
    return headings.flatMap(heading => {
      const from = transaction.changes.mapPos(heading.from, 1);
      const to = transaction.changes.mapPos(heading.to, -1);
      return from < to ? [{ ...heading, from, to }] : [];
    });
  },
});

class FoldToggleWidget extends WidgetType {
  readonly level: number;
  readonly text: string;
  readonly sectionIndex: number;
  readonly folded: boolean;
  constructor(level: number, sectionIndex: number, text: string, folded: boolean) {
    super();
    this.level = level;
    this.sectionIndex = sectionIndex;
    this.text = text;
    this.folded = folded;
  }
  eq(other: FoldToggleWidget) {
    return this.level === other.level
      && this.sectionIndex === other.sectionIndex
      && this.text === other.text
      && this.folded === other.folded;
  }
  toDOM() {
    const span = document.createElement('span');
    span.className = FOLD_TOGGLE_CLASS;
    span.textContent = this.folded ? '▶' : '▼';
    span.setAttribute('role', 'button');
    span.setAttribute('aria-label', this.folded ? '展开' : '折叠');
    span.setAttribute('aria-expanded', String(!this.folded));
    span.setAttribute('data-typola-fold-level', String(this.level));
    span.setAttribute('data-typola-fold-index', String(this.sectionIndex));
    span.setAttribute('data-typola-fold-text', this.text);
    span.tabIndex = 0;
    span.contentEditable = 'false';
    return span;
  }
  ignoreEvent(event: Event) {
    // click/keydown 必须交给 foldClickHandler 产生 CM6 transaction；只屏蔽
    // mousedown 的编辑器选区副作用。
    return event.type === 'mousedown';
  }
}

function buildFoldDecorations(
  { state, viewport }: EditorView,
  headings: readonly HeadingPosition[],
  folded: ReadonlySet<FoldKey>,
): DecorationSet {
  if (headings.length === 0) return Decoration.none;
  const docLen = state.doc.length;
  const ranges: Range<Decoration>[] = [];

  for (let i = 0; i < headings.length; i++) {
    const h = headings[i];
    const visible = h.from >= viewport.from && h.from <= viewport.to;
    if (!visible && !folded.size) {
      if (h.from > viewport.to) break;
      continue;
    }
    const isFolded = folded.size > 0 && folded.has(foldKey(h.level, h.text, i));
    if (visible) ranges.push(Decoration.widget({
      widget: new FoldToggleWidget(h.level, i, h.text, isFolded),
      side: -1,
    }).range(h.from, h.from));

    if (!isFolded) continue;
    let sectionEnd = docLen;
    for (let j = i + 1; j < headings.length; j++) {
      if (headings[j].level <= h.level) {
        sectionEnd = headings[j].from;
        break;
      }
    }
    const headingLineEnd = state.doc.lineAt(h.from).to;
    let pos = headingLineEnd + 1;
    while (pos < sectionEnd) {
      const line = state.doc.lineAt(pos);
      if (line.from >= sectionEnd) break;
      ranges.push(Decoration.line({ attributes: { class: FOLDED_LINE_CLASS } }).range(line.from));
      pos = line.to + 1;
    }
  }
  return Decoration.set(ranges, true);
}

function makeFoldPlugin(onChange?: (folded: ReadonlySet<FoldKey>) => void) {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = buildFoldDecorations(
          view,
          view.state.field(headingsField),
          view.state.field(foldedField),
        );
      }
      update(update: ViewUpdate) {
        const foldedChanged = update.transactions.some((tr) =>
          tr.effects.some((e) => e.is(toggleFoldEffect) || e.is(setFoldedEffect)),
        );
        if (update.docChanged || update.viewportChanged || foldedChanged
          || update.startState.field(headingsField, false) !== update.state.field(headingsField)) {
          this.decorations = buildFoldDecorations(
            update.view,
            update.state.field(headingsField),
            update.state.field(foldedField),
          );
          if (foldedChanged && onChange) {
            onChange(update.state.field(foldedField));
          }
        }
      }
    },
    { decorations: (v) => v.decorations },
  );
}

function toggleFoldFromEvent(event: MouseEvent | KeyboardEvent, view: EditorView): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const toggle = target.closest(`.${FOLD_TOGGLE_CLASS}`);
  if (!toggle) return;
  const levelStr = toggle.getAttribute('data-typola-fold-level');
  const indexStr = toggle.getAttribute('data-typola-fold-index');
  const text = toggle.getAttribute('data-typola-fold-text');
  if (!levelStr || !indexStr || text === null) return;
  event.preventDefault();
  event.stopPropagation();
  view.dispatch({
    effects: toggleFoldEffect.of(foldKey(Number(levelStr), text, Number(indexStr))),
    annotations: Transaction.userEvent.of('fold.toggle'),
  });
}

const foldClickHandler = EditorView.domEventHandlers({
  click(event, view) {
    toggleFoldFromEvent(event, view);
  },
  keydown(event, view) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const toggle = target.closest(`.${FOLD_TOGGLE_CLASS}`);
    if (!toggle) return;
    toggleFoldFromEvent(event, view);
  },
});

export function headingFoldExtension(options: HeadingFoldOptions = {}): Extension[] {
  const { initial = new Set(), onChange } = options;
  return [
    foldedField.init(() => new Set(initial)),
    headingsField,
    makeFoldPlugin(onChange),
    foldClickHandler,
  ];
}

/** 外部(React state)把折叠集合同步进 editor;需要 EditorView 实例。
 *  值未变时不 dispatch,避免 React state → editor → onChange → React 无限回环。 */
export function setFoldedHeadings(view: EditorView, folded: ReadonlySet<FoldKey>): void {
  const current = view.state.field(foldedField);
  if (sameFoldSet(current, folded)) return;
  view.dispatch({ effects: setFoldedEffect.of(folded) });
}

function sameFoldSet(a: ReadonlySet<FoldKey>, b: ReadonlySet<FoldKey>): boolean {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const key of a) if (!b.has(key)) return false;
  return true;
}
