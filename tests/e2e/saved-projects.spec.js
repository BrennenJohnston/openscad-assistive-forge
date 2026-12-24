/**
 * E2E tests for saved projects workflow
 * @license GPL-3.0-or-later
 */

import { test, expect } from '@playwright/test';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Helper to get test fixture path
const getFixturePath = (filename) => {
  return path.join(__dirname, '../fixtures', filename);
};

// Dismiss first-visit modal so it doesn't block UI interactions
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
});

/** Confirm the Main Page question if it is asked; it is only when a change would be lost. */
async function answerMainPageQuestion(page) {
  const question = page.locator('.confirm-modal');
  const asked = await question
    .waitFor({ state: 'visible', timeout: 2_000 })
    .then(() => true, () => false);
  if (asked) await question.locator('button:has-text("Confirm")').click();
}

test.describe('Saved Projects', () => {
  test.describe.configure({ timeout: 150_000 });

  test.beforeEach(async ({ page }) => {
    // Navigate to app
    await page.goto('/');
    
    // Wait for app to be ready
    await page.waitForSelector('#welcomeScreen', { state: 'visible' });

    // Wait for WASM engine to be ready before file operations.
    // The save-prompt only fires after parameter extraction, which needs WASM.
    await page.waitForSelector('body[data-wasm-ready="true"]', {
      state: 'attached',
      timeout: 120_000,
    });
    
    // Clear any existing saved projects via console
    await page.evaluate(() => {
      return window.indexedDB.deleteDatabase('openscad-forge-saved-projects');
    });
    
    // Also clear localStorage (but preserve first-visit-seen flag)
    await page.evaluate(() => {
      localStorage.removeItem('openscad-saved-projects');
    });
  });

  test('should show empty state when no projects are saved', async ({ page }) => {
    const emptyMessage = page.locator('#savedProjectsEmpty');
    await expect(emptyMessage).toBeVisible();
    await expect(emptyMessage).toContainText('No saved projects yet');
  });

  test('an import shows which presets it did not add', async ({ page }, testInfo) => {
    await page.locator('#fileInput').setInputFiles({
      name: 'box.scad',
      mimeType: 'text/plain',
      buffer: Buffer.from('width = 50; // [10:100]\ncube([width, 20, 10]);\n'),
    });
    await page.locator('#saveProjectSave').click({ timeout: 60_000 });
    await expect(page.locator('#param-width')).toHaveValue('50');
    await page.locator('#addPresetBtn').click();
    await page.locator('.preset-modal #presetName').fill('Wide');
    await page.locator('.preset-modal button[type="submit"]').first().click();
    await expect(page.locator('#presetSelect')).toContainText('Wide');
    await page.locator('#clearFileBtn').click();
    await answerMainPageQuestion(page);

    const download = page.waitForEvent('download');
    await page.locator('#exportAllProjectsBtn').click();
    const backup = testInfo.outputPath('backup.zip');
    await (await download).saveAs(backup);

    const notice = page.locator('.error-toast');
    await page.locator('#importBackupInput').setInputFiles(backup);
    await expect(page.locator('.saved-project-card')).toHaveCount(2);
    await expect(notice).toHaveCount(0);

    // Another device, whose design has a "Wide" of its own.
    await page.evaluate(() => {
      for (const [key, kept] of Object.entries(localStorage)) {
        if (kept.includes('"Wide"'))
          localStorage[key] = kept.replace(/"width":"?50"?/g, '"width":77');
      }
    });
    await page.reload();
    await page.waitForSelector('body[data-wasm-ready="true"]', {
      state: 'attached',
      timeout: 120_000,
    });
    await page.locator('#importBackupInput').setInputFiles(backup);
    await expect(notice).toBeVisible();
    await expect(notice).toContainText('Presets not added');
    await expect(notice).toContainText('Wide');
  });

  test('should save a project after uploading a file', async ({ page }) => {
    // Upload a file
    const fileInput = page.locator('#fileInput');
    await fileInput.setInputFiles(getFixturePath('sample.scad'));
    
    // Wait for file to load and save prompt to appear
    await page.waitForSelector('.save-project-modal', { state: 'visible', timeout: 30000 });
    
    // Check that project name defaults to file name
    const nameInput = page.locator('#saveProjectName');
    await expect(nameInput).toHaveValue('sample.scad');

    // One step: no box to tick, Save usable from the start.
    await expect(page.locator('#saveProjectCheckbox')).toHaveCount(0);
    await expect(page.locator('#saveProjectSave')).toBeEnabled();

    // Add notes
    const notesTextarea = page.locator('#saveProjectNotes');
    await notesTextarea.fill('Test project notes with https://example.com');
    
    // Click Save button
    const saveBtn = page.locator('#saveProjectSave');
    await expect(saveBtn).toBeEnabled();
    await saveBtn.click();
    
    // Modal should close
    await expect(page.locator('.save-project-modal')).not.toBeVisible();
    
    // Go back to welcome screen
    const clearBtn = page.locator('#clearFileBtn');
    await clearBtn.click();
    // The question comes only when a change would be lost.
    await answerMainPageQuestion(page);
    
    // Should see saved project on welcome screen
    await page.waitForSelector('.saved-project-card', { state: 'visible' });
    const projectCard = page.locator('.saved-project-card').first();
    await expect(projectCard).toBeVisible();
    await expect(projectCard).toContainText('sample.scad');
    await expect(projectCard).toContainText('Test project notes');
    
    // Should see the link in notes
    const notesLink = projectCard.locator('a[href="https://example.com"]');
    await expect(notesLink).toBeVisible();
  });

  test('should load a saved project from welcome screen', async ({ page }) => {
    // First save a project
    const fileInput = page.locator('#fileInput');
    await fileInput.setInputFiles(getFixturePath('sample.scad'));
    
    await page.waitForSelector('.save-project-modal', { state: 'visible', timeout: 30000 });
    await page.locator('#saveProjectSave').click();
    await expect(page.locator('.save-project-modal')).not.toBeVisible();
    
    // Clear the file
    await page.locator('#clearFileBtn').click();
    // The question comes only when a change would be lost.
    await answerMainPageQuestion(page);
    
    // Now load it from saved projects
    await page.waitForSelector('.saved-project-card', { state: 'visible' });
    const loadBtn = page.locator('.btn-load-project').first();
    await loadBtn.click();
    
    // Should show main interface
    await expect(page.locator('#mainInterface')).toBeVisible();
    await expect(page.locator('#welcomeScreen')).not.toBeVisible();
    
    // Check that parameter controls are rendered
    // F5: parameter groups render collapsed by default, so expand them
    // before asserting the controls inside are visible.
    await page
      .locator('.param-group')
      .first()
      .waitFor({ state: 'attached', timeout: 15000 });
    await page.evaluate(() => {
      document.querySelectorAll('details.param-group').forEach((group) => {
        group.open = true;
      });
    });

    await expect(
      page.locator('.param-group input[type="range"], .param-group input[type="number"]').first()
    ).toBeVisible({ timeout: 15000 });
  });

  test('should edit project name and notes', async ({ page }) => {
    // Save a project first
    const fileInput = page.locator('#fileInput');
    await fileInput.setInputFiles(getFixturePath('sample.scad'));
    
    await page.waitForSelector('.save-project-modal', { state: 'visible', timeout: 30000 });
    await page.locator('#saveProjectNotes').fill('Original notes');
    await page.locator('#saveProjectSave').click();
    await expect(page.locator('.save-project-modal')).not.toBeVisible();
    
    // Clear the file
    await page.locator('#clearFileBtn').click();
    // The question comes only when a change would be lost.
    await answerMainPageQuestion(page);
    
    // Click Edit button
    await page.waitForSelector('.saved-project-card', { state: 'visible' });
    const editBtn = page.locator('.btn-edit-project').first();
    await editBtn.click();
    
    // Edit modal should appear
    await expect(page.locator('.edit-project-modal')).toBeVisible();
    
    // Change name and notes
    const nameInput = page.locator('#editProjectName');
    await nameInput.fill('Updated Project Name');
    
    const notesTextarea = page.locator('#editProjectNotes');
    await notesTextarea.fill('Updated notes with https://newlink.com');
    
    // Save changes
    const saveBtn = page.locator('#editProjectSave');
    await saveBtn.click();
    
    // Modal should close
    await expect(page.locator('.edit-project-modal')).not.toBeVisible();
    
    // Verify changes
    const projectCard = page.locator('.saved-project-card').first();
    await expect(projectCard).toContainText('Updated Project Name');
    await expect(projectCard).toContainText('Updated notes');
    
    // Should see the new link
    const notesLink = projectCard.locator('a[href="https://newlink.com"]');
    await expect(notesLink).toBeVisible();
  });

  test('should delete a saved project', async ({ page }) => {
    // Save a project first
    const fileInput = page.locator('#fileInput');
    await fileInput.setInputFiles(getFixturePath('sample.scad'));
    
    await page.waitForSelector('.save-project-modal', { state: 'visible', timeout: 30000 });
    await page.locator('#saveProjectSave').click();
    await expect(page.locator('.save-project-modal')).not.toBeVisible();
    
    // Clear the file
    await page.locator('#clearFileBtn').click();
    // The question comes only when a change would be lost.
    await answerMainPageQuestion(page);
    
    // Click Delete button
    await page.waitForSelector('.saved-project-card', { state: 'visible' });
    const deleteBtn = page.locator('.btn-delete-project').first();
    await deleteBtn.click();
    
    // Confirm deletion
    await page.waitForSelector('.confirm-modal', { state: 'visible' });
    const confirmBtn = page.locator('.confirm-modal button:has-text("Delete")');
    await confirmBtn.click();
    
    // Project should be gone
    await expect(page.locator('.saved-project-card')).not.toBeVisible();
    await expect(page.locator('#savedProjectsEmpty')).toBeVisible();
  });

  test('should show confirmation when loading over existing file', async ({ page }) => {
    // Save a project
    const fileInput = page.locator('#fileInput');
    await fileInput.setInputFiles(getFixturePath('sample.scad'));
    
    await page.waitForSelector('.save-project-modal', { state: 'visible', timeout: 30000 });
    await page.locator('#saveProjectSave').click();
    await expect(page.locator('.save-project-modal')).not.toBeVisible();
    
    // Load another file (don't save)
    await fileInput.setInputFiles(getFixturePath('sample-advanced.scad'));
    
    // Close save prompt without saving
    await page.waitForSelector('.save-project-modal', { state: 'visible', timeout: 30000 });
    await page.locator('#saveProjectNotNow').click();
    
    // Try to load saved project
    await page.locator('#clearFileBtn').click();
    // The question comes only when a change would be lost.
    await answerMainPageQuestion(page);
    
    await page.waitForSelector('.saved-project-card', { state: 'visible' });
    const loadBtn = page.locator('.btn-load-project').first();
    await loadBtn.click();
    
    // Should show main interface (loaded successfully)
    await expect(page.locator('#mainInterface')).toBeVisible();
  });

  test('should update "last opened" time after loading', async ({ page }) => {
    // Save a project
    const fileInput = page.locator('#fileInput');
    await fileInput.setInputFiles(getFixturePath('sample.scad'));
    
    await page.waitForSelector('.save-project-modal', { state: 'visible', timeout: 30000 });
    await page.locator('#saveProjectSave').click();
    await expect(page.locator('.save-project-modal')).not.toBeVisible();
    
    // Clear the file
    await page.locator('#clearFileBtn').click();
    // The question comes only when a change would be lost.
    await answerMainPageQuestion(page);
    
    // Check initial state (no "Opened" time yet)
    await page.waitForSelector('.saved-project-card', { state: 'visible' });
    let projectCard = page.locator('.saved-project-card').first();
    const initialText = await projectCard.textContent();
    
    // Load the project
    await page.locator('.btn-load-project').first().click();
    await expect(page.locator('#mainInterface')).toBeVisible();
    
    // Go back to welcome
    await page.locator('#clearFileBtn').click();
    // The question comes only when a change would be lost.
    await answerMainPageQuestion(page);
    
    // Check that "Opened" time is now shown
    await page.waitForSelector('.saved-project-card', { state: 'visible' });
    projectCard = page.locator('.saved-project-card').first();
    await expect(projectCard).toContainText('Opened');
  });

  test('should not show save prompt for example loads', async ({ page }) => {
    // Click on "Start Tutorial" button to load an example
    const tutorialBtn = page.locator('button[data-example="simple-box"]').first();
    await tutorialBtn.click();
    
    // Wait for main interface to appear
    await expect(page.locator('#mainInterface')).toBeVisible();
    
    // Save prompt should NOT appear
    await expect(page.locator('.save-project-modal')).not.toBeVisible();
  });

  test('should skip save prompt when clicking "Not now"', async ({ page }) => {
    // Upload a file
    const fileInput = page.locator('#fileInput');
    await fileInput.setInputFiles(getFixturePath('sample.scad'));
    
    // Wait for save prompt
    await page.waitForSelector('.save-project-modal', { state: 'visible', timeout: 30000 });
    
    // Click "Not now"
    const notNowBtn = page.locator('#saveProjectNotNow');
    await notNowBtn.click();
    
    // Modal should close
    await expect(page.locator('.save-project-modal')).not.toBeVisible();
    
    // Go back to welcome screen
    await page.locator('#clearFileBtn').click();
    // The question comes only when a change would be lost.
    await answerMainPageQuestion(page);
    
    // No saved projects should exist
    await expect(page.locator('#savedProjectsEmpty')).toBeVisible();
    await expect(page.locator('.saved-project-card')).not.toBeVisible();
  });

  test('should allow custom project name on save', async ({ page }) => {
    // Upload a file
    const fileInput = page.locator('#fileInput');
    await fileInput.setInputFiles(getFixturePath('sample.scad'));
    
    // Wait for save prompt
    await page.waitForSelector('.save-project-modal', { state: 'visible', timeout: 30000 });
    
    // Change project name
    const nameInput = page.locator('#saveProjectName');
    await nameInput.fill('My Custom Project Name');

    // Save
    const saveBtn = page.locator('#saveProjectSave');
    await saveBtn.click();
    
    // Go back to welcome screen
    await page.locator('#clearFileBtn').click();
    // The question comes only when a change would be lost.
    await answerMainPageQuestion(page);
    
    // Should see custom project name
    await page.waitForSelector('.saved-project-card', { state: 'visible' });
    const projectCard = page.locator('.saved-project-card').first();
    await expect(projectCard).toContainText('My Custom Project Name');
  });

  test('should warn about clear cache affecting saved projects', async ({ page }) => {
    // Save a project first
    const fileInput = page.locator('#fileInput');
    await fileInput.setInputFiles(getFixturePath('sample.scad'));
    
    await page.waitForSelector('.save-project-modal', { state: 'visible', timeout: 30000 });
    await page.locator('#saveProjectSave').click();
    await expect(page.locator('.save-project-modal')).not.toBeVisible();
    
    // Clear the file to go back to welcome
    await page.locator('#clearFileBtn').click();
    // The question comes only when a change would be lost.
    await answerMainPageQuestion(page);
    
    // Try to clear cache
    const clearCacheBtn = page.locator('#clearStorageBtn');
    await clearCacheBtn.click();
    
    // Should show the smart cache-clear dialog with saved projects warning
    await page.waitForSelector('.cache-clear-dialog', { state: 'visible', timeout: 10000 });
    const confirmText = await page.locator('.cache-clear-dialog').textContent();
    expect(confirmText).toContain('saved project');

    // Saved projects are kept unless the person unticks the box.
    const keep = page.locator('#preserveSavedDesigns');
    await expect(keep).toBeChecked();
    await expect(page.locator('#preserveIndicator')).toContainText('Will be kept');
    await expect(page.locator('#cacheClearWarningText')).toContainText(
      'Your saved projects are kept unless you untick Keep my Saved Projects below.'
    );
    await keep.uncheck();
    await expect(page.locator('#preserveIndicator')).toContainText('Will be deleted');
    await page.locator('#cacheClearCancelBtn').click();
    await expect(page.locator('.cache-clear-dialog')).toHaveCount(0);
  });

  test('should validate notes character limit', async ({ page }) => {
    // Upload a file
    const fileInput = page.locator('#fileInput');
    await fileInput.setInputFiles(getFixturePath('sample.scad'));
    
    await page.waitForSelector('.save-project-modal', { state: 'visible', timeout: 30000 });
    
    // Try to enter notes exceeding limit
    const notesTextarea = page.locator('#saveProjectNotes');
    const longNotes = 'x'.repeat(5001);
    await notesTextarea.fill(longNotes);
    
    // Character counter should show error
    const counter = page.locator('.save-project-notes-counter');
    await expect(counter).toHaveClass(/error/);
    
    // Save button should be disabled
    const saveBtn = page.locator('#saveProjectSave');
    await expect(saveBtn).toBeDisabled();
  });

  test.describe('Mobile viewport', () => {
    test.use({ viewport: { width: 375, height: 667 } });

    test('should display saved projects in mobile layout', async ({ page }) => {
      // Save a project
      const fileInput = page.locator('#fileInput');
      await fileInput.setInputFiles(getFixturePath('sample.scad'));
      
      await page.waitForSelector('.save-project-modal', { state: 'visible', timeout: 30000 });
      await page.locator('#saveProjectSave').click();
      await expect(page.locator('.save-project-modal')).not.toBeVisible();
      
      // Clear file
      await page.locator('#clearFileBtn').click();
      // The question comes only when a change would be lost.
      await answerMainPageQuestion(page);
      
      // Check that saved projects are displayed
      await page.waitForSelector('.saved-project-card', { state: 'visible' });
      const projectCard = page.locator('.saved-project-card').first();
      await expect(projectCard).toBeVisible();
      
      // Check that buttons are touch-friendly (at least 44px)
      const loadBtn = page.locator('.btn-load-project').first();
      const box = await loadBtn.boundingBox();
      expect(box.height).toBeGreaterThanOrEqual(44);
    });
  });

  test.describe('Keyboard navigation', () => {
    test('should focus saved projects with Ctrl+Shift+P', async ({ page }) => {
      // Save a project
      const fileInput = page.locator('#fileInput');
      await fileInput.setInputFiles(getFixturePath('sample.scad'));
      
      await page.waitForSelector('.save-project-modal', { state: 'visible', timeout: 30000 });
      await page.locator('#saveProjectSave').click();
      await expect(page.locator('.save-project-modal')).not.toBeVisible();
      
      // Clear file
      await page.locator('#clearFileBtn').click();
      // The question comes only when a change would be lost.
      await answerMainPageQuestion(page);
      
      // Wait for saved projects to be visible
      await page.waitForSelector('.saved-project-card', { state: 'visible' });
      
      // Press Ctrl+Shift+P
      await page.keyboard.press('Control+Shift+KeyP');
      
      // First project card should be focused
      const firstCard = page.locator('.saved-project-card').first();
      await expect(firstCard).toBeFocused();
    });
  });
});

