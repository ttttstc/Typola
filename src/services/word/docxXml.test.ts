import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PRESET_ID, getPreset } from './config';
import { markdownToDocx } from './parser';
import type { PresetConfig } from './types';

async function readDocxZip(markdown: string, preset: PresetConfig = getPreset(DEFAULT_PRESET_ID)): Promise<JSZip> {
  const blob = await markdownToDocx(markdown, preset);
  return JSZip.loadAsync(await blob.arrayBuffer());
}

async function readZipText(zip: JSZip, path: string): Promise<string> {
  const text = await zip.file(path)?.async('string');
  if (!text) {
    throw new Error(`${path} not found in generated DOCX`);
  }
  return text;
}

async function optionalZipText(zip: JSZip, path: string): Promise<string | undefined> {
  return zip.file(path)?.async('string');
}

async function readDocumentXml(markdown: string, preset: PresetConfig = getPreset(DEFAULT_PRESET_ID)): Promise<string> {
  return readZipText(await readDocxZip(markdown, preset), 'word/document.xml');
}

async function readDocumentRelationships(markdown: string, preset: PresetConfig): Promise<{
  documentXml: string;
  headerXml?: string;
  footerXml?: string;
}> {
  const zip = await readDocxZip(markdown, preset);
  return {
    documentXml: await readZipText(zip, 'word/document.xml'),
    headerXml: await optionalZipText(zip, 'word/header1.xml'),
    footerXml: await optionalZipText(zip, 'word/footer1.xml'),
  };
}

function countXmlNodes(xml: string, nodeName: string): number {
  return xml.match(new RegExp(`<${nodeName}\\b`, 'g'))?.length ?? 0;
}

function xmlAttr(xml: string, tag: string, attr: string): string | undefined {
  const match = xml.match(new RegExp(`<${tag}\\b[^>]*${attr}="([^"]+)"`));
  return match?.[1];
}

function allXmlAttrs(xml: string, tag: string, attr: string): string[] {
  return [...xml.matchAll(new RegExp(`<${tag}\\b[^>]*${attr}="([^"]+)"`, 'g'))].map((match) => match[1]);
}

