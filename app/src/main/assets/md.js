/* md.js — renderer markdown ringan + blok kode (dengan tombol salin) */
(function (g) {
  'use strict';
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  /* ---------- pewarnaan sintaks sederhana ---------- */
  const KW = 'abstract|as|async|await|break|case|catch|class|const|continue|def|default|del|do|elif|else|enum|except|export|extends|false|final|finally|fn|for|from|fun|func|function|if|implements|import|in|interface|is|lambda|let|match|new|none|null|nil|object|of|override|package|pass|private|public|raise|return|select|self|static|struct|super|switch|this|throw|true|try|type|typeof|use|val|var|void|when|where|while|with|yield';
  const STR = String.raw`("(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|\x60(?:\\.|[^\x60\\])*\x60?)`;
  const NUM = String.raw`\b(0x[\da-f]+|\d[\d_]*(?:\.\d+)?)\b`;
  const RE_SLASH = new RegExp(String.raw`(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|` + STR + '|' + NUM + '|\\b(' + KW + ')\\b', 'gi');
  const RE_HASH = new RegExp(String.raw`(#[^\n]*)|` + STR + '|' + NUM + '|\\b(' + KW + ')\\b', 'gi');
  const HASH_LANGS = /^(py|python|sh|bash|shell|zsh|yaml|yml|rb|ruby|toml|dockerfile|r|ps1|powershell|makefile|conf|ini)$/;
  const PLAIN_LANGS = /^(text|txt|plain|plaintext|output|log|diff|markdown|md)$/;

  function highlight(code, lang) {
    lang = String(lang || '').toLowerCase();
    if (!lang || PLAIN_LANGS.test(lang) || code.length > 30000) return esc(code);
    const re = HASH_LANGS.test(lang) ? RE_HASH : RE_SLASH;
    re.lastIndex = 0;
    let out = '', last = 0, m;
    while ((m = re.exec(code))) {
      out += esc(code.slice(last, m.index));
      const cls = m[1] !== undefined ? 'c' : m[2] !== undefined ? 's' : m[3] !== undefined ? 'n' : 'k';
      out += '<span class="t-' + cls + '">' + esc(m[0]) + '</span>';
      last = re.lastIndex;
      if (m[0].length === 0) re.lastIndex++;
    }
    return out + esc(code.slice(last));
  }

  function codeBlock(code, lang) {
    return '<div class="codeblock"><div class="cb-head"><span class="cb-lang">' + esc(lang || 'kode') +
      '</span><button class="cb-copy" type="button" data-copy aria-label="Salin kode">' + g.ICON.copy +
      '<span>Salin</span></button></div><pre><code>' + highlight(code, lang) + '</code></pre></div>';
  }

  /* ---------- inline ---------- */
  function inline(src) {
    const codes = [];
    let s = String(src).replace(/`([^`\n]+)`/g, (m, c) => { codes.push(c); return '\u0000' + (codes.length - 1) + '\u0000'; });
    s = esc(s)
      .replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>')
      .replace(/~~([^~\n]+?)~~/g, '<del>$1</del>')
      .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>')
      .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2">$2</a>');
    return s.replace(/\u0000(\d+)\u0000/g, (m, i) => '<code class="ic">' + esc(codes[i]) + '</code>');
  }

  /* ---------- blok ---------- */
  const RE = {
    fence: /^\s*(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/,
    h: /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/,
    hr: /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/,
    bq: /^\s*>/,
    li: /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/
  };
  const isSep = l => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
  const splitRow = l => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());

  function isStart(lines, i) {
    const l = lines[i];
    return RE.fence.test(l) || RE.h.test(l) || RE.hr.test(l) || RE.bq.test(l) || RE.li.test(l) ||
      (l.indexOf('|') >= 0 && i + 1 < lines.length && isSep(lines[i + 1]));
  }

  function listHTML(items) {
    let html = '';
    const stack = [];
    items.forEach(it => {
      const tag = it.ordered ? 'ol' : 'ul';
      while (stack.length && (it.indent < stack[stack.length - 1].indent ||
        (it.indent === stack[stack.length - 1].indent && stack[stack.length - 1].tag !== tag))) html += '</li></' + stack.pop().tag + '>';
      const top = stack[stack.length - 1];
      if (!top || it.indent > top.indent) {
        stack.push({ indent: it.indent, tag });
        html += '<' + tag + (it.ordered && it.num > 1 ? ' start="' + it.num + '"' : '') + '><li>' + inline(it.text);
      } else {
        html += '</li><li>' + inline(it.text);
      }
    });
    while (stack.length) html += '</li></' + stack.pop().tag + '>';
    return html;
  }

  function tableHTML(head, aligns, rows) {
    const cell = (tag, t, i) => '<' + tag + (aligns[i] ? ' style="text-align:' + aligns[i] + '"' : '') + '>' + inline(t) + '</' + tag + '>';
    return '<div class="tbl"><table><thead><tr>' + head.map((t, i) => cell('th', t, i)).join('') + '</tr></thead><tbody>' +
      rows.map(r => '<tr>' + head.map((_, i) => cell('td', r[i] || '', i)).join('') + '</tr>').join('') + '</tbody></table></div>';
  }

  function render(src) {
    const lines = String(src == null ? '' : src).replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let i = 0, m;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }

      if ((m = RE.fence.exec(line))) {
        const fence = m[1], lang = m[2], buf = [];
        const close = new RegExp('^\\s*' + fence[0] + '{' + fence.length + ',}\\s*$');
        i++;
        const pad = line.match(/^\s*/)[0].length;
        while (i < lines.length && !close.test(lines[i])) { buf.push(pad ? lines[i].replace(new RegExp('^ {0,' + pad + '}'), '') : lines[i]); i++; }
        i++;
        out.push(codeBlock(buf.join('\n'), lang));
        continue;
      }
      if ((m = RE.h.exec(line))) { out.push('<h' + m[1].length + '>' + inline(m[2]) + '</h' + m[1].length + '>'); i++; continue; }
      if (RE.hr.test(line)) { out.push('<hr>'); i++; continue; }

      if (RE.bq.test(line)) {
        const buf = [];
        while (i < lines.length && RE.bq.test(lines[i])) { buf.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
        out.push('<blockquote>' + render(buf.join('\n')) + '</blockquote>');
        continue;
      }

      if (RE.li.test(line)) {
        const items = [];
        while (i < lines.length) {
          const l = lines[i], mm = RE.li.exec(l);
          if (mm) {
            items.push({ indent: mm[1].replace(/\t/g, '    ').length, ordered: /\d/.test(mm[2]), num: parseInt(mm[2], 10), text: mm[3] });
            i++;
          } else if (!l.trim() && i + 1 < lines.length && RE.li.test(lines[i + 1])) {
            i++;
          } else if (l.trim() && /^\s{2,}/.test(l) && items.length && !RE.fence.test(l)) {
            items[items.length - 1].text += ' ' + l.trim();
            i++;
          } else break;
        }
        out.push(listHTML(items));
        continue;
      }

      if (line.indexOf('|') >= 0 && i + 1 < lines.length && isSep(lines[i + 1])) {
        const head = splitRow(line);
        const aligns = splitRow(lines[i + 1]).map(c => /^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : '');
        const rows = [];
        i += 2;
        while (i < lines.length && lines[i].trim() && lines[i].indexOf('|') >= 0) { rows.push(splitRow(lines[i])); i++; }
        out.push(tableHTML(head, aligns, rows));
        continue;
      }

      const buf = [line];
      i++;
      while (i < lines.length && lines[i].trim() && !isStart(lines, i)) { buf.push(lines[i]); i++; }
      out.push('<p>' + buf.map(inline).join('<br>') + '</p>');
    }
    return out.join('');
  }

  g.Md = { render, esc, codeBlock };
})(window);
