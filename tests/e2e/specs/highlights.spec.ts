import { expect, test, type APIRequestContext, type Browser, type BrowserContext, type Locator, type Page } from '../support/test';
import { basicAuth, openArticle, setTheme, signIn, throwawayApiPassword, throwawayUser } from '../support/freshrss';

const API = '/api/misc.php/ArticleNotes/v1';

const viewports = [
	{ name: 'mobile 390x844', width: 390, height: 844 },
	{ name: 'desktop 1440x900', width: 1440, height: 900 },
];

interface Article {
	n: number;
	title: string;
}

const articles: Record<string, Article> = {
	create: { n: 2, title: 'PostgreSQL 18 brings asynchronous I/O' },
	note: { n: 3, title: 'A gentle introduction to WebAssembly components' },
	overlap: { n: 4, title: 'Why we moved our CI to ephemeral containers' },
	page: { n: 5, title: 'SQLite as an application file format' },
	keyboard: { n: 6, title: 'Understanding Linux io_uring security trade-offs' },
	scroll: { n: 7, title: 'PHP 8.5 pipe operator in practice' },
	html: { n: 8, title: 'Building a feed reader that respects your attention' },
	toolbar: { n: 9, title: 'The hidden costs of microservices' },
};

function auth(): Record<string, string> {
	return basicAuth(throwawayUser().user, throwawayApiPassword());
}

async function entryId(request: APIRequestContext, article: Article): Promise<string> {
	const response = await request.get(`${API}/lookup`, { headers: auth(), params: { url: `http://fixtures/articles/${article.n}` } });
	expect(response.status()).toBe(200);
	return ((await response.json()) as { matches: { entry_id: string }[] }).matches[0].entry_id;
}

async function apiHighlights(request: APIRequestContext, id: string): Promise<Record<string, any>[]> {
	const response = await request.get(`${API}/highlights`, { headers: auth(), params: { entry_id: id } });
	expect(response.status()).toBe(200);
	return ((await response.json()) as { highlights: Record<string, any>[] }).highlights;
}

/** Starts a test from a clean slate: deletes the article's highlights (the user is shared by the specs). */
async function reset(request: APIRequestContext, article: Article): Promise<string> {
	const id = await entryId(request, article);
	for (const highlight of await apiHighlights(request, id)) {
		await request.delete(`${API}/highlights/${highlight.uuid}`, { headers: auth() });
	}
	return id;
}

async function createViaApi(request: APIRequestContext, id: string, body: Record<string, unknown>): Promise<Record<string, any>> {
	const response = await request.post(`${API}/highlights`, {
		headers: { ...auth(), 'Content-Type': 'application/json' },
		data: { entry_id: id, ...body },
	});
	expect(response.status()).toBe(201);
	return ((await response.json()) as { highlight: Record<string, any> }).highlight;
}

/** Selects the text from the start of `from` to the end of `to` (default: `from`) in the article content. */
async function select(article: Locator, from: string, to = from): Promise<void> {
	await article.locator('.content .text').evaluate((root, [start, end]) => {
		const nodes: { node: Text; from: number }[] = [];
		let text = '';
		const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			nodes.push({ node: node as Text, from: text.length });
			text += (node as Text).data;
		}
		const locate = (offset: number): { node: Text; at: number } => {
			const found = nodes.filter((n) => n.from <= offset && offset <= n.from + n.node.data.length).pop()!;
			return { node: found.node, at: offset - found.from };
		};
		const first = text.indexOf(start);
		const last = text.indexOf(end, first);
		if (first === -1 || last === -1) {
			throw new Error('text not found: ' + start + ' / ' + end);
		}
		const a = locate(first);
		const b = locate(last + end.length);
		window.getSelection()!.setBaseAndExtent(a.node, a.at, b.node, b.at);
	}, [from, to]);
}

function marks(article: Locator): Locator {
	return article.locator('mark.articlenotes-hl');
}

function toolbar(page: Page): Locator {
	return page.locator('.articlenotes-toolbar[role="toolbar"]');
}

function popover(page: Page): Locator {
	return page.getByRole('dialog', { name: 'Highlight' });
}

async function open(page: Page, article: Article, query = 'state=3'): Promise<Locator> {
	await page.goto(`/i/?${query}`);
	return openArticle(page, article.title);
}

test.beforeEach(async ({ page }) => {
	await signIn(page, throwawayUser());
});

