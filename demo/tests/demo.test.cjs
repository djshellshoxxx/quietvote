const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const repository = path.resolve(__dirname, '../..');
const site = path.resolve(__dirname, '../site');
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};
let browser;
let server;
let origin;
let context;
let page;
let errors;
let unexpectedRequests;

before(async () => {
  browser = await chromium.launch({
    headless: true,
    ...(process.env.QV_DEMO_CHROMIUM
      ? { executablePath: process.env.QV_DEMO_CHROMIUM }
      : {}),
  });
  // Match main/root Pages publishing: the repository entry redirects to the
  // nested demo. Do not silently serve the demo directly at the project root.
  server = http.createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
      if (pathname === '/quietvote' || pathname === '/quietvote/demo/site') {
        response.writeHead(301, { Location: `${pathname}/` });
        response.end();
        return;
      }
      let filename;
      if (pathname === '/quietvote/' || pathname === '/quietvote/index.html') {
        filename = path.join(repository, 'index.html');
      } else if (pathname.startsWith('/quietvote/demo/site/')) {
        const relative = pathname.slice('/quietvote/demo/site/'.length) || 'index.html';
        filename = path.resolve(site, relative);
        if (!filename.startsWith(`${site}${path.sep}`)) throw new Error('Outside site');
      } else {
        throw new Error('Outside site');
      }
      const bytes = await fs.readFile(filename);
      response.writeHead(200, {
        'Content-Type': contentTypes[path.extname(filename)] || 'application/octet-stream',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      response.end(bytes);
    } catch {
      response.writeHead(404, { 'Content-Type': 'text/plain' });
      response.end('Not found');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await browser?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
});

beforeEach(async () => {
  errors = [];
  unexpectedRequests = [];
  context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.route('**/*', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const allowed = url.origin === origin
      && url.pathname.startsWith('/quietvote/')
      && request.method() === 'GET'
      && !['fetch', 'xhr', 'eventsource', 'websocket', 'ping'].includes(request.resourceType());
    if (!allowed) {
      unexpectedRequests.push(`${request.method()} ${request.resourceType()} ${request.url()}`);
      return route.abort();
    }
    return route.continue();
  });
  page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`HTTP ${response.status()}: ${response.url()}`);
  });
  page.setDefaultTimeout(5000);
  await page.goto(`${origin}/quietvote/`);
  await page.locator('#decision-list .decision-card').first().waitFor();
});

afterEach(async () => {
  await context?.close();
  assert.deepEqual(unexpectedRequests, [], 'The demo must make no API or external requests');
  assert.deepEqual(errors, [], 'The served demo must have no browser or asset errors');
});

const card = (id) => page.locator(`[data-decision-id="${id}"]`);
const dialog = () => page.locator('#demo-dialog');

async function countsWithin(scope) {
  const values = (await scope.locator('.result-count').allTextContents()).map((value) => Number(value.trim()));
  assert.ok(values.length > 0 && values.every(Number.isFinite), 'Result counts are accessible numeric text');
  return values;
}

async function chooseAndRecord(choice = 'Repair tools') {
  await card('workshop').getByRole('button', { name: 'Try this vote', exact: true }).click();
  await dialog().getByRole('radio', { name: choice, exact: true }).check();
  await dialog().getByRole('button', { name: 'Review my choice', exact: true }).click();
  await dialog().getByRole('button', { name: 'Record demo vote', exact: true }).click();
}

async function openCreate() {
  await page.locator('[data-action="create"]').first().click();
  await dialog().getByLabel('Question', { exact: true }).fill('Which workshop should we hold?');
  await dialog().getByLabel('Option 1', { exact: true }).fill('Tool maintenance');
  await dialog().getByLabel('Option 2', { exact: true }).fill('Woodworking basics');
}

test('Pages root redirects to the nested demo with three fictional decisions and clear boundaries', async () => {
  assert.equal(page.url(), `${origin}/quietvote/demo/site/`);
  assert.match(await page.title(), /QuietVote/);
  assert.equal(await page.locator('#decision-list .decision-card').count(), 3);
  assert.equal((await page.locator('#open-count').textContent()).trim(), '2');
  assert.equal((await page.locator('#closed-count').textContent()).trim(), '1');
  const body = await page.locator('body').innerText();
  assert.match(body, /not for real votes/i);
  assert.match(body, /fictional/i);
  assert.match(body, /cryptographic/i);
  assert.equal(await page.locator('link[rel="stylesheet"]').count(), 1);
});