// Discard on the draft question: focus goes somewhere a person can act, not
// to the main region, which a screen reader reads whole.
test.describe('After "Discard draft"', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      if (sessionStorage.getItem('draft-seeded')) return;
      sessionStorage.setItem('draft-seeded', 'true');
      localStorage.setItem(
        'openscad-forge-editor-draft',
        JSON.stringify({
          version: '1.0.0',
          timestamp: Date.now(),
          fileName: 'kept.scad',
          fileContent: 'width = 20; // [10:50]\ncube(width);',
          parameters: { width: 20 },
          defaults: { width: 20 },
        })
      );
    });
  });

  const discard = async (page) => {
    const question = page.locator('.confirm-modal', { hasText: 'Restore a saved draft?' });
    await expect(question).toBeVisible({ timeout: 120_000 });
    return question;
  };

  test('with a project open, focus is on its first parameter', async ({ page }) => {
    test.setTimeout(240_000);
    await page.goto('/?example=simple-box');
    const question = await discard(page);
    await page.waitForFunction(() => !!window.previewManager?.mesh, null, { timeout: 180_000 });
    await question.getByRole('button', { name: 'Discard draft', exact: true }).click();
    await expect(question).toHaveCount(0);
    await page.waitForTimeout(500);
    const focus = await page.evaluate(() => ({
      main: document.activeElement === document.getElementById('main-content'),
      inCustomizer: !!document.getElementById('parametersContainer')?.contains(document.activeElement),
    }));
    expect(focus).toEqual({ main: false, inCustomizer: true });
  });

  test('on the Main Page, focus is on the file upload', async ({ page }) => {
    await page.goto('/');
    const question = await discard(page);
    await question.getByRole('button', { name: 'Discard draft', exact: true }).click();
    await expect(question).toHaveCount(0);
    await page.waitForTimeout(500);
    await expect(page.locator('#fileInput')).toBeFocused();
  });

  // A stop on the way is read aloud too: one move, straight to the upload.
  test('focus moves once, with no stop on the main region', async ({ page }) => {
    await page.goto('/');
    const question = await discard(page);
    await page.evaluate(() => {
      window.__moves = [];
      document.addEventListener(
        'focusin',
        (e) => {
          if (!e.target.closest('.confirm-modal')) window.__moves.push(e.target.id || e.target.tagName);
        },
        true
      );
    });
    await question.getByRole('button', { name: 'Discard draft', exact: true }).click();
    await expect(question).toHaveCount(0);
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => window.__moves)).toEqual(['fileInput']);
  });
});