for (const viewport of viewports) {
	test.describe(viewport.name, () => {
		test.use({ viewport: { width: viewport.width, height: viewport.height } });

		test('select, highlight, reload, change color and delete', async ({ page, request }) => {
			const id = await reset(request, articles.create);
			let article = await open(page, articles.create);
			await expect(toolbar(page)).toHaveCount(0);

			await select(article, 'threefold read throughput');
			await expect(toolbar(page)).toBeVisible();
			await toolbar(page).getByRole('button', { name: 'Highlight', exact: true }).click();
			await expect(toolbar(page)).toHaveCount(0);
			await expect(marks(article)).toHaveText('threefold read throughput');
			await expect(marks(article)).toHaveAttribute('data-color', 'yellow');
			await expect(marks(article)).toHaveAttribute('role', 'button');
			await expect(marks(article)).toHaveAttribute('aria-label', /Highlight: threefold read throughput/);

			await expect.poll(async () => (await apiHighlights(request, id)).length).toBe(1);
			const stored = (await apiHighlights(request, id))[0];
			expect(stored.source).toBe('freshrss');
			expect(stored.selector.quote.exact).toBe('threefold read throughput');
			expect(stored.selector.quote.prefix).toContain('up to');
			expect(stored.label_applied).toBe(true);

			// Reload: drawn in the same place; the "Annotated" label is in the sidebar.
			await page.reload();
			article = await openArticle(page, articles.create.title);
			await expect(marks(article)).toHaveText('threefold read throughput');
			await expect(article.locator('.text')).toContainText('Early benchmarks show up to threefold read throughput improvements');
			await expect(page.locator('#aside_feed')).toContainText('Annotated');

			// The popover changes the color.
			await marks(article).click();
			await expect(popover(page)).toBeVisible();
			await popover(page).getByRole('button', { name: 'Blue' }).click();
			await expect(marks(article)).toHaveAttribute('data-color', 'blue');
			await expect.poll(async () => (await apiHighlights(request, id))[0].color).toBe('blue');
			await page.keyboard.press('Escape');
			await expect(popover(page)).toHaveCount(0);
			await expect(marks(article)).toBeFocused();

			// Delete.
			await marks(article).click();
			page.once('dialog', (dialog) => dialog.dismiss());
			await popover(page).getByRole('button', { name: 'Delete' }).click();
			await expect(popover(page)).toBeVisible();
			expect(await apiHighlights(request, id)).toHaveLength(1);
			page.once('dialog', (dialog) => {
				expect(dialog.message()).toBe('Delete this highlight and its note?');
				return dialog.accept();
			});
			await popover(page).getByRole('button', { name: 'Delete' }).click();
			await expect(marks(article)).toHaveCount(0);
			await expect(popover(page)).toHaveCount(0);
			await expect(article.locator('.articlenotes-panel')).toHaveCount(0);
			await expect(article.locator('.text')).toContainText('Early benchmarks show up to threefold read throughput improvements');
			expect(await apiHighlights(request, id)).toHaveLength(0);
			await page.reload();
			article = await openArticle(page, articles.create.title);
			await expect(marks(article)).toHaveCount(0);
		});

		test('add, edit and delete a note through the popover', async ({ page, request }) => {
			const id = await reset(request, articles.note);
			let article = await open(page, articles.note);
			await select(article, 'typed interfaces');
			await toolbar(page).getByRole('button', { name: 'Add note' }).click();
			await expect(marks(article)).toHaveText('typed interfaces');
			const dialog = popover(page);
			await expect(dialog.getByLabel('Note on this highlight')).toBeFocused();
			await dialog.getByLabel('Note on this highlight').fill('first <b>note</b>');
			await dialog.getByRole('button', { name: 'Save' }).click();
			await expect(dialog).toHaveCount(0);
			await expect(marks(article)).toHaveAttribute('data-has-note', 'true');
			await expect(marks(article)).toHaveCSS('text-decoration-line', 'underline');
			await expect(marks(article)).toHaveAttribute('aria-label', /has a note/);
			await expect(article.locator('.articlenotes-hl-note')).toHaveText('first <b>note</b>');
			expect((await apiHighlights(request, id))[0].note).toBe('first <b>note</b>');

			await page.reload();
			article = await openArticle(page, articles.note.title);
			await expect(marks(article)).toHaveAttribute('data-has-note', 'true');
			await marks(article).click();
			await expect(dialog.getByLabel('Note on this highlight')).toHaveValue('first <b>note</b>');
			await expect(dialog.locator('.articlenotes-actions button')).toHaveText(['Save', 'Close', 'Delete']);
			await dialog.getByLabel('Note on this highlight').fill('edited');
			await dialog.getByRole('button', { name: 'Save' }).click();
			await expect(article.locator('.articlenotes-hl-note')).toHaveText('edited');
			await expect.poll(async () => (await apiHighlights(request, id))[0].note).toBe('edited');

			// Clearing the note removes the indicator.
			await marks(article).click();
			await dialog.getByLabel('Note on this highlight').fill('');
			await dialog.getByRole('button', { name: 'Save' }).click();
			await expect(marks(article)).not.toHaveAttribute('data-has-note', 'true');
			await expect(article.locator('.articlenotes-hl-note')).toHaveCount(0);
		});
	});
}

test('color choices in the toolbar create a highlight of that color', async ({ page, request }) => {
	await reset(request, articles.toolbar);
	const article = await open(page, articles.toolbar);
	await select(article, 'partial failures');
	await toolbar(page).getByRole('button', { name: 'Pink' }).click();
	await expect(marks(article)).toHaveAttribute('data-color', 'pink');
	await expect(marks(article)).toHaveText('partial failures');
});

test('selections outside the article content, whitespace-only and over 2,000 characters get no toolbar', async ({ page, request }) => {
	await reset(request, articles.toolbar);
	const article = await open(page, articles.toolbar);
	// In the article header (FreshRSS's own UI).
	await article.locator('.flux_header .title').evaluate((el) => {
		window.getSelection()!.selectAllChildren(el);
	});
	await page.waitForTimeout(500);
	await expect(page.locator('.articlenotes-toolbar')).toHaveCount(0);

	// Whitespace only.
	await article.locator('.content .text').evaluate((root) => {
		const space = document.createTextNode('   ');
		root.appendChild(space);
		window.getSelection()!.setBaseAndExtent(space, 0, space, 3);
	});
	await page.waitForTimeout(500);
	await expect(page.locator('.articlenotes-toolbar')).toHaveCount(0);

	// Too long: a clear message instead of the buttons.
	await article.locator('.content .text').evaluate((root) => {
		const paragraph = document.createElement('p');
		paragraph.id = 'long-text';
		paragraph.textContent = 'word '.repeat(450);
		root.appendChild(paragraph);
		window.getSelection()!.selectAllChildren(paragraph);
	});
	await expect(page.locator('.articlenotes-toolbar')).toContainText('Select at most 2,000 characters');
	await expect(toolbar(page)).toHaveCount(0);

	// Spanning from the article content into FreshRSS's own UI.
	await article.locator('.content .text').evaluate((root) => {
		const first = root.firstChild!;
		window.getSelection()!.setBaseAndExtent(first, 0, document.querySelector('.flux_header')!, 1);
	});
	await page.waitForTimeout(500);
	await expect(page.locator('.articlenotes-toolbar')).toHaveCount(0);
});

