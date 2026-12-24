import { ViewPlugin, type EditorView } from '@codemirror/view';

export function imageFallbackExtension() {
  return ViewPlugin.fromClass(class {
    readonly onError = (event: Event) => {
      const target = event.target;
      if (!(target instanceof HTMLImageElement)) return;
      const wrap = target.closest('.cm-atomic-image');
      if (wrap instanceof HTMLElement) {
        wrap.classList.add('cm-atomic-image--failed');
        wrap.setAttribute('aria-invalid', 'true');
        if (target.alt) wrap.dataset.imageAlt = target.alt;
        if (target.src) wrap.dataset.imageSrc = target.src;
      }
    };

    readonly onLoad = (event: Event) => {
      const target = event.target;
      if (!(target instanceof HTMLImageElement)) return;
      const wrap = target.closest('.cm-atomic-image');
      if (!(wrap instanceof HTMLElement) || !wrap.classList.contains('cm-atomic-image--failed')) return;
      wrap.classList.remove('cm-atomic-image--failed');
      wrap.removeAttribute('aria-invalid');
      delete wrap.dataset.imageAlt;
      delete wrap.dataset.imageSrc;
    };

    readonly view: EditorView;

    constructor(view: EditorView) {
      this.view = view;
      // img error 不冒泡,必须用 capture 才能在 CM6 根节点稳定接住。
      view.contentDOM.addEventListener('error', this.onError, true);
      view.contentDOM.addEventListener('load', this.onLoad, true);
    }

    destroy() {
      this.view.contentDOM.removeEventListener('error', this.onError, true);
      this.view.contentDOM.removeEventListener('load', this.onLoad, true);
    }
  });
}
