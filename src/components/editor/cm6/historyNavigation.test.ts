// @vitest-environment jsdom
import { history, undo } from '@codemirror/commands';
import { EditorState, Transaction } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { redoWithInputCursor } from './historyNavigation';

describe('redoWithInputCursor', () => {
  let view: EditorView | undefined;
  afterEach(() => { view?.destroy(); view = undefined; document.body.replaceChildren(); });

  it('重做多处表格排版及输入时把光标放到输入后', () => {
    const doc = '| A | B |\n| --- | --- |\n| abc | 乙 |';
    const delimiter = doc.indexOf('---');
    const cell = doc.indexOf('abc');
    view = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc, selection: { anchor: cell, head: cell + 3 }, extensions: history() }),
    });
    view.dispatch({
      changes: [{ from: delimiter, to: delimiter + 3, insert: '-' }, { from: cell, to: cell + 3, insert: 'X' }],
      selection: { anchor: cell - 1 },
      annotations: Transaction.userEvent.of('input.type'),
    });
    expect(undo(view)).toBe(true);
    expect(redoWithInputCursor(view)).toBe(true);
    expect(view.state.selection.main).toMatchObject({ anchor: cell - 1, head: cell - 1 });
    view.dispatch(view.state.replaceSelection('Y'));
    expect(view.state.doc.toString()).toContain('| XY | 乙 |');
  });

  it('重做包裹格式仍保留正文选区', () => {
    view = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc: 'abc', selection: { anchor: 0, head: 3 }, extensions: history() }),
    });
    view.dispatch({
      changes: [{ from: 0, insert: '**' }, { from: 3, insert: '**' }],
      selection: { anchor: 2, head: 5 },
    });
    expect(undo(view)).toBe(true);
    expect(redoWithInputCursor(view)).toBe(true);
    expect(view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to)).toBe('abc');
  });
});
