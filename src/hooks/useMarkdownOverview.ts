import { useEffect, useMemo, useState } from 'react';
import { BACKGROUND_ANALYSIS_LENGTH, analyzeMarkdown, type MarkdownAnalysisResult } from '../services/markdownAnalysisService';
import { useDebouncedValue } from './useDebouncedValue';

type Overview = Pick<MarkdownAnalysisResult, 'headings' | 'foldSections' | 'stats'>;
const empty = analyzeMarkdown('');

export function useMarkdownOverview(source: string, documentId: string) {
  const input = useMemo(() => ({ source, documentId }), [source, documentId]);
  const pending = useDebouncedValue(input, 180);
  const [completed, setCompleted] = useState<{ input: typeof input; result: Overview }>();
  useEffect(() => {
    if (pending !== input) return;
    const fallback = () => setCompleted({ input, result: analyzeMarkdown(input.source) });
    if (input.source.length < BACKGROUND_ANALYSIS_LENGTH || typeof Worker === 'undefined') {
      fallback();
      return;
    }
    let worker: Worker | undefined;
    try {
      worker = new Worker(new URL('../services/markdownOverview.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }: MessageEvent<Overview>) => {
        setCompleted({ input, result: data });
        worker?.terminate();
      };
      worker.onerror = () => {
        worker?.terminate();
        fallback();
      };
      worker.postMessage(input.source);
    } catch {
      worker?.terminate();
      fallback();
    }
    return () => {
      if (!worker) return;
      worker.onmessage = worker.onerror = null;
      worker.terminate();
    };
  }, [pending, input]);
  return {
    result: completed?.input.documentId === documentId ? completed.result : empty,
    current: completed?.input === input,
  };
}
