'use strict';
/**
 * Server-side rendering of reader comments.
 *
 * Comments are stored as Markdown and rendered here with the same renderer the
 * browser uses (public/markdown.js, which escapes every character of input and
 * only ever emits tags it builds itself). As defence in depth the result is then
 * checked against a strict tag/attribute allowlist; anything unexpected makes
 * the comment fall back to escaped plain text. The browser never decides what
 * HTML other readers see.
 */
const path = require('node:path');

// KaTeX + the shared renderer are UMD bundles that attach to globalThis.
if (!globalThis.katex) {
  try { globalThis.katex = require(path.join(__dirname, '..', '..', 'public', 'vendor', 'katex', 'katex.min.js')); } catch { /* math falls back to code */ }
}
const md = require(path.join(__dirname, '..', '..', 'public', 'markdown.js'));

const TEXT_TAGS = ['p', 'br', 'strong', 'em', 'del', 'code', 'pre', 'blockquote', 'ul', 'ol', 'li', 'a', 'h4', 'hr', 'div', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'span'];
const MATH_TAGS = ['math', 'semantics', 'mrow', 'mi', 'mo', 'mn', 'ms', 'mtext', 'mspace', 'msup', 'msub', 'msubsup', 'mfrac', 'msqrt', 'mroot', 'mover', 'munder', 'munderover', 'mtable', 'mtr', 'mtd', 'mstyle', 'mpadded', 'menclose', 'mphantom', 'annotation', 'svg', 'path', 'line', 'rect', 'g'];
const ALLOWED_TAGS = new Set([...TEXT_TAGS, ...MATH_TAGS]);
const ALLOWED_ATTRS = new Set([
  'class', 'style', 'href', 'target', 'rel', 'data-lang', 'aria-hidden',
  // MathML / SVG emitted by KaTeX
  'xmlns', 'encoding', 'mathvariant', 'stretchy', 'fence', 'separator', 'lspace', 'rspace', 'accent', 'accentunder',
  'linethickness', 'columnalign', 'rowspacing', 'columnspacing', 'rowalign', 'scriptlevel', 'displaystyle', 'display',
  'minsize', 'maxsize', 'width', 'height', 'depth', 'voffset', 'notation', 'movablelimits', 'symmetric', 'largeop',
  'viewbox', 'preserveaspectratio', 'd', 'x', 'y', 'x1', 'x2', 'y1', 'y2', 'stroke-width',
]);
const TAG_RE = /<\/?([a-zA-Z][a-zA-Z0-9]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)\s*\/?>/g;
const ATTR_RE = /([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g;

function isSafeHtml(html) {
  // Anything that looks like markup but is not a well-formed allowed tag is unsafe.
  if (/<!--|<!\[CDATA|<\?/i.test(html)) return false;
  const stripped = html.replace(TAG_RE, (whole, name, attrs) => {
    if (!ALLOWED_TAGS.has(name.toLowerCase())) throw new Error(`tag:${name}`);
    let m;
    ATTR_RE.lastIndex = 0;
    while ((m = ATTR_RE.exec(attrs)) !== null) {
      const attr = m[1].toLowerCase();
      const value = m[2] !== undefined ? m[2] : (m[3] || '');
      if (!ALLOWED_ATTRS.has(attr) || attr.startsWith('on')) throw new Error(`attr:${attr}`);
      if (attr === 'href' && !md.safeUrl(value.replace(/&amp;/g, '&'))) throw new Error('href');
      if (attr === 'style' && /url\s*\(|expression|javascript:|@import|behavior|[<>\\]/i.test(value)) throw new Error('style');
      if (attr === 'target' && value !== '_blank') throw new Error('target');
    }
    return '';
  });
  // After removing allowed tags, no raw angle brackets may remain.
  return !/[<>]/.test(stripped);
}

function safeCheck(html) {
  try { return isSafeHtml(html); } catch { return false; }
}

const cache = new Map(); // `${id}:${updatedAt}` -> html (bounded LRU)
const CACHE_MAX = 2000;

function plainFallback(content) {
  return `<p class="cmt-plain">${md.escapeHtml(content).replace(/\n/g, '<br />')}</p>`;
}

/** Renders comment Markdown to vetted HTML. `key` (id + revision) enables caching. */
function renderComment(content, key) {
  if (key && cache.has(key)) {
    const v = cache.get(key); cache.delete(key); cache.set(key, v);
    return v;
  }
  let html;
  try { html = md.render(content, { mode: 'comment' }); } catch { html = ''; }
  if (!html || !safeCheck(html)) {
    if (html) console.warn('[discussions] rendered comment failed the HTML allowlist; using plain text');
    html = plainFallback(content);
  }
  if (key) {
    cache.set(key, html);
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  }
  return html;
}

module.exports = { renderComment, isSafeHtml: safeCheck, markdown: md };
