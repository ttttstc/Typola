import { expect, test } from '@playwright/test';

const block = '```js\nhello\n```';

for (const key of ['Backspace', 'Delete']) {
  test(`写作模式 ${key} 不把正文并入代码块，二次删除后可撤销`, async ({ page }) => {
    await page.goto('/');
    const editor = page.locator('.cm-content');
    await editor.click();
    await page.keyboard.press('Control+A');
    await page.keyboard.insertText(`前文\n${block}\n后文`);
    if (key === 'Backspace') {
      await page.keyboard.press('Control+End');
      await page.keyboard.press('Home');
    } else {
      await page.keyboard.press('Control+Home');
      await page.keyboard.press('End');
    }

    await page.keyboard.press(key);
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(block);
    await page.keyboard.press(key);
    await expect(editor.locator('.cm-line')).toHaveText(['前文', '', '后文']);
    await page.keyboard.press('Control+z');
    await page.getByRole('button', { name: '源码模式' }).click();
    await expect(editor.locator('.cm-line')).toHaveText(['前文', '```js', 'hello', '```', '后文']);
  });
}

test('清空删除线的内容不会把后文变成代码块', async ({ page }) => {
  await page.goto('/');
  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.insertText('前文\n~~hello~~\n后文');
  await page.keyboard.press('Control+End');
  await page.keyboard.press('ArrowUp');
  await expect(editor).toContainText('~~hello~~');
  await editor.getByText('hello', { exact: true }).dblclick();
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('hello');
  await page.keyboard.press('Delete');
  await expect(editor.locator('.cm-line')).toHaveText(['前文', '', '后文']);
});

test('行内代码和围栏中的脚注、公式保持字面量，正文照常渲染', async ({ page }) => {
  await page.goto('/');
  await page.locator('.cm-content').first().click();
  await page.keyboard.insertText([
    '行内 `$x+1$`', '', '```txt', '$y$ [^n]', '$$', 'z', '$$', '[^fake]: 假定义', '```',
    '', '正文 $a+b$ [^n] [^fake]', '', '[^n]: 正文脚注', '', '末尾',
  ].join('\n'));
  await expect(page.locator('.typola-cm6-math-inline')).toHaveCount(1);
  await expect(page.locator('.typola-cm6-math-block')).toHaveCount(0);
  await expect(page.locator('.cm6-footnote-ref')).toHaveCount(1);
  await expect(page.locator('.cm6-footnote-definition')).toHaveCount(1);
  await expect(page.locator('.cm6-footnote-ref')).toHaveAttribute('data-footnote', 'n');
});
