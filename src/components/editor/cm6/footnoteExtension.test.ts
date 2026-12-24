// @vitest-environment jsdom
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { afterEach, describe, expect, it } from 'vitest';
import { footnoteExtension } from './footnoteExtension';

describe('footnoteExtension', () => {
  let view: EditorView | null = null;
  afterEach(() => { view?.destroy(); view = null; document.body.replaceChildren(); });

  it('folds definitions and renders references', () => {
    const parent = document.createElement('div'); document.body.append(parent);
    view = new EditorView({ parent, state: EditorState.create({ doc: '正文[^1]\n\n[^1]: 说明', extensions: footnoteExtension() }) });
    expect(view.contentDOM.querySelector('.cm6-footnote-ref')).not.toBeNull();
    expect(view.contentDOM.querySelector('.cm6-footnote-definition')).not.toBeNull();
  });

  it('keeps definition text visible in the writing view widget', () => {
    const parent = document.createElement('div'); document.body.append(parent);
    view = new EditorView({ parent, state: EditorState.create({ doc: '正文[^1]\n\n[^1]: 脚注内容', extensions: footnoteExtension() }) });
    expect(view.contentDOM.querySelector('.cm6-footnote-definition')?.textContent).toContain('脚注内容');
  });

  it('does not unfold a definition just because the caret is at its end', () => {
    const parent = document.createElement('div'); document.body.append(parent);
    view = new EditorView({ parent, state: EditorState.create({ doc: '正文[^1]\n\n[^1]: 脚注内容', extensions: footnoteExtension() }) });
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    expect(view.contentDOM.querySelector('.cm6-footnote-definition')?.textContent).toContain('脚注内容');
  });

  it('returns definition source when selection enters it', () => {
    const parent = document.createElement('div'); document.body.append(parent);
    view = new EditorView({ parent, state: EditorState.create({ doc: '[^x]: [escaped] text', extensions: footnoteExtension() }) });
    view.dispatch({ selection: { anchor: 2 } });
    expect(view.contentDOM.textContent).toContain('[^x]: [escaped] text');
  });

  it('点击引用跳转到正文脚注，跳过代码围栏中的同名定义', () => {
    const parent = document.createElement('div'); document.body.append(parent);
    const doc = '```txt\n[^n]: 假定义\n```\n\n正文[^n]\n\n[^n]: 真实定义\n\n末尾';
    view = new EditorView({
      parent,
      state: EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage }), footnoteExtension()] }),
    });
    view.dispatch({ selection: { anchor: doc.length } });
    const ref = view.contentDOM.querySelector<HTMLButtonElement>('.cm6-footnote-ref');
    expect(ref).not.toBeNull();
    ref!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    ref!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(view.state.selection.main.head).toBe(doc.indexOf('[^n]: 真实定义'));
  });

  it('在脚注按钮上按 Enter 跳转，不在正文插入换行', () => {
    const parent = document.createElement('div'); document.body.append(parent);
    const doc = '正文[^n]\n\n[^n]: 真实脚注\n\n末尾';
    view = new EditorView({ parent, state: EditorState.create({ doc, extensions: footnoteExtension() }) });
    view.dispatch({ selection: { anchor: doc.length } });
    const ref = view.contentDOM.querySelector<HTMLButtonElement>('.cm6-footnote-ref');
    expect(ref).not.toBeNull();
    ref!.focus();
    ref!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(view.state.doc.toString()).toBe(doc);
    expect(view.state.selection.main.head).toBe(doc.indexOf('[^n]:'));
  });
});
