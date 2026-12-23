import type { Plugin } from 'vite'

export function atomicViewport(): Plugin {
  return {
    name: 'typola-atomic-viewport',
    enforce: 'pre',
    transform(code, id) {
      const path = id.replaceAll('\\', '/').split('?')[0]
      const file = path.split('/@atomic-editor/editor/dist/')[1]
      const table = path.endsWith('/codemirror-markdown-tables/dist/codemirror-markdown-tables.js')
      if (!table && file !== 'inline-preview.js' && file !== 'image-blocks.js') return
      const replace = (before: string, after: string) => {
        if (code.split(before).length !== 2) {
          throw new Error(`请核对 编辑器依赖 ${file ?? id} 更新，预览适配位置已改变：${before}`)
        }
        code = code.replace(before, () => after)
      }
      if (table) {
        // CM6 在表格边界发生插入时，可能先复用同一个 widget 的 DOM 创建新 tile，
        // 随后才销毁旧 tile。旧 tile 不能销毁已被新 tile 接管的格内编辑器。
        replace('    if (b(this.widgetElement)) return this.widgetElement;', `    if (b(this.widgetElement)) {
      if (this.widgetElement.isConnected) {
        this.typolaPendingDestroy = (this.typolaPendingDestroy ?? 0) + 1;
      }
      return this.widgetElement;
    }`)
        replace(`  destroy(t) {
    this.destroyWidgetElement?.(), this.destroyWidgetElement = void 0, this.widgetElement = void 0, this.height = Ji;
  }`, `  destroy(t) {
    if (this.typolaPendingDestroy > 0) {
      this.typolaPendingDestroy--;
      return;
    }
    this.destroyWidgetElement?.(), this.destroyWidgetElement = void 0, this.widgetElement = void 0, this.height = Ji;
  }`)
        // 表格单元格输入会联动调整其他行。将事务前选区随历史记录反转，
        // 使重做时能准确恢复原操作后的光标，而不是依赖整行变更的推算。
        replace('const Fe = [', `const typolaTableHistorySelection = Is.define({
  map(value, changes) {
    return { typolaTableSelection: value.typolaTableSelection.map(changes) };
  }
});
const Fe = [`)
        replace('  return b(t) ? [fs(Fh(t))] : [];', `  if (!b(t) || e.changes.empty) return [];
  const effects = [fs(Fh(t))];
  if (t === 'table.edit' || t === 'table.edit.undo' || t === 'table.edit.redo') {
    effects.push(typolaTableHistorySelection.of({ typolaTableSelection: e.startState.selection }));
  }
  return effects;`)
        // codemirror-markdown-tables 1.0.0 在挂载时把所有单元格补齐到列宽。
        // 保留渲染使用的对齐副本，选区使用原始 Lezer 范围，实际改表后才采用新坐标。
        // 即使表格紧贴文末也直接展示，不在打开文档时插入换行或改写单元格。
        replace('return [...pf(e, t), ...vf(e, t)];', 'return [];')
        // 上游表格模型会丢弃超过表头列数的数据。此类表格保留为可编辑的 Markdown，
        // 避免编辑其他单元格时静默删除原文。纠正表头后自动恢复表格控件。
        replace('Ar(r) && n.push({ from: e.doc.lineAt(r.from).from, to: e.doc.lineAt(r.to).to });', `
          if (Ar(r)) {
            const from = e.doc.lineAt(r.from).from, to = e.doc.lineAt(r.to).to;
            const original = e.doc.slice(from, to);
            const tree = Or.parse(new Ko(original));
            if (!Pr(tree)) return;
            const header = qn(qn(tree.cursor()));
            const width = Bi(header).length;
            if (va(pa(header), row => Bi(row).length).some(length => length > width)) return;
            n.push({ from, to });
          }`)
        replace('return { text: d, colSizes: u, alignments: a, contentSizes: m };', `
          if (e.eq(d)) return { text: d, colSizes: u, alignments: a, contentSizes: m };
          const header = qn(qn(t.cursor()));
          const cells = [Bi(header), ...va(pa(header), row => Bi(row))];
          return { text: d, colSizes: u, alignments: a, contentSizes: m, original: { cells, doc: e, formatted: d } };`)
        replace('constructor({ text: t, colSizes: n, alignments: o, contentSizes: i }) {', `
          constructor({ text: t, colSizes: n, alignments: o, contentSizes: i, original }) {
            this.original = original;`)
        // 撤销时原文可能未对齐。同步标志必须比较展示副本，否则会立即再派发一次编辑并清掉 redo。
        replace('const { text: n, colSizes: o, alignments: i, contentSizes: r } = zo(t);', `
          const { text: n, colSizes: o, alignments: i, contentSizes: r, original } = zo(t);
          this.original = original;`)
        // 撤销/重做后先用新文档重建表格，再把新选区映射到单元格。
        // 旧顺序按修改前的列宽计算，可能把焦点跳到相邻单元格。
        replace(`    if (this.span = {
      from: t.changes.mapPos(this.from, 1),
      to: t.changes.mapPos(this.to)
    }, !!this.isValid && (this.applySelectionChange(t), jh(t) && t.changes.touchesRange(n, o) !== !1)) {
      const r = t.newDoc.slice(this.from, this.to);
      this.table.reset(r), this._editorTableText = r;
    }`, `    this.span = {
      from: t.changes.mapPos(this.from, 1),
      to: t.changes.mapPos(this.to)
    };
    if (!this.isValid) return;
    if (jh(t) && t.changes.touchesRange(n, o) !== !1) {
      const r = t.newDoc.slice(this.from, this.to);
      this.table.reset(r);
      this._editorTableText = this.table.text;
    }
    this.applySelectionChange(t);`)
        // 表格自身编辑可能在首尾补充竖线，这些插入属于表格范围。
        // 外部输入仍沿用上游边界关联方向，避免把普通正文纳入表格。
        replace(`    this.span = {
      from: t.changes.mapPos(this.from, 1),
      to: t.changes.mapPos(this.to)
    };
    if (!this.isValid) return;`, `    this.span = {
      from: t.changes.mapPos(this.from, fi(t) ? -1 : 1),
      to: t.changes.mapPos(this.to, fi(t) ? 1 : -1)
    };
    if (!this.isValid) return;`)
        // 对表格逐行生成最小变更。整表替换会让 CM6 的历史记录把格内选区
        // 映射到整张表的边界，重做后焦点离开单元格。
        replace(`const p = m ? {
          from: o.from,
          to: o.to,
          insert: o.table.text
        } : void 0;`, `const p = m ? (() => {
          const before = t.state.doc.sliceString(o.from, o.to);
          const after = o.table.text.toString();
          const oldLines = before.split('\\n'), newLines = after.split('\\n');
          const changes = [];
          const diff = (oldText, newText, offset) => {
            let start = 0, end = 0;
            while (start < oldText.length && start < newText.length && oldText[start] === newText[start]) start++;
            if (start > 0 && /[\\uD800-\\uDBFF]/u.test(oldText[start - 1])
              && /[\\uDC00-\\uDFFF]/u.test(oldText[start] ?? '')) start--;
            while (end < oldText.length - start && end < newText.length - start
              && oldText[oldText.length - end - 1] === newText[newText.length - end - 1]) end++;
            if (end > 0 && /[\\uDC00-\\uDFFF]/u.test(oldText[oldText.length - end] ?? '')
              && /[\\uD800-\\uDBFF]/u.test(oldText[oldText.length - end - 1] ?? '')) end--;
            if (start !== oldText.length || start !== newText.length) {
              changes.push({ from: offset + start, to: offset + oldText.length - end,
                insert: newText.slice(start, newText.length - end) });
            }
          };
          if (oldLines.length === newLines.length) {
            let offset = o.from;
            for (let index = 0; index < oldLines.length; index++) {
              diff(oldLines[index], newLines[index], offset);
              offset += oldLines[index].length + 1;
            }
          } else diff(before, after, o.from);
          return changes;
        })() : void 0;`)
        replace('  cellSpan(t) {', `  cellSpan(t) {
            if (this.original?.formatted === this.text) {
              const { cells, doc } = this.original;
              const end = doc.line(t.row ? t.row + 2 : 1).to;
              return cells[t.row]?.[t.col] ?? {from: end, to: end};
            }`)
        replace('  closestCellAtPosition(t) {', `  closestCellAtPosition(t) {
            if (this.original?.formatted === this.text) {
              const { cells, doc } = this.original;
              const line = doc.lineAt(Math.max(0, Math.min(doc.length, t))).number;
              const row = Math.min(cells.length - 1, line === 1 ? 0 : Math.max(1, line - 2));
              const col = cells[row].findIndex(cell => cell.to >= t);
              return { row, col: Math.min(this.lastColIndex, col < 0 ? cells[row].length - 1 : col) };
            }`)
        return { code, map: null }
      }
      const parse = 'const tree = ensureSyntaxTree(state, state.doc.length, 200) ?? syntaxTree(state);'
      if (file === 'inline-preview.js') {
        replace(parse, `const {from, to} = view.viewport;
    const tree = ensureSyntaxTree(state, to, 8) ?? syntaxTree(state);`)
        replace('tree.iterate({', 'tree.iterate({ from, to,')
        replace('if (justUnfroze ||', `if (justUnfroze || update.viewportChanged ||
            syntaxTree(update.startState) !== syntaxTree(update.state) ||`)
      } else {
        replace(parse, `if (!state.doc.toString().includes('![')) return Decoration.none;
    const tree = ensureSyntaxTree(state, state.doc.length, 8) ?? syntaxTree(state);`)
      }
      return { code, map: null }
    },
  }
}
