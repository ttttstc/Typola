import { useEffect, useMemo, useRef, useState } from 'react';
import {
  findSearchMatches,
  type SearchMatch,
  type SearchOptions,
} from '../services/documentSearchService';
import { useDebouncedValue } from '../hooks/useDebouncedValue';

type FindReplacePanelProps = {
  visible: boolean;
  focusTarget: 'find' | 'replace';
  focusRequestId: number;
  source: string;
  readOnly: boolean;
  onClose: () => void;
  onReplace: (matches: readonly SearchMatch[], replacement: string) => void;
  onNavigate: (match: SearchMatch, query: string, options: SearchOptions, backwards?: boolean) => void;
};

const defaultOptions: SearchOptions = {
  caseSensitive: false,
  wholeWord: false,
  regex: false,
};

// 见 focus useEffect 内注释。
const EARLY_RETRY_MS = 50;
const LATE_RETRY_MS = 200;

export function FindReplacePanel({
  visible,
  focusTarget,
  focusRequestId,
  source,
  readOnly,
  onClose,
  onReplace,
  onNavigate,
}: FindReplacePanelProps) {
  const findInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [options, setOptions] = useState(defaultOptions);
  const [activeIndex, setActiveIndex] = useState(0);
  const [expanded, setExpanded] = useState(() => visible && focusTarget === 'replace');
  const wasVisibleRef = useRef(visible);
  // 导航去重键:面板重新打开时应重新跳到第一个匹配。
  const lastNavKeyRef = useRef('');
  useEffect(() => {
    if (visible && !wasVisibleRef.current) {
      setExpanded(focusTarget === 'replace');
      lastNavKeyRef.current = '';
    } else if (visible && focusTarget === 'replace') {
      setExpanded(true);
    }
    wasVisibleRef.current = visible;
  }, [focusTarget, focusRequestId, visible]);
  const deferredQuery = useDebouncedValue(query, 120);
  const deferredSource = useDebouncedValue(source, 120);
  const matches = useMemo(
    () => visible && deferredSource === source && deferredQuery === query
      ? findSearchMatches(source, query, options)
      : [],
    [visible, deferredQuery, deferredSource, source, query, options],
  );

  useEffect(() => {
    if (!visible) return;
    setActiveIndex(0);
  }, [deferredQuery, options, visible]);

  useEffect(() => {
    if (!visible) return;
    // WebView2 可能在快速输入时重置焦点，短暂重试以免后续输入落入正文。
    const grab = () => {
      const input = focusTarget === 'replace' ? replaceInputRef.current : findInputRef.current;
      if (!input || document.activeElement === input) return;
      input.focus();
      input.select();
    };
    grab();
    const raf = window.requestAnimationFrame(grab);
    const t1 = window.setTimeout(grab, EARLY_RETRY_MS);
    const t2 = window.setTimeout(grab, LATE_RETRY_MS);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [focusTarget, focusRequestId, visible]);

  useEffect(() => {
    if (!visible || matches.length === 0) return;
    // 仅在「查找词/选项变化」或「用户主动切换 activeIndex」时跳转;
    // 文档内容变化导致的 matches 重算不拽光标 —— 用户可能正在编辑器里打字,
    // 之前这里会在每次 matches 重算时自动 onNavigate,把打字中的光标拽到匹配处。
    const navKey = `${deferredQuery}|${JSON.stringify(options)}|${Math.min(activeIndex, matches.length - 1)}`;
    if (navKey === lastNavKeyRef.current) return;
    lastNavKeyRef.current = navKey;
    onNavigate(matches[Math.min(activeIndex, matches.length - 1)], deferredQuery, options);
  }, [activeIndex, deferredQuery, matches, onNavigate, options, visible]);

  // F3 / Shift+F3 桥接:AppLayout 全局快捷键 dispatch CustomEvent,
  // 面板收到后自己 advance activeIndex。比把整套 search state(query/options/matches/index)
  // 上提到 AppLayout 改动小,不引入新 store。
  useEffect(() => {
    if (!visible) return;
    const onHop = (event: Event) => {
      const dir = (event as CustomEvent<1 | -1>).detail;
      if (matches.length === 0) return;
      const next = (activeIndex + dir + matches.length) % matches.length;
      setActiveIndex(next);
      onNavigate(matches[next], deferredQuery, options, dir < 0);
    };
    window.addEventListener('typola:find-hop', onHop);
    return () => window.removeEventListener('typola:find-hop', onHop);
  }, [activeIndex, deferredQuery, matches, onNavigate, options, visible]);

  if (!visible) return null;

  const cannotReplace = readOnly || !query || (deferredSource === source && deferredQuery === query && matches.length === 0);
  const current = matches.length === 0 ? 0 : Math.min(activeIndex + 1, matches.length);

  const move = (direction: 1 | -1) => {
    if (matches.length === 0) return;
    const next = (activeIndex + direction + matches.length) % matches.length;
    setActiveIndex(next);
    onNavigate(matches[next], deferredQuery, options, direction < 0);
  };

  const replaceCurrent = () => {
    const liveMatches = findSearchMatches(source, query, options);
    const match = liveMatches[Math.min(activeIndex, liveMatches.length - 1)];
    if (!match || readOnly) return;
    onReplace([match], replacement);
    setActiveIndex(Math.min(activeIndex, Math.max(0, liveMatches.length - 2)));
    window.requestAnimationFrame(() => {
      const input = expanded ? replaceInputRef.current : findInputRef.current;
      input?.focus();
    });
  };

  const replaceAll = () => {
    const liveMatches = findSearchMatches(source, query, options);
    if (liveMatches.length === 0 || readOnly) return;
    onReplace(liveMatches, replacement);
    setActiveIndex(0);
    window.requestAnimationFrame(() => {
      const input = expanded ? replaceInputRef.current : findInputRef.current;
      input?.focus();
    });
  };

  const toggleOption = (key: keyof SearchOptions) => {
    setOptions((current) => ({ ...current, [key]: !current[key] }));
  };

  // 替换行默认折叠;Ctrl+H 触发时(focusTarget='replace')自动展开;用户可手动 toggle。
  // 不用 useState 持久化 expanded 在 visible 切换间 —— 关闭再打开应该回到默认状态。
  return (
    <div className="find-panel" role="dialog" aria-label="文件内查找替换" data-expanded={expanded}>
      <button
        type="button"
        className="find-toggle"
        aria-label={expanded ? '收起替换' : '展开替换'}
        title={expanded ? '收起替换' : '展开替换'}
        onClick={() => setExpanded((v) => !v)}
        disabled={readOnly && !expanded}
      >
        <span className={`find-toggle-caret ${expanded ? 'open' : ''}`}>▶</span>
      </button>
      <div className="find-rows">
        <div className="find-row">
          <input
            ref={findInputRef}
            className="find-input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                move(event.shiftKey ? -1 : 1);
              }
              if (event.key === 'Escape') {
                event.preventDefault();
                onClose();
              }
            }}
            placeholder="查找"
          />
          <span className="find-count" role="status" aria-live="polite">{current}/{matches.length}</span>
          <button type="button" className={options.caseSensitive ? 'find-opt active' : 'find-opt'} onClick={() => toggleOption('caseSensitive')} title="区分大小写">Aa</button>
          <button type="button" className={options.wholeWord ? 'find-opt active' : 'find-opt'} onClick={() => toggleOption('wholeWord')} title="全字匹配">词</button>
          <button type="button" className={options.regex ? 'find-opt active' : 'find-opt'} onClick={() => toggleOption('regex')} title="正则表达式">.*</button>
          <button type="button" className="find-nav" onClick={() => move(-1)} disabled={matches.length === 0} title="上一个 (Shift+Enter)">▲</button>
          <button type="button" className="find-nav" onClick={() => move(1)} disabled={matches.length === 0} title="下一个 (Enter)">▼</button>
          <button type="button" className="find-close" onClick={onClose} aria-label="关闭查找" title="关闭 (Esc)">×</button>
        </div>
        {expanded && (
          <div className="find-row">
            <input
              ref={replaceInputRef}
              className="find-input"
              value={replacement}
              onChange={(event) => setReplacement(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  replaceCurrent();
                }
                if (event.key === 'Escape') {
                  event.preventDefault();
                  onClose();
                }
              }}
              placeholder="替换为"
              disabled={readOnly}
            />
            <button type="button" className="find-action" onClick={replaceCurrent} disabled={cannotReplace} title="替换 (Enter)">替换</button>
            <button type="button" className="find-action" onClick={replaceAll} disabled={cannotReplace} title="全部替换">全部</button>
          </div>
        )}
      </div>
    </div>
  );
}
