import { syntaxTree } from '@codemirror/language';
import { inCode } from './markdownSyntaxRanges';
import { materializeDocSource } from '../../../services/markdownAnalysisService';
import { Prec, StateField, type Extension } from '@codemirror/state';
import { Decoration, EditorView, WidgetType } from '@codemirror/view';

class FootnoteWidget extends WidgetType {
  private readonly id: string;
  private readonly definition: boolean;
  private readonly content: string;
  constructor(id: string, definition = false, content = '') {
    super();
    this.id = id;
    this.definition = definition;
    this.content = content;
  }
  toDOM(): HTMLElement {
    const element = document.createElement('button');
    element.type = 'button'; element.className = this.definition ? 'cm6-footnote-definition' : 'cm6-footnote-ref';
    element.dataset.footnote = this.id;
    element.textContent = this.definition
      ? `脚注 [${this.id}]：${this.content} · 点击定位`
      : `[${this.id}]`;
    return element;
  }
  ignoreEvent(): boolean { return false; }
}

function selectionEntersDefinition(selection: EditorView['state']['selection']['ranges'][number], definition: { from: number; to: number }): boolean {
  if (selection.empty) {
    return selection.from > definition.from && selection.from < definition.to;
  }
  return selection.from < definition.to && selection.to > definition.from;
}

function decorations(state: EditorView['state']) {
  const source = materializeDocSource(state);
  if (!source.includes('[^')) return Decoration.none;
  const definitions = new Map<string, { from: number; to: number; content: string }>();
  for (const match of source.matchAll(/^\[\^([^\]\r\n]+)\]:[ \t]*([^\n]*)/gmu)) {
    const from = match.index ?? 0;
    if (inCode(state, from)) continue;
    definitions.set(match[1], { from, to: from + match[0].length, content: match[2] ?? '' });
  }
  const ranges = [];
  for (const match of source.matchAll(/\[\^([^\]\r\n]+)\](?!:)/gu)) {
    const from = match.index ?? 0;
    if (!definitions.has(match[1]) || inCode(state, from) || state.selection.ranges.some((selection) => selection.from <= from + match[0].length && selection.to >= from)) continue;
    ranges.push(Decoration.replace({ widget: new FootnoteWidget(match[1]) }).range(from, from + match[0].length));
  }
  for (const [id, definition] of definitions) {
    if (state.selection.ranges.some((selection) => selectionEntersDefinition(selection, definition))) continue;
    ranges.push(Decoration.replace({ widget: new FootnoteWidget(id, true, definition.content), block: true }).range(definition.from, definition.to));
  }
  return Decoration.set(ranges, true);
}

export function footnoteExtension(): Extension {
  const field = StateField.define({
    create: decorations,
    update: (value, transaction) => transaction.docChanged || transaction.selection
      || syntaxTree(transaction.startState) !== syntaxTree(transaction.state) ? decorations(transaction.state) : value,
    provide: (field) => EditorView.decorations.from(field),
  });
  return [field, Prec.highest(EditorView.domEventHandlers({
    keydown(event) {
      const target = event.target;
      if (event.key !== 'Enter' || !(target instanceof HTMLElement)
        || !target.matches('.cm6-footnote-ref, .cm6-footnote-definition')) return false;
      event.preventDefault();
      target.click();
      return true;
    },
    mousedown(event) {
      const target = event.target;
      if (!(target instanceof HTMLElement) || !target.matches('.cm6-footnote-ref, .cm6-footnote-definition')) return false;
      event.preventDefault();
      return true;
    },
    click(event, view) {
    const target = event.target; if (!(target instanceof HTMLElement)) return false;
    if (!target.matches('.cm6-footnote-ref, .cm6-footnote-definition')) return false;
    const id = target.dataset.footnote; if (!id) return false;
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); const pattern = new RegExp(`^\\[\\^${escaped}\\]:`, 'gm');
    const match = Array.from(materializeDocSource(view.state).matchAll(pattern))
      .findLast(item => !inCode(view.state, item.index));
    if (!match) return false;
    event.preventDefault();
    view.dispatch({ selection: { anchor: match.index }, effects: EditorView.scrollIntoView(match.index, { y: 'center' }) });
    view.focus();
    return true;
  } }))];
}
