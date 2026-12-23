// @vitest-environment jsdom
import { EditorState, Transaction, type Extension } from '@codemirror/state';
import { history, redo, undo } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyCm6Format } from './cm6FormatService';

function createView(doc: string, from = 0, to = doc.length, extensions: Extension[] = []) {
  const host = document.createElement('div');
  document.body.append(host);
  const view = new EditorView({
    state: EditorState.create({ doc, selection: { anchor: from, head: to }, extensions }),
    parent: host,
  });
  return { host, view };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('applyCm6Format', () => {
  it('插入链接时保留正向与反向选区', () => {
    for (const [anchor, head] of [[1, 4], [4, 1]]) {
      const { view } = createView('首abc尾', anchor, head);
      applyCm6Format(view, { type: 'link' });
      expect(view.state.doc.toString()).toBe('首[abc](https://)尾');
      expect(view.state.selection.main).toMatchObject({ anchor: anchor + 1, head: head + 1 });
      view.dispatch(view.state.replaceSelection('X'));
      expect(view.state.doc.toString()).toBe('首[X](https://)尾');
      view.destroy();
    }
  });

  it('链接内输入撤销重做后继续输入不会替换整个链接', () => {
    const { view } = createView('首abc尾', 1, 4, [history()]);
    applyCm6Format(view, { type: 'link' });
    view.dispatch({ ...view.state.replaceSelection('X'), annotations: Transaction.userEvent.of('input.type') });
    expect(undo(view)).toBe(true);
    expect(redo(view)).toBe(true);
    view.dispatch({ ...view.state.replaceSelection('Y'), annotations: Transaction.userEvent.of('input.type') });
    expect(view.state.doc.toString()).toBe('首[Y](https://)尾');
    view.destroy();
  });

  it('加粗后输入撤销重做，再输入只替换选中的正文', () => {
    const { view } = createView('首abc尾', 1, 4, [history()]);
    applyCm6Format(view, { type: 'bold' });
    view.dispatch({ ...view.state.replaceSelection('X'), annotations: Transaction.userEvent.of('input.type') });
    expect(undo(view)).toBe(true);
    expect(redo(view)).toBe(true);
    view.dispatch({ ...view.state.replaceSelection('Y'), annotations: Transaction.userEvent.of('input.type') });
    expect(view.state.doc.toString()).toBe('首**Y**尾');
    view.destroy();
  });

  it('切换任务时保留缩进和已勾选状态，不叠加列表标记', () => {
    const { view } = createView('  - [X] 完成\n1. 待办');
    applyCm6Format(view, { type: 'task' });
    expect(view.state.doc.toString()).toBe('  - [X] 完成\n- [ ] 待办');
    applyCm6Format(view, { type: 'task' });
    expect(view.state.doc.toString()).toBe('  完成\n待办');
    view.destroy();
  });

  it('反向包裹含围栏的代码后继续输入只替换原文', () => {
    const { view } = createView('前\n```\n后', 5, 2);
    applyCm6Format(view, { type: 'codeblock' });
    const { anchor, head } = view.state.selection.main;
    expect(anchor - head).toBe(3);
    view.dispatch(view.state.replaceSelection('修改'));
    expect(view.state.doc.toString()).toBe('前\n\n````\n修改\n````\n\n后');
    view.destroy();
  });

  it.each([
    [{ type: 'heading', level: 1 }, '# '],
    [{ type: 'heading-up' }, '## '],
    [{ type: 'ul' }, '- '],
    [{ type: 'ol' }, '1. '],
    [{ type: 'quote-up' }, '> '],
  ] as const)('选区止于下一行开头时只格式化选中行 %o', (action, prefix) => {
    for (const [anchor, head] of [[0, 3], [3, 0]]) {
      const { view } = createView('一号\n二号\n三号', anchor, head);
      applyCm6Format(view, action);
      expect(view.state.doc.toString()).toBe(prefix + '一号\n二号\n三号');
      expect(view.state.selection.main.to).toBe(prefix.length + 3);
      view.destroy();
    }
  });

  it('不拆开光标两侧独立的粗体，不把粗体当作斜体', () => {
    const { view } = createView('**甲** 中间 **乙**', 7, 7);
    applyCm6Format(view, { type: 'bold' });
    expect(view.state.doc.toString()).toBe('**甲** 中**加粗文本**间 **乙**');
    view.dispatch({ selection: { anchor: 2 } });
    applyCm6Format(view, { type: 'italic' });
    expect(view.state.doc.toString()).toMatch(/^\*\*\*斜体文本\*甲\*\*/u);
    view.destroy();
  });

  it('反向选区切换加粗和插入公式块保持方向', () => {
    const { view } = createView('首abc尾', 4, 1);
    applyCm6Format(view, { type: 'bold' });
    expect(view.state.selection.main).toMatchObject({ anchor: 6, head: 3 });
    applyCm6Format(view, { type: 'bold' });
    expect(view.state.selection.main).toMatchObject({ anchor: 4, head: 1 });
    applyCm6Format(view, { type: 'math-block' });
    expect(view.state.doc.toString()).toBe('首\n$$\nabc\n$$\n尾');
    expect(view.state.selection.main).toMatchObject({ anchor: 8, head: 5 });
    view.destroy();
  });

  it('调整引用层级后保持正文中的光标位置', () => {
    const { view } = createView('正文内容', 2, 2);
    applyCm6Format(view, { type: 'quote-up' });
    expect(view.state.selection.main.head).toBe(4);
    applyCm6Format(view, { type: 'quote-down' });
    expect(view.state.selection.main.head).toBe(2);
    view.destroy();
  });

  it.each([
    ['bold', '**', '**'],
    ['italic', '*', '*'],
    ['underline', '<u>', '</u>'],
    ['sup', '<sup>', '</sup>'],
    ['sub', '<sub>', '</sub>'],
    ['highlight', '==', '=='],
  ] as const)('toggles existing %s markers for selected text and cursor', (type, open, close) => {
    const doc = `${open}文字${close}`;
    const { view } = createView(doc, open.length, open.length + 2);

    applyCm6Format(view, { type });
    expect(view.state.doc.toString()).toBe('文字');

    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: doc }, selection: { anchor: open.length + 1 } });
    applyCm6Format(view, { type });
    expect(view.state.doc.toString()).toBe('文字');
    view.destroy();
  });

  it('changes quote depth through a CM6 transaction', () => {
    const { view } = createView('> text', 0, 0);

    applyCm6Format(view, { type: 'quote-up' });
    expect(view.state.doc.toString()).toBe('>> text');

    applyCm6Format(view, { type: 'quote-down' });
    expect(view.state.doc.toString()).toBe('> text');
    view.destroy();
  });

  it('changes every selected quote line in one dispatch', () => {
    const { view } = createView('> a\n> b\nplain');
    applyCm6Format(view, { type: 'quote-up' });
    expect(view.state.doc.toString()).toBe('>> a\n>> b\n> plain');
    applyCm6Format(view, { type: 'quote-down' });
    expect(view.state.doc.toString()).toBe('> a\n> b\nplain');
    view.destroy();
  });

  it('requests React editing for links and code block languages', () => {
    const link = '[Typola](https://old.example)';
    const { view } = createView(link);
    applyCm6Format(view, { type: 'link-edit' }, (request) => {
      expect(request.kind).toBe('link');
      if (request.kind === 'link') request.apply({ label: 'Typola 官网', url: 'https://new.example', title: '主页' });
    });
    expect(view.state.doc.toString()).toBe('[Typola 官网](https://new.example "主页")');

    const block = '```\nconst x = 1;\n```';
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: block }, selection: { anchor: 0, head: block.length } });
    applyCm6Format(view, { type: 'codeblock-lang' }, (request) => {
      expect(request.kind).toBe('code');
      if (request.kind === 'code') request.apply('ts');
    });
    expect(view.state.doc.toString()).toBe('```ts\nconst x = 1;\n```');
    view.destroy();
  });

  it('clears selected inline and list markup', () => {
    const text = '- **strong**\n- `code`';
    const { view } = createView(text);

    applyCm6Format(view, { type: 'clear-format' });
    expect(view.state.doc.toString()).toBe('strong\ncode');
    view.destroy();
  });

  it('keeps horizontal rules intact when clearing format', () => {
    const { view } = createView('---\n___\n***');
    applyCm6Format(view, { type: 'clear-format' });
    expect(view.state.doc.toString()).toBe('---\n___\n***');
    view.destroy();
  });

  it('inserts a math block with the cursor on the empty line between fences', () => {
    const { view } = createView('正文', 2, 2);
    applyCm6Format(view, { type: 'math-block' });
    expect(view.state.doc.toString()).toBe('正文\n$$\n\n$$\n');
    expect(view.state.selection.main.anchor).toBe(6);
    view.destroy();
  });

  it('captures and applies inline format in one transaction', () => {
    const { view } = createView('**bold**\nplain', 0, 8);
    applyCm6Format(view, { type: 'capture-format' });
    view.dispatch({ selection: { anchor: 9, head: 14 } });
    applyCm6Format(view, { type: 'apply-format' });
    expect(view.state.doc.toString()).toBe('**bold**\n**plain**');
    view.destroy();
  });

  it('uses one format-painter action to capture, then apply and clear the captured format', () => {
    const { view } = createView('**bold**\nplain', 0, 8);
    applyCm6Format(view, { type: 'format-painter' });
    view.dispatch({ selection: { anchor: 9, head: 14 } });
    applyCm6Format(view, { type: 'format-painter' });
    expect(view.state.doc.toString()).toBe('**bold**\n**plain**');
    view.dispatch({ selection: { anchor: 9, head: 18 } });
    applyCm6Format(view, { type: 'format-painter' });
    expect(view.state.doc.toString()).toBe('**bold**\n**plain**');
    view.destroy();
  });
});

