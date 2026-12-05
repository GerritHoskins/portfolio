import { test, expect } from '@playwright/test';

// Offline contract double for the widget's snapshot API (profile-ai/widget/src/avatar-element.ts):
// a `snapshot` getter, `snapshotchange` and `focusinput` events, toggleRecording() and interrupt().
// It has no named parts and fires no `statechange`, so a page that still read the shadow DOM
// would report the widget incompatible or miss every update. orbit.spec.mjs covers the older
// parts contract; real media/provider acceptance remains a separate, explicit check.
const widget = `customElements.define('pixeltronic-avatar', class extends HTMLElement {
  state = 'off'; canAsk = false; messages = []; asks = []; recordings = 0; interrupts = 0; info = ''; error = '';
  connectedCallback() {
    this.attachShadow({mode:'open'}).innerHTML = '<div role="dialog" hidden><button id="cancel">Cancel</button><label>Pass key<input></label><button id="consent">Start with test consent</button></div>';
    this.shadowRoot.querySelector('#cancel').onclick = () => this.stop();
    this.shadowRoot.querySelector('#consent').onclick = () => { this.setState('connecting'); this.setState('ready'); };
  }
  get snapshot() {
    const live = ['ready','speaking','recording','textOnly','ending'].includes(this.state);
    return { state: this.state, canAsk: this.canAsk, canRecord: live, dialogOpen: this.state === 'start',
      messages: this.messages.map(m => ({...m})), info: this.info, error: this.error };
  }
  changed() { this.dispatchEvent(new CustomEvent('snapshotchange', { detail: this.snapshot })); }
  setState(s) {
    this.state = s; this.canAsk = ['ready','speaking','recording','transcribing','textOnly','ending'].includes(s);
    this.shadowRoot.querySelector('[role=dialog]').hidden = s !== 'start';
    this.changed();
  }
  start() { this.setState('start'); }
  stop() { this.messages = []; this.info = this.error = ''; this.setState('off'); }
  ask(t) { if(!this.canAsk) return false; this.asks.push(t); this.error = ''; this.messages.push({role:'user', text:t}); this.setState('speaking'); return true; }
  toggleRecording() { this.recordings++; this.setState(this.state === 'recording' ? 'transcribing' : 'recording'); }
  interrupt() { this.interrupts++; this.setState('ready'); }
  heard(text) { this.messages.push({role:'user', text, voice:true}); this.setState('speaking'); }
  reply(text, done=false) {
    if(this.messages.at(-1)?.role === 'avatar') this.messages.at(-1).text=text;
    else this.messages.push({role:'avatar',text});
    this.changed(); if(done) this.setState('ready');
  }
  fail(message) { this.error = message; this.setState('ready'); }
  focusInput() { this.dispatchEvent(new CustomEvent('focusinput')); }
});`;

