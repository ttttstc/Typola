import { forceParsing, language, syntaxTree, syntaxTreeAvailable } from '@codemirror/language';
import { findClusterBreak, Prec, type EditorState, type Line } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import { analyzeMarkdownState } from '../../../services/markdownAnalysisService';
import type { SourceRange } from './markdownSyntaxRanges';

type BlockFence = { block: SourceRange; mark: SourceRange };

function fenceOnLine(state: EditorState, line: Line): BlockFence | undefined {
  let node = syntaxTree(state).resolve(line.to, -1);
  while (node.parent && node.name !== 'FencedCode') node = node.parent;
  if (node.name === 'FencedCode') {
    const opening = node.firstChild;
    const closing = node.lastChild;
    // 未闭合的围栏也会被解析为 FencedCode，不能把后续正文当作可整删的块。
    if (!opening || closing?.name !== 'CodeMark' || closing.from === opening.from) return;
    const mark = opening.from >= line.from ? opening : closing;
    if (mark.to <= line.to) return { block: node, mark };
    return;
  }

  if (line.text.trim() !== '$$') return;
  const block = analyzeMarkdownState(state).mathBlocks.find(({ from, to }) => from === line.from || to === line.to);
  if (!block) return;
  const from = line.from + line.text.indexOf('$$');
  return { block, mark: { from, to: from + 2 } };
}

function boundaryBlock(state: EditorState, forward: boolean): SourceRange | undefined {
  const { doc } = state;
  const { head } = state.selection.main;
  const line = doc.lineAt(head);
  const joining = head === (forward ? line.to : line.from);
  if (!joining && !/[`~$]/u.test(line.text[head - line.from - (forward ? 0 : 1)])) return;

  const current = fenceOnLine(state, line);
  if (!joining) {
    if (current && head === (forward ? current.mark.from : current.mark.to)) return current.block;
    return;
  }

  const next = line.number + (forward ? 1 : -1);
  if (next < 1 || next > doc.lines) return;
  const adjacent = doc.line(next);
  const target = fenceOnLine(state, adjacent);
  const block = target?.block ?? current?.block;
  if (!block) return;

  const other = target ? line : adjacent;
  if (other.length) return block;
  // 普通空行仍可逐行合并，只在删到块内唯一的空行时选中整块。
  if (doc.lineAt(block.from).number === other.number - 1 && doc.lineAt(block.to).number === other.number + 1) {
    return block;
  }
}

const inlineStyles = new Set(['InlineCode', 'Strikethrough', 'StrongEmphasis', 'Emphasis']);

function prepareDeletion(view: EditorView, forward: boolean): boolean {
  let { state } = view;
  if (!state.facet(language)) return true;
  const selection = state.selection.main;
  // 用户明确选中的内容按选区删除，无需等待语法树。
  if (!selection.empty) return true;
  const line = state.doc.lineAt(selection.head);
  const candidates = [line];
  if (selection.empty && selection.head === (forward ? line.to : line.from)) {
    const adjacent = line.number + (forward ? 1 : -1);
    if (adjacent > 0 && adjacent <= state.doc.lines) candidates.push(state.doc.line(adjacent));
  }
  if (!candidates.some((candidate) => /[`~*_]|^\s*\$\$\s*$/u.test(candidate.text))) return true;
  const target = Math.min(state.doc.length, Math.max(view.viewport.to, ...candidates.map((candidate) => candidate.to + 1)));
  // 其他扩展可能已推进解析上下文，但当前 EditorState 仍持有旧语法树。
  if (syntaxTree(state).length < target || !syntaxTreeAvailable(state, target)) {
    if (!forceParsing(view, target, 16)) return false;
    state = view.state;
  }
  // 文档未完全解析时，起始围栏暂时没有闭合标记，不能据此判成未闭合。
  const undecidedFence = candidates.some((candidate) => {
    if (!/(?:`{3,}|~{3,})/u.test(candidate.text)) return false;
    let node = syntaxTree(state).resolve(candidate.to, -1);
    while (node.parent && node.name !== 'FencedCode') node = node.parent;
    return node.name === 'FencedCode'
      && (!node.firstChild || node.lastChild?.name !== 'CodeMark' || node.lastChild.from === node.firstChild.from);
  });
  return !undecidedFence || (syntaxTreeAvailable(state) && syntaxTree(state).length >= state.doc.length)
    || forceParsing(view, state.doc.length, 16);
}

function emptiedInlineRange(state: EditorState, forward: boolean): SourceRange | undefined {
  const selection = state.selection.main;
  let { from, to } = selection;
  let node: SyntaxNode | null = syntaxTree(state).resolve(from, selection.empty && !forward ? -1 : 1);
  let emptied: SourceRange | undefined;
  for (; node; node = node.parent) {
    if (!inlineStyles.has(node.name)) continue;
    if (from === to) {
      const line = state.doc.lineAt(from);
      const end = line.from + findClusterBreak(line.text, from - line.from, forward, forward);
      if (forward) to = end;
      else from = end;
    }
    if (node.firstChild?.to !== from || node.lastChild?.from !== to) continue;
    emptied = node;
    from = node.from;
    to = node.to;
  }
  return emptied;
}

function handleDelete(view: EditorView, forward: boolean): boolean {
  let { state } = view;
  if (state.readOnly || view.composing || state.selection.ranges.length !== 1) return false;
  if (!prepareDeletion(view, forward)) {
    const message = '文档仍在解析，请稍后重试删除。';
    view.dispatch({ effects: EditorView.announce.of(message) });
    window.dispatchEvent(new CustomEvent('typola:parse-pending', { detail: message }));
    return true;
  }
  state = view.state;
  if (state.selection.main.empty) {
    const block = boundaryBlock(state, forward);
    if (block) {
      view.dispatch({ selection: { anchor: block.from, head: block.to }, scrollIntoView: true });
      return true;
    }
  }

  const range = emptiedInlineRange(state, forward);
  if (!range) return false;
  view.dispatch({
    changes: { from: range.from, to: range.to },
    selection: { anchor: range.from },
    userEvent: 'delete.selection',
    scrollIntoView: true,
  });
  return true;
}

export const blockBoundaryKeymap = Prec.highest(keymap.of([
  { key: 'Backspace', run: (view) => handleDelete(view, false) },
  { key: 'Delete', run: (view) => handleDelete(view, true) },
]));