describe('heading-up / heading-down', () => {
  it('heading-up: H2 → H1', () => {
    const { view } = createView('## 标题', 3, 3);
    applyCm6Format(view, { type: 'heading-up' });
    expect(view.state.doc.toString()).toBe('# 标题');
    view.destroy();
  });

  it('heading-up: 正文 → H2, H1 保持不变', () => {
    const { view } = createView('正文', 1, 1);
    applyCm6Format(view, { type: 'heading-up' });
    expect(view.state.doc.toString()).toBe('## 正文');
    applyCm6Format(view, { type: 'heading-up' });
    expect(view.state.doc.toString()).toBe('# 正文');
    applyCm6Format(view, { type: 'heading-up' });
    expect(view.state.doc.toString()).toBe('# 正文');
    view.destroy();
  });

  it('heading-down: H1 → 正文, H2 → H3, H6 保持不变', () => {
    const { view } = createView('# 标题\n## 二级\n###### 六级', 1, 1);
    applyCm6Format(view, { type: 'heading-down' });
    expect(view.state.doc.toString()).toBe('标题\n## 二级\n###### 六级');
    const second = view.state.doc.toString().indexOf('## 二级');
    view.dispatch({ selection: { anchor: second + 1 } });
    applyCm6Format(view, { type: 'heading-down' });
    expect(view.state.doc.toString()).toBe('标题\n### 二级\n###### 六级');
    const sixth = view.state.doc.toString().indexOf('###### 六级');
    view.dispatch({ selection: { anchor: sixth + 1 } });
    applyCm6Format(view, { type: 'heading-down' });
    expect(view.state.doc.toString()).toBe('标题\n### 二级\n###### 六级');
    view.destroy();
  });
});