test('on touch devices the toolbar is below the selection', async ({ browser }) => {
	const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
	const page = await context.newPage();
	await signIn(page, throwawayUser());
	const article = await open(page, articles.toolbar);
	await select(article, 'partial failures');
	await expect(toolbar(page)).toBeVisible();
	const selection = await page.evaluate(() => window.getSelection()!.getRangeAt(0).getBoundingClientRect().bottom);
	const box = await toolbar(page).boundingBox();
	expect(box!.y).toBeGreaterThan(selection);
	await context.close();
});

/** Scrolls the page so the top of `mark` is `fromTop` pixels below the top of the viewport, with room to scroll either way. */
async function scrollMarkTo(page: Page, mark: Locator, fromTop: number): Promise<number> {
	await page.evaluate(() => {
		document.body.style.paddingTop = '1500px';
		document.body.style.paddingBottom = '1500px';
	});
	await mark.evaluate((el, y) => {
		window.scrollBy(0, el.getBoundingClientRect().top - y);
	}, fromTop);
	return page.evaluate(() => window.scrollY);
}

test('tapping a highlight on mobile scrolls the page at most once, only to show it above the bottom sheet', async ({ browser, request }) => {
	const id = await reset(request, articles.keyboard);
	await createViaApi(request, id, { source: 'freshrss', selector: { quote: { exact: 'some distributions' } } });
	const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
	const page = await context.newPage();
	await signIn(page, throwawayUser());
	const article = await open(page, articles.keyboard);
	const mark = marks(article).first();
	await expect(mark).toBeVisible();

	// Low in the viewport: the sheet would cover it, so the page scrolls just enough to show it above the sheet.
	const before = await scrollMarkTo(page, mark, 844 - 80);
	await mark.tap();
	await expect(popover(page)).toBeVisible();
	await expect(popover(page)).toBeFocused();
	const sheet = (await popover(page).boundingBox())!;
	expect((await mark.boundingBox())!.y + (await mark.boundingBox())!.height).toBeLessThanOrEqual(sheet.y);
	const after = await page.evaluate(() => window.scrollY);
	expect(after).toBeGreaterThan(before);

	// Tapping it again, with the popover open or after closing it, leaves the page where it is.
	await mark.tap();
	await expect(popover(page)).toBeVisible();
	expect(Math.abs(await page.evaluate(() => window.scrollY) - after)).toBeLessThanOrEqual(1);
	await popover(page).getByRole('button', { name: 'Close' }).tap();
	await expect(popover(page)).toHaveCount(0);
	expect(Math.abs(await page.evaluate(() => window.scrollY) - after)).toBeLessThanOrEqual(1);
	await mark.tap();
	await expect(popover(page)).toBeVisible();
	expect(Math.abs(await page.evaluate(() => window.scrollY) - after)).toBeLessThanOrEqual(1);
	await page.keyboard.press('Escape');
	await expect(popover(page)).toHaveCount(0);
	await expect(mark).toBeFocused();
	expect(Math.abs(await page.evaluate(() => window.scrollY) - after)).toBeLessThanOrEqual(1);

	// Well above the sheet: the page does not move at all.
	const top = await scrollMarkTo(page, mark, 60);
	await mark.tap();
	await expect(popover(page)).toBeVisible();
	expect(await page.evaluate(() => window.scrollY)).toBe(top);
	await mark.tap();
	expect(await page.evaluate(() => window.scrollY)).toBe(top);
	await context.close();
});

/** Like `scrollMarkTo`, for the first occurrence of `text` in the article content (before it is highlighted). */
async function scrollTextTo(page: Page, article: Locator, text: string, fromTop: number): Promise<number> {
	await page.evaluate(() => {
		document.body.style.paddingTop = '1500px';
		document.body.style.paddingBottom = '1500px';
	});
	await article.locator('.content .text').evaluate((root, [wanted, y]) => {
		const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			const at = (node as Text).data.indexOf(wanted as string);
			if (at !== -1) {
				const range = document.createRange();
				range.setStart(node, at);
				range.setEnd(node, at + (wanted as string).length);
				window.scrollBy(0, range.getBoundingClientRect().top - (y as number));
				return;
			}
		}
		throw new Error('text not found: ' + wanted);
	}, [text, fromTop]);
	return page.evaluate(() => window.scrollY);
}

async function expectScrollY(page: Page, expected: number): Promise<void> {
	await expect.poll(async () => Math.abs(await page.evaluate(() => window.scrollY) - expected)).toBeLessThanOrEqual(1);
}

/** A touch-enabled phone-sized page, signed in, showing `article` with one highlight on "some distributions". */
async function mobileWithHighlight(browser: Browser, request: APIRequestContext): Promise<{ context: BrowserContext; page: Page; mark: Locator }> {
	const id = await reset(request, articles.keyboard);
	await createViaApi(request, id, { source: 'freshrss', selector: { quote: { exact: 'some distributions' } } });
	const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
	const page = await context.newPage();
	await signIn(page, throwawayUser());
	const article = await open(page, articles.keyboard);
	const mark = marks(article).first();
	await expect(mark).toBeVisible();
	return { context, page, mark };
}

test('on mobile, saving a note added from the toolbar returns the page to where it was', async ({ browser, request }) => {
	await reset(request, articles.keyboard);
	const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
	const page = await context.newPage();
	await signIn(page, throwawayUser());
	const article = await open(page, articles.keyboard);
	const before = await scrollTextTo(page, article, 'some distributions', 844 - 200);
	await select(article, 'some distributions');
	await expect(toolbar(page)).toBeVisible();
	await toolbar(page).getByRole('button', { name: 'Add note' }).tap();
	await expect(popover(page)).toBeVisible();
	await expect(popover(page).getByLabel('Note on this highlight')).toBeFocused();
	expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(before + 1);
	await popover(page).getByLabel('Note on this highlight').fill('Back to where I was');
	await popover(page).getByRole('button', { name: 'Save' }).tap();
	await expect(popover(page)).toHaveCount(0);
	await expect(article.locator('.articlenotes-panel')).toContainText('Back to where I was');
	await expectScrollY(page, before);
	await context.close();
});

