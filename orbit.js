// @ts-check
import { TITLE, INTRO, INTRO_NEXT, LINKS, A, match } from './portfolio-content.js';
import { AvatarAdapter } from './avatar-adapter.js';

/** @typedef {import('./avatar-adapter.js').Snapshot} Snapshot */
/** @typedef {import('./avatar-adapter.js').GuideState} GuideState */
/** @typedef {import('./avatar-adapter.js').GuideElement} GuideElement */
/**
 * One assistant message in the transcript, prewritten or live.
 * @typedef {{ article: HTMLElement, text: HTMLElement, note: HTMLElement, actions: HTMLElement, copy: HTMLButtonElement,
 *   retry?: HTMLButtonElement, question: string, kind: 'welcome' | 'curated' | 'live', shown: string, complete: boolean }} Reply
 */

/**
 * The page's markup is a fixed contract: the build rejects duplicate IDs and the browser checks use
 * every control. A missing element is therefore a bug to surface at load, not a state to handle.
 * @template {Element} [T=HTMLElement]
 * @param {string} selector
 * @param {ParentNode} [scope]
 * @returns {T}
 */
function $(selector, scope = document) {
  const element = scope.querySelector(selector);
  if (!element) throw new Error(`The page is missing ${selector}.`);
  return /** @type {T} */ (element);
}

const el = {
  body: document.body,
  bar: $('.orbit-bar'), conversation: $('.conversation'), caption: $('.identity-caption'),
  log: $('#transcript'), logWrap: $('.log-wrap'), latest: $('#latest'),
  announcer: $('#announcer'), notice: $('#notice'), recovery: $('#recovery'), suggestions: $('#suggestions'),
  /** @type {HTMLFormElement} */ composer: $('#composer'),
  /** @type {HTMLTextAreaElement} */ input: $('#question'),
  /** @type {HTMLButtonElement} */ send: $('#send'),
  /** @type {HTMLButtonElement} */ stop: $('#stop'),
  /** @type {HTMLButtonElement} */ voice: $('#voice'),
  hint: $('#input-hint'), status: $('#avatar-status'),
  avatarControl: $('.avatar-control'),
  /** @type {HTMLButtonElement} */ guideInfo: $('#guide-info'),
  guideLabel: $('#guide-label'), indicator: $('#guide-indicator'),
  /** @type {SVGPathElement} */ shackle: $('#guide-lock-shackle'),
  guidePanel: $('#guide-panel'), privacyPanel: $('#privacy-panel'), privacy: $('#privacy'),
  startGuide: $('#start-guide'), endGuide: $('#end-guide'),
};
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const mobileAvatar = matchMedia('(max-width: 599px)');

/** Everything render() draws from, besides the draft in the input and the mobile media query. */
const state = {
  /** @type {Reply | null} The prewritten reply being typed out. */
  localReply: null,
  /** @type {Snapshot | null} The guide's latest snapshot; null until the guide has loaded. */
  live: null,
  /** The guide script is loading. */
  opening: false,
  /** @type {HTMLElement | null} The open utility panel (guide details or privacy). */
  panel: null,
};
// Interaction bookkeeping that render() does not read.
let following = true, lastScroll = 0, lastQuestion = '';
/** @type {ReturnType<typeof setTimeout> | undefined} */ let timer;
/** @type {ReturnType<typeof setTimeout> | undefined} */ let announcementTimer;
/** @type {HTMLElement | undefined} */ let panelOpener;
/** @type {HTMLElement | undefined} */ let guideOpener;
/** @type {string[]} */ const announcements = [];
/** @type {Map<string, Reply | { user: HTMLElement }>} */ const liveMessages = new Map();

/** @type {GuideState[]} A session is in progress, from connecting until it ends. */
const activeStates = ['connecting', 'ready', 'recording', 'transcribing', 'speaking', 'ending', 'textOnly'];
/** @type {Partial<Record<GuideState, string>>} */
const liveStatus = { connecting: 'Connecting…', ready: 'Live AI guide', speaking: 'Speaking', recording: 'Listening', transcribing: 'Transcribing…', ending: 'Session ending soon', textOnly: 'Live guide · video unavailable' };
const sessionActive = () => Boolean(state.live && activeStates.includes(state.live.state));
/** A reply is being written, locally or by the guide: Stop replaces Send and questions wait. */
const busy = () => Boolean(state.localReply || state.live?.state === 'speaking' || state.live?.state === 'transcribing');