test.describe('a save the browser cannot store', () => {
  test.describe.configure({ timeout: 150_000 });

  test('Save says once that it failed and keeps the unsaved mark when storage is full', async ({
    page,
  }) => {
    // No IndexedDB for saved projects, so localStorage is the only store;
    // it refuses the projects key once the test says storage is full.
    await page.addInitScript(() => {
      const realOpen = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function (name, version) {
        if (name !== 'openscad-forge-saved-projects') {
          return realOpen.call(this, name, version);
        }
        const request = {
          result: null,
          error: new DOMException('Not available in this test', 'UnknownError'),
          onerror: null,
          onsuccess: null,
          onupgradeneeded: null,
          onblocked: null,
        };
        setTimeout(() => request.onerror?.({ target: request }), 0);
        return request;
      };
      window.__storageFull = false;
      const realSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (window.__storageFull && key === 'openscad-saved-projects') {
          throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        }
        return realSetItem.call(this, key, value);
      };
      window.__said = [];
      new MutationObserver(() => {
        for (const el of document.querySelectorAll('.error-toast, .toast')) {
          if (!el.__seen) {
            el.__seen = true;
            window.__said.push(el.textContent);
          }
        }
      }).observe(document, { childList: true, subtree: true });
    });

    await page.goto('/?example=simple-box');
    await expect(page.locator('.preview-state-indicator')).toHaveClass(
      /state-current/,
      { timeout: 120_000 }
    );
    const mode = page.locator('#uiModeToggle');
    if ((await mode.getAttribute('aria-checked')) !== 'true') await mode.click();

    const saveFromMenu = async () => {
      await page.locator('#fileMenuBtn').click();
      await page
        .locator('#fileMenuItems button')
        .filter({ has: page.getByText('Save', { exact: true }) })
        .click();
    };

    // The first save, while storage has room.
    await saveFromMenu();
    await page.locator('#saveProjectSave').click();
    await expect
      .poll(() =>
        page.evaluate(
          () => JSON.parse(localStorage.getItem('openscad-saved-projects') || '[]').length
        )
      )
      .toBe(1);

    // An edit, then a save that storage refuses.
    await page.locator('#expertModeToggle').click();
    const editor = page
      .locator('#expertModePanel .cm-content, #expert-mode-textarea')
      .first();
    await editor.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type('\n// an edit\n');
    const unsaved = page.locator('#editorDirtyIndicator');
    await expect(unsaved).toHaveClass(/visible/);

    await page.evaluate(() => {
      window.__storageFull = true;
    });
    await saveFromMenu();

    await expect(page.locator('.error-toast').last()).toContainText(
      'Could not update the saved copy'
    );
    await page.waitForTimeout(1_000);
    const said = await page.evaluate(() => window.__said);
    expect(said.filter((t) => /Could not update|Save Failed/.test(t))).toHaveLength(1);
    await expect(unsaved).toHaveClass(/visible/);
    const stored = await page.evaluate(
      () => JSON.parse(localStorage.getItem('openscad-saved-projects'))[0].content
    );
    expect(stored).not.toContain('// an edit');
  });
});

