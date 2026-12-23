import type { Extension } from '@codemirror/state';
import { GutterMarker, gutter } from '@codemirror/view';

class SourceLineNumberMarker extends GutterMarker {
  private readonly lineNumber: number;

  constructor(lineNumber: number) {
    super();
    this.lineNumber = lineNumber;
  }

  toDOM(): HTMLElement {
    const element = document.createElement('span');
    element.className = 'cm-block-source-line-number';
    element.textContent = String(this.lineNumber);
    element.title = `Markdown 源码第 ${this.lineNumber} 行`;
    return element;
  }
}

export function sourceLineNumberGutter(): Extension {
  const cache = new Map<number, SourceLineNumberMarker>();
  return gutter({
    class: 'cm-block-line-number-gutter',
    lineMarker(view, block) {
      const line = view.state.doc.lineAt(block.from);
      let marker = cache.get(line.number);
      if (!marker) {
        marker = new SourceLineNumberMarker(line.number);
        cache.set(line.number, marker);
      }
      return marker;
    },
  });
}
