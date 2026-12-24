import { expect, test } from '@playwright/test';

test('文件树右键菜单可在相邻行和嵌套目录上操作', async ({ page }) => {
  await page.route('**/src/services/workspaceService.ts*', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `
      export async function listWorkspaceEntries(path) {
        if (path === '/work') return [
          { name: 'folder', path: '/work/folder', isDir: true, isSupported: true },
          ...Array.from({ length: 12 }, (_, i) => ({ name: 'file-' + i + '.md', path: '/work/file-' + i + '.md', isDir: false, isSupported: true })),
        ];
        if (path === '/work/folder') return [
          { name: 'nested', path: '/work/folder/nested', isDir: true, isSupported: true },
          { name: 'neighbor.md', path: '/work/folder/neighbor.md', isDir: false, isSupported: true },
        ];
        if (path === '/work/folder/nested') return [
          { name: 'child.md', path: '/work/folder/nested/child.md', isDir: false, isSupported: true },
        ];
        return [];
      }
      export async function pickWorkspaceDirectory() { return null; }
      export function workspaceNameFromPath(path) { return path.split('/').pop(); }
      export async function deleteWorkspaceEntry() {}
    `,
  }));
  await page.addInitScript(() => localStorage.setItem('typola-last-workspace-root', '/work'));
  await page.goto('/');

  await page.locator('.file-tree-item[title="/work/folder"]').click({ button: 'right' });
  await page.getByRole('menuitem', { name: '展开文件夹' }).click();
  await expect(page.locator('.file-tree-item[title="/work/folder/nested"]')).toBeVisible();

  await page.locator('.file-tree-item[title="/work/folder/nested"]').click({ button: 'right' });
  await page.getByRole('menuitem', { name: '展开文件夹' }).click();
  await expect(page.locator('.file-tree-item[title="/work/folder/nested/child.md"]')).toBeVisible();
});
