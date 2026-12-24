import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { sourceLineNumberGutter } from './sourceLineNumberGutter';

describe('sourceLineNumberGutter', () => {
  let view: EditorView | undefined;
  afterEach(() => { view?.destroy(); view = undefined; document.body.replaceChildren(); });

  it('为每个源码行显示对应行号，包括代码块与空行', () => {
    view = new EditorView({
      parent: document.body,
      state: EditorState.create({
        doc: '```md\n# 代码中的标题\n- 代码中的列表\n```\n\n正文',
        extensions: sourceLineNumberGutter(),
      }),
    });
    const numbers = Array.from(view.dom.querySelectorAll('.cm-block-source-line-number'), (element) => element.textContent);
    expect(numbers).toEqual(['1', '2', '3', '4', '5', '6']);
  });
});
