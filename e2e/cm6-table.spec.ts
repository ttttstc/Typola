import { expect, test, type Page } from '@playwright/test';

const TABLE = [
  '| A | B | C |',
  '| --- | --- | --- |',
  '| 1 | 2 | 3 |',
  '| 4 | 5 | 6 |',
].join('\n');

async function openTable(page: Page, source = TABLE): Promise<void> {
  await page.getByRole('button', { name: '源码模式' }).click();
  await expect(page.locator('.cm-editor')).toBeVisible();
  await page.locator('.cm-content').click();
  await page.keyboard.insertText(source);
  await page.getByRole('button', { name: '源码模式' }).click();
  await page.locator('.cm-content').first().click();
  await page.keyboard.press('Control+End');
  await expect(page.locator('.tbl-table')).toBeVisible();
}

test('CM6 table exposes upstream grid selection controls and Typola right-click actions', async ({ page }) => {
  await page.goto('/');
  await openTable(page);

  await expect(page.locator('.tbl-table')).toHaveAttribute('role', 'grid');
  await expect(page.locator('.tbl-cell-view')).toHaveCount(9);
  await expect(page.locator('.tbl-handle')).not.toHaveCount(0);

  const bodyCells = page.locator('.tbl-table-body .tbl-cell-view');
  await bodyCells.nth(0).dragTo(bodyCells.nth(5));
  await expect(page.locator('.tbl-cell[data-outline]')).not.toHaveCount(0);

  await page.locator('.tbl-cell-view').first().click({ button: 'right' });
  const menu = page.locator('.table-ctx-menu');
  await expect(menu).toHaveCount(1);
  await expect(menu).toBeVisible();
  await expect(menu.getByText('在上方插入行')).toBeVisible();
  await expect(menu.getByText('在下方插入行')).toBeVisible();
  await expect(menu.getByText('按列升序排列')).toBeVisible();
  await expect(menu.getByText('列左对齐')).toBeVisible();
  await expect(menu.getByText('列居中对齐')).toBeVisible();
  await expect(menu.getByText('列右对齐')).toBeVisible();
  await expect(menu.getByText('在左侧插入列')).toBeVisible();
  await expect(menu.getByText('删除行')).toBeVisible();
  await expect(menu.getByText('删除列')).toBeVisible();
  await expect(menu.getByText('删除表格')).toBeVisible();
  await expect(menu.getByText('插入表格')).toHaveCount(0);
  await expect(page.locator('.tbl-menu')).toHaveCount(0);
});

test('toolbar exposes table insertion outside table context', async ({ page }) => {
  await page.goto('/');

  await expect(page.locator('.cm-editor')).toBeVisible();
  await expect(page.getByRole('button', { name: '插入表格' })).toBeVisible();
  await expect(page.getByRole('button', { name: '插入表格' })).toBeEnabled();
  await page.locator('.cm-content').click();
  await page.getByRole('button', { name: '插入表格' }).click();
  await page.getByRole('button', { name: '源码模式' }).click();
  await expect(page.locator('.cm-content')).toContainText('|   |   |   |');
  await page.getByRole('button', { name: '源码模式' }).click();
  await expect(page.locator('.tbl-table')).toBeVisible();
});

test('right-clicking outside a table exposes table insertion', async ({ page }) => {
  await page.goto('/');

  await expect(page.locator('.cm-editor')).toBeVisible();
  await page.locator('.cm-content').click({ button: 'right', position: { x: 24, y: 24 } });

  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  // 插入表格在「插入」子菜单内(hover 展开)
  await menu.getByRole('menuitem', { name: '插入' }).hover();
  const insertItem = menu.getByText('插入表格');
  await expect(insertItem).toBeVisible();
  await insertItem.click();

  await page.getByRole('button', { name: '源码模式' }).click();
  await expect(page.locator('.cm-content')).toContainText('|   |   |   |');
});

test('supports upstream table navigation and appends a row from the last cell', async ({ page }) => {
  await page.goto('/');
  await openTable(page);

  const bodyRows = page.locator('.tbl-table-body .tbl-table-row');
  await expect(bodyRows).toHaveCount(2);
  await page.locator('.tbl-table-body .tbl-cell').last().click();
  await page.keyboard.press('Tab');
  await expect(bodyRows).toHaveCount(3);
  await page.getByRole('button', { name: '源码模式' }).click();
  const source = page.locator('.cm-content');
  await expect(source).toContainText('|   |   |   |');
  await expect(source).toContainText('| 1 | 2 | 3 |');
});

test('right-clicking a selected cell applies the column action to that column', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1200 });
  await page.goto('/');
  await openTable(page);

  const secondColumnHeader = page.locator('.tbl-table-head .tbl-cell-view').nth(1);
  await secondColumnHeader.click({ button: 'right' });
  await page.locator('.table-ctx-menu').getByText('列右对齐').click();

  await page.getByRole('button', { name: '源码模式' }).click();
  const source = page.locator('.cm-content');
  await expect(source).toContainText('| - | -: | - |');
  await expect(source).not.toContainText('| -: | - | - |');
});
test('table context menu deletes the complete table as one CM6 change', async ({ page }) => {
  await page.goto('/');
  await openTable(page);

  await page.locator('.tbl-table-body .tbl-cell-view').first().click({ button: 'right' });
  await page.locator('.table-ctx-menu').getByText('删除表格').click();
  await expect(page.locator('.tbl-table')).toHaveCount(0);

  await page.getByRole('button', { name: '源码模式' }).click();
  await expect(page.locator('.cm-content')).not.toContainText('| A | B | C |');
});

