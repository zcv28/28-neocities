const API_BASE = 'https://gb.niki.moe';
const PAGE_SIZE = 20;
const MIN_FILL_MS = 3000;
const REQUEST_TIMEOUT_MS = 15000;
// the server forgets a code after 5 minutes
const CODE_TTL_MS = 290000;
const CODE_NOT_LOADED = 'could not load the code. press "new code" to try again.';

const $ = (id) => document.getElementById(id);
const form = $('gb-form');
const nameInput = $('gb-name');
const messageInput = $('gb-message');
const codeInput = $('gb-code');
const honeypotInput = $('gb-website');
const canvas = $('gb-captcha');
const sendButton = $('gb-send');
const statusLine = $('gb-status');
const note = $('gb-note');
const entries = $('gb-entries');
const moreButton = $('gb-more');
const refreshButton = $('gb-refresh');
const messageError = $('gb-message-error');
const codeError = $('gb-code-error');

const loadedAt = Date.now();
let challengeId = '';
let challengeAt = 0;
let challengeRequest = 0;
let challengeLoading = false;
let sending = false;
let messages = [];
let shown = 0;

// [url=...]text[/url], **bold**, __underline__, *italic*
const MARKUP = /\[url=(https?:\/\/[^\]\s]+)\]([\s\S]*?)\[\/url\]|\*\*([\s\S]+?)\*\*|__([\s\S]+?)__|\*([^*\n]+)\*/i;

function setStatus(text) {
  statusLine.textContent = text;
}

// an empty text clears the error
function setError(field, line, text) {
  line.textContent = text;
  if (text) field.setAttribute('aria-invalid', 'true');
  else field.removeAttribute('aria-invalid');
}

function fail(field, line, text) {
  setError(field, line, text);
  field.focus();
}

function request(path, options = {}) {
  return fetch(`${API_BASE}${path}`, { ...options, signal: AbortSignal.timeout?.(REQUEST_TIMEOUT_MS) });
}

// builds dom nodes only, so message text is never parsed as html
function appendMarkup(parent, text) {
  const match = MARKUP.exec(text);
  if (!match) {
    parent.append(text);
    return;
  }

  const [whole, url, label, bold, underline, italic] = match;
  const element = document.createElement(url ? 'a' : bold ? 'strong' : underline ? 'u' : 'em');
  if (url) {
    element.href = url;
    element.target = '_blank';
    element.rel = 'noopener noreferrer nofollow';
  }
  appendMarkup(element, url ? label : bold || underline || italic);

  parent.append(text.slice(0, match.index), element);
  appendMarkup(parent, text.slice(match.index + whole.length));
}

function renderEntry({ name, message, date, timestamp }) {
  const item = document.createElement('li');
  const head = document.createElement('p');
  const author = document.createElement('strong');
  const time = document.createElement('time');
  const body = document.createElement('p');

  head.className = 'entry-head';
  author.textContent = name || 'Anonymous';

  const posted = new Date(timestamp);
  if (Number.isNaN(posted.getTime())) {
    time.textContent = date || '';
  } else {
    time.dateTime = posted.toISOString();
    time.textContent = posted.toLocaleDateString('en-GB');
  }

  body.className = 'entry-body';
  appendMarkup(body, message || '');

  head.append(author, time);
  item.append(head, body);
  return item;
}

function showMore() {
  const next = messages.slice(shown, shown + PAGE_SIZE);
  entries.append(...next.map(renderEntry));
  shown += next.length;
  moreButton.hidden = shown >= messages.length;
}

async function loadMessages() {
  try {
    const response = await request('/api/messages');
    if (!response.ok) throw new Error(`messages: ${response.status}`);

    messages = (await response.json()).messages || [];
    shown = 0;
    entries.replaceChildren();
    note.textContent = messages.length ? '' : 'no messages yet.';
    note.hidden = messages.length > 0;
    showMore();
  } catch (error) {
    console.error(error);
    note.textContent = 'could not load messages.';
    note.hidden = false;
  }
}

function drawCode(code) {
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  const styles = getComputedStyle(document.documentElement);
  const color = (token) => styles.getPropertyValue(token).trim();

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = color('--surface');
  ctx.fillRect(0, 0, width, height);
  if (!code) return;

  ctx.strokeStyle = color('--border');
  for (let i = 0; i < 6; i++) {
    ctx.beginPath();
    ctx.moveTo(Math.random() * width, Math.random() * height);
    ctx.lineTo(Math.random() * width, Math.random() * height);
    ctx.stroke();
  }

  ctx.font = `bold 24px ${color('--font-mono')}`;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color('--accent');
  [...code].forEach((char, i) => {
    ctx.save();
    ctx.translate(14 + i * 26, height / 2 + (Math.random() * 6 - 3));
    ctx.rotate(Math.random() * 0.34 - 0.17);
    ctx.fillText(char, 0, 0);
    ctx.restore();
  });

  ctx.fillStyle = color('--muted');
  for (let i = 0; i < 35; i++) {
    ctx.fillRect(Math.random() * width, Math.random() * height, 1, 1);
  }
}

