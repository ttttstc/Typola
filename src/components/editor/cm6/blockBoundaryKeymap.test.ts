import { defaultKeymap, history, undo } from '@codemirror/commands';
import { EditorView, keymap } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLivePreviewExtensions } from './createLivePreviewExtensions';
import { createMarkdownExtensions } from './createMarkdownExtensions';

let view: EditorView;

function open(marked: string, livePreview = true) {
  const [left, selected, right] = marked.split('¦');
  view = new EditorView({
    doc: marked.replaceAll('¦', ''),
    selection: { anchor: left.length, head: left.length + (right === undefined ? 0 : selected.length) },
    extensions: createMarkdownExtensions({
      fontFamily: 'monospace',
      fontSize: 14,
      tabSize: 4,
      wordWrap: true,
      extraExtensions: [history(), keymap.of(defaultKeymap), ...createLivePreviewExtensions({ baseSize: 14, livePreview })],
    }),
    parent: document.body,
  });
}

function press(key: string) {
  view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  return view.state.doc.toString();
}

afterEach(() => { view.destroy(); vi.restoreAllMocks(); });

describe('写作模式删除围栏块', () => {
  const block = '```js\nhello\n```';

  it('解析尚未完成时不破坏围栏，解析后可重试删除', () => {
    const marked = '前文\n```js\nhello\n¦```\n后文';
    const source = marked.replace('¦', '');
    const base = Date.now();
    let ticks = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => base + (++ticks * 1000));
    try {
      open(marked);
      expect(press('Delete')).toBe(source);
    } finally {
      clock.mockRestore();
    }
    expect(press('Delete')).toBe(source);
    const { from, to } = view.state.selection.main;
    expect(view.state.sliceDoc(from, to)).toBe(block);
    expect(press('Delete')).toBe('前文\n\n后文');
    expect(undo(view)).toBe(true);
    expect(view.state.doc.toString()).toBe(source);
  });

  it.each([
    ['Delete', '前文\n```js\nhello\n¦```\n后文', block],
    ['Backspace', '前文\n```js\nhello\n```¦  \n后文', block + '  '],
    ['Backspace', '前文\n```js\nhello\n```\n¦后文', block],
    ['Delete', '前文¦\n```js\nhello\n```\n后文', block],
    ['Backspace', '前文\n```js\nhello\n```¦\n后文', block],
    ['Delete', '前文\n¦```js\nhello\n```\n后文', block],
    ['Backspace', '前文\n```js\n¦hello\n```\n后文', block],
    ['Delete', '前文\n```js\nhello¦\n```\n后文', block],
    ['Backspace', '前文\n```js\n¦\n```\n后文', '```js\n\n```'],
    ['Delete', '前文\n```js¦\n```\n后文', '```js\n```'],
    ['Backspace', '前文\n~~~~ts\n~~~\n~~~~\n¦后文', '~~~~ts\n~~~\n~~~~'],
    ['Delete', '前文¦\n```mermaid\ngraph TD\n A-->B\n```\n后文', '```mermaid\ngraph TD\n A-->B\n```'],
    ['Backspace', '前文\n$$\nx+1\n$$\n¦后文', '$$\nx+1\n$$'],
    ['Delete', '前文\n$$\nx+1¦\n$$\n后文', '$$\nx+1\n$$'],
  ])('%s 先选中完整块，再删除，撤销还原原文 %s', (key, marked, expected) => {
    open(marked);
    const source = marked.replace('¦', '');
    expect(press(key)).toBe(source);
    const { from, to } = view.state.selection.main;
    expect(view.state.sliceDoc(from, to)).toBe(expected);
    expect(press(key)).toBe('前文\n\n后文');
    expect(undo(view)).toBe(true);
    expect(view.state.doc.toString()).toBe(source);
  });

  it.each([
    ['Backspace', '前文\n¦```js\nhello\n```¦\n后文', '前文\n\n后文'],
    ['Delete', '前文\n```js\n¦hello¦\n```\n后文', '前文\n```js\n\n```\n后文'],
    ['Backspace', '前文\n```js¦\nhello\n```\n后文', '前文\n```j\nhello\n```\n后文'],
    ['Delete', '```js\none¦\ntwo\n```', '```js\nonetwo\n```'],
    ['Backspace', '前文\n```js\nhello\n```\n¦\n后文', '前文\n```js\nhello\n```\n后文'],
    ['Delete', '前文\n¦\n```js\nhello\n```\n后文', '前文\n```js\nhello\n```\n后文'],
    ['Backspace', '前文\n```math\nhello\n$$¦', '前文\n```math\nhello\n$'],
    ['Backspace', '前文\n```js\nhello\n```  ¦\n后文', '前文\n```js\nhello\n``` \n后文'],
    ['Delete', '前文¦\n```js\n未闭合', '前文```js\n未闭合'],
    ['Backspace', '```txt\n$$\n¦例子\n$$\n```', '```txt\n$$例子\n$$\n```'],
    ['Delete', '前¦文\n```js\nhello\n```\n后¦文', '前文'],
  ])('%s 保留显式选区和普通编辑 %s', (key, marked, expected) => {
    open(marked);
    expect(press(key)).toBe(expected);
  });

  it('相邻两块只选中退格方向的块', () => {
    open('```js\nhello\n```\n¦~~~ts\nworld\n~~~');
    press('Backspace');
    expect(press('Backspace')).toBe('\n~~~ts\nworld\n~~~');
  });

  it('源码模式可直接删除围栏和正文之间的换行', () => {
    open('前文\n```js\nhello\n```\n¦后文', false);
    expect(press('Backspace')).toBe('前文\n```js\nhello\n```后文');
  });
});

describe('写作模式删除行内格式', () => {
  it.each([
    ['Delete', '~~¦hello¦~~'],
    ['Delete', '~~¦**abc**¦~~'],
    ['Delete', '~~¦**abc**x¦~~'],
    ['Backspace', '``¦hello¦``'],
    ['Delete', '**¦hello¦**'],
    ['Backspace', '~~**字¦**~~'],
    ['Delete', '_¦字_'],
    ['Backspace', '`😀¦`'],
  ])('%s 清空内容时同步移除已配对的空标记 %s', (key, marked) => {
    open(`前文\n${marked}\n后文`);
    expect(press(key)).toBe('前文\n\n后文');
    expect(undo(view)).toBe(true);
    expect(view.state.doc.toString()).toBe(`前文\n${marked.replaceAll('¦', '')}\n后文`);
  });

  it.each([
    ['前文`a¦bc¦d`后文', '前文`ad`后文'],
    ['前文**a¦bc**后文', '前文**ac**后文'],
    ['前文~~a¦**bc**¦d~~后文', '前文~~ad~~后文'],
    ['```js\n~~¦abc¦~~\n```', '```js\n~~~~\n```'],
  ])('不改动剩余内容的样式与代码字面量 %s', (marked, expected) => {
    open(marked);
    expect(press('Delete')).toBe(expected);
  });

  it('源码模式按选区原样删除', () => {
    open('~~¦hello¦~~', false);
    expect(press('Delete')).toBe('~~~~');
  });
});
