// @ts-check
// Keep the existing widget responsible for consent, keys, media and teardown.
// The page mirrors the conversation in its own transcript through one of two contracts:
//  1. The widget's snapshot API: a `snapshot` getter, a `snapshotchange` event, a `focusinput`
//     event, toggleRecording() and interrupt(). Used whenever the loaded widget offers it.
//  2. Its named HTML parts, observed for changes. The widget deployed when this was written
//     has only this one; delete it once every deployed widget has the snapshot API.
// Either way, never read the widget's private controller.
// The widget server allows the public site's origin, not loopback. Our local
// preview serves this one public asset; it never proxies keys or session APIs.
const WIDGET_URL = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)
  ? '/__preview/avatar.js' : 'https://avatar.pixeltronic.dev/widget/avatar.js';

/** @typedef {'off'|'start'|'connecting'|'ready'|'recording'|'transcribing'|'speaking'|'ending'|'ended'|'textOnly'|'lost'|'busy'|'wrongKey'|'expiredKey'} GuideState */
/** @typedef {{ role: 'user' | 'avatar', text: string }} GuideMessage */
/**
 * What the page draws from. `session` counts live sessions, so a message keeps one key after a restart.
 * @typedef {{ state: GuideState, session: number, messages: GuideMessage[], notice: string,
 *   canAsk: boolean, canRecord: boolean, dialogOpen: boolean }} Snapshot
 */
/**
 * The widget's own snapshot, contract 1 (profile-ai/widget/src/avatar-element.ts).
 * @typedef {{ state: GuideState, canAsk: boolean, canRecord: boolean, dialogOpen: boolean,
 *   messages: (GuideMessage & { voice?: boolean })[], info: string, error: string }} WidgetSnapshot
 */
/**
 * @typedef {HTMLElement & { state: GuideState, canAsk: boolean, start(): void, stop(): void, ask(text: string): boolean,
 *   snapshot?: WidgetSnapshot, toggleRecording?: () => void, interrupt?: () => void }} GuideElement
 */

/** States in which the microphone can be used, when the widget also enables its button. */
const RECORDABLE = ['ready', 'textOnly', 'ending', 'speaking', 'transcribing', 'recording'];

/** @param {ShadowRoot | null} root @param {string} name @returns {HTMLElement | null} */
const part = (root, name) => root?.querySelector(`[part~="${name}"]`) ?? null;

export class AvatarAdapter {
  /**
   * @param {GuideElement} element
   * @param {(snapshot: Snapshot) => void} onSnapshot
   * @param {() => void} onFocusInput
   */
  constructor(element, onSnapshot, onFocusInput) {
    this.element = element;
    this.onSnapshot = onSnapshot;
    this.onFocusInput = onFocusInput;
    this.session = 0;
    /** @type {GuideState} */
    this.previous = 'off';
    this.ready = false;
    /** The loaded widget offers the snapshot API (contract 1). */
    this.api = false;
    /** @type {Promise<void> | null} */
    this.loading = null;
    /** @type {ShadowRoot | null} */
    this.root = null;
    /** @type {MutationObserver | null} */
    this.observer = null;
    this.onState = () => this.read();
    /** @param {Event} event */
    this.onFocus = event => {
      if (event.target === part(this.root, 'input')) this.onFocusInput();
    };
  }

