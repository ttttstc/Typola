import { expect, test, type Page } from '@playwright/test';

type ObserverStats = { targetConnected: boolean; observed: number; active: number; disconnects: number };
type ObserverWindow = Window & { tableTarget: Element | null; tableObserverStats: () => ObserverStats };

async function trackTableObservers(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const records: { observer: ResizeObserver; target: Element; active: boolean; disconnects: number }[] = [];
    const NativeResizeObserver = window.ResizeObserver;
    window.ResizeObserver = class extends NativeResizeObserver {
      observe(target: Element, options?: ResizeObserverOptions) {
        if (target.classList.contains('tbl-table-widget')) {
          records.push({ observer: this, target, active: true, disconnects: 0 });
        }
        return super.observe(target, options);
      }
      unobserve(target: Element) {
        for (const record of records) {
          if (record.observer === this && record.target === target) record.active = false;
        }
        return super.unobserve(target);
      }
      disconnect() {
        for (const record of records) {
          if (record.observer === this) {
            record.active = false;
            record.disconnects++;
          }
        }
        return super.disconnect();
      }
    };
    const tracked = window as ObserverWindow;
    tracked.tableObserverStats = () => {
      const matching = records.filter((record) => record.target === tracked.tableTarget);
      return {
        targetConnected: Boolean(tracked.tableTarget?.isConnected),
        observed: matching.length,
        active: matching.filter((record) => record.active).length,
        disconnects: matching.reduce((count, record) => count + record.disconnects, 0),
      };
    };
  });
}

for (const action of ['切源码', '删除表格', '切标签', '复用后切源码'] as const) {
  test(`表格${action}后释放观察资源`, async ({ page }) => {
    await trackTableObservers(page);
    await page.goto('/');
    const reuse = action === '复用后切源码';
    const table = reuse ? 'A | B |\n--- | --- |\nabc | 乙 |' : '| A | B |\n| --- | --- |\n| abc | 乙 |';
    if (reuse) await page.getByRole('button', { name: '源码模式', exact: true }).click();
    await page.locator('.cm-content').first().click();
    await page.keyboard.insertText(`前\n\n${table}\n\n后`);
    await page.keyboard.press('Control+Home');
    if (reuse) await page.getByRole('button', { name: '渲染模式', exact: true }).click();
    await expect(page.locator('.tbl-table')).toBeVisible();
    await page.locator('.tbl-table-body .tbl-cell-view').first().click();
    await expect(page.locator('.tbl-cell-editor .cm-content')).toBeFocused();
    await page.evaluate(() => { (window as ObserverWindow).tableTarget = document.querySelector('.tbl-table-widget'); });

    const before = await page.evaluate(() => (window as ObserverWindow).tableObserverStats());
    expect(before.observed).toBeGreaterThan(0);
    expect(before.active).toBeGreaterThan(0);
    if (reuse) {
      await page.keyboard.press('Home');
      await page.keyboard.press('Shift+End');
      await page.keyboard.insertText('X');
      await expect(page.locator('.tbl-cell-editor .cm-content')).toHaveText('X');
      const afterEdit = await page.evaluate(() => (window as ObserverWindow).tableObserverStats());
      expect(afterEdit.targetConnected).toBe(true);
      expect(afterEdit.active).toBeGreaterThan(0);
      expect(afterEdit.disconnects).toBe(0);
    }

    if (action === '删除表格') {
      await page.locator('.tbl-cell-editor .cm-content').first().click({ button: 'right' });
      await page.locator('.table-ctx-menu').getByText('删除表格', { exact: true }).click();
    } else if (action === '切标签') {
      await page.getByRole('button', { name: '新建文档', exact: true }).click();
    } else {
      await page.getByRole('button', { name: '源码模式', exact: true }).click();
    }
    await expect.poll(() => page.evaluate(() => (window as ObserverWindow).tableObserverStats()))
      .toMatchObject({ targetConnected: false, active: 0 });
    const after = await page.evaluate(() => (window as ObserverWindow).tableObserverStats());
    expect(after.disconnects).toBeGreaterThan(0);
  });
}
