const { mkdir, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const repository = path.resolve(__dirname, '../..');
const output = path.join(repository, 'docs/assets');
const origin = 'http://localhost';
const demoPath = '/quietvote/demo/site/';
const paths = new Map([
  ['/quietvote/', 'index.html'],
  [demoPath, 'demo/site/index.html'],
  [`${demoPath}assets/app.js`, 'demo/site/assets/app.js'],
  [`${demoPath}assets/styles.css`, 'demo/site/assets/styles.css'],
  [`${demoPath}assets/favicon.svg`, 'demo/site/assets/favicon.svg'],
  [`${demoPath}assets/cdl-brand.css`, 'demo/site/assets/cdl-brand.css'],
  [`${demoPath}assets/cdl-mark.svg`, 'demo/site/assets/cdl-mark.svg'],
]);

async function capture() {
  const browser = await chromium.launch({ executablePath: process.env.QV_DEMO_CHROMIUM });
  try {
    await mkdir(output, { recursive: true });
    const page = await browser.newPage({
      viewport: { width: 1440, height: 1030 },
      deviceScaleFactor: 1.5,
      reducedMotion: 'reduce',
    });
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      const asset = paths.get(url.pathname);
      if (url.origin === origin && asset && route.request().method() === 'GET') {
        return route.fulfill({ path: path.join(repository, asset) });
      }
      return route.abort();
    });

    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.goto(`${origin}/quietvote/`);
    await page.locator('#decision-list .decision-card').first().waitFor();
    const overview = await page.screenshot({ animations: 'disabled' });

    await page.getByRole('button', { name: 'Try a sample vote' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: 'Repair tools', exact: true }).check();
    await dialog.getByRole('button', { name: 'Review my choice' }).click();
    await dialog.getByRole('button', { name: 'Record demo vote' }).waitFor();
    const vote = await page.screenshot({ animations: 'disabled' });

    if (errors.length) throw new Error(errors.join('\n'));
    await Promise.all([
      writeFile(path.join(output, 'quietvote-demo-overview.png'), overview),
      writeFile(path.join(output, 'quietvote-demo-ballot.png'), vote),
    ]);
  } finally {
    await browser.close();
  }
}

capture().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
