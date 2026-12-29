import path from 'node:path';
import type { Locator, Page } from '@playwright/test';

export interface Mark {
  target: Locator;
  label: string;
  color: string;
}

export const MARKS = { original: '#257de0', proposed: '#c2410c', expected: '#0a7d1c' } as const;

/**
 * Saves a screenshot with labelled outlines. The marks are drawn in an overlay on a page that is only used for
 * evidence, after every verdict has been written, so they can never influence a check.
 */
export async function annotatedScreenshot(page: Page, marks: Mark[], file: string): Promise<string> {
  for (const [index, mark] of marks.entries()) {
    await mark.target.evaluate(
      (element, { label, color, offset }) => {
        const box = element.getBoundingClientRect();
        // A modal dialog is painted above the page, so its marks have to live inside it
        const host = element.closest('dialog') ?? document.body;
        const frame = document.createElement('div');
        const inset = 3 + offset * 4;
        frame.style.cssText =
          `position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;border:3px solid ${color};` +
          `left:${box.left - inset}px;top:${box.top - inset}px;width:${box.width + inset * 2}px;` +
          `height:${box.height + inset * 2}px;`;
        const tag = document.createElement('span');
        tag.textContent = label;
        tag.style.cssText =
          `position:absolute;${offset % 2 ? 'top:100%' : 'bottom:100%'};left:-3px;background:${color};color:#fff;` +
          `font:12px/18px Arial,sans-serif;padding:0 6px;white-space:nowrap;`;
        frame.append(tag);
        host.append(frame);
      },
      { label: mark.label, color: mark.color, offset: index },
    );
  }
  await page.screenshot({ path: file, animations: 'disabled' });
  return path.basename(file);
}