  async load() {
    if (this.ready) return;
    if (this.loading) return this.loading;
    this.loading = (async () => {
      if (!customElements.get('pixeltronic-avatar')) {
        await /** @type {Promise<void>} */ (new Promise((resolve, reject) => {
          const script = document.createElement('script');
          script.type = 'module';
          script.src = WIDGET_URL;
          const timer = setTimeout(() => done(new Error('The guide took too long to load.')), 12000);
          /** @param {Error} [error] */
          const done = error => {
            clearTimeout(timer);
            script.onload = script.onerror = null;
            if (error) { script.remove(); reject(error); } else resolve();
          };
          script.onload = () => done();
          script.onerror = () => done(new Error('The guide could not be loaded.'));
          document.head.append(script);
        }));
      }
      const element = this.element;
      this.root = element.shadowRoot;
      const has = /** @param {string[]} names */ names => names.every(name => typeof /** @type {any} */ (element)[name] === 'function');
      this.api = 'snapshot' in element && has(['toggleRecording', 'interrupt']);
      const parts = ['transcript', 'mic', 'interrupt', 'end-session', 'dialog', 'panel'];
      if (!has(['start', 'stop', 'ask']) || (!this.api && parts.some(name => !part(this.root, name)))) {
        element.stop?.();
        throw new Error('The guide is temporarily incompatible. Prewritten answers still work.');
      }
      // The widget's decorative countdown halo predates its part API. Hide just
      // that decoration; the native countdown warning is mirrored as text below.
      if (this.root) {
        const style = document.createElement('style');
        style.textContent = '#halo{display:none!important}.stage img{object-position:50% 28%}.dialog header>.mono{display:none}.dialog header{justify-content:flex-end}';
        this.root.append(style);
      }
      if (this.api) {
        element.addEventListener('snapshotchange', this.onState);
        element.addEventListener('focusinput', this.onFocusInput);
      } else {
        this.observer = new MutationObserver(() => this.read());
        if (this.root) this.observer.observe(this.root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'disabled', 'data-text'] });
        element.addEventListener('statechange', this.onState);
        this.root?.addEventListener('focusin', this.onFocus);
      }
      this.ready = true;
      this.read();
    })().finally(() => { this.loading = null; });
    return this.loading;
  }

  read() {
    if (!this.ready) return;
    const snapshot = this.api ? this.fromApi() : this.fromParts();
    if (snapshot.state === 'connecting' && this.previous !== 'connecting') this.session++;
    this.onSnapshot({ ...snapshot, session: this.session });
    this.previous = snapshot.state;
  }

  /** @returns {Omit<Snapshot, 'session'>} */
  fromApi() {
    const { state, canAsk, canRecord, dialogOpen, messages, info, error } = /** @type {WidgetSnapshot} */ (this.element.snapshot);
    return {
      state, canAsk, canRecord, dialogOpen,
      // A transcribed recording is marked, as in the widget's own panel: it may differ from what was said.
      messages: messages.map(({ role, text, voice }) => ({ role, text: voice ? `You said: ${text}` : text })),
      notice: [error, info].filter(Boolean).join(' '),
    };
  }

  /** @returns {Omit<Snapshot, 'session'>} */
  fromParts() {
    const state = this.element.state;
    const messages = [...(part(this.root, 'transcript')?.children ?? [])].flatMap(node => {
      /** @type {GuideMessage['role'] | null} */
      const role = node.part.contains('message-user') ? 'user' : node.part.contains('message-avatar') ? 'avatar' : null;
      return role ? [{ role, text: node.textContent ?? '' }] : [];
    });
    const notice = ['notice-error', 'notice'].map(name => part(this.root, name)).flatMap(node => (node && !node.hidden ? [node.textContent?.trim() ?? ''] : [])).filter(Boolean).join(' ');
    const mic = /** @type {HTMLButtonElement | null} */ (part(this.root, 'mic'));
    // Hidden native panels retain their last button attributes. Gate them by
    // session state as well, so closing consent cannot leave a false mic action.
    const canRecord = RECORDABLE.includes(state) && Boolean(mic && !mic.disabled);
    return { state, messages, notice, canAsk: Boolean(this.element.canAsk), canRecord, dialogOpen: part(this.root, 'dialog')?.hidden === false };
  }

  async start() {
    await this.load();
    if (['ended', 'lost'].includes(this.element.state)) this.element.stop();
    this.element.start();
    this.read();
  }
  /** @param {string} text */
  ask(text) { return this.ready && this.element.canAsk && this.element.ask(text) === true; }
  /** @param {string} name */
  activate(name) {
    const button = /** @type {HTMLButtonElement | null} */ (part(this.root, name));
    if (!button || button.disabled || button.hidden) return false;
    button.click();
    return true;
  }
  /** Starts a recording, or sends the one in progress. False when the widget cannot record now. */
  voice() {
    const recording = this.element.state === 'recording';
    if (!this.api) return this.activate(recording ? 'send-recording' : 'mic');
    if (!this.ready || (!recording && !this.element.snapshot?.canRecord)) return false;
    this.element.toggleRecording?.();
    return true;
  }
  /** Stops the reply being spoken. False when there is none, so the caller can end the session instead. */
  interrupt() {
    if (!this.api) return this.activate('interrupt');
    if (!this.ready || this.element.state !== 'speaking') return false;
    this.element.interrupt?.();
    return true;
  }
  stop() { if (this.ready) this.element.stop(); }
  dispose() {
    this.stop();
    this.observer?.disconnect();
    this.element.removeEventListener('statechange', this.onState);
    this.element.removeEventListener('snapshotchange', this.onState);
    this.element.removeEventListener('focusinput', this.onFocusInput);
    this.root?.removeEventListener('focusin', this.onFocus);
  }
}