test('编辑不等宽表格后撤销还原原始间距，重做恢复单元格修改', async ({ page }) => {
  const source = '开头\n\n| 表头一 | 表头二 |\n| --- | --- |\n| 甲 | 非等宽内容 |\n| 长中文 | 乙 |\n\n结尾';
  await page.goto('/');
  await openTable(page, source);
  await page.locator('.tbl-table-body .tbl-cell-view').nth(1).click();
  await expect(page.locator('.tbl-cell-editor .cm-content')).toBeVisible();
  await page.keyboard.press('End');
  await page.keyboard.insertText('改');
  await expect(page.locator('.tbl-cell-editor .cm-content')).toContainText('非等宽内容改');
  await page.keyboard.press('Control+z');
  await page.getByRole('button', { name: '源码模式', exact: true }).click();
  const lines = page.locator('.cm-content > .cm-line');
  await expect.poll(() => lines.allTextContents()).toEqual(source.split('\n'));
  await page.locator('.cm-content').first().click();
  await page.keyboard.press('Control+y');
  await expect(page.locator('.cm-content').first()).toContainText('非等宽内容改');
});

test('位于文末的表格直接显示且不增加换行', async ({ page }) => {
  const source = '前\n\n| A | B |\n| --- | --- |\n| 甲 | 乙 |';
  await page.goto('/');
  await page.getByRole('button', { name: '源码模式', exact: true }).click();
  const content = page.locator('.cm-content').first();
  await content.click();
  await page.keyboard.insertText(source);
  await page.keyboard.press('Control+Home');
  await page.getByRole('button', { name: '渲染模式', exact: true }).click();
  await expect(page.locator('.tbl-table')).toBeVisible();
  await page.getByRole('button', { name: '源码模式', exact: true }).click();
  await expect.poll(() => page.locator('.cm-content > .cm-line').allTextContents()).toEqual(source.split('\n'));
});

test('多于表头列的数据保持可编辑，修改其他行不丢失', async ({ page }) => {
  const source = '前\n\n| A | B |\n| --- | --- |\n| 少一 |\n| 多一 | 二 | KEEP_EXTRA |\n\n后';
  await page.goto('/');
  await page.getByRole('button', { name: '源码模式', exact: true }).click();
  await page.locator('.cm-content').first().click();
  await page.keyboard.insertText(source);
  await page.keyboard.press('Control+Home');
  await page.getByRole('button', { name: '渲染模式', exact: true }).click();
  await expect(page.locator('.tbl-table')).toHaveCount(0);
  await page.locator('.cm-content').first().click();
  await page.keyboard.press('Control+Home');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await page.keyboard.insertText('改');
  await page.getByRole('button', { name: '源码模式', exact: true }).click();
  await expect.poll(() => page.locator('.cm-content > .cm-line').allTextContents())
    .toEqual(source.replace('| 少一 |', '| 少一 |改').split('\n'));
});

for (const [style, table] of [
  ['双侧竖线', '| A | B |\n| --- | --- |\n| abc | 乙 |'],
  ['无外侧竖线', 'A | B\n--- | ---\nabc | 乙'],
  ['仅前竖线', '| A | B\n| --- | ---\n| abc | 乙'],
  ['仅后竖线', 'A | B |\n--- | --- |\nabc | 乙 |'],
] as const) for (const redoKey of ['Control+y', 'Control+Shift+Z']) {
  test(`${style}单元格输入后 ${redoKey} 重做并继续输入，焦点和相邻单元格保持正确`, async ({ page }) => {
    const source = `前\n\n${table}\n\n后`;
    await page.goto('/');
    await openTable(page, source);
    const cells = page.locator('.tbl-table-body .tbl-cell-view');
    await cells.first().click();
    await expect(page.locator('.tbl-cell-editor .cm-content')).toBeFocused();
    await page.keyboard.press('Home');
    await page.keyboard.press('Shift+End');
    await page.keyboard.insertText('X');
    await page.keyboard.press('Control+z');
    await expect(page.locator('.tbl-cell-editor .cm-content')).toHaveText('abc');
    await page.keyboard.press(redoKey);
    await expect(page.locator('.tbl-cell-editor .cm-content')).toHaveText('X');
    await page.keyboard.insertText('Y');
    await expect(cells).toHaveText(['XY', '乙']);
  });
}

test('换到另一单元格后撤销，首次撤销还原正文而非只移动光标', async ({ page }) => {
  const source = '前\n\n| A | B |\n| --- | --- |\n| abc | 乙 |\n\n后';
  await page.goto('/');
  await openTable(page, source);
  await page.locator('.tbl-table-body .tbl-cell-view').first().click();
  await expect(page.locator('.tbl-cell-editor .cm-content')).toBeFocused();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  await page.keyboard.insertText('X');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Control+z');
  await expect(page.locator('.tbl-cell-editor .cm-content')).toHaveText('abc');
  await expect(page.locator('.tbl-table-body .tbl-cell-view')).toHaveText(['abc', '乙']);
});