test('review does not count a ballot; recording and editing add exactly one local vote', async () => {
  await card('workshop').getByRole('button', { name: 'Try this vote', exact: true }).click();
  assert.equal(await dialog().getByRole('button', { name: 'Review my choice', exact: true }).isDisabled(), true);
  await dialog().getByRole('radio', { name: 'Repair tools', exact: true }).check();
  await dialog().getByRole('button', { name: 'Review my choice', exact: true }).click();
  assert.match(await dialog().innerText(), /Repair tools/);
  await page.locator('#dialog-close').click();
  await card('workshop').getByRole('button', { name: 'View sample results', exact: true }).click();
  assert.deepEqual(await countsWithin(dialog()), [8, 5, 4]);
  await page.locator('#dialog-close').click();

  await chooseAndRecord();
  assert.equal(await dialog().getByRole('heading', { name: 'Demo vote recorded', exact: true }).count(), 1);
  assert.deepEqual(await countsWithin(dialog()), [9, 5, 4]);
  await dialog().getByRole('button', { name: 'Change demo vote', exact: true }).click();
  await dialog().getByRole('radio', { name: 'Accessible workbench', exact: true }).check();
  await dialog().getByRole('button', { name: 'Review my choice', exact: true }).click();
  await dialog().getByRole('button', { name: 'Record demo vote', exact: true }).click();
  assert.deepEqual(await countsWithin(dialog()), [8, 6, 4]);
  await page.locator('#dialog-close').click();
  await page.locator('[data-view="results"]').click();
  assert.deepEqual(await countsWithin(page.locator('[data-result-id="workshop"]')), [8, 6, 4]);
});

test('completed decisions show sample results and do not accept a demo vote', async () => {
  assert.equal(await card('gathering').getByRole('button', { name: 'Try this vote', exact: true }).count(), 0);
  assert.equal(await card('gathering').getByRole('button', { name: 'Change demo vote', exact: true }).count(), 0);
  await card('gathering').getByRole('button', { name: 'View sample results', exact: true }).click();
  assert.deepEqual(await countsWithin(dialog()), [10, 8, 6]);
  assert.equal(await dialog().getByRole('button', { name: 'Record demo vote', exact: true }).count(), 0);
});

test('search and status filters work together and handle no matching decisions', async () => {
  await page.locator('[data-filter="open"]').click();
  assert.equal(await page.locator('#decision-list .decision-card').count(), 2);
  await page.locator('[data-filter="closed"]').click();
  assert.equal(await page.locator('#decision-list .decision-card').count(), 1);
  await page.locator('[data-filter="all"]').click();
  await page.locator('#decision-search').fill('repair-first');
  assert.equal(await page.locator('#decision-list .decision-card').count(), 1);
  assert.equal(await card('policy').count(), 1);
  await page.locator('#decision-search').fill('no-such-fictional-decision');
  assert.equal(await page.locator('#decision-list .decision-card').count(), 0);
  assert.equal(await page.locator('#decision-list .empty-state').count(), 1);
  await page.locator('#decision-search').fill('');
  assert.equal(await page.locator('#decision-list .decision-card').count(), 3);
});

test('creating a decision validates options and renders entered markup only as text', async () => {
  const question = 'Workshop <img src=x onerror="window.__demoInjected=true">';
  await openCreate();
  await dialog().getByLabel('Question', { exact: true }).fill(question);
  await dialog().getByLabel('Option 2', { exact: true }).fill('Tool maintenance');
  await dialog().getByRole('button', { name: 'Create demo decision', exact: true }).click();
  assert.equal(await dialog().isVisible(), true);
  assert.equal(await page.locator('#decision-list .decision-card').count(), 3);
  assert.equal(await dialog().locator('.error').isVisible(), true);
  await dialog().getByLabel('Option 2', { exact: true }).fill('Woodworking basics');
  await dialog().getByRole('button', { name: 'Create demo decision', exact: true }).click();
  const created = page.locator('#decision-list .decision-card').filter({ hasText: question });
  assert.equal(await created.count(), 1);
  assert.equal(await created.locator('img').count(), 0);
  assert.equal(await page.evaluate(() => window.__demoInjected), undefined);
  assert.equal((await page.locator('#open-count').textContent()).trim(), '3');
});

