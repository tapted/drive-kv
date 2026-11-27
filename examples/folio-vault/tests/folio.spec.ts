import { expect, test } from '@playwright/test';

test.describe('Folio Vault (drive-kv integration)', () => {
  test('initializes OPFS cleanly under StrictMode, persists CRUD across reloads, and passes Sync & Schema Labs', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // 1. Cold start under React StrictMode (must not hit OPFS lock race on device.json)
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Offline-First Research Vault' })).toBeVisible();
    await expect(page.locator('.dkv-pill-accent')).toContainText('OPFS');
    expect(pageErrors).toEqual([]);

    // 2. Seed sample library & notes atomically via collection.batch()
    await page.getByRole('button', { name: 'Seed via batch()' }).click();
    await expect(
      page.getByRole('heading', { name: 'Designing Data-Intensive Applications' }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Why fixed-width HLC strings sort lexicographically' }),
    ).toBeVisible();

    // 3. Delete one item to generate an HLC tombstone in OPFS
    const duneCard = page.locator('article.item-card', { hasText: 'Dune' });
    await duneCard.getByTitle('Delete record (writes an HLC tombstone)').click();
    await expect(page.locator('article.item-card', { hasText: 'Dune' })).toHaveCount(0);

    // 4. Reload the page to verify real OPFS cold-start persistence
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Offline-First Research Vault' })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Designing Data-Intensive Applications' }),
    ).toBeVisible();
    await expect(page.locator('article.item-card', { hasText: 'Dune' })).toHaveCount(0);

    // 5. Inspect live OPFS files, gzipped snapshots, and the deletion tombstone
    await page.getByRole('button', { name: 'OPFS & Wire Inspector' }).click();
    await expect(page.getByRole('heading', { name: 'OPFS & Wire-Format Inspector' })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'meta/device.json' })).toBeVisible();
    await expect(
      page.getByRole('cell', { name: 'collections/library/head.json.gz' }),
    ).toBeVisible();
    await expect(page.getByRole('cell', { name: 'collections/notes/head.json.gz' })).toBeVisible();
    await expect(page.locator('tr.dkv-tombstone-row', { hasText: 'book-dune-1965' })).toBeVisible();

    // 6. Run the Sync & Schema Evolution Lab
    await page.getByRole('button', { name: 'Sync & Schema Lab' }).click();
    await page.getByRole('button', { name: 'Patch #dune (+25p)' }).click();
    await page.getByRole('button', { name: 'Patch #dune (+40p)' }).click();
    await page.getByRole('button', { name: 'Inject 45d Tombstone' }).click();
    await page.getByRole('button', { name: 'Reconcile Snapshots' }).click();
    await expect(page.getByText('Converged!')).toBeVisible();
    await expect(page.getByText('pruned 1 expired tombstone(s)')).toBeVisible();

    await page.getByRole('button', { name: 'Run v2 → v1 → v2 Round-Trip' }).click();
    await expect(page.getByText('PASS: Zero data loss across schema versions!')).toBeVisible();

    expect(pageErrors).toEqual([]);
  });
});
