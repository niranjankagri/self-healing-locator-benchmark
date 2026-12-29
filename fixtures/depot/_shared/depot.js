// Behaviour shared by both releases of the Depot console. Each page binds its own controls with these helpers.
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

/** Binds a handler; clicks never trigger the browser's own form submit or link navigation. */
function on(selector, handler, event = 'click') {
  for (const element of $$(selector)) {
    element.addEventListener(event, (e) => {
      if (event === 'click' && element.type !== 'checkbox') e.preventDefault();
      handler(element);
    });
  }
}

async function send(method, path, body) {
  const response = await fetch(path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  // Read the answer, as any real client does: a browser reports a request as finished only then
  return response.json();
}

/** Shows a confirmation in the page's status region. */
function say(message) {
  $('#status').textContent = message;
}

/** Binds a click that calls the API and confirms it. `path` and `body` may be functions of the clicked element. */
function act(selector, method, path, body, message) {
  on(selector, async (element) => {
    const value = (v) => (typeof v === 'function' ? v(element) : v);
    await send(method, value(path), value(body));
    if (message) say(message);
  });
}

const go = (path) => location.assign(path);
const formData = (selector) => Object.fromEntries(new FormData($(selector)));
const toggle = (element) =>
  element.setAttribute('aria-checked', String(element.getAttribute('aria-checked') !== 'true'));
