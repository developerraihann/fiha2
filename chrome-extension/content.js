(() => {
  if (window.__FIHA_CONTENT_SCRIPT_LOADED__) return;
  window.__FIHA_CONTENT_SCRIPT_LOADED__ = true;

  function isVisible(el) {
    if (!el || !(el instanceof HTMLElement)) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isSensitiveInput(el) {
    if (!el || !(el instanceof HTMLElement)) return true;
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (type === 'password' || type === 'hidden' || type === 'file') return true;
    const meta = [
      el.getAttribute('name'),
      el.getAttribute('id'),
      el.getAttribute('autocomplete'),
      el.getAttribute('placeholder'),
      el.getAttribute('aria-label'),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return /password|passwd|cc-number|cc-csc|cvv|cvc|credit|card.?num|otp|pin\b|ssn|secret/.test(meta);
  }

  function getReadableText() {
    const main = document.querySelector('main, article, [role="main"]') || document.body;
    const raw = (main?.innerText || document.body?.innerText || '').replace(/\s+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    return raw.slice(0, 12000);
  }

  function extractStructuredContent() {
    const headings = Array.from(document.querySelectorAll('h1, h2, h3'))
      .filter(isVisible)
      .slice(0, 30)
      .map((h) => ({ level: h.tagName, text: h.innerText.trim().slice(0, 160) }))
      .filter((h) => h.text);

    const links = Array.from(document.querySelectorAll('a[href]'))
      .filter(isVisible)
      .slice(0, 40)
      .map((a) => ({
        text: (a.innerText || a.getAttribute('aria-label') || '').trim().slice(0, 120),
        href: a.href,
      }))
      .filter((l) => l.text && /^https?:\/\//i.test(l.href));

    const buttons = Array.from(document.querySelectorAll('button, [role="button"], input[type="submit"]'))
      .filter(isVisible)
      .slice(0, 25)
      .map((b) => (b.innerText || b.getAttribute('aria-label') || b.value || '').trim().slice(0, 80))
      .filter(Boolean);

    return {
      title: document.title,
      url: location.href,
      headings,
      links,
      buttons,
      textPreview: getReadableText().slice(0, 6000),
      message: `Extracted headings, links, and text from "${document.title}"`,
    };
  }

  function findTextOnPage(query) {
    const needle = String(query || '').trim();
    if (!needle) throw new Error('Search query is required.');
    const lower = needle.toLowerCase();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const matches = [];
    let firstEl = null;

    let node;
    while ((node = walker.nextNode()) && matches.length < 10) {
      const txt = node.nodeValue || '';
      const idx = txt.toLowerCase().indexOf(lower);
      if (idx !== -1 && node.parentElement && isVisible(node.parentElement)) {
        if (!firstEl) firstEl = node.parentElement;
        const start = Math.max(0, idx - 60);
        const end = Math.min(txt.length, idx + needle.length + 80);
        matches.push(txt.slice(start, end).trim());
      }
    }

    if (firstEl) {
      firstEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    return {
      query: needle,
      matchCount: matches.length,
      snippets: matches,
      message: matches.length > 0 ? `Found ${matches.length} match(es) for "${needle}"` : `No matches found for "${needle}"`,
    };
  }

  function findClickableElement(target) {
    const query = String(target || '').trim();
    if (!query) return null;

    // 1. Try direct safe CSS selector first
    try {
      const direct = document.querySelector(query);
      if (direct && isVisible(direct)) return direct;
    } catch {
      // Not a CSS selector — match by visible text
    }

    const lower = query.toLowerCase();
    const candidates = Array.from(
      document.querySelectorAll('a, button, [role="button"], input[type="submit"], input[type="button"], summary')
    ).filter(isVisible);

    // Exact match first, then substring match
    const exact = candidates.find((el) => {
      const label = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || el.value || '').trim().toLowerCase();
      return label === lower;
    });
    if (exact) return exact;

    return candidates.find((el) => {
      const label = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || el.value || '').trim().toLowerCase();
      return label.includes(lower);
    }) || null;
  }

  function findInputElement(target) {
    const query = String(target || '').trim();
    if (!query) return null;

    try {
      const direct = document.querySelector(query);
      if (direct && isVisible(direct) && !isSensitiveInput(direct)) return direct;
    } catch {
      // fall through to semantic match
    }

    const lower = query.toLowerCase();
    const inputs = Array.from(
      document.querySelectorAll('input, textarea, [contenteditable="true"], [role="textbox"]')
    ).filter((el) => isVisible(el) && !isSensitiveInput(el));

    for (const el of inputs) {
      const id = el.getAttribute('id');
      let labelText = '';
      if (id) {
        const labelEl = document.querySelector(`label[for="${CSS.escape(id)}"]`);
        if (labelEl) labelText = labelEl.innerText || '';
      }
      const haystack = [
        labelText,
        id,
        el.getAttribute('placeholder'),
        el.getAttribute('data-placeholder'),
        el.getAttribute('aria-label'),
        el.getAttribute('name'),
        el.getAttribute('title'),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      if (haystack.includes(lower)) {
        if (isSensitiveInput(el)) {
          throw new Error('Safety block: Fiha does not interact with password or payment fields.');
        }
        return el;
      }
    }

    // Smart fallback for ChatGPT / AI chat / search pages when asked generically ("prompt", "message", "search", "ask")
    if (/prompt|message|chat|ask|search|box|input|query/i.test(lower)) {
      const chatBox =
        document.querySelector('#prompt-textarea') ||
        document.querySelector('[contenteditable="true"][role="textbox"]') ||
        document.querySelector('textarea') ||
        document.querySelector('input[type="search"], input[name="q"], input[name="search_query"]');
      if (chatBox && isVisible(chatBox) && !isSensitiveInput(chatBox)) {
        return chatBox;
      }
      if (inputs.length === 1) {
        return inputs[0];
      }
    }

    return null;
  }

  function setNativeValue(el, value) {
    const proto =
      el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }
  }

  function triggerSmartSubmit(el) {
    const form = el.closest('form');
    const sendBtn =
      (form &&
        form.querySelector(
          'button[data-testid="send-button"], button[aria-label*="Send" i], button[type="submit"]'
        )) ||
      document.querySelector(
        'button[data-testid="send-button"], button[aria-label*="Send prompt" i], button[aria-label*="Send message" i]'
      );

    if (sendBtn && isVisible(sendBtn) && !sendBtn.disabled) {
      sendBtn.click();
      return;
    }

    if (form && typeof form.requestSubmit === 'function') {
      try {
        form.requestSubmit();
        return;
      } catch {
        // fall through to Enter key
      }
    }

    const enterOpts = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
    el.dispatchEvent(new KeyboardEvent('keydown', enterOpts));
    el.dispatchEvent(new KeyboardEvent('keypress', enterOpts));
    el.dispatchEvent(new KeyboardEvent('keyup', enterOpts));
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || msg.type !== 'fiha_page_action') return;

    try {
      const { action, payload = {} } = msg;

      if (action === 'read_current_page') {
        sendResponse({
          ok: true,
          data: {
            title: document.title,
            url: location.href,
            content: getReadableText(),
            message: `Read content of "${document.title}"`,
          },
        });
        return;
      }

      if (action === 'extract_page_content') {
        sendResponse({ ok: true, data: extractStructuredContent() });
        return;
      }

      if (action === 'find_text_on_page') {
        sendResponse({ ok: true, data: findTextOnPage(payload.query) });
        return;
      }

      if (action === 'click_element') {
        const el = findClickableElement(payload.target);
        if (!el) {
          sendResponse({ ok: false, error: `Could not find a visible button or link matching "${payload.target}".` });
          return;
        }
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.click();
        const label = (el.innerText || el.getAttribute('aria-label') || payload.target).trim().slice(0, 80);
        sendResponse({
          ok: true,
          data: { clicked: label, message: `Clicked "${label}"` },
        });
        return;
      }

      if (action === 'fill_input') {
        const el = findInputElement(payload.target);
        if (!el) {
          sendResponse({ ok: false, error: `Could not find a safe visible input matching "${payload.target}".` });
          return;
        }
        if (isSensitiveInput(el)) {
          sendResponse({ ok: false, error: 'Safety block: Refusing to fill password or payment fields.' });
          return;
        }
        const textVal = String(payload.value || '');
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.focus();

        if (el.isContentEditable) {
          try {
            const selection = window.getSelection();
            const range = document.createRange();
            range.selectNodeContents(el);
            selection?.removeAllRanges();
            selection?.addRange(range);
            const inserted = document.execCommand('insertText', false, textVal);
            if (!inserted) {
              el.textContent = textVal;
            }
          } catch {
            el.textContent = textVal;
          }
          el.dispatchEvent(new InputEvent('input', { bubbles: true, data: textVal, inputType: 'insertText' }));
        } else {
          setNativeValue(el, textVal);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }

        if (payload.submit) {
          setTimeout(() => triggerSmartSubmit(el), 140);
        }

        sendResponse({
          ok: true,
          data: { filled: payload.target, submitted: Boolean(payload.submit), message: `Filled "${payload.target}"` },
        });
        return;
      }

      if (action === 'scroll_page') {
        const dir = String(payload.direction || 'down');
        const amount = Math.min(Math.max(Number(payload.amount) || 600, 50), 5000);
        if (dir === 'top') window.scrollTo({ top: 0, behavior: 'smooth' });
        else if (dir === 'bottom') window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
        else if (dir === 'up') window.scrollBy({ top: -amount, behavior: 'smooth' });
        else window.scrollBy({ top: amount, behavior: 'smooth' });
        sendResponse({
          ok: true,
          data: { direction: dir, amount, message: `Scrolled page ${dir}` },
        });
        return;
      }

      sendResponse({ ok: false, error: `Unknown content action: ${action}` });
    } catch (err) {
      sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });
})();
