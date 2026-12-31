// The on-page prompt. Injected into the active tab by the background worker,
// and loaded directly by prompt.html for pages extensions can't draw on.
// Rendered in a closed shadow root so the host page's CSS can't reach it.

(() => {
  if (window.__onTaskOverlay) return;

  const CSS = `
    :host { all: initial; }
    .card {
      --surface: #fbfcfa; --ink: #17201b; --muted: #58625c; --line: #97a19a;
      --accent: #1f5c42; --accent-hover: #184a35; --on-accent: #f7faf7; --off: #b4410c;
      width: 340px; max-width: calc(100vw - 40px); box-sizing: border-box; padding: 16px 18px 18px;
      background: var(--surface); color: var(--ink);
      border: 1px solid var(--ink); border-top: 4px solid var(--accent); border-radius: 3px;
      font: 14px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      text-align: left; animation: enter 200ms cubic-bezier(0.2, 0.7, 0.2, 1);
    }
    .drift, .idle { border-top-color: var(--off); }
    .embedded { width: auto; max-width: none; min-height: 100vh; border: 0; border-top: 4px solid var(--accent); border-radius: 0; animation: none; }
    @keyframes enter { from { opacity: 0; transform: translateY(10px); } }
    @media (prefers-reduced-motion: reduce) { .card { animation: none; } }
    .top { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
    h2 { margin: 0; font-size: 16px; font-weight: 650; line-height: 1.3; overflow-wrap: anywhere; }
    p { margin: 6px 0 0; color: var(--muted); overflow-wrap: anywhere; }
    .close { all: unset; flex: none; cursor: pointer; width: 24px; height: 24px; margin: -1px -6px 0 0; display: grid; place-items: center; color: var(--muted); }
    .close:hover { color: var(--ink); }
    .close svg { width: 12px; height: 12px; stroke: currentColor; stroke-width: 1.8; }
    .actions { display: flex; gap: 8px; margin-top: 14px; }
    .btn { flex: 1; min-height: 36px; padding: 0 12px; font: inherit; font-weight: 600; border-radius: 3px; cursor: pointer; border: 1px solid transparent; }
    .primary { background: var(--accent); color: var(--on-accent); }
    .primary:hover { background: var(--accent-hover); }
    .secondary { background: transparent; color: var(--ink); border-color: var(--line); }
    .secondary:hover { border-color: var(--ink); }
    .link { all: unset; cursor: pointer; margin-top: 12px; font-size: 12px; color: var(--muted); text-decoration: underline; text-underline-offset: 3px; }
    .link:hover { color: var(--ink); }
    button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    input { box-sizing: border-box; width: 100%; min-height: 36px; margin: 12px 0 0; padding: 0 10px; font: inherit;
      color: var(--ink); background: transparent; border: 1px solid var(--line); border-radius: 3px; }
    input::placeholder { color: var(--muted); opacity: 1; }
    @media (prefers-color-scheme: dark) {
      .card { --surface: #1c211e; --ink: #edf0ec; --muted: #a3ada6; --line: #5d6a62;
        --accent: #2a7d58; --accent-hover: #2f8a62; --off: #f0803c; border-color: var(--line); border-top-color: var(--accent); }
      .drift, .idle { border-top-color: var(--off); }
    }
  `;

  let host = null;

  function hide() {
    host?.remove();
    host = null;
  }

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    Object.assign(node, props);
    node.append(...children);
    return node;
  }

  function since(ts) {
    const m = Math.round((Date.now() - ts) / 60_000);
    return m < 1 ? 'a while' : `${m} minute${m === 1 ? '' : 's'}`;
  }

  // After an update, cards left on open pages lose their connection. Closing
  // the card is all they can still do.
  function tell(msg) {
    try {
      return chrome.runtime.sendMessage(msg).catch(() => {});
    } catch {
      return null;
    }
  }

  function closeIcon() {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 12 12');
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', 'M1 1l10 10M11 1L1 11');
    svg.append(path);
    return svg;
  }

  function show(p, opts = {}) {
    hide();
    document.querySelectorAll('ontask-prompt').forEach((old) => old.remove()); // left by a previous version
    host = document.createElement('ontask-prompt');
    const root = host.attachShadow({ mode: 'closed' });
    const card = el('div', { className: `card ${p.kind}${opts.embedded ? ' embedded' : ''}`, role: 'dialog', ariaLive: 'polite', ariaLabel: 'OnTask' });
    root.append(el('style', { textContent: CSS }), card);

    const answer = async (action, value) => {
      hide();
      await tell({ type: 'answer', promptId: p.id, action, value });
      opts.onDone?.();
    };

    let closeAction = 'close';
    // Typing in the card must not reach the page, where "k" pauses YouTube and
    // "e" archives mail. Escape closes the card.
    for (const type of ['keydown', 'keypress', 'keyup']) {
      host.addEventListener(type, (e) => {
        e.stopPropagation();
        if (type === 'keydown' && e.key === 'Escape') answer(closeAction);
      });
    }

    const button = (text, cls, onclick, title = '') => el('button', { type: 'button', className: `btn ${cls}`, textContent: text, onclick, title });

    function draw({ title, body, onClose, closeLabel = 'Close', input, actions, link }) {
      closeAction = onClose;
      const close = el('button', { type: 'button', className: 'close', title: closeLabel, ariaLabel: closeLabel, onclick: () => answer(onClose) }, [closeIcon()]);
      card.replaceChildren(
        el('div', { className: 'top' }, [el('h2', { textContent: title }), close]),
        ...(input ? [input] : []),
        ...(body ? [el('p', { textContent: body })] : []),
        el('div', { className: 'actions' }, actions),
        ...(link ? [link] : []),
      );
    }

    // A text field that submits on Enter, except while an input method (for
    // Chinese, Japanese, Korean) is using Enter to pick a word.
    function field(action, onType) {
      const input = el('input', { maxLength: 200, ariaLabel: 'What are you working on?' });
      const submit = () => (input.value.trim() ? answer(action, input.value.trim()) : input.focus());
      input.addEventListener('keydown', (e) => e.key === 'Enter' && !e.isComposing && submit());
      if (onType) input.addEventListener('input', onType);
      return { input, submit };
    }

    if (p.kind === 'ask') {
      let toldAt = 0;
      const { input, submit } = field('ask-set', () => {
        if (Date.now() - toldAt < 5000) return;
        toldAt = Date.now(); // hold off the guess while they type
        tell({ type: 'ask-typing' });
      });
      draw({
        title: 'What are you working on?',
        body: `Or carry on, and OnTask will guess in ${p.seconds} seconds.`,
        onClose: 'ask-later',
        closeLabel: 'Guess for me',
        input,
        actions: [button('Start', 'primary', submit)],
      });
    } else if (p.kind === 'confirm') {
      draw({
        title: p.resumed ? `Pick up “${p.guess}” again?` : `Working on “${p.guess}”?`,
        onClose: 'confirm-later',
        closeLabel: 'Not now',
        actions: [
          button('Yes', 'primary', () => answer('confirm-yes')),
          button('No', 'secondary', () => {
            const { input, submit } = field('confirm-correct');
            draw({
              title: 'What are you working on?',
              onClose: 'confirm-later',
              closeLabel: 'Not now',
              input,
              actions: [button('Start', 'primary', submit), button('Not now', 'secondary', () => answer('confirm-later'))],
            });
            input.focus();
          }),
        ],
      });
    } else if (p.kind === 'break') {
      draw({
        title: `${p.isLong ? 'Long break' : 'Break'}, ${p.minutes} minutes`,
        body: 'Go wherever you like. Nothing counts until it ends.',
        onClose: 'break-ok',
        actions: [button('OK', 'primary', () => answer('break-ok')), button('Skip it', 'secondary', () => answer('break-skip'))],
      });
    } else if (p.kind === 'done') {
      draw({ title: 'Session done', body: p.task, onClose: 'close', actions: [button('Close', 'primary', () => answer('close'))] });
    } else if (p.kind === 'resume') {
      draw({
        title: 'Break’s over',
        body: `Back to “${p.task}”.`,
        onClose: 'resume-ok',
        actions: [button('Back to task', 'primary', () => answer('resume-back'))],
      });
    } else if (p.kind === 'reading') {
      draw({
        title: 'Reading?',
        body: `There’s about ${p.minutes} minute${p.minutes === 1 ? '' : 's'} of text here. If you are, the clock keeps running.`,
        onClose: 'study-later',
        actions: [button('Yes', 'primary', () => answer('study-yes')), button('No', 'secondary', () => answer('study-no'))],
      });
    } else if (p.kind === 'questions') {
      draw({
        title: 'Working through the questions?',
        body: 'If you are, the clock keeps running until this block ends.',
        onClose: 'study-later',
        actions: [button('Yes', 'primary', () => answer('study-yes')), button('No', 'secondary', () => answer('study-no'))],
      });
    } else if (p.kind === 'pair') {
      draw({
        title: 'Pair your phone?',
        body: 'It joins each session, locks its apps while you focus, and opens them on your breaks.',
        onClose: 'pair-later',
        closeLabel: 'Not now',
        actions: [button('Pair a phone', 'primary', () => answer('pair-open')), button('Not now', 'secondary', () => answer('pair-later'))],
        link: el('button', { type: 'button', className: 'link', textContent: 'Don’t ask again', onclick: () => answer('pair-never') }),
      });
    } else if (p.kind === 'idle') {
      draw({
        title: 'Still with it?',
        body: `No typing or scrolling for ${p.idleMinutes} minutes.`,
        onClose: 'idle-here',
        actions: [button('I’m here', 'primary', () => answer('idle-here')), button('Take a break', 'secondary', () => answer('idle-break'))],
      });
    } else {
      draw({
        title: p.unsure ? 'Is this for your task?' : `Off task for ${since(p.driftStart)}`,
        body: p.unsure ? `You’re on ${p.domain}, and working on “${p.task}”.` : `You’re on ${p.domain}. You were working on “${p.task}”.`,
        onClose: 'drift-snooze',
        closeLabel: 'Remind me in 5 minutes',
        actions: [
          button('Back to task', 'primary', () => answer('drift-back')),
          button('This counts', 'secondary', () => answer('drift-allow'), p.single ? 'Count this page for this session' : `Count ${p.domain} for this session`),
        ],
        link: el('button', { type: 'button', className: 'link', textContent: '5 more minutes', onclick: () => answer('drift-snooze') }),
      });
    }

    // Inline and !important, so a page's own rules can't move or hide it.
    const place = opts.embedded ? 'position: static' : 'position: fixed; inset: auto 20px 20px auto; z-index: 2147483647';
    host.style.cssText = `all: initial; display: block; ${place}`.replace(/;|$/g, ' !important;');
    (document.body || document.documentElement).append(host);
    if (opts.embedded) return;
    // The top layer, so it's visible over a full-screen video too.
    try {
      host.popover = 'manual';
      host.showPopover();
    } catch {
      // still placed in the corner by the styles above
    }
  }

  // Out of sight while the companion takes its picture. It comes back by
  // itself, and keeps the keyboard if they're in the text box.
  function veil() {
    const card = host;
    if (!card) return;
    card.style.setProperty('opacity', '0', 'important');
    setTimeout(() => card.style.removeProperty('opacity'), 1500);
  }

  window.__onTaskOverlay = { show, hide, veil };
})();
