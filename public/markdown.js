/* ==========================================================================
   Markdown + LaTeX renderer (shared by the blog, the admin editor, reader
   comments in the browser, and the server, which renders comments itself)
   - HTML in the source is always escaped (no raw HTML, no XSS)
   - Math:  $inline$  \(inline\)   $$display$$  \[display\]   (rendered by KaTeX)
   - Blocks: headings, lists (nested, ordered), blockquotes, tables, code fences
             (with syntax highlighting), images / figures, horizontal rules
   - render(md, { mode: 'comment' }) is the reader-comment dialect: headings get
     no anchors, images become plain links, links are rel="nofollow ugc".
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
      return k.renderToString(tex, { displayMode: display, throwOnError: false, strict: 'ignore', trust: false, output: 'htmlAndMathml', maxSize: 20, maxExpand: 200 });
    } catch (e) {
      return `<code class="math-fallback">${escapeHtml(tex)}</code>`;
    }
  }

  /* ------------------------------------------------------------------------
     Syntax highlighting: a small tokenizer per language family. Every token is
     escaped and wrapped in a span with a fixed class name, so the output can
     only contain <span class="tk-…">.
     ------------------------------------------------------------------------ */
  const words = (s) => new Set(s.split(/\s+/).filter(Boolean));
  const C_KW = 'auto break case char const continue default do double else enum extern float for goto if inline int long register restrict return short signed sizeof static struct switch typedef union unsigned void volatile while bool true false NULL';
  const CPP_KW = `${C_KW} alignas alignof asm catch char8_t char16_t char32_t class co_await co_return co_yield concept consteval constexpr constinit const_cast decltype delete dynamic_cast explicit export final friend module import mutable namespace new noexcept nullptr operator override private protected public reinterpret_cast requires static_assert static_cast template this thread_local throw try typeid typename using virtual wchar_t __global__ __device__ __host__ __shared__ __restrict__`;
  const LANGS = {
    c: { kw: words(C_KW), line: '//', block: true, pp: true },
    cpp: { kw: words(CPP_KW), line: '//', block: true, pp: true },
    rust: { kw: words('as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while'), line: '//', block: true },
    go: { kw: words('break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var true false nil'), line: '//', block: true },
    java: { kw: words('abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for if implements import instanceof int interface long native new package private protected public return short static super switch synchronized this throw throws try void volatile while true false null var record'), line: '//', block: true },
    js: { kw: words('async await break case catch class const continue debugger default delete do else export extends finally for from function if import in instanceof let new of return static super switch this throw try typeof var void while with yield true false null undefined interface type enum implements readonly as'), line: '//', block: true, tpl: true },
    py: { kw: words('and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield True False None self'), hash: true, triple: true },
    sh: { kw: words('if then else elif fi for while until do done case esac in function return export local readonly declare sudo echo cd'), hash: true },
    sql: { kw: words('select from where and or not insert into values update set delete create table index view primary key foreign references on join left right inner outer group by order having limit offset as distinct union all null is in exists between like case when then else end begin commit rollback grant revoke alter drop if returns language trigger function with'), dash: true, block: true, ci: true },
    json: { kw: words('true false null') },
  };
  const ALIAS = { h: 'c', 'c++': 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp', cu: 'cpp', cuda: 'cpp', rs: 'rust', golang: 'go', javascript: 'js', jsx: 'js', mjs: 'js', ts: 'js', tsx: 'js', typescript: 'js', node: 'js', python: 'py', python3: 'py', bash: 'sh', shell: 'sh', zsh: 'sh', console: 'sh', shellscript: 'sh', psql: 'sql', postgres: 'sql', postgresql: 'sql', jsonc: 'json' };

  function highlight(code, lang) {
    const id = ALIAS[lang] || lang;
    if (id === 'diff') {
      return code.split('\n').map((l) => {
        const cls = /^\+/.test(l) ? 'tk-add' : /^-/.test(l) ? 'tk-del' : /^@@/.test(l) ? 'tk-kw' : '';
        return cls ? `<span class="${cls}">${escapeHtml(l)}</span>` : escapeHtml(l);
      }).join('\n');
    }
    const L = LANGS[id];
    if (!L) return escapeHtml(code);
    const parts = [];
    if (L.block) parts.push('\\/\\*[\\s\\S]*?(?:\\*\\/|$)');
    if (L.line) parts.push('\\/\\/[^\\n]*');
    if (L.hash) parts.push('#[^\\n]*');
    if (L.dash) parts.push('--[^\\n]*');
    if (L.triple) parts.push('"""[\\s\\S]*?(?:"""|$)', "'''[\\s\\S]*?(?:'''|$)");
    if (L.pp) parts.push('^[ \\t]*#[ \\t]*[a-z]+[^\\n]*');
    parts.push('"(?:[^"\\\\\\n]|\\\\.)*"?', "'(?:[^'\\\\\\n]|\\\\.)*'?");
    if (L.tpl) parts.push('`(?:[^`\\\\]|\\\\.)*`?');
    parts.push('\\b(?:0[xX][0-9a-fA-F\']+|0[bB][01\']+|\\d[\\d\']*(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)[uUlLfF]*\\b', '[A-Za-z_$][\\w$]*', '\\n', '[ \\t\\r\\f\\v]+', '.');
    const re = new RegExp(parts.join('|'), 'gm');
    let out = '';
    let m;
    while ((m = re.exec(code)) !== null) {
      const t = m[0];
      if (!t) { re.lastIndex += 1; continue; }
      const c0 = t[0];
      let cls = '';
      if ((L.block && t.startsWith('/*')) || (L.line && t.startsWith('//')) || (L.dash && t.startsWith('--'))) cls = 'tk-com';
      else if (L.pp && t.length > 1 && /^[ \t]*#/.test(t)) cls = 'tk-inc';
      else if (c0 === '#' && L.hash) cls = 'tk-com';
      else if (c0 === '"' || c0 === "'" || c0 === '`') cls = 'tk-str';
      else if (/^\d/.test(t)) cls = 'tk-num';
      else if (/^[A-Za-z_$]/.test(t)) {
        const key = L.ci ? t.toLowerCase() : t;
        if (L.kw.has(key)) cls = 'tk-kw';
        else if (/^\s*\(/.test(code.slice(re.lastIndex, re.lastIndex + 40)) && id !== 'json' && id !== 'sql') cls = 'tk-fn';
        else if (id !== 'sh' && id !== 'sql' && (/^[A-Z][a-z0-9]\w*$/.test(t) || /_t$/.test(t))) cls = 'tk-ty';
      }
      out += cls ? `<span class="${cls}">${escapeHtml(t)}</span>` : escapeHtml(t);
    }
    return out;
  }

  function codeBlock(lang, code) {
    const l = String(lang || '').toLowerCase().replace(/[^\w+#-]/g, '').slice(0, 20);
    const cls = l ? ` class="language-${escapeHtml(l)}"` : '';
    const label = l ? ` data-lang="${escapeHtml(l)}"` : '';
    return `<pre${label}><code${cls}>${l ? highlight(code, l) : escapeHtml(code)}</code></pre>`;
  }

  /** Pull code + math out of the text so Markdown rules cannot corrupt them. */
  function protect(src) {
    const store = [];
    const put = (html) => { store.push(html); return store.length - 1; };
    let text = src;

    // fenced code blocks
    text = text.replace(/^[ \t]*```([\w+#-]*)[^\n]*\n([\s\S]*?)\n?[ \t]*```[ \t]*$/gm, (_, lang, code) => `\n${TOKEN('C', put(codeBlock(lang, code)))}\n`);
    // inline code
    text = text.replace(/(`+)([^`\n][\s\S]*?[^`\n]|[^`\n])\1(?!`)/g, (m, ticks, code) => (ticks.length >= 3 && code.includes('\n') ? m : TOKEN('C', put(`<code>${escapeHtml(code.trim())}</code>`))));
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

  function inline(text, opts) {
    const comment = opts.mode === 'comment';
    let out = escapeHtml(text);
    out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g, (m, alt, url, title) => {
      const safe = safeUrl(url.replace(/&amp;/g, '&'), { image: true });
      if (!safe) return m;
      if (comment) return `<a href="${safe}" target="_blank" rel="nofollow ugc noopener noreferrer">${alt || 'image'}</a>`;
      return `<img src="${safe}" alt="${alt}" loading="lazy"${title ? ` title="${title}"` : ''} />`;
    });
    out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, url) => {
      const safe = safeUrl(url.replace(/&amp;/g, '&'));
      if (!safe) return m;
      const external = /^https?:/i.test(safe);
      const rel = comment ? ' rel="nofollow ugc noopener noreferrer"' : ' rel="noopener noreferrer"';
      return `<a href="${safe}"${external ? ` target="_blank"${rel}` : ''}>${label}</a>`;
    });
    if (comment) {
      // bare https links (common in comments); never inside an existing tag or attribute
      out = out.replace(/(^|[\s(])(https:\/\/[^\s<"']+[^\s<"'.,;:!?)\]])/g, (m, pre, url) => {
        const safe = safeUrl(url.replace(/&amp;/g, '&'));
        return safe ? `${pre}<a href="${url}" target="_blank" rel="nofollow ugc noopener noreferrer">${url}</a>` : m;
      });
    }
    out = out.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/(^|[^\w*])\*([^*\s][^*\n]*?)\*(?!\w)/g, '$1<em>$2</em>');
    out = out.replace(/(^|[^\w])_([^_\s][^_\n]*?)_(?!\w)/g, '$1<em>$2</em>');
    out = out.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
    return out;
  }

  const isTableSep = (l) => /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(l) && l.includes('-') && l.includes('|');
  const splitRow = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());

  /** Block-level pass over already-protected lines. Placeholders survive and are filled in once at the end. */
  function blocks(lines, opts) {
    const comment = opts.mode === 'comment';
    const html = [];
    let i = 0;

    const blockStart = (l) => /^\s{0,3}(#{1,4}\s|>|[-*+]\s|\d+[.)]\s|---+\s*$|```|\u0001[MC]\d+\u0002\s*$)/.test(l) || /^\s*!\[[^\]]*\]\([^)]*\)\s*$/.test(l);

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();
      if (!trimmed) { i++; continue; }

      // placeholder-only line (code block / display math)
      if (/^\u0001[MC]\d+\u0002$/.test(trimmed)) { html.push(trimmed); i++; continue; }

      // a code fence that protect() could not see (e.g. inside a blockquote)
      const fence = trimmed.match(/^```([\w+#-]*)/);
      if (fence) {
        const buf = [];
        i++;
        while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) { buf.push(lines[i]); i++; }
        i++;
        html.push(codeBlock(fence[1], buf.join('\n').replace(TOKEN_RE, (_, k, n) => opts.raw[Number(n)] || '')));
        continue;
      }

      // headings
      const h = trimmed.match(/^(#{1,4})\s+(.*?)\s*#*$/);
      if (h) {
        if (comment) { html.push(`<h4>${inline(h[2], opts)}</h4>`); i++; continue; }
        const level = Math.max(2, Math.min(h[1].length, 4)); // the post title is the page <h1>; # and ## are both section headings
        html.push(`<h${level} id="${slugify(h[2]) || 'section'}">${inline(h[2], opts)}</h${level}>`);
        i++; continue;
      }

      // hr
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) { html.push('<hr />'); i++; continue; }

      // image on its own line → figure
      const fig = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)$/);
      if (!comment && fig && safeUrl(fig[2], { image: true })) {
        const cap = fig[3] || fig[1];
        html.push(`<figure><img src="${safeUrl(fig[2], { image: true })}" alt="${escapeHtml(fig[1])}" loading="lazy" />${cap ? `<figcaption>${inline(cap, opts)}</figcaption>` : ''}</figure>`);
        i++; continue;
      }

      // blockquote (rendered recursively; placeholders inside it are kept intact)
      if (/^\s{0,3}>/.test(line)) {
        const buf = [];
        while (i < lines.length && /^\s{0,3}>/.test(lines[i])) { buf.push(lines[i].replace(/^\s{0,3}>\s?/, '')); i++; }
        if (opts.depth < 4) html.push(`<blockquote>${blocks(buf, { ...opts, depth: opts.depth + 1 })}</blockquote>`);
        else html.push(`<blockquote><p>${inline(buf.join(' '), opts)}</p></blockquote>`);
        continue;
      }

      // table
      if (trimmed.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        const head = splitRow(trimmed);
        const aligns = splitRow(lines[i + 1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : ''));
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) { rows.push(splitRow(lines[i])); i++; }
        const cell = (tag, c, n) => `<${tag}${aligns[n] ? ` style="text-align:${aligns[n]}"` : ''}>${inline(c, opts)}</${tag}>`;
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
          out += `<li>${inline(it.text, opts)}`;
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
      html.push(`<p>${inline(para.join(comment ? '\n' : ' '), opts).replace(/\n/g, comment ? '<br />' : ' ')}</p>`);
    }
    return html.join('\n');
  }

  function render(markdown, options) {
    const opts = { mode: (options && options.mode) || 'post', depth: 0 };
    const { text, store } = protect(String(markdown || '').replace(/\r\n?/g, '\n').replace(/[\u0001\u0002]/g, ''));
    // raw text for fences re-assembled inside blockquotes: unwrap inline-code placeholders back to their source
    opts.raw = store.map((h) => (/^<code>/.test(h) ? h.replace(/^<code>|<\/code>$/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&') : ''));
    return blocks(text.split('\n'), opts).replace(TOKEN_RE, (_, kind, n) => store[Number(n)]);
  }

  root.SPMarkdown = { render, escapeHtml, slugify, highlight, safeUrl };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SPMarkdown;
})(typeof window !== 'undefined' ? window : globalThis);