for (const dismiss of ['Close', 'Escape'] as const) {
	test(`on mobile, dismissing the popover with ${dismiss} returns the page to where it was`, async ({ browser, request }) => {
		const { context, page, mark } = await mobileWithHighlight(browser, request);
		const before = await scrollMarkTo(page, mark, 844 - 80);
		await mark.tap();
		await expect(popover(page)).toBeVisible();
		expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(before + 1);
		if (dismiss === 'Close') {
			await popover(page).getByRole('button', { name: 'Close' }).tap();
		} else {
			await page.keyboard.press('Escape');
		}
		await expect(popover(page)).toHaveCount(0);
		await expect(mark).toBeFocused();
		await expectScrollY(page, before);
		// Tapping it again scrolls once more, and only once.
		await mark.tap();
		await expect(popover(page)).toBeVisible();
		const after = await page.evaluate(() => window.scrollY);
		expect(after).toBeGreaterThan(before + 1);
		await mark.tap();
		await expect(popover(page)).toBeVisible();
		await expectScrollY(page, after);
		await context.close();
	});
}

test('on mobile, a tap outside the popover returns the page to where it was', async ({ browser, request }) => {
	const { context, page, mark } = await mobileWithHighlight(browser, request);
	const before = await scrollMarkTo(page, mark, 844 - 80);
	await mark.tap();
	await expect(popover(page)).toBeVisible();
	expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(before + 1);
	await page.touchscreen.tap(195, 40);
	await expect(popover(page)).toHaveCount(0);
	await expectScrollY(page, before);
	await context.close();
});

test('on mobile, the page stays where the reader scrolled it while the popover was open', async ({ browser, request }) => {
	const { context, page, mark } = await mobileWithHighlight(browser, request);
	const before = await scrollMarkTo(page, mark, 844 - 80);
	await mark.tap();
	await expect(popover(page)).toBeVisible();
	const opened = await page.evaluate(() => window.scrollY);
	expect(opened).toBeGreaterThan(before + 1);
	await page.mouse.move(195, 200);
	await page.mouse.wheel(0, 300);
	await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(opened + 100);
	const scrolled = await page.evaluate(() => window.scrollY);
	await popover(page).getByRole('button', { name: 'Close' }).tap();
	await expect(popover(page)).toHaveCount(0);
	await page.waitForTimeout(100);
	await expectScrollY(page, scrolled);
	await context.close();
});

test('on mobile, closing a popover that did not scroll leaves the page where it is', async ({ browser, request }) => {
	const { context, page, mark } = await mobileWithHighlight(browser, request);
	const top = await scrollMarkTo(page, mark, 60);
	await mark.tap();
	await expect(popover(page)).toBeVisible();
	expect(await page.evaluate(() => window.scrollY)).toBe(top);
	await popover(page).getByRole('button', { name: 'Close' }).tap();
	await expect(popover(page)).toHaveCount(0);
	await page.waitForTimeout(100);
	expect(await page.evaluate(() => window.scrollY)).toBe(top);
	await context.close();
});

test('on desktop, opening and closing the popover does not scroll the page', async ({ page, request }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	const id = await reset(request, articles.keyboard);
	await createViaApi(request, id, { source: 'freshrss', selector: { quote: { exact: 'some distributions' } } });
	const article = await open(page, articles.keyboard);
	const mark = marks(article).first();
	const before = await scrollMarkTo(page, mark, 300);
	await mark.click();
	await expect(popover(page)).toBeVisible();
	await popover(page).getByRole('button', { name: 'Close' }).click();
	await expect(popover(page)).toHaveCount(0);
	await mark.focus();
	await page.keyboard.press('Enter');
	await expect(popover(page)).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(popover(page)).toHaveCount(0);
	await page.waitForTimeout(100);
	expect(await page.evaluate(() => window.scrollY)).toBe(before);
});

test('clicking a highlight twice on desktop does not scroll the page', async ({ page, request }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	const id = await reset(request, articles.keyboard);
	await createViaApi(request, id, { source: 'freshrss', selector: { quote: { exact: 'some distributions' } } });
	const article = await open(page, articles.keyboard);
	const mark = marks(article).first();
	const before = await scrollMarkTo(page, mark, 300);
	await mark.click();
	await expect(popover(page)).toBeVisible();
	await expect(popover(page)).toBeFocused();
	expect(await page.evaluate(() => window.scrollY)).toBe(before);
	await mark.click();
	await expect(popover(page)).toBeVisible();
	expect(await page.evaluate(() => window.scrollY)).toBe(before);
	// Next to the highlight, as before: just below it.
	const box = (await popover(page).boundingBox())!;
	const markBox = (await mark.boundingBox())!;
	expect(box.y).toBeGreaterThan(markBox.y + markBox.height);
	expect(box.y - (markBox.y + markBox.height)).toBeLessThan(40);
});

test('selecting an already highlighted passage opens its popover instead of adding a duplicate', async ({ page, request }) => {
	const id = await reset(request, articles.overlap);
	const article = await open(page, articles.overlap);
	await select(article, 'Reproducible builds, no cache');
	await toolbar(page).getByRole('button', { name: 'Highlight', exact: true }).click();
	await expect.poll(async () => (await apiHighlights(request, id)).length).toBe(1);

	await select(article, 'Reproducible builds, no cache');
	await toolbar(page).getByRole('button', { name: 'Add note', exact: true }).click();
	await expect(page.locator('.articlenotes-popover')).toBeVisible();
	await expect(article.locator('.articlenotes-hl-item')).toHaveCount(1);
	expect(await apiHighlights(request, id)).toHaveLength(1);

	// An overlapping but different passage is still created.
	await page.keyboard.press('Escape');
	await select(article, 'no cache poisoning, and a');
	await toolbar(page).getByRole('button', { name: 'Highlight', exact: true }).click();
	await expect.poll(async () => (await apiHighlights(request, id)).length).toBe(2);
	await expect(article.locator('.articlenotes-hl-item')).toHaveCount(2);
});

