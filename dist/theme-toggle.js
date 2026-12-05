// <theme-toggle> wires the button it wraps (partials/theme-toggle.html). Light DOM on purpose:
// the button keeps the page's styles, its id and its place in the tab order. The stored choice
// is applied before first paint by the hashed inline script in <head>; this only handles the switch.
class ThemeToggle extends HTMLElement {
  connectedCallback() {
    const button = this.querySelector('button');
    if (!button || this.wired) return;
    this.wired = true;
    const root = document.documentElement;
    const sync = () => button.setAttribute('aria-pressed', String(root.dataset.theme === 'dark'));
    button.addEventListener('click', () => {
      const dark = root.dataset.theme !== 'dark';
      if (dark) root.dataset.theme = 'dark'; else delete root.dataset.theme;
      try { localStorage.setItem('pxt-theme', dark ? 'dark' : 'light'); } catch { /* The page still works without storage. */ }
      sync();
    });
    sync();
  }
}
customElements.define('theme-toggle', ThemeToggle);