test('reload and reset restore sample data without retaining the local demo vote', async () => {
  await chooseAndRecord();
  assert.deepEqual(await countsWithin(dialog()), [9, 5, 4]);
  await page.reload();
  await card('workshop').getByRole('button', { name: 'View sample results', exact: true }).click();
  assert.deepEqual(await countsWithin(dialog()), [8, 5, 4]);
  await page.locator('#dialog-close').click();
  await openCreate();
  await dialog().getByRole('button', { name: 'Create demo decision', exact: true }).click();
  assert.equal(await page.locator('#decision-list .decision-card').count(), 4);
  await page.locator('[data-action="reset"]').first().click();
  assert.equal(await page.locator('#decision-list .decision-card').count(), 3);
  assert.equal((await page.locator('#open-count').textContent()).trim(), '2');
  assert.deepEqual(await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length })), { local: 0, session: 0 });
});

test('the modal has an accessible name and Escape restores focus to its trigger', async () => {
  const trigger = page.locator('[data-action="about"]').first();
  await trigger.click();
  assert.equal(await dialog().isVisible(), true);
  assert.ok((await page.locator('#dialog-title').innerText()).trim().length > 0);
  await page.keyboard.press('Escape');
  assert.equal(await dialog().isVisible(), false);
  assert.equal(await trigger.evaluate((element) => element === document.activeElement), true);
  await page.keyboard.press('Enter');
  assert.equal(await dialog().isVisible(), true);
  await page.locator('#dialog-close').click();
  assert.equal(await trigger.evaluate((element) => element === document.activeElement), true);
});

test('narrow mobile views fit the viewport, including a ballot and sample results', async () => {
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Page overflows at ${width}px`);
    await card('workshop').getByRole('button', { name: 'Try this vote', exact: true }).click();
    const bounds = await dialog().boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1, `Ballot overflows at ${width}px`);
    await page.keyboard.press('Escape');
    await page.locator('[data-view="results"]').click();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Results overflow at ${width}px`);
    await page.locator('.main-nav [data-view="overview"]').click();
  }
});

test('the branded footer fits at 320px with enlarged text', async () => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; });

  const hub = page.locator('.page-footer').getByRole('link', { name: 'Circuit Drift Labs' });
  assert.ok(await hub.isVisible());
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'Page overflows at 320px with enlarged text');
});


test('About QuietVote is linked, accessible, and accurately separates concept from cryptographic roadmap', async () => {
  const link = page.locator('.main-nav a[href="./about.html"]');
  assert.equal(await link.isVisible(), true);
  await link.click();
  await page.waitForURL('**/demo/site/about.html');
  assert.equal(await page.title(), 'About QuietVote — Your voice. Your privacy. Your proof.');
  assert.equal(await page.locator('h1').count(), 1);
  assert.ok(await page.getByRole('heading', { name: 'One choice. A chain of evidence.' }).isVisible());
  assert.ok(await page.getByRole('heading', { name: 'What you can explore now—and what comes next.' }).isVisible());
  assert.ok(await page.getByText('The current demo actually does:', { exact: false }).isVisible());
  assert.ok(await page.getByText('No. It is a static, fictional browser walkthrough.', { exact: false }).isVisible());
  const links = await page.locator('a[href]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href')));
  assert.ok(links.includes('./'));
  assert.ok(links.includes('https://djshellshoxxx.github.io/circuitdriftlabs/'));
  assert.equal(await page.locator('script').count(), 0);
  assert.equal(await page.locator('[style]').count(), 0);
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `About page overflows at ${width}px`);
  }
  await page.setViewportSize({ width: 320, height: 844 });
  await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'About page overflows at 320px with enlarged text');
});