test('overlapping highlights are both drawn, after a reload too', async ({ page, request }) => {
	const id = await reset(request, articles.overlap);
	let article = await open(page, articles.overlap);
	await select(article, 'Reproducible builds, no cache');
	await toolbar(page).getByRole('button', { name: 'Highlight', exact: true }).click();
	await expect(marks(article).first()).toBeVisible();
	await select(article, 'no cache poisoning, and a');
	await toolbar(page).getByRole('button', { name: 'Green' }).click();
	await expect.poll(async () => (await apiHighlights(request, id)).length).toBe(2);

	await page.reload();
	article = await openArticle(page, articles.overlap.title);
	await expect(article.locator('mark[data-color="green"]').first()).toBeVisible();
	const texts = await article.locator('mark[data-color="yellow"]').allTextContents();
	expect(texts.join('')).toBe('Reproducible builds, no cache');
	expect((await article.locator('mark[data-color="green"]').allTextContents()).join('')).toBe('no cache poisoning, and a');
	await expect(article.locator('.articlenotes-hl-item')).toHaveCount(2);
});

test('a highlight made on the original page is drawn when it anchors; one that does not is listed as not found', async ({ page, request }) => {
	const id = await reset(request, articles.page);
	await createViaApi(request, id, {
		source: 'page', color: 'green', selector: { quote: { exact: 'single-file databases', prefix: 'the case for' } }, note: 'from the page',
	});
	await createViaApi(request, id, {
		source: 'freshrss', color: 'purple', selector: { quote: { exact: 'a passage that the publisher has since rewritten' }, position: { start: 5, end: 52 } },
		note: 'orphan note',
	});
	const article = await open(page, articles.page);
	await expect(marks(article)).toHaveCount(1);
	await expect(marks(article)).toHaveText('single-file databases');
	await expect(marks(article)).toHaveAttribute('data-color', 'green');
	await expect(marks(article)).toHaveAttribute('data-has-note', 'true');

	const items = article.locator('.articlenotes-hl-item');
	await expect(items).toHaveCount(2);
	const orphan = items.filter({ hasText: 'Passage not found' });
	await expect(orphan).toHaveCount(1);
	await expect(orphan).toContainText('a passage that the publisher has since rewritten');
	await expect(orphan).toContainText('orphan note');
	await expect(orphan.getByRole('button', { name: 'Jump to' })).toHaveCount(0);
	await expect(items.filter({ hasNotText: 'Passage not found' })).toContainText('single-file databases');
	// The orphan is not drawn in the text, but can still be edited and deleted from the panel.
	expect(await article.locator('.text').evaluate((text) => {
		const copy = text.cloneNode(true) as HTMLElement;
		copy.querySelector('.articlenotes-panel')!.remove();
		return copy.textContent;
	})).not.toContain('rewritten');
	await orphan.getByRole('button', { name: 'Edit' }).click();
	page.once('dialog', (dialog) => dialog.accept());
	await popover(page).getByRole('button', { name: 'Delete' }).click();
	await expect(items).toHaveCount(1);
});

test('keyboard-only flow through the Annotations panel', async ({ page, request }) => {
	const id = await reset(request, articles.keyboard);
	await createViaApi(request, id, { source: 'freshrss', selector: { quote: { exact: 'io_uring' }, position: { start: 40, end: 48 } } });
	const article = await open(page, articles.keyboard);
	const panel = article.locator('.articlenotes-panel');
	await expect(panel.getByRole('heading', { name: 'Annotations' })).toBeVisible();
	await expect(panel.locator('.articlenotes-hl-item')).toHaveCount(1);

	// Jump to the highlight, open it with Enter, close it with Escape: focus returns to the highlight.
	await panel.getByRole('button', { name: 'Jump to' }).focus();
	await page.keyboard.press('Enter');
	await expect(marks(article).first()).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(popover(page)).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(popover(page)).toHaveCount(0);
	await expect(marks(article).first()).toBeFocused();

	// Edit from the panel: type a note, Tab to Save, Enter: focus returns to the Edit button.
	await panel.getByRole('button', { name: 'Edit' }).focus();
	await page.keyboard.press('Enter');
	await expect(popover(page)).toBeFocused();
	await page.keyboard.press('Tab');	// first color
	for (let i = 0; i < 5; i++) {
		await page.keyboard.press('Tab');
	}
	await expect(popover(page).getByLabel('Note on this highlight')).toBeFocused();
	await page.keyboard.type('typed with the keyboard');
	await page.keyboard.press('Tab');
	await expect(popover(page).getByRole('button', { name: 'Save' })).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(popover(page)).toHaveCount(0);
	await expect(panel.locator('.articlenotes-hl-note')).toHaveText('typed with the keyboard');
	await expect(panel.getByRole('button', { name: 'Edit' })).toBeFocused();
});

test('HTML in a note is shown as text', async ({ page, request }) => {
	const id = await reset(request, articles.html);
	await createViaApi(request, id, {
		source: 'freshrss', selector: { quote: { exact: 'filtering, labels' } },
		note: '<img src=x onerror="window.pwned=1"><script>window.pwned=1</script>',
	});
	const article = await open(page, articles.html);
	await expect(article.locator('.articlenotes-hl-note')).toHaveText('<img src=x onerror="window.pwned=1"><script>window.pwned=1</script>');
	await expect(article.locator('.articlenotes-panel img, .articlenotes-panel script')).toHaveCount(0);
	await marks(article).click();
	await expect(popover(page).getByLabel('Note on this highlight')).toHaveValue('<img src=x onerror="window.pwned=1"><script>window.pwned=1</script>');
	await expect(popover(page).locator('img, script')).toHaveCount(0);
	expect(await page.evaluate(() => (window as unknown as { pwned?: number }).pwned)).toBeUndefined();
});

