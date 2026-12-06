/* ==========================================================================
   Markdown + LaTeX renderer (shared by the public blog and the admin editor)
   - HTML in the source is always escaped (no raw HTML, no XSS)
   - Math:  $inline$  \(inline\)   $$display$$  \[display\]   (rendered by KaTeX)
   - Blocks: headings, lists (nested, ordered), blockquotes, tables, code fences,
             images / figures, horizontal rules
   ========================================================================== */
(function (root) {
  'use strict';

  const escapeHtml = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const slugify = (s) => String(s).toLowerCase().replace(/<[^>]+>/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

  // placeholder tokens (control characters never occur in escaped text)
  const TOKEN = (kind, i) => `\u0001${kind}${i}\u0002`;
  const TOKEN_RE = /\u0001([MC])(\d+)\u0002/g;

  function safeUrl(url, { image = false } = {}) {
    const u = String(url).trim();
    if (image) return /^(\/uploads\/[a-f0-9]{24}\.(png|jpg|webp|gif)|https:\/\/[^\s"'<>]+)$/i.test(u) ? u : '';
    if (/^(https?:\/\/|mailto:)[^\s"'<>]+$/i.test(u)) return u;
    if (/^(\/(?!\/)|#)[^\s"'<>]*$/.test(u)) return u;
    return '';
  }

  function renderMath(tex, display) {
    const k = root.katex;
    if (!k) return `<code class="math-fallback">${escapeHtml(tex)}</code>`;
    try {
      return k.renderToString(tex, { displayMode: display, throwOnError: false, strict: 'ignore', trust: false, output: 'htmlAndMathml' });
    } catch (e) {
      return `<code class="math-fallback">${escapeHtml(tex)}</code>`;
    }
  }

  /** Pull code + math out of the text so Markdown rules cannot corrupt them. */
  function protect(src) {
    const store = [];
    const put = (html) => { store.push(html); return store.length - 1; };
    let text = src;

    // fenced code blocks
    text = text.replace(/^[ \t]*```([\w+-]*)[^\n]*\n([\s\S]*?)\n?[ \t]*```[ \t]*$/gm, (_, lang, code) => {
      const cls = lang ? ` class="language-${escapeHtml(lang)}"` : '';
      return `\n${TOKEN('C', put(`<pre><code${cls}>${escapeHtml(code)}</code></pre>`))}\n`;
    });
    // inline code
    text = text.replace(/(`+)([^`\n][\s\S]*?[^`\n]|[^`\n])\1(?!`)/g, (_, __, code) => TOKEN('C', put(`<code>${escapeHtml(code.trim())}</code>`)));
    // escaped dollar
    text = text.replace(/\\\$/g, () => TOKEN('C', put('$')));
    // display math
    text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => `\n${TOKEN('M', put(`<div class="math-display">${renderMath(tex.trim(), true)}</div>`))}\n`);
    text = text.replace(/\\\[([\s\S]+?)\\\]/g, (_, tex) => `\n${TOKEN('M', put(`<div class="math-display">${renderMath(tex.trim(), true)}</div>`))}\n`);
    // inline math: \( … \)  and  $…$ (pandoc rules: no space inside the delimiters, no digit right after the closing $)
    text = text.replace(/\\\(([\s\S]+?)\\\)/g, (_, tex) => TOKEN('M', put(renderMath(tex.trim(), false))));
    text = text.replace(/(^|[^\w$])\$(?!\s)((?:[^$\n\\]|\\.)+?)(?<!\s)\$(?!\d)/g, (m, pre, tex) => pre + TOKEN('M', put(renderMath(tex, false))));

    return { text, store };
  }

  function inline(text) {
    let out = escapeHtml(text);
    out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g, (m, alt, url, title) => {
      const safe = safeUrl(url.replace(/&amp;/g, '&'), { image: true });
      return safe ? `<img src="${safe}" alt="${alt}" loading="lazy"${title ? ` title="${title}"` : ''} />` : m;
    });
    out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, url) => {
      const safe = safeUrl(url.replace(/&amp;/g, '&'));
      if (!safe) return m;
      const external = /^https?:/i.test(safe);
      return `<a href="${safe}"${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>${label}</a>`;
    });
    out = out.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/(^|[^\w*])\*([^*\s][^*\n]*?)\*(?!\w)/g, '$1<em>$2</em>');
    out = out.replace(/(^|[^\w])_([^_\s][^_\n]*?)_(?!\w)/g, '$1<em>$2</em>');
    out = out.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
    return out;
  }

  const isTableSep = (l) => /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(l) && l.includes('-') && l.includes('|');
  const splitRow = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());

  function render(markdown) {
    const { text, store } = protect(String(markdown || '').replace(/\r\n?/g, '\n'));
    const lines = text.split('\n');
    const html = [];
    let i = 0;

    const blockStart = (l) => /^\s{0,3}(#{1,4}\s|>|[-*+]\s|\d+[.)]\s|---+\s*$|\u0001[MC]\d+\u0002\s*$)/.test(l) || /^\s*!\[[^\]]*\]\([^)]*\)\s*$/.test(l);

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();
      if (!trimmed) { i++; continue; }

      // placeholder-only line (code block / display math)
      if (/^\u0001[MC]\d+\u0002$/.test(trimmed)) { html.push(trimmed); i++; continue; }

      // headings
      const h = trimmed.match(/^(#{1,4})\s+(.*?)\s*#*$/);
      if (h) {
        const level = Math.max(2, Math.min(h[1].length, 4)); // the post title is the page <h1>; # and ## are both section headings
        const inner = inline(h[2]);
        html.push(`<h${level} id="${slugify(h[2]) || 'section'}">${inner}</h${level}>`);
        i++; continue;
      }

      // hr
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) { html.push('<hr />'); i++; continue; }

      // image on its own line → figure
      const fig = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)$/);
      if (fig && safeUrl(fig[2], { image: true })) {
        const cap = fig[3] || fig[1];
        html.push(`<figure><img src="${safeUrl(fig[2], { image: true })}" alt="${escapeHtml(fig[1])}" loading="lazy" />${cap ? `<figcaption>${inline(cap)}</figcaption>` : ''}</figure>`);
        i++; continue;
      }

      // blockquote
      if (/^\s{0,3}>/.test(line)) {
        const buf = [];
        while (i < lines.length && /^\s{0,3}>/.test(lines[i])) { buf.push(lines[i].replace(/^\s{0,3}>\s?/, '')); i++; }
        html.push(`<blockquote>${render(buf.join('\n').replace(/\u0001([MC])(\d+)\u0002/g, (_, k, n) => store[n]))}</blockquote>`);
        continue;
      }

      // table
      if (trimmed.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        const head = splitRow(trimmed);
        const aligns = splitRow(lines[i + 1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : ''));
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) { rows.push(splitRow(lines[i])); i++; }
        const cell = (tag, c, n) => `<${tag}${aligns[n] ? ` style="text-align:${aligns[n]}"` : ''}>${inline(c)}</${tag}>`;
        html.push(`<div class="table-wrap"><table><thead><tr>${head.map((c, n) => cell('th', c, n)).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${head.map((_, n) => cell('td', r[n] || '', n)).join('')}</tr>`).join('')}</tbody></table></div>`);
        continue;
      }

      // lists (nested by indentation)
      if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
        const items = [];
        while (i < lines.length && (/^\s*([-*+]|\d+[.)])\s+/.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
          const m = lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
          if (m) items.push({ depth: Math.floor(m[1].replace(/\t/g, '  ').length / 2), ordered: /\d/.test(m[2]), text: m[3] });
          else items[items.length - 1].text += ' ' + lines[i].trim();
          i++;
        }
        const stack = [];
        let out = '';
        for (const it of items) {
          const depth = Math.min(it.depth, stack.length);
          while (stack.length > depth + 1) out += `</li></${stack.pop()}>`;
          if (stack.length === depth + 1) out += '</li>';
          else { const tag = it.ordered ? 'ol' : 'ul'; stack.push(tag); out += `<${tag}>`; }
          out += `<li>${inline(it.text)}`;
        }
        while (stack.length) out += `</li></${stack.pop()}>`;
        html.push(out);
        continue;
      }

      // paragraph
      const para = [trimmed];
      i++;
      while (i < lines.length && lines[i].trim() && !blockStart(lines[i]) && !(lines[i].includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1]))) {
        para.push(lines[i].trim());
        i++;
      }
      html.push(`<p>${inline(para.join(' '))}</p>`);
    }

    return html.join('\n').replace(TOKEN_RE, (_, kind, n) => store[Number(n)]);
  }

  root.SPMarkdown = { render, escapeHtml, slugify };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SPMarkdown;
})(typeof window !== 'undefined' ? window : globalThis);