describe('editCodeBlockLanguage 定位', () => {
  const markdownExt = [markdown({ base: markdownLanguage })];

  it('语法树路径:光标在代码块体内任意行都能弹出语言编辑', () => {
    const doc = 'intro\n```js\nconst x = 1;\nconst y = 2;\n```\ntail';
    const bodyMiddle = doc.indexOf('const y');
    const { view } = createView(doc, bodyMiddle, bodyMiddle, markdownExt);
    applyCm6Format(view, { type: 'codeblock-lang' }, (request) => {
      expect(request.kind).toBe('code');
      if (request.kind === 'code') {
        expect(request.language).toBe('js');
        request.apply('ts');
      }
    });
    expect(view.state.doc.toString()).toBe('intro\n```ts\nconst x = 1;\nconst y = 2;\n```\ntail');
    view.destroy();
  });

  it('扫描回退:无语言扩展时光标在块体内也能定位并只改 fence 行', () => {
    const doc = '```\ncode line\n```';
    const inBody = doc.indexOf('code');
    const { view } = createView(doc, inBody, inBody);
    applyCm6Format(view, { type: 'codeblock-lang' }, (request) => {
      expect(request.kind).toBe('code');
      if (request.kind === 'code') request.apply('python');
    });
    expect(view.state.doc.toString()).toBe('```python\ncode line\n```');
    view.destroy();
  });

  it('光标不在任何代码块内时不弹窗', () => {
    const { view } = createView('plain text\nno block here', 5, 5, markdownExt);
    let called = false;
    applyCm6Format(view, { type: 'codeblock-lang' }, () => { called = true; });
    expect(called).toBe(false);
    view.destroy();
  });
});

describe('editLink 光标定位', () => {
  it('光标位于文档中部链接的 label 上时仍能编辑', () => {
    const doc = 'intro text [Typola](https://example.com) tail';
    const cursorInLabel = doc.indexOf('[') + 3;
    const { view } = createView(doc, cursorInLabel, cursorInLabel);
    applyCm6Format(view, { type: 'link-edit' }, (request) => {
      expect(request.kind).toBe('link');
      if (request.kind === 'link') request.apply({ label: 'T', url: 'https://typola.dev', title: '' });
    });
    expect(view.state.doc.toString()).toBe('intro text [T](https://typola.dev) tail');
    view.destroy();
  });
});