// resolves to true once a new code is on screen
async function loadChallenge() {
  const current = ++challengeRequest;
  challengeId = '';
  challengeLoading = true;
  codeInput.value = '';
  setError(codeInput, codeError, '');
  drawCode('');
  canvas.setAttribute('aria-label', 'bot code loading');

  try {
    const response = await request('/api/challenge');
    if (!response.ok) throw new Error(`challenge: ${response.status}`);

    const data = await response.json();
    const code = String(data.display || '').replace(/\s+/g, '');
    if (!data.challenge_id || !code) throw new Error('challenge: empty');
    if (current !== challengeRequest) return false;

    challengeId = data.challenge_id;
    challengeAt = Date.now();
    challengeLoading = false;
    drawCode(code);
    canvas.setAttribute('aria-label', `bot code: ${[...code].join(' ')}`);
    return true;
  } catch (error) {
    console.error(error);
    if (current === challengeRequest) {
      challengeLoading = false;
      canvas.setAttribute('aria-label', 'bot code not loaded');
      codeError.textContent = CODE_NOT_LOADED;
    }
    return false;
  }
}

// swaps in a new code and says why the old one is gone
async function replaceCode(reason) {
  if (await loadChallenge()) fail(codeInput, codeError, reason);
  else refreshButton.focus();
}

function wrapSelection(before, after = before) {
  const { selectionStart: start, selectionEnd: end, value } = messageInput;
  messageInput.setRangeText(before + value.slice(start, end) + after, start, end);
  messageInput.focus();
  messageInput.setSelectionRange(start + before.length, end + before.length);
}

function insertLink() {
  const raw = (prompt('link address:') || '').trim();
  if (!raw) return;

  let url;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).href;
  } catch {
    messageError.textContent = 'that link is not valid.';
    return;
  }

  const { selectionStart: start, selectionEnd: end, value } = messageInput;
  const label = value.slice(start, end).trim() || 'link';
  const safeUrl = url.replace(/\[/g, '%5B').replace(/\]/g, '%5D');
  messageInput.setRangeText(`[url=${safeUrl}]${label}[/url]`, start, end, 'end');
  messageInput.focus();
}

const FORMATS = {
  bold: () => wrapSelection('**'),
  italic: () => wrapSelection('*'),
  underline: () => wrapSelection('__'),
  link: insertLink,
};

async function submit(event) {
  event.preventDefault();
  if (sending) return;

  const message = messageInput.value.trim();
  const answer = codeInput.value.replace(/\s+/g, '').toUpperCase();

  setStatus('');
  setError(messageInput, messageError, '');

  if (!message) return fail(messageInput, messageError, 'write a message first.');
  if (challengeLoading) return setStatus('the code is still loading.');
  if (!challengeId) {
    codeError.textContent = CODE_NOT_LOADED;
    return refreshButton.focus();
  }
  if (Date.now() - challengeAt > CODE_TTL_MS) return replaceCode('the code expired. enter the new one.');
  if (answer.length !== 5) {
    return fail(codeInput, codeError, answer ? 'the code has 5 characters.' : 'enter the code shown above.');
  }
  if (Date.now() - loadedAt < MIN_FILL_MS) return setStatus('wait a few seconds before sending.');

  // aria-disabled rather than disabled, so the button keeps keyboard focus
  sending = true;
  sendButton.setAttribute('aria-disabled', 'true');
  sendButton.textContent = 'sending...';

  try {
    const response = await request('/api/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: nameInput.value.trim() || 'Anonymous',
        message,
        challenge_id: challengeId,
        challenge_answer: answer,
        website: honeypotInput.value.trim(),
      }),
    });
    const data = await response.json().catch(() => ({}));

    if (response.ok) {
      messageInput.value = '';
      setStatus('message sent.');
      await Promise.all([loadMessages(), loadChallenge()]);
    } else if (data.error === 'Wrong bot code') {
      await replaceCode('wrong code. enter the new one.');
    } else {
      setStatus(data.error ? `${data.error.toLowerCase()}.` : `could not send the message (error ${response.status}).`);
      // the server only uses up the code when saving fails
      if (response.status >= 500) await loadChallenge();
    }
  } catch (error) {
    console.error(error);
    setStatus('no answer from the guestbook. check the messages below, then try again in a minute.');
    await Promise.all([loadMessages(), loadChallenge()]);
  } finally {
    sending = false;
    sendButton.removeAttribute('aria-disabled');
    sendButton.textContent = 'send';
  }
}

form.addEventListener('submit', submit);
form.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-cmd]');
  if (!button) return;
  setError(messageInput, messageError, '');
  FORMATS[button.dataset.cmd]();
});
messageInput.addEventListener('input', () => setError(messageInput, messageError, ''));
codeInput.addEventListener('input', () => setError(codeInput, codeError, ''));
refreshButton.addEventListener('click', loadChallenge);
moreButton.addEventListener('click', showMore);

$('gb').hidden = false;
loadChallenge();
loadMessages();