test('a failed save rolls the highlight back with an inline error', async ({ page, request }) => {
	await reset(request, articles.toolbar);
	const article = await open(page, articles.toolbar);
	await page.route('**/*highlightCreate*', (route) => route.fulfill({
		status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Server said no.' }),
	}));
	await select(article, 'organizational overhead');
	await toolbar(page).getByRole('button', { name: 'Highlight', exact: true }).click();
	await expect(page.getByRole('alert').filter({ hasText: 'Server said no.' })).toBeVisible();
	await expect(marks(article)).toHaveCount(0);
	await expect(article.locator('.text')).toContainText('organizational overhead');
});

test('an article loaded by scrolling shows its highlights', async ({ page, request }) => {
	const id = await reset(request, articles.scroll);
	await createViaApi(request, id, { source: 'freshrss', selector: { quote: { exact: 'temporary variables' } } });
	// One article per page; the article is further down and arrives with "load more" (or FreshRSS's automatic loading).
	await page.goto('/i/?state=3&nb=1');
	await expect(page.locator('.flux', { hasText: articles.scroll.title })).toHaveCount(0);
	for (let i = 0; i < 10 && (await page.locator('.flux', { hasText: articles.scroll.title }).count()) === 0; i++) {
		await page.locator('#load_more').scrollIntoViewIfNeeded();
		await page.locator('#load_more').click({ trial: false }).catch(() => undefined);
		await page.waitForTimeout(700);
	}
	const article = await openArticle(page, articles.scroll.title);
	await expect(marks(article)).toHaveText('temporary variables');
});

test('highlights work in the reader view', async ({ page, request }) => {
	const id = await reset(request, articles.html);
	await createViaApi(request, id, { source: 'freshrss', selector: { quote: { exact: 'avoiding infinite scroll' } } });
	await page.goto('/i/?a=reader&state=3');
	const article = page.locator('.flux', { hasText: articles.html.title }).first();
	await expect(marks(article)).toHaveText('avoiding infinite scroll');
});

