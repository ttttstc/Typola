import { expect, it } from 'vitest';
import { diffTexts } from './textDiffService';

it('整篇改写与局部修改都能从差异完整还原长文', () => {
  const body = '样稿\n'.repeat(12000);
  const before = body + '原稿\n' + body;
  for (const after of [body + '修改\n' + body, '重写\n'.repeat(30000), '', before]) {
    const { hunks } = diffTexts(before, after);
    expect(hunks.length).toBeLessThanOrEqual(4);
    expect(hunks.filter(h => h.op !== 'insert').map(h => h.text).join('\n')).toBe(before);
    expect(hunks.filter(h => h.op !== 'delete').map(h => h.text).join('\n')).toBe(after);
  }
});