/**
 * A project is opened again as it was left: its settings, and the text or
 * the drawing its own panel made them from.
 */
test.describe('A saved project keeps its settings', () => {
  test.describe.configure({ timeout: 150_000 });

  async function openExample(page, link) {
    await page.goto(`/?example=${link}`);
    await page
      .locator('.param-control')
      .first()
      .waitFor({ state: 'attached', timeout: 60_000 });
  }

  /** Save under the name offered, by the prompt the example opens with. */
  async function answerSavePrompt(page, button) {
    const prompt = page.locator('.save-project-modal');
    await prompt.waitFor({ state: 'visible', timeout: 60_000 });
    await page.locator(button).click();
    await expect(prompt).toBeHidden();
  }

  /** To the Main Page with no question asked, and the project opened there. */
  async function leaveAndLoad(page) {
    await page.locator('#clearFileBtn').click();
    await expect(page.locator('#welcomeScreen')).toBeVisible();
    await expect(page.locator('.confirm-modal')).toHaveCount(0);
    await page.locator('.btn-load-project').first().click();
    await expect(page.locator('#mainInterface')).toBeVisible();
  }

  /** A setting's control in the Customizer, whether its group is open or not. */
  const setting = (page, name) => page.locator(`#param-${name}`);

  test('a size typed in, with no question about it after the save', async ({
    page,
  }) => {
    await openExample(page, 'simple-box');
    await page.evaluate(() => {
      for (const group of document.querySelectorAll('details.param-group'))
        group.open = true;
    });
    const width = page.locator(
      '.param-control:has(#param-width) input[type="number"]'
    );
    const typeWidth = async (value) => {
      await width.fill(value);
      await width.press('Tab');
      await expect(setting(page, 'width')).toHaveValue(value);
      await page.locator('#clearFileBtn').focus();
      await page.keyboard.press('Control+s');
    };
    // Named at the first save, stored without a question at the next.
    await typeWidth('60');
    await answerSavePrompt(page, '#saveProjectSave');
    await typeWidth('72');
    await expect(page.locator('#statusArea')).toContainText(/saved/i);

    await leaveAndLoad(page);
    await expect(setting(page, 'width')).toHaveValue('72');
  });

  test('a size past its range: kept while the limits are unlocked, and said when it is changed', async ({
    page,
  }) => {
    await openExample(page, 'simple-box');
    const limits = (unlocked) =>
      page.locator('#unlockLimitsToggle').evaluate((box, on) => {
        if (box.checked !== on) box.click();
      }, unlocked);
    await limits(true);
    await page.evaluate(() => {
      for (const group of document.querySelectorAll('details.param-group'))
        group.open = true;
    });
    const width = page.locator(
      '.param-control:has(#param-width) input[type="number"]'
    );
    await width.fill('400');
    await width.press('Tab');
    await page.locator('#clearFileBtn').focus();
    await page.keyboard.press('Control+s');
    await answerSavePrompt(page, '#saveProjectSave');

    await leaveAndLoad(page);
    await expect(width).toHaveValue('400');
    await expect(page.locator('#parameterNotices')).toBeHidden();

    await limits(false);
    await page.locator('#clearFileBtn').click();
    await answerMainPageQuestion(page);
    await page.locator('.btn-load-project').first().click();
    await expect(page.locator('#parameterNotices')).toContainText(
      'One saved value was changed to fit the design'
    );
    await expect(width).toHaveValue('100');
  });

  test("a sign's text, its raised letters and its braille", async ({
    page,
  }) => {
    await openExample(page, 'braille-sign');
    await answerSavePrompt(page, '#saveProjectNotNow');
    await page.locator('#brailleTextInput').fill('Kitchen');
    await expect(setting(page, 'sign_text_1')).toHaveValue('Kitchen');
    const braille = await setting(page, 'Line_1').inputValue();
    await page.locator('#clearFileBtn').focus();
    await page.keyboard.press('Control+s');
    await answerSavePrompt(page, '#saveProjectSave');

    await leaveAndLoad(page);
    await expect(page.locator('#brailleTextInput')).toHaveValue('Kitchen');
    await expect(page.locator('#braillePreview')).toContainText(braille);
    await expect(setting(page, 'sign_text_1')).toHaveValue('Kitchen');
    await expect(setting(page, 'Line_1')).toHaveValue(braille);
  });

  test("a restored draft has the sign's text too", async ({ page }) => {
    await openExample(page, 'braille-sign');
    await answerSavePrompt(page, '#saveProjectNotNow');
    await page.locator('#brailleTextInput').fill('Kitchen');
    await expect(setting(page, 'sign_text_1')).toHaveValue('Kitchen');
    await expect
      .poll(() =>
        page.evaluate(() =>
          Object.values(localStorage).some((kept) =>
            kept.includes('"sign_text_1":"Kitchen"')
          )
        )
      )
      .toBe(true);

    await page.goto('/');
    await page.getByRole('button', { name: 'Restore draft' }).click();
    await expect(page.locator('#brailleTextInput')).toHaveValue('Kitchen');
    await expect(page.locator('#braillePreview')).not.toBeEmpty();
    await expect(page.locator('#parameterNotices')).toBeHidden();
    await expect(setting(page, 'sign_text_1')).toHaveValue('Kitchen');
  });
});