describe('markdownToDocx XML output', () => {
  it('仅同类且足够长的围栏能闭合代码块，代码中的短围栏和跨行注释原样保留', async () => {
    const markdown = [
      '~~~~js',
      '~~~',
      '```',
      '<!-- example',
      ' -->',
      '~~~~~',
      '正文结束',
    ].join('\r\n');
    const xml = await readDocumentXml(markdown);
    expect(xml).not.toContain('~~~~');
    expect(xml).toContain('~~~');
    expect(xml).toContain('```');
    expect(xml).toContain('&lt;!-- example');
    expect(xml).toContain('正文结束');
  });

  it('preserves key merge and header nodes for merged HTML tables', async () => {
    const markdown = [
      '# 项目资料清单',
      '',
      '<table>',
      '<thead>',
      '<tr><th rowspan="2">序号</th><th colspan="3">资料信息</th></tr>',
      '<tr><th>名称</th><th>来源</th><th>备注</th></tr>',
      '</thead>',
      '<tbody>',
      '<tr><td rowspan="2">1</td><td>需求文档</td><td>产品组</td><td>初稿</td></tr>',
      '<tr><td>验收记录</td><td>测试组</td><td>复核</td></tr>',
      '<tr><td>2</td><td>上线清单</td><td>工程组</td><td></td></tr>',
      '</tbody>',
      '</table>',
    ].join('\n');

    const documentXml = await readDocumentXml(markdown);

    expect(documentXml).toMatch(/<w:gridSpan\b[^>]*w:val="3"/);
    expect(documentXml).toMatch(/<w:vMerge\b[^>]*w:val="restart"/);
    expect(documentXml).toMatch(/<w:vMerge\b(?![^>]*w:val="restart")/);
    expect(countXmlNodes(documentXml, 'w:tblHeader')).toBe(2);
    expect(countXmlNodes(documentXml, 'w:tr')).toBeGreaterThanOrEqual(5);
  });

  it('applies extended table and header page-number preset values to DOCX XML', async () => {
    const base = getPreset(DEFAULT_PRESET_ID);
    const preset: PresetConfig = {
      ...base,
      page_number: {
        enabled: true,
        format: '1',
        font: 'Times New Roman',
        size: 10.5,
        position: 'header',
        align: 'right',
      },
      table: {
        ...base.table,
        border_enabled: false,
        alignment: 'center',
        vertical_align: 'bottom',
        cell_margins: {
          top: 40 / 567,
          bottom: 40 / 567,
          left: 60 / 567,
          right: 60 / 567,
        },
        header_background_color: '1E3A5F',
        row_odd_background_color: 'F5F0ED',
        row_even_background_color: 'FFFFFF',
      },
    };

    const { documentXml, headerXml, footerXml } = await readDocumentRelationships([
      '| 事项 | 说明 |',
      '| --- | --- |',
      '| 第一行 | 奇数背景 |',
      '| 第二行 | 偶数背景 |',
    ].join('\n'), preset);

    expect(headerXml).toBeDefined();
    expect(footerXml).toBeUndefined();
    expect(headerXml).toMatch(/<w:jc\b[^>]*w:val="right"/);
    expect(headerXml).toMatch(/<w:instrText\b[^>]*>\s*PAGE\s*<\/w:instrText>/);
    expect(headerXml).not.toMatch(/NUMPAGES/);

    expect(documentXml).toMatch(/<w:jc\b[^>]*w:val="center"/);
    expect(documentXml).toMatch(/<w:vAlign\b[^>]*w:val="bottom"/);
    expect(documentXml).toMatch(/<w:top\b[^>]*w:val="none"/);
    expect(documentXml).toMatch(/<w:bottom\b[^>]*w:val="none"/);
    expect(xmlAttr(documentXml, 'w:top', 'w:w')).toBe('40');
    expect(xmlAttr(documentXml, 'w:left', 'w:w')).toBe('60');
    expect(allXmlAttrs(documentXml, 'w:shd', 'w:fill')).toEqual(expect.arrayContaining([
      '1E3A5F',
      'F5F0ED',
      'FFFFFF',
    ]));
  });

  it('exports image captions when enabled and alt text exists', async () => {
    const base = getPreset(DEFAULT_PRESET_ID);
    const preset: PresetConfig = {
      ...base,
      image: {
        ...base.image,
        show_caption: true,
      },
    };

    const documentXml = await readDocumentXml('![资料图片](https://example.com/image.png)', preset);

    expect(documentXml).toContain('[图片: 资料图片]');
    expect(documentXml).toContain('资料图片');
  });

  it('applies reusable markdown and HTML style mappings to DOCX XML', async () => {
    const base = getPreset(DEFAULT_PRESET_ID);
    const preset: PresetConfig = {
      ...base,
      image: {
        ...base.image,
        show_caption: true,
      },
      styles: {
        mappedHeading: {
          font: '微软雅黑',
          ascii: 'Arial',
          size: 18,
          color: '445566',
          bold: true,
          align: 'right',
        },
        mappedParagraph: {
          font: '楷体',
          ascii: 'Georgia',
          size: 13,
          color: '112233',
          line_spacing: 1.8,
          first_line_indent: 1,
        },
        mappedTable: {
          table: {
            cell_margin: 40 / 567,
            header_background_color: 'ABCDEF',
            row_odd_background_color: 'F0F0F0',
          },
        },
        mergedTable: {
          table: {
            header_background_color: '123456',
            row_odd_background_color: '654321',
            row_even_background_color: '654321',
          },
        },
        mappedCaption: {
          font: '黑体',
          ascii: 'Arial',
          size: 9,
          color: '777777',
        },
        mappedCode: {
          font: 'Courier New',
          ascii: 'Courier New',
          size: 11,
          color: '990000',
          left_indent: 18,
          line_spacing: 1.1,
        },
        mappedList: {
          font: '宋体',
          ascii: 'Arial',
          size: 10,
          color: '336699',
          left_indent: 30,
          line_spacing: 1.1,
        },
        mappedRule: {
          font: 'Arial',
          ascii: 'Arial',
          size: 8,
          color: '222222',
          bold: true,
          align: 'center',
        },
      },
      markdown_mapping: {
        heading1: 'mappedHeading',
        paragraph: 'mappedParagraph',
        table: 'mappedTable',
        image_caption: 'mappedCaption',
        code_block: 'mappedCode',
        list: 'mappedList',
        horizontal_rule: 'mappedRule',
      },
      html_mapping: {
        selectors: {
          'table.merged-table': 'mergedTable',
        },
      },
    };

    const documentXml = await readDocumentXml([
      '# 映射标题',
      '',
      '映射正文',
      '',
      '| A | B |',
      '| --- | --- |',
      '| 1 | 2 |',
      '',
      '<table class="merged-table"><tr><th>资料</th></tr><tr><td>需求文档</td></tr></table>',
      '',
      '```ts',
      'const a = 1',
      '```',
      '',
      '- 映射列表',
      '',
      '---',
      '',
      '![资料图](https://example.com/reference.png)',
    ].join('\n'), preset);

    expect(documentXml).toMatch(/<w:rFonts\b(?=[^>]*w:eastAsia="微软雅黑")(?=[^>]*w:ascii="Arial")/);
    expect(documentXml).toMatch(/<w:rFonts\b(?=[^>]*w:eastAsia="楷体")(?=[^>]*w:ascii="Georgia")/);
    expect(documentXml).toMatch(/<w:rFonts\b(?=[^>]*w:eastAsia="Courier New")(?=[^>]*w:ascii="Courier New")/);
    expect(documentXml).toMatch(/<w:rFonts\b(?=[^>]*w:eastAsia="宋体")(?=[^>]*w:ascii="Arial")/);
    expect(allXmlAttrs(documentXml, 'w:color', 'w:val')).toEqual(expect.arrayContaining([
      '445566',
      '112233',
      '777777',
      '990000',
      '336699',
      '222222',
    ]));
    expect(allXmlAttrs(documentXml, 'w:shd', 'w:fill')).toEqual(expect.arrayContaining([
      'ABCDEF',
      'F0F0F0',
      '123456',
      '654321',
    ]));
    expect(allXmlAttrs(documentXml, 'w:top', 'w:w')).toEqual(expect.arrayContaining(['40']));
  });
});
