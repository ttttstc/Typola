import { expect, test } from '@playwright/test';

for (const target of ['find', 'replace'] as const) {
  test(`重复打开${target === 'find' ? '查找' : '替换'}时重新聚焦，输入不修改正文`, async ({ page }) => {
    await page.goto('/');
    const editor = page.locator('.cm-content').first();
    await editor.click();
    await page.keyboard.insertText('原文 abc');
    const shortcut = target === 'find' ? 'Control+f' : 'Control+h';
    const input = page.getByPlaceholder(target === 'find' ? '查找' : '替换为');
    await page.keyboard.press(shortcut);
    await expect(input).toBeFocused();

    if (target === 'find') {
      // 等待首次打开后的焦点重试结束，再验证重复快捷键。
      await page.waitForTimeout(350);
      await editor.click();
      await expect(editor).toBeFocused();
    } else {
      await page.getByRole('button', { name: '收起替换', exact: true }).click();
      await expect(input).toHaveCount(0);
    }
    await page.keyboard.press(shortcut);
    if (target === 'replace') await expect(input).toBeFocused();
    await page.keyboard.insertText('Q');
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('Q');
    await expect(editor).toHaveText('原文 abc');
  });
}