test.beforeEach(async ({ context, page, baseURL }) => {
  await context.route('**/*', route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
  await context.route('**/__preview/avatar.js', route => route.fulfill({ contentType: 'text/javascript', body: widget }));
  const errors = []; page.on('pageerror', e => errors.push(e.message)); page.__errors = errors;
});
test.afterEach(async ({ page }) => expect(page.__errors).toEqual([]));

const avatar = page => page.locator('pixeltronic-avatar');
async function activate(page) {
  await page.getByRole('button', { name: 'Start avatar', exact: true }).click();
  await page.getByRole('button', { name: 'Start with test consent' }).click();
}

test('snapshot API: consent is modal, replies are mirrored once and a restart keeps history', async ({ page }) => {
  await page.goto('/');
  const control = page.locator('#guide-info');
  await control.click();
  await expect(avatar(page).getByRole('dialog')).toBeVisible();
  await expect(page.locator('#notice')).toBeHidden();
  expect(await page.evaluate(() => ['.orbit-bar', '.conversation', '#guide-info'].map(s => document.querySelector(s).inert))).toEqual([true, true, true]);
  await expect(control).toHaveAttribute('data-access', 'locked');
  await page.getByRole('button', { name: 'Start with test consent' }).click();
  await expect(control).toHaveAttribute('data-access', 'unlocked');
  expect(await page.evaluate(() => ['.orbit-bar', '.conversation', '#guide-info'].map(s => document.querySelector(s).inert))).toEqual([false, false, false]);
  await expect(page.locator('#avatar-status')).toHaveText('Live AI guide');

  await page.getByRole('textbox').fill('A live question'); await page.getByRole('textbox').press('Enter');
  expect(await avatar(page).evaluate(el => el.asks)).toEqual(['A live question']);
  await avatar(page).evaluate(el => el.reply('Partial response'));
  await expect(page.locator('#transcript')).toContainText('Partial response');
  await expect(page.locator('.reply').last()).toHaveAttribute('aria-busy', 'true');
  await avatar(page).evaluate(el => el.reply('Complete response with [unsafe](javascript:alert) and <script>bad</script>', true));
  await expect(page.locator('.reply').last()).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('#transcript .user-message')).toHaveCount(1);
  await expect(page.locator('#transcript .reply-note').last()).toHaveText('Live AI guide');
  await expect(page.locator('#transcript a[href^="javascript"]')).toHaveCount(0);
  await expect(page.locator('#transcript script')).toHaveCount(0);

  // A transcribed recording is marked as what the guide heard.
  await avatar(page).evaluate(el => el.heard('How do you test?'));
  await expect(page.locator('#transcript .user-message').last()).toHaveText('You said: How do you test?');
  await avatar(page).evaluate(el => el.reply('With care.', true));

  await page.getByRole('button', { name: 'Live AI guide', exact: true }).click();
  await page.getByRole('button', { name: 'End live session', exact: true }).click();
  await expect(control).toHaveAttribute('data-access', 'locked');
  await expect(page.locator('#transcript')).toContainText('Complete response');
  await activate(page);
  await avatar(page).evaluate(el => el.reply('Second session reply', true));
  await expect(page.locator('#transcript')).toContainText('With care.');
  await expect(page.locator('#transcript')).toContainText('Second session reply');
});

test('snapshot API: voice, stop and failures use the widget’s methods and events', async ({ page }) => {
  await page.goto('/'); await activate(page);
  await page.getByRole('textbox').fill('Draft survives voice');
  await page.getByRole('button', { name: 'Use voice', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Send voice recording' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#avatar-status')).toHaveText('Listening');
  await page.getByRole('button', { name: 'Send voice recording' }).click();
  expect(await avatar(page).evaluate(el => ({ recordings: el.recordings, state: el.state }))).toEqual({ recordings: 2, state: 'transcribing' });
  await expect(page.locator('#avatar-status')).toHaveText('Transcribing…');

  // Stop interrupts a spoken reply and keeps the session.
  await avatar(page).evaluate(el => el.heard('How do you test?'));
  await avatar(page).evaluate(el => el.reply('A long answer'));
  await page.getByRole('button', { name: 'Stop reply', exact: true }).click();
  expect(await avatar(page).evaluate(el => ({ interrupts: el.interrupts, state: el.state }))).toEqual({ interrupts: 1, state: 'ready' });
  await expect(page.getByRole('textbox')).toHaveValue('Draft survives voice');

  // The widget asks for focus on its input after a failure; the page gives it to its own.
  await page.locator('#guide-info').focus();
  await avatar(page).evaluate(el => el.focusInput());
  await expect(page.getByRole('textbox')).toBeFocused();

  await avatar(page).evaluate(el => el.fail('Voice unavailable. Please type.'));
  await expect(page.locator('#notice')).toContainText('Voice unavailable');
  await expect(page.locator('#recovery')).toBeHidden();
  await page.getByRole('textbox').fill('What have you built?'); await page.getByRole('textbox').press('Enter');
  await page.getByRole('textbox').fill('Next draft');
  await avatar(page).evaluate(el => el.fail('Reply failed. Try again.'));
  await page.getByRole('button', { name: 'Show prewritten answer' }).click();
  await expect(page.locator('#transcript')).toContainText('Poll Pay');
  await expect(page.getByRole('textbox')).toHaveValue('Next draft');
});
