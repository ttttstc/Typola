import { analyzeMarkdown, clearMarkdownAnalysisCache } from './markdownAnalysisService';

self.onmessage = ({ data }: MessageEvent<string>) => {
  const { headings, foldSections, stats } = analyzeMarkdown(data);
  self.postMessage({ headings, foldSections, stats });
  clearMarkdownAnalysisCache();
};