function luminance(color: string): number {
	const [r, g, b] = (color.match(/[\d.]+/g) ?? []).slice(0, 3).map((v) => {
		const c = Number(v) / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (hi + 0.05) / (lo + 0.05);
}

for (const theme of ['Dark', 'Alternative-Dark']) {
	test(`the popover, toolbar and notice are readable in the ${theme} theme`, async ({ page, request }) => {
		const id = await reset(request, articles.create);
		await createViaApi(request, id, { source: 'freshrss', selector: { quote: { exact: 'threefold read throughput' } } });
		await setTheme(page, theme);
		try {
			const article = await open(page, articles.create);
			const articleColors = await article.locator('.flux_content').evaluate((el) => {
				let node: Element | null = el;
				let background = 'rgba(0, 0, 0, 0)';
				for (; node; node = node.parentElement) {
					background = getComputedStyle(node).backgroundColor;
					if (!/^rgba\(.*, 0\)$/.test(background) && background !== 'transparent') {
						break;
					}
				}
				return { text: getComputedStyle(el).color, background };
			});
			expect(luminance(articleColors.background)).toBeLessThan(0.5);

			await marks(article).click();
			await expect(popover(page)).toBeVisible();
			const colors = await popover(page).evaluate((el) => {
				const pick = (selector: string): string => getComputedStyle(el.querySelector(selector)!).color;
				return {
					quote: pick('.articlenotes-pop-quote'),
					label: pick('.articlenotes-label'),
					background: getComputedStyle(el).backgroundColor,
					textarea: getComputedStyle(el.querySelector('textarea')!).backgroundColor,
					textareaText: pick('textarea'),
					close: getComputedStyle(el.querySelector('.btn')!).backgroundColor,
					closeText: pick('.btn'),
				};
			});
			expect(colors.background).toBe(articleColors.background);
			expect(contrast(colors.quote, colors.background)).toBeGreaterThanOrEqual(4.5);
			expect(contrast(colors.label, colors.background)).toBeGreaterThanOrEqual(4.5);
// FreshRSS styles the controls itself; they must be dark like the page, not a white box.
			expect(luminance(colors.textarea)).toBeLessThan(0.5);
			expect(luminance(colors.close)).toBeLessThan(0.5);
			await page.keyboard.press('Escape');
			await expect(popover(page)).toHaveCount(0);

			// The selection toolbar.
			await select(article, 'read throughput');
			await expect(toolbar(page)).toBeVisible();
			const bar = await toolbar(page).evaluate((el) => ({ text: getComputedStyle(el).color, background: getComputedStyle(el).backgroundColor }));
			expect(bar.background).toBe(articleColors.background);
			expect(contrast(bar.text, bar.background)).toBeGreaterThanOrEqual(4.5);

			// The error notice: the save fails.
			await page.route('**/*highlightCreate*', (route) => route.fulfill({
				status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Server said no.' }),
			}));
			await toolbar(page).getByRole('button', { name: 'Highlight', exact: true }).click();
			const notice = page.getByRole('alert').filter({ hasText: 'Server said no.' });
			await expect(notice).toBeVisible();
			const alert = await notice.evaluate((el) => ({ text: getComputedStyle(el).color, background: getComputedStyle(el).backgroundColor }));
			expect(alert.background).toBe(articleColors.background);
			expect(contrast(alert.text, alert.background)).toBeGreaterThanOrEqual(4.5);
		} finally {
			await setTheme(page, 'Origine');
		}
	});
}

for (const viewport of viewports) {
	for (const view of ['normal', 'reader']) {
		test(`highlight cards line up with the Annotations panel in the ${view} view at ${viewport.name}`, async ({ browser, request }) => {
			const id = await reset(request, articles.html);
			await createViaApi(request, id, { source: 'freshrss', selector: { quote: { exact: 'avoiding infinite scroll' } } });
			const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
			try {
				const page = await context.newPage();
				await signIn(page, throwawayUser());
				await page.goto(view === 'reader' ? '/i/?a=reader&state=3' : '/i/?a=normal&state=3');
				const article = view === 'normal'
					? await openArticle(page, articles.html.title)
					: page.locator('.flux', { hasText: articles.html.title }).first();
				const panel = article.locator('.articlenotes-panel');
				await expect(panel.locator('.articlenotes-hl-item')).toHaveCount(1);
				const panelBox = (await panel.getByRole('heading', { name: 'Annotations' }).boundingBox())!;
				const cardBox = (await panel.locator('.articlenotes-hl-item').boundingBox())!;
				expect(Math.abs(cardBox.x - panelBox.x)).toBeLessThanOrEqual(1);
			} finally {
				await context.close();
			}
		});
	}
}

test('the Annotations panel lists highlights in reading order, like the Notes page', async ({ page, request }) => {
	const id = await reset(request, articles.note);
	const text = 'The component model lets modules written in different languages call each other through typed interfaces.';
	const highlight = (exact: string): Record<string, unknown> => {
		const start = text.indexOf(exact);
		return { source: 'freshrss', selector: { quote: { exact }, position: { start, end: start + exact.length } } };
	};
	// Two in text order, then two in reverse text order, plus one whose passage is gone (listed by its position).
	await createViaApi(request, id, highlight('component model'));
	await createViaApi(request, id, highlight('modules'));
	await createViaApi(request, id, highlight('typed interfaces'));
	await createViaApi(request, id, highlight('different languages'));
	await createViaApi(request, id, {
		source: 'freshrss', selector: { quote: { exact: 'a sentence the publisher removed' }, position: { start: 60, end: 92 } },
	});
	const expected = ['component model', 'modules', 'different languages', 'a sentence the publisher removed', 'typed interfaces'];
	const quotes = (scope: Locator): Locator => scope.locator('.articlenotes-hl-item .articlenotes-hl-quote');

	try {
		let article = await open(page, articles.note);
		await expect(marks(article)).toHaveCount(4);
		await expect(quotes(article)).toHaveText(expected);
		await page.reload();
		article = await openArticle(page, articles.note.title);
		await expect(quotes(article)).toHaveText(expected);

		await page.goto('/i/?a=reader&state=3');
		article = page.locator('.flux', { hasText: articles.note.title }).first();
		await expect(marks(article)).toHaveCount(4);
		await expect(quotes(article)).toHaveText(expected);

		await page.goto('/i/?c=ArticleNotes&a=notes');
		const group = page.locator('.articlenotes-notes-group').filter({ has: page.getByRole('heading', { level: 2, name: articles.note.title }) });
		await expect(quotes(group)).toHaveText(expected);
	} finally {
		// The Notes page spec highlights this article too.
		await reset(request, articles.note);
	}
});

/** Every visible button and link in `container` is at least 44×44px. */
async function expectTapTargets(container: Locator): Promise<void> {
	const controls = container.locator('button:visible, a:visible');
	expect(await controls.count()).toBeGreaterThan(0);
	for (const control of await controls.all()) {
		const box = (await control.boundingBox())!;
		const name = await control.evaluate((el) => el.className + ' ' + (el.textContent ?? '').trim());
		expect(box.width, name).toBeGreaterThanOrEqual(44);
		expect(box.height, name).toBeGreaterThanOrEqual(44);
	}
}

test('on touch devices the toolbar, the bottom sheet and the Annotations panel have 44px tap targets', async ({ browser, request }) => {
	const id = await reset(request, articles.toolbar);
	await createViaApi(request, id, { source: 'freshrss', selector: { quote: { exact: 'partial failures' } }, note: 'tap targets' });
	const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
	const page = await context.newPage();
	await signIn(page, throwawayUser());
	const article = await open(page, articles.toolbar);
	await expect(marks(article).first()).toBeVisible();

	const panel = article.locator('.articlenotes-panel');
	await expect(panel.locator('a.articlenotes-notes-link')).toBeVisible();
	await expectTapTargets(panel);
	// The colour dot of each listed highlight is decoration, not a control: it keeps its 1rem size.
	const dot = (await panel.locator('.articlenotes-swatch-static').first().boundingBox())!;
	expect(dot.width).toBe(16);
	expect(dot.height).toBe(16);

	await select(article, 'organizational overhead');
	await expect(toolbar(page)).toBeVisible();
	await expectTapTargets(toolbar(page));
	// The bigger controls wrap inside the viewport rather than overflowing it.
	const bar = (await toolbar(page).boundingBox())!;
	expect(bar.x).toBeGreaterThanOrEqual(0);
	expect(bar.x + bar.width).toBeLessThanOrEqual(390);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
	const rows = await toolbar(page).locator('button').evaluateAll((buttons) => new Set(buttons.map((b) => b.getBoundingClientRect().top)).size);
	expect(rows).toBeGreaterThan(1);
	await page.evaluate(() => window.getSelection()!.removeAllRanges());
	await expect(toolbar(page)).toHaveCount(0);

	await marks(article).first().tap();
	await expect(popover(page)).toBeVisible();
	await expectTapTargets(popover(page));
	await context.close();
	await reset(request, articles.toolbar);	// the note editor spec expects this article without highlights
});

/** Whether the centre of `locator` receives taps: it is on screen and nothing covers it. */
async function hittable(locator: Locator): Promise<boolean> {
	return locator.evaluate((el) => {
		const rect = el.getBoundingClientRect();
		return document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === el;
	});
}

test('on a phone the toolbar of a selection near the bottom stays above FreshRSS\'s bottom navigation bar', async ({ browser, request }) => {
	await reset(request, articles.toolbar);
	const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
	const page = await context.newPage();
	await signIn(page, throwawayUser());
	const article = await open(page, articles.toolbar);
	const bar = page.locator('#nav_entries');
	await expect(bar).toBeVisible();
	await page.evaluate(() => {
		document.body.style.paddingTop = '1500px';
		document.body.style.paddingBottom = '1500px';
	});
	// The selection about 100px above the bottom of the screen.
	await select(article, 'organizational overhead');
	await page.evaluate(() => {
		const rect = window.getSelection()!.getRangeAt(0).getBoundingClientRect();
		window.getSelection()!.removeAllRanges();
		window.scrollBy(0, rect.bottom - (window.innerHeight - 100));
	});
	await expect(toolbar(page)).toHaveCount(0);
	await select(article, 'organizational overhead');
	await expect(toolbar(page)).toBeVisible();

	const box = (await toolbar(page).boundingBox())!;
	const barTop = (await bar.boundingBox())!.y;
	expect(box.y).toBeGreaterThanOrEqual(0);
	expect(box.y + box.height).toBeLessThanOrEqual(barTop);
	for (const name of ['Highlight', 'Add note', 'Yellow', 'Purple']) {
		expect(await hittable(toolbar(page).getByRole('button', { name, exact: true })), name).toBe(true);
	}

	// One row for the two text buttons, one for the colours: no row holds a single button beside empty space.
	const rows = await toolbar(page).locator('button').evaluateAll((buttons) => {
		const tops = new Map<number, number>();
		buttons.forEach((b) => {
			const top = Math.round(b.getBoundingClientRect().top);
			tops.set(top, (tops.get(top) ?? 0) + 1);
		});
		return Array.from(tops.values());
	});
	expect(rows.length).toBe(2);
	expect(Math.min(...rows)).toBeGreaterThan(1);
	const highlight = (await toolbar(page).getByRole('button', { name: 'Highlight', exact: true }).boundingBox())!;
	const addNote = (await toolbar(page).getByRole('button', { name: 'Add note', exact: true }).boundingBox())!;
	expect(addNote.y).toBe(highlight.y);
	expect(box.height).toBeLessThanOrEqual(2 * 44 + 30);

	await toolbar(page).getByRole('button', { name: 'Add note', exact: true }).tap();
	await expect(popover(page)).toBeVisible();
	await context.close();
	await reset(request, articles.toolbar);
});

test('on desktop the toolbar and bottom sheet controls keep their size', async ({ page, request }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	const id = await reset(request, articles.toolbar);
	await createViaApi(request, id, { source: 'freshrss', selector: { quote: { exact: 'partial failures' } } });
	const article = await open(page, articles.toolbar);
	await select(article, 'organizational overhead');
	await expect(toolbar(page)).toBeVisible();
	expect((await toolbar(page).getByRole('button', { name: 'Highlight', exact: true }).boundingBox())!.height).toBe(40);
	expect((await toolbar(page).getByRole('button', { name: 'Green' }).boundingBox())!.height).toBe(40);
	await page.evaluate(() => window.getSelection()!.removeAllRanges());
	await marks(article).first().click();
	await expect(popover(page)).toBeVisible();
	expect((await popover(page).getByRole('button', { name: 'Close' }).boundingBox())!.height).toBe(40);
	await reset(request, articles.toolbar);
});

for (const delayed of ['main.js', 'highlights.js']) {
	test(`existing highlights are drawn when ${delayed} loads late`, async ({ page, request }) => {
		await reset(request, articles.create);
		let article = await open(page, articles.create);
		await select(article, 'threefold read throughput');
		await toolbar(page).getByRole('button', { name: 'Highlight', exact: true }).click();
		await expect(marks(article)).toHaveText('threefold read throughput');

		await page.route(new RegExp(`/${delayed.replace('.', '\\.')}(\\?|$)`), async (route) => {
			await new Promise((resolve) => setTimeout(resolve, 1500));
			await route.continue();
		});
		await page.reload();
		article = await openArticle(page, articles.create.title);
		await expect(marks(article)).toHaveText('threefold read throughput');
	});
}

test('the popover keeps an unsaved note on Escape, Close, an outside click and another popover, and drops it on save', async ({ page, request }) => {
	const id = await reset(request, articles.note);
	const article = await open(page, articles.note);
	await select(article, 'typed interfaces');
	await toolbar(page).getByRole('button', { name: 'Add note' }).click();
	const dialog = popover(page);
	const field = dialog.getByLabel('Note on this highlight');
	await expect(field).toBeFocused();
	await expect(dialog.locator('.articlenotes-draft')).toHaveCount(0);
	const dialogs: string[] = [];
	page.on('dialog', (d) => {
		dialogs.push(d.type());
		void d.dismiss();
	});

	const reopen = async (): Promise<void> => {
		await marks(article).first().click();
		await expect(field).toHaveValue(/draft/);
		await expect(dialog.locator('.articlenotes-draft')).toHaveText('Unsaved draft restored.');
	};
	await field.fill('draft escape');
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	await reopen();
	await field.fill('draft close');
	await dialog.getByRole('button', { name: 'Close' }).click();
	await expect(dialog).toHaveCount(0);
	await reopen();
	await field.fill('draft outside');
	await article.locator('.text').click({ position: { x: 2, y: 2 } });
	await expect(dialog).toHaveCount(0);
	await reopen();
	expect(dialogs).toEqual([]);

	await dialog.getByRole('button', { name: 'Save' }).click();
	await expect(dialog).toHaveCount(0);
	expect((await apiHighlights(request, id))[0].note).toBe('draft outside');
	await marks(article).first().click();
	await expect(field).toHaveValue('draft outside');
	await expect(dialog.locator('.articlenotes-draft')).toHaveCount(0);
	await page.keyboard.press('Escape');
	const clean = await page.evaluate(() => {
		const event = new Event('beforeunload', { cancelable: true });
		window.dispatchEvent(event);
		return event.defaultPrevented;
	});
	expect(clean).toBe(false);
});
