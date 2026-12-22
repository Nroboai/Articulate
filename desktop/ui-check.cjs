const { spawn } = require('node:child_process');
const { existsSync } = require('node:fs');
const { mkdir } = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium, expect } = require('@playwright/test');

const port = process.env.CHECK_PORT || '4392';
const origin = `http://127.0.0.1:${port}`;
const browserPath = 'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe';
const samplePath = path.join(__dirname, 'public', 'sample.wav');
const screenshots = path.resolve(__dirname, '..', 'qa');
const reviewHeading = 'Review your take';
const analysisTimeout = 60_000;

async function checkLayout(page, name) {
  await expect.poll(() => page.evaluate(() => {
    return document.documentElement.scrollWidth - document.documentElement.clientWidth;
  }), { message: `${name} has horizontal overflow` }).toBeLessThanOrEqual(0);
  await page.screenshot({ path: path.join(screenshots, `${name}.png`), fullPage: true });
}

async function openSample(page) {
  await page.getByRole('button', { name: 'Try sample', exact: true }).click();
  await expect(page.getByRole('heading', { name: reviewHeading })).toBeVisible({ timeout: analysisTimeout });
  await expect(page.getByText(/fellow Americans/i).first()).toBeVisible({ timeout: analysisTimeout });
}

async function run() {
  if (!existsSync(path.join(__dirname, 'dist', 'index.html'))) {
    throw new Error('Build the app with npm run build before running the UI check.');
  }
  await mkdir(screenshots, { recursive: true });
  const server = spawn(process.execPath, ['server.cjs'], {
    cwd: __dirname,
    env: { ...process.env, PORT: port },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const stopped = new Promise(resolve => server.once('close', resolve));
  const listening = new Promise((resolve, reject) => {
    server.once('error', reject);
    server.once('exit', code => reject(new Error(`Articulate server exited with code ${code}`)));
    let output = '';
    server.stdout.on('data', chunk => {
      output += chunk;
      if (output.includes(`Articulate is ready at ${origin}`)) resolve();
    });
  });

  let browser;
  let startupTimer;
  try {
    await Promise.race([listening, new Promise((_, reject) => {
      startupTimer = setTimeout(() => reject(new Error('Articulate server did not start in 10 seconds')), 10_000);
    })]);
    browser = await chromium.launch({
      executablePath: browserPath,
      headless: true,
      args: [
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        `--use-file-for-fake-audio-capture=${samplePath}`,
      ],
    });
    const localOnly = page => page.route(/^https?:/,route=>new URL(route.request().url()).origin===origin?route.continue():route.abort())
    const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await localOnly(desktop)
    desktop.setDefaultTimeout(10_000);
    const external=[]
    desktop.on('response',r=>{if(/^https?:/.test(r.url())&&!r.url().startsWith(origin+'/'))external.push(new URL(r.url()).hostname)})
    desktop.on('pageerror',err=>console.error(err.message))
    desktop.on('console',msg=>{if(msg.type()==='error')console.error(msg.text().slice(0,280))})
    await desktop.goto(origin);
    if(process.argv.includes('--video')){
      const click=name=>desktop.getByRole('button',{name,exact:true}).click()
      await click('Write your own')
      await desktop.getByLabel('Your prompt').fill('How do robots see?')
      await click('Use prompt')
      await click('Video')
      await click('Start recording')
      await expect(desktop.getByRole('status')).toHaveText('Recording')
      await delay(3000)
      await click('Finish recording')
      await expect(desktop.getByRole('heading',{name:reviewHeading})).toBeVisible({timeout:30000})
      await click('Watch muted')
      const video=desktop.locator('video')
      await expect.poll(()=>video.evaluate(v=>v.readyState)).toBeGreaterThan(1)
      expect(await video.evaluate(v=>v.muted)).toBeTruthy()
      await click('Check framing')
      const result=desktop.locator('.review-framing [role=status]')
      await expect(result).not.toHaveText(/Checking the paused frame/,{timeout:15000})
      console.log('Vision result',await result.textContent())
      await checkLayout(desktop,'video')
      await expect(result).toHaveText(/could not locate both shoulders/i)
      await click('Listen only')
      await expect(video).toBeHidden()
      await click('Save take')
      await expect(desktop.getByRole('button',{name:'Delete take'})).toBeVisible()
      await click('Progress')
      await expect(desktop.getByText('Saved takes',{exact:true})).toBeVisible()
      const denied=await browser.newPage()
      await denied.addInitScript(()=>{navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('Denied','NotAllowedError')}})
      await localOnly(denied)
      await denied.goto(origin)
      await denied.getByRole('button',{name:'Start recording'}).click()
      await expect(denied.getByRole('alert')).toContainText('Allow access')
      await denied.getByRole('button',{name:'Back to setup'}).click()
      await expect(denied.getByRole('heading',{name:'Practice studio'})).toBeVisible()
      expect(external).toEqual([])
      console.log('Passed video, progress and permission recovery')
      return
    }
    await expect(desktop.getByRole('button', { name: 'Try sample', exact: true })).toBeVisible();
    await checkLayout(desktop, 'desktop-before');
    await openSample(desktop);
    await checkLayout(desktop, 'desktop-after');

    await desktop.getByLabel('Practice notes').fill('Replay the first pause.')
    await desktop.getByRole('button', { name: 'Save take', exact: true }).click();
    await expect(desktop.getByRole('button', { name: 'Delete take', exact: true })).toBeVisible();
    await desktop.reload();
    await desktop.getByRole('button', { name: 'Library', exact: true }).click();
    const savedTake = desktop.getByRole('button', { name: /sample speech.*John F\. Kennedy/i });
    const emptyLibrary = desktop.getByRole('heading', { name: 'Your saved takes will appear here.' });
    await expect(savedTake).toBeVisible();
    await savedTake.click();
    await expect(desktop.getByLabel('Practice notes')).toHaveValue('Replay the first pause.')
    await expect(desktop.getByRole('heading', { name: reviewHeading })).toBeVisible();
    await expect(desktop.getByText(/fellow Americans/i).first()).toBeVisible();
    await expect(desktop.getByRole('button', { name: 'Play recording', exact: true })).toBeEnabled();
    await desktop.getByRole('button', { name: 'Delete take', exact: true }).click();
    await desktop.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(emptyLibrary).toBeVisible();
    await desktop.reload();
    await desktop.getByRole('button', { name: 'Library', exact: true }).click();
    await expect(emptyLibrary).toBeVisible();
    await expect(savedTake).toHaveCount(0);
    await desktop.close();

    const mobile = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 1,
    });
    await localOnly(mobile)
    mobile.setDefaultTimeout(10_000);
    await mobile.goto(origin);
    await expect(mobile.getByRole('button', { name: 'Try sample', exact: true })).toBeVisible();
    await checkLayout(mobile, 'mobile-before');
    await openSample(mobile);
    await checkLayout(mobile, 'mobile-after');
    await mobile.getByRole('button', { name: 'Retry for 20 seconds', exact: true }).click();
    const finish = mobile.getByRole('button', { name: 'Finish recording', exact: true });
    await expect(mobile.getByRole('region', { name: 'Practice recording' }).getByRole('status')).toHaveText('Recording');
    await delay(4_000);
    await expect(finish).toBeEnabled();
    const analyzed = mobile.waitForResponse(response => response.url() === `${origin}/api/analyze`
      && response.request().method() === 'POST', { timeout: analysisTimeout });
    await finish.click();
    expect((await analyzed).ok(), 'Fake microphone recording analysis response').toBe(true);
    await expect(mobile.getByRole('heading', { name: reviewHeading })).toBeVisible({ timeout: analysisTimeout });
    await expect(mobile.getByText('Session review', { exact: true })).toBeVisible();
    await expect(mobile.getByRole('button', { name: 'Play recording', exact: true })).toBeEnabled();
    await checkLayout(mobile, 'mobile-recording-review');
    console.log('UI check passed for desktop, mobile, sample persistence and simulated microphone capture.');
  } finally {
    clearTimeout(startupTimer);
    try {
      await browser?.close();
    } finally {
      server.kill();
      await stopped;
    }
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