const icons = {
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>',
  check: '<path d="m5 12 4.5 5 9.5-10"/>',
  retry: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4.5v4h4"/>',
};

/**
 * The one place the controls are drawn. It only reads `state` (plus the draft and the media
 * query), so calling it again changes nothing; every handler that changes state ends by calling it.
 */
function render() {
  const { live, localReply, opening, panel } = state;
  const liveState = live?.state;
  const active = sessionActive(), admitted = Boolean(live?.canAsk), isBusy = busy();
  const recording = liveState === 'recording';

  el.body.toggleAttribute('data-busy', isBusy || recording);
  el.body.toggleAttribute('data-writing', Boolean(localReply || liveState === 'speaking'));

  // Composer
  el.send.hidden = isBusy; el.stop.hidden = !isBusy;
  el.send.disabled = !el.input.value.trim() || (active && !admitted);
  el.suggestions.hidden = isBusy || recording;
  el.voice.disabled = opening || isBusy || Boolean(live && active && !live.canRecord);
  el.voice.setAttribute('aria-pressed', String(recording));
  el.voice.setAttribute('aria-label', recording ? 'Send voice recording' : 'Use voice');
  el.hint.textContent = recording ? 'Recording. Tap the microphone to send.' : active ? 'Live AI answers can be wrong. Avoid private information.' : 'Prewritten answers. Optional live AI guide.';

  // Status line under the name
  el.status.textContent = active && liveState ? liveStatus[liveState] ?? TITLE
    : localReply ? (localReply.kind === 'welcome' ? 'Introducing…' : 'Replying…') : TITLE;

  // Utility panels
  el.guidePanel.hidden = panel !== el.guidePanel;
  el.privacyPanel.hidden = panel !== el.privacyPanel;
  el.privacy.setAttribute('aria-expanded', String(panel === el.privacyPanel));
  el.endGuide.hidden = !active; el.startGuide.hidden = active;

  // Avatar control. canAsk becomes true only once the admitted session can accept questions:
  // opening consent or merely submitting a key must not show access.
  const control = el.guideInfo, access = admitted ? 'unlocked' : 'locked';
  control.disabled = opening;
  control.dataset.access = access; el.avatarControl.dataset.access = access;
  el.shackle.setAttribute('d', admitted ? 'M8 10V7a4 4 0 0 1 7.5-2' : 'M8 10V7a4 4 0 0 1 8 0v3');
  el.indicator.textContent = opening ? 'Loading…' : liveState === 'connecting' && !admitted ? 'Connecting…' : admitted ? 'On' : 'Off';
  if (mobileAvatar.matches) {
    // On a phone the control is an on/off switch.
    control.setAttribute('role', 'switch');
    control.setAttribute('aria-label', 'Live avatar');
    control.setAttribute('aria-checked', String(admitted));
    control.removeAttribute('aria-expanded');
    control.removeAttribute('aria-controls');
    control.removeAttribute('aria-haspopup');
    el.guideLabel.textContent = admitted ? 'Avatar on' : liveState === 'connecting' ? 'Connecting…' : 'Start avatar';
    control.title = admitted ? 'Turn off the avatar' : 'Enter your access code to start the avatar';
  } else {
    // On wider screens it starts the guide, then opens the session details.
    control.removeAttribute('role'); control.removeAttribute('aria-label'); control.removeAttribute('aria-checked');
    control.setAttribute('aria-haspopup', 'dialog');
    control.setAttribute('aria-expanded', String(panel === el.guidePanel || Boolean(live?.dialogOpen)));
    if (active) control.setAttribute('aria-controls', 'guide-panel'); else control.removeAttribute('aria-controls');
    control.title = active ? 'Live avatar session details' : 'Enter your access code to start the avatar';
    el.guideLabel.textContent = active ? 'Live AI guide' : 'Start avatar';
  }

  // The guide's consent dialog is modal: keep the bar, the transcript and the control out of its
  // tab order. The avatar owns the dialog inside main, so only main's other regions can be inert.
  const modal = Boolean(live?.dialogOpen);
  el.bar.inert = modal; el.conversation.inert = modal; control.inert = modal;
}

