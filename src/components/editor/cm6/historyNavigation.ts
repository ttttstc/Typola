import { redo } from '@codemirror/commands';
import { EditorSelection, Transaction } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';

// 重做单次输入后将光标置于新文字末尾，表格优先恢复事务保存的选区。
export function redoWithInputCursor(view: EditorView): boolean {
  const restored: { inserted?: { from: number; to: number }; tableSelection?: EditorSelection } = {};
  const applied = redo({
    state: view.state,
    dispatch: (transaction) => {
      for (const effect of transaction.effects) {
        const value: unknown = effect.value;
        if (value && typeof value === 'object' && 'typolaTableSelection' in value
          && value.typolaTableSelection instanceof EditorSelection) {
          restored.tableSelection = value.typolaTableSelection;
        }
      }
      const { main, ranges } = transaction.newSelection;
      if (ranges.length === 1 && !main.empty) {
        transaction.changes.iterChanges((_fromA, _toA, fromB, toB, text) => {
          if (text.length > 0 && main.from === fromB && main.to === toB) restored.inserted = { from: fromB, to: toB };
        });
      }
      view.dispatch(transaction);
    },
  });
  if (!applied) return false;
  const selection = view.state.selection;
  if (restored.tableSelection && restored.tableSelection.ranges.every((range) => range.to <= view.state.doc.length)) {
    view.dispatch({
      selection: restored.tableSelection,
      annotations: Transaction.addToHistory.of(false),
      scrollIntoView: true,
    });
    return true;
  }
  const { inserted } = restored;
  if (inserted && selection.ranges.length === 1
    && selection.main.from === inserted.from && selection.main.to === inserted.to) {
    view.dispatch({
      selection: { anchor: inserted.to },
      annotations: Transaction.addToHistory.of(false),
      scrollIntoView: true,
    });
  }
  return true;
}
