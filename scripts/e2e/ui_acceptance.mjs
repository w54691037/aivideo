#!/usr/bin/env node

import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';

const WEB_BASE = process.env.MANGA_WEB || 'http://127.0.0.1:14173';
const API_BASE = process.env.MANGA_API || 'http://127.0.0.1:18000';
const HEADLESS = process.env.HEADLESS !== '0';

const FULL_PROJECT_NAME = 'E2E-全流程项目';
const EMPTY_PROJECT_NAME = 'E2E-空白项目';
const UPLOAD_IMAGE = process.env.MANGA_E2E_UPLOAD_IMAGE
  || path.resolve(process.cwd(), 'projects/zz_e2e_full/characters/char_hero/main.png');

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitFor(check, timeoutMs = 10000, intervalMs = 150) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = await check();
    if (value) return value;
    await sleep(intervalMs);
  }
  throw new Error(`waitFor timeout after ${timeoutMs}ms`);
}

async function runStep(name, fn) {
  process.stdout.write(`- ${name} ... `);
  await fn();
  process.stdout.write('OK\n');
}

async function main() {
  const browser = await chromium.launch({ headless: HEADLESS });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript((apiBase) => {
    window.__MANGA_API__ = apiBase;
    try { localStorage.setItem('manga_api_base', apiBase); } catch (_) {}
  }, API_BASE);

  const page = await context.newPage();

  try {
    await runStep('打开前端页面', async () => {
      await page.goto(WEB_BASE, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-testid="project-select"]', { timeout: 15000 });
    });

    async function selectProjectByName(name) {
      await page.getByTestId('project-select').selectOption({ label: name });
      await waitFor(async () => {
        const text = await page.locator('.topbar-subtitle').first().textContent().catch(() => '');
        return String(text || '').includes(name);
      }, 10000);
    }

    async function workflowStatus(stepId) {
      const loc = page.getByTestId(`workflow-step-${stepId}`).first();
      return loc.getAttribute('data-status');
    }

    await runStep('空白项目工作流状态校验', async () => {
      await selectProjectByName(EMPTY_PROJECT_NAME);
      await waitFor(async () => (await workflowStatus('story')) === 'pending');
      await waitFor(async () => (await workflowStatus('assets')) === 'pending');
      const global = await workflowStatus('global-settings');
      assert.equal(global, 'completed');
    });

    await runStep('阻塞导航校验（未完成前置步骤）', async () => {
      await page.getByTestId('sidebar-nav-asset-library').click();
      await sleep(400);
      const title = (await page.locator('.topbar-title').first().textContent()) || '';
      assert.ok(title.includes('全局设定'), `expected stay on 全局设定, got: ${title}`);
    });

    await runStep('全流程项目工作流状态校验', async () => {
      await selectProjectByName(FULL_PROJECT_NAME);
      await waitFor(async () => (await workflowStatus('story')) === 'completed');
      await waitFor(async () => (await workflowStatus('assets')) === 'completed');
      await waitFor(async () => (await workflowStatus('asset-library')) === 'completed');
      await waitFor(async () => (await workflowStatus('storyboard')) === 'completed');
      await waitFor(async () => (await workflowStatus('video')) === 'completed');
      await waitFor(async () => (await workflowStatus('preview')) === 'completed');
    });

    await runStep('资产库筛选与搜索校验', async () => {
      await page.getByTestId('sidebar-nav-asset-library').click();
      await waitFor(async () => {
        const title = await page.locator('.topbar-title').first().textContent().catch(() => '');
        return String(title || '').includes('资产库');
      });

      const allCards = page.locator('[data-testid^="asset-card-"]');
      await waitFor(async () => (await allCards.count()) >= 2);

      await page.getByTestId('asset-library-search').fill('阿青 external_upload');
      await waitFor(async () => (await allCards.count()) === 1);

      await page.getByTestId('asset-library-search').fill('');
      await page.getByTestId('asset-filter-scenes').click();
      await waitFor(async () => (await allCards.count()) === 1);
      const sceneCard = page.getByTestId('asset-card-asset_scene_city_main');
      assert.equal(await sceneCard.count(), 1);

      await page.getByTestId('asset-filter-all').click();
      await waitFor(async () => (await allCards.count()) >= 2);
    });

    await runStep('移动端响应式校验', async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await sleep(350);
      const sidebarDisplay = await page.locator('.sidebar').evaluate(el => getComputedStyle(el).display);
      const mobileNavDisplay = await page.locator('.mobile-nav').evaluate(el => getComputedStyle(el).display);
      assert.equal(sidebarDisplay, 'none');
      assert.notEqual(mobileNavDisplay, 'none');
      const mobileStoryStatus = await page.getByTestId('mobile-nav-status-story').getAttribute('data-status');
      assert.equal(mobileStoryStatus, 'completed');
    });

    await runStep('资产选择器与分镜集成校验', async () => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.getByTestId('sidebar-nav-storyboard').click();
      await waitFor(async () => {
        const title = await page.locator('.topbar-title').first().textContent().catch(() => '');
        return String(title || '').includes('分镜脚本');
      });

      const selectButtons = page.locator('.frame-ref-action.select');
      await waitFor(async () => (await selectButtons.count()) > 0);

      const count = await selectButtons.count();
      let opened = false;
      for (let i = 0; i < count; i += 1) {
        const btn = selectButtons.nth(i);
        const visible = await btn.isVisible().catch(() => false);
        const disabled = await btn.isDisabled().catch(() => true);
        if (!visible || disabled) continue;
        await btn.click({ force: true });
        opened = await waitFor(
          async () => page.locator('[data-testid=\"asset-selector-modal\"]').isVisible().catch(() => false),
          2000,
          100,
        ).then(() => true).catch(() => false);
        if (opened) break;
      }
      assert.ok(opened, 'asset selector modal did not open');

      await page.getByTestId('asset-selector-card-asset_char_hero_main').click();
      await page.getByTestId('asset-selector-confirm').click();
      await page.waitForSelector('[data-testid="asset-selector-modal"]', { state: 'hidden', timeout: 10000 });

      await waitFor(async () => {
        const text = await page.locator('.frame-ref-lock-state').first().textContent().catch(() => '');
        return String(text || '').includes('asset_char_hero_main');
      }, 10000);
    });

    await runStep('分镜本地上传路径校验', async () => {
      const firstRefCard = page.locator('.frame-card').first().locator('.frame-ref-card').first();
      await waitFor(async () => (await firstRefCard.count()) > 0);

      const uploadBtn = firstRefCard.locator('.frame-ref-action.upload');
      await waitFor(async () => (await uploadBtn.count()) > 0 && !(await uploadBtn.isDisabled().catch(() => true)));

      const lockState = firstRefCard.locator('.frame-ref-lock-state');
      const beforeText = String((await lockState.textContent().catch(() => '')) || '').trim();

      const clickTriggered = await uploadBtn.evaluate((button) => {
        if (!button || button.disabled) return false;
        button.click();
        return true;
      });
      assert.ok(clickTriggered, 'local upload button click was not triggered');

      const uploadInput = page.locator('input[data-testid="storyboard-local-upload-input"]').first();
      await waitFor(async () => (await uploadInput.count()) > 0);
      const uploadReq = page.waitForRequest(
        req => req.method() === 'POST' && req.url().includes('/api/assets/upload'),
        { timeout: 6000 }
      ).catch(() => null);
      await uploadInput.setInputFiles(UPLOAD_IMAGE);
      assert.ok(await uploadReq, 'local upload request was not sent');

      await waitFor(async () => {
        const text = String((await lockState.textContent().catch(() => '')) || '').trim();
        if (!text || text.includes('处理中...')) return false;
        if (!text.includes('当前锁定：')) return false;
        if (text.includes('未锁定')) return false;
        return text !== beforeText || text.includes('参考图');
      }, 20000, 200);
    });

    await runStep('全局设定保存与重新加载校验', async () => {
      await page.getByTestId('sidebar-nav-global-settings').click();
      await waitFor(async () => {
        const title = await page.locator('.topbar-title').first().textContent().catch(() => '');
        return String(title || '').includes('全局设定');
      });

      const storyModelInput = page.getByTestId('global-settings-story-model');
      const saveBtn = page.getByTestId('global-settings-save');
      await waitFor(async () => (await storyModelInput.count()) > 0 && (await saveBtn.count()) > 0);
      const original = (await storyModelInput.inputValue()).trim() || 'deepseek-chat';
      const uniqueSuffix = String(Date.now()).slice(-6);
      const nextValue = `${original}-e2e-${uniqueSuffix}`;

      await waitFor(async () => {
        await storyModelInput.fill(nextValue);
        await sleep(80);
        return !(await saveBtn.isDisabled().catch(() => true));
      }, 10000, 250);

      await saveBtn.click();
      await waitFor(async () => await saveBtn.isDisabled());

      await page.getByTestId('global-settings-reload').click();
      await waitFor(async () => (await storyModelInput.inputValue()) === nextValue);
    });

    await runStep('分镜与视频预览联动校验', async () => {
      await page.getByTestId('sidebar-nav-storyboard').click();
      await waitFor(async () => {
        const title = await page.locator('.topbar-title').first().textContent().catch(() => '');
        return String(title || '').includes('分镜脚本');
      });
      await waitFor(async () => (await page.locator('.frame-card video').count()) > 0);

      await page.getByTestId('sidebar-nav-preview').click();
      await waitFor(async () => {
        const title = await page.locator('.topbar-title').first().textContent().catch(() => '');
        return String(title || '').includes('视频预览');
      });
      await waitFor(async () => (await page.locator('text=frame_id：frame_1').count()) > 0);
      assert.ok((await page.locator('.card video').count()) > 0, 'preview page has no video cards');
    });

    console.log('\nUI acceptance checks passed.');
  } finally {
    await context.close();
    await browser.close();
  }
}

main().catch((err) => {
  console.error('\nUI acceptance checks failed:');
  console.error(err?.stack || err);
  process.exit(1);
});