function deliverAnnouncement() {
  if (!announcements.length) { announcementTimer = undefined; return; }
  // Separate live-region updates so reduced-motion replies and repeated answers
  // still expose both their start and completion to assistive technology.
  el.announcer.textContent = '';
  announcementTimer = setTimeout(() => {
    el.announcer.textContent = announcements.shift() ?? '';
    announcementTimer = setTimeout(deliverAnnouncement, 150);
  }, 30);
}
/** @param {string} text */
function announce(text) { announcements.push(text); if (!announcementTimer) deliverAnnouncement(); }
/** @param {string} text */
function showNotice(text) { el.notice.textContent = text; el.notice.hidden = !text; }
/**
 * @param {string} label
 * @param {keyof typeof icons | null} icon
 * @param {() => void} callback
 */
function action(label, icon, callback) {
  const button = document.createElement('button');
  button.type = 'button'; button.className = 'quiet-button';
  if (icon) button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[icon]}</svg>`;
  const span = document.createElement('span'); span.textContent = label; button.append(span);
  button.addEventListener('click', callback); return button;
}

/**
 * Parse only inline links. Everything else, including model output, is text.
 * No raw HTML, active URLs, or arbitrary markup is inserted into the transcript.
 * @param {HTMLElement} target
 * @param {string} text
 */
function renderText(target, text) {
  target.replaceChildren();
  for (const paragraph of text.split('\n\n')) {
    const p = document.createElement('p');
    const links = /\[([^\]]+)\]\(([^)]+)\)/g;
    let end = 0, m;
    while ((m = links.exec(paragraph))) {
      p.append(paragraph.slice(end, m.index));
      let safe = false;
      try { const url = new URL(m[2]); safe = ['https:', 'mailto:'].includes(url.protocol); } catch { /* Keep an invalid link as text. */ }
      if (safe) {
        const link = document.createElement('a'); link.textContent = m[1]; link.href = m[2];
        if (!m[2].startsWith('mailto:')) { link.target = '_blank'; link.rel = 'noopener noreferrer'; }
        p.append(link);
      } else p.append(m[1]);
      end = links.lastIndex;
    }
    p.append(paragraph.slice(end)); target.append(p);
  }
}

// Transcript: follow the newest text unless the visitor scrolled up to read.
function scrollLatest() { el.log.scrollTop = el.log.scrollHeight; lastScroll = el.log.scrollTop; following = true; updateScrollCue(); }
function updateScrollCue() {
  el.logWrap.toggleAttribute('data-clipped', el.log.scrollTop > 2);
  el.latest.hidden = el.log.scrollHeight - el.log.scrollTop - el.log.clientHeight < 40;
}
function afterText() { if (following) scrollLatest(); else updateScrollCue(); }
el.log.addEventListener('scroll', () => {
  if (el.log.scrollTop < lastScroll - 3) following = false;
  if (el.log.scrollHeight - el.log.scrollTop - el.log.clientHeight < 20) following = true;
  lastScroll = el.log.scrollTop; updateScrollCue();
});
el.log.addEventListener('wheel', e => { if (e.deltaY < 0) following = false; }, { passive: true });
el.log.addEventListener('keydown', e => { if (['ArrowUp', 'PageUp', 'Home'].includes(e.key)) following = false; });
el.latest.addEventListener('click', scrollLatest);

/**
 * @param {Reply['kind']} kind
 * @param {string} [question]
 * @returns {Reply}
 */
function createReply(kind, question = '') {
  announce(kind === 'welcome' ? 'Introduction started.' : 'Reply started.');
  const article = document.createElement('article'); article.className = 'reply';
  const note = document.createElement('div'); note.className = 'reply-note';
  note.textContent = kind === 'live' ? 'Live AI guide' : 'Prewritten answer';
  if (kind !== 'welcome') article.append(note);
  const text = document.createElement('div'); text.className = 'reply-text'; article.append(text);
  const actions = document.createElement('div'); actions.className = 'reply-actions'; article.append(actions);
  const copy = action('Copy', 'copy', async () => {
    const visible = [...text.querySelectorAll('p')].map(p => p.textContent).join('\n\n');
    try {
      await navigator.clipboard.writeText(visible);
      $('svg', copy).innerHTML = icons.check; $('span', copy).textContent = 'Copied'; announce('Reply copied.');
    } catch {
      const range = document.createRange(); range.selectNodeContents(text);
      const selection = window.getSelection(); selection?.removeAllRanges(); selection?.addRange(range);
      showNotice('Couldn’t copy automatically. The reply is selected. Use your device’s Copy command.');
    }
  });
  copy.hidden = true; actions.append(copy);
  el.log.append(article);
  return { article, text, note, actions, copy, question, kind, shown: '', complete: false };
}
/**
 * @param {Reply} reply
 * @param {string} text
 * @param {boolean} [done]
 */
function showReply(reply, text, done = false) {
  if (reply.shown !== text) { renderText(reply.text, text); reply.shown = text; }
  reply.article.setAttribute('aria-busy', String(!done));
  reply.copy.hidden = !text;
  if (done && !reply.complete) { reply.complete = true; announce(reply.text.textContent ?? ''); }
  afterText();
}
/** @param {string} text */
function userMessage(text) { const p = document.createElement('p'); p.className = 'user-message'; p.textContent = text; p.setAttribute('aria-label', 'Your question'); el.log.append(p); afterText(); return p; }
// Counts which suggested questions get clicked (question text only, see privacy.html).
// Opening the site once with ?noclicks stops counting in this browser; ?clicks turns it back on.
const CLICKS = 'https://avatar.pixeltronic.dev/api/suggestion-click';
const NO_CLICKS = 'pxt-no-clicks';
try {
  const params = new URLSearchParams(location.search);
  if (params.has('noclicks')) localStorage.setItem(NO_CLICKS, '1');
  else if (params.has('clicks')) localStorage.removeItem(NO_CLICKS);
} catch { /* Without storage, clicks are counted as usual. */ }
function clicksOff() { try { return localStorage.getItem(NO_CLICKS) === '1'; } catch { return false; } }
/** @param {string} question */
function countClick(question) {
  if (clicksOff()) return;
  try {
    fetch(CLICKS, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q: question }), keepalive: true }).catch(() => {});
  } catch { /* Counting never blocks asking. */ }
}
/** @param {string[]} questions */
function setSuggestions(questions) {
  el.suggestions.replaceChildren(...questions.map(q => action(q, null, () => { if (!busy()) countClick(q); ask(q, false); })));
}
/** @param {Reply} reply */
function addRetry(reply) {
  if (reply.retry || !reply.question) return;
  reply.retry = action('Retry', 'retry', () => ask(reply.question, false)); reply.actions.append(reply.retry);
}
function stopLocal() {
  const reply = state.localReply;
  if (!reply) return;
  clearTimeout(timer);
  state.localReply = null;
  showReply(reply, reply.shown, true); reply.note.textContent = 'Stopped. The partial reply is kept.';
  if (!reply.note.isConnected) reply.article.prepend(reply.note);
  addRetry(reply); setSuggestions(INTRO_NEXT); render();
}
/**
 * @param {string} text
 * @param {Reply['kind']} kind
 * @param {string} question
 * @param {string[]} next
 */
function typeReply(text, kind, question, next) {
  stopLocal();
  const reply = createReply(kind, question); state.localReply = reply;
  // Links enter as a whole; copying a stopped reply cannot reveal unseen words.
  const tokens = text.match(/\[[^\]]+\]\([^)]+\)|\s+|[^\s[]+|\[/g) || [];
  let at = 0;
  const tick = () => {
    if (state.localReply !== reply) return;
    at = reduced.matches ? tokens.length : Math.min(tokens.length, at + 2);
    const done = at === tokens.length;
    showReply(reply, tokens.slice(0, at).join(''), done);
    if (done) { state.localReply = null; setSuggestions(next); render(); }
    else timer = setTimeout(tick, 24);
  };
  tick(); render();
}
function resizeInput() {
  // Measure at full width before deciding whether a scrollbar is needed.
  el.input.style.overflowY = 'hidden';
  el.input.style.height = '44px';
  el.input.style.height = `${Math.min(el.input.scrollHeight, el.body.hasAttribute('data-keyboard') ? 72 : 132)}px`;
  el.input.style.overflowY = el.input.scrollHeight > el.input.clientHeight + 1 ? 'auto' : 'hidden';
}
/**
 * @param {string} question
 * @param {boolean} fromInput
 */
function ask(question, fromInput) {
  question = question.trim().slice(0, 2000);
  if (!question || busy()) return;
  showNotice(''); el.recovery.hidden = true;
  lastQuestion = question;
  if (sessionActive()) {
    if (!adapter.ask(question)) { showNotice('The guide is not ready yet. Your draft is kept.'); return; }
  } else {
    userMessage(question);
    const answer = A[match(question)]; typeReply(answer.t, 'curated', question, answer.next);
  }
  if (fromInput) { el.input.value = ''; resizeInput(); }
  render();
}

/**
 * A new snapshot from the guide: mirror its messages, react to what changed, then draw.
 * @param {Snapshot} snapshot
 */
function onSnapshot(snapshot) {
  const previous = state.live?.state ?? 'off', current = snapshot.state;
  state.live = snapshot;
  for (let i = 0; i < snapshot.messages.length; i++) {
    const m = snapshot.messages[i], key = `${snapshot.session}:${i}`;
    let entry = liveMessages.get(key);
    if (!entry) {
      entry = m.role === 'user' ? { user: userMessage(m.text) } : createReply('live', lastQuestion);
      liveMessages.set(key, entry);
    }
    if ('user' in entry) { entry.user.textContent = m.text; lastQuestion = m.text; }
    else showReply(entry, m.text, current !== 'speaking' && current !== 'transcribing');
  }
  const failed = current === 'lost' || Boolean(snapshot.notice && /fail|couldn.t|unavailable|went wrong/i.test(snapshot.notice) && !/voice|mic|speech/i.test(snapshot.notice));
  if (snapshot.notice) showNotice(snapshot.notice);
  else if (current !== previous) {
    if (current === 'lost') showNotice('The guide connection was lost. Your history and draft are kept. You can use prewritten answers or start again.');
    else if (current === 'ended') showNotice('The live session has ended. Your history stays here, and prewritten answers are available.');
    else if (current === 'off' && previous !== 'off') showNotice('The live guide is off. Your history and draft are kept.');
    else showNotice('');
  }
  el.recovery.hidden = !failed || !lastQuestion;
  // Closing the consent dialog returns focus to the control that opened it.
  if (previous !== current && current === 'off' && ['start', 'wrongKey', 'expiredKey', 'busy'].includes(previous)) requestAnimationFrame(() => guideOpener?.focus());
  render();
}
const adapter = new AvatarAdapter(/** @type {GuideElement} */ ($('pixeltronic-avatar')), onSnapshot, () => el.input.focus({ preventScroll: true }));
/** @param {HTMLElement} opener */
async function startGuide(opener) {
  if (state.opening) return;
  stopLocal(); guideOpener = opener; closePanel(false);
  state.opening = true; showNotice('Loading the optional guide…'); render();
  try { await adapter.start(); }
  catch (error) { showNotice(`${error instanceof Error ? error.message : 'The guide could not be loaded.'} You can still explore the prewritten answers.`); guideOpener?.focus(); }
  finally { state.opening = false; render(); }
}
el.startGuide.addEventListener('click', () => startGuide(el.guideInfo));
el.endGuide.addEventListener('click', () => { adapter.stop(); closePanel(); });
el.voice.addEventListener('click', () => {
  if (state.live?.canRecord) { showNotice(''); if (!adapter.voice()) showNotice('Voice is unavailable. You can still type.'); }
  else startGuide(el.voice);
});
el.stop.addEventListener('click', () => {
  if (state.localReply) stopLocal();
  else if (!adapter.interrupt()) { adapter.stop(); showNotice('The guide was stopped. Your partial reply and draft are kept.'); }
  for (const reply of liveMessages.values()) if (!('user' in reply) && reply.question) addRetry(reply);
  render();
});
$('#retry-live').addEventListener('click', () => {
  if (state.live?.canAsk) ask(lastQuestion, false);
  else startGuide(el.guideInfo);
});
$('#curated').addEventListener('click', () => { adapter.stop(); const answer = A[match(lastQuestion)]; typeReply(answer.t, 'curated', lastQuestion, answer.next); el.recovery.hidden = true; showNotice(''); });
el.composer.addEventListener('submit', event => { event.preventDefault(); ask(el.input.value, true); });
el.input.addEventListener('input', () => { resizeInput(); render(); });
el.input.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); ask(el.input.value, true); } });

function closePanel(restore = true) {
  if (!state.panel) return;
  state.panel = null; render();
  if (restore) panelOpener?.focus();
}
/**
 * @param {HTMLElement} next
 * @param {HTMLElement} opener
 */
function togglePanel(next, opener) {
  const same = state.panel === next; closePanel(false);
  if (same) { opener.focus(); return; }
  state.panel = next; panelOpener = opener; render();
  $('.close-panel', next).focus();
}
el.guideInfo.addEventListener('click', () => {
  if (mobileAvatar.matches && sessionActive()) { adapter.stop(); closePanel(false); }
  else if (sessionActive()) togglePanel(el.guidePanel, el.guideInfo);
  else startGuide(el.guideInfo);
});
el.privacy.addEventListener('click', () => togglePanel(el.privacyPanel, el.privacy));
document.querySelectorAll('.close-panel').forEach(button => button.addEventListener('click', () => closePanel()));
document.addEventListener('keydown', event => { if (event.key === 'Escape' && state.panel) { event.preventDefault(); closePanel(); } });
document.addEventListener('pointerdown', event => {
  const target = /** @type {Node} */ (event.target);
  if (state.panel && !state.panel.contains(target) && !panelOpener?.contains(target)) closePanel(false);
});
function centerMobileAvatar() {
  if (!mobileAvatar.matches) return;
  const control = el.avatarControl;
  const box = control.getBoundingClientRect();
  const caption = el.caption.getBoundingClientRect();
  const currentOffset = parseFloat(control.style.getPropertyValue('--avatar-center-offset')) || 0;
  const targetTop = (caption.bottom + el.log.getBoundingClientRect().top - box.height) / 2;
  control.style.setProperty('--avatar-center-offset', `${targetTop - box.top + currentOffset}px`);
}
// Keep equal visual gaps even when the title wraps or the keyboard resizes chat.
const avatarSpacing = new ResizeObserver(centerMobileAvatar);
avatarSpacing.observe(el.caption);
avatarSpacing.observe(el.log);
function viewport() {
  const view = window.visualViewport;
  el.body.style.setProperty('--viewport-height', `${view?.height || innerHeight}px`);
  el.body.toggleAttribute('data-keyboard', Boolean(view && innerHeight - view.height > 100));
  resizeInput(); afterText(); render();
}
window.visualViewport?.addEventListener('resize', viewport);
window.addEventListener('resize', viewport);
function syncPageVisibility() { el.body.toggleAttribute('data-page-hidden', document.hidden); }
document.addEventListener('visibilitychange', syncPageVisibility);
syncPageVisibility();
mobileAvatar.addEventListener('change', () => { if (mobileAvatar.matches) closePanel(false); render(); });
window.addEventListener('pagehide', () => { clearTimeout(timer); clearTimeout(announcementTimer); announcements.length = 0; adapter.stop(); });
$('.portrait-fallback img').addEventListener('error', event => { /** @type {HTMLElement} */ (event.target).hidden = true; });
el.input.disabled = false;
$('#welcome').remove();
// A shared https://pixeltronic.dev/#pass=… link opens the guide. The widget then reads the key, removes
// it from the address and shows its consent dialog with the key filled in. Started before the intro so
// the intro is not cut off.
const hasPassLink = () => new URLSearchParams(location.hash.slice(1)).has('pass');
if (hasPassLink()) startGuide(el.guideInfo);
window.addEventListener('hashchange', () => { if (hasPassLink() && !adapter.ready) startGuide(el.guideInfo); });
// A link such as https://pixeltronic.dev/?ask=impact opens on that prewritten answer, as if the visitor
// had asked the question. The intro is shown in full first so its typing does not hold the answer up.
const linkName = new URLSearchParams(location.search).get('ask');
const linkedQuestion = linkName && Object.hasOwn(LINKS, linkName) ? LINKS[/** @type {keyof typeof LINKS} */ (linkName)] : '';
if (linkedQuestion) { showReply(createReply('welcome'), INTRO, true); ask(linkedQuestion, false); }
else typeReply(INTRO, 'welcome', '', INTRO_NEXT);
viewport();
