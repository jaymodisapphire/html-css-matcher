const cheerio = require('cheerio');

/* ---------- dynamic-field tokens ---------- */
const TOKEN_RES = [
  /\{\{[\s\S]*?\}\}/g,        // {{ name }}  (Handlebars / Jinja / Angular)
  /\{%[\s\S]*?%\}/g,          // {% if %}
  /<\?[\s\S]*?\?>/g,          // <?php ... ?>
  /<%[\s\S]*?%>/g,            // <%= ... %>  (ASP / JSP / EJS)
  /\$\{[^}]*\}/g,             // ${name}
  /\{\$[^}]*\}/g,             // {$name}  (Smarty)
  /\[\[[\s\S]*?\]\]/g,        // [[name]]
  /@\{[^}]*\}/g,              // @{name}
  /#\{[^}]*\}/g,              // #{name}
  /\{[A-Za-z_][\w.\-:]*\}/g   // {name}
];

const stripStyle = (h) => h.replace(/<style[\s\S]*?<\/style>/gi, '');

function tokens(html) {
  const h = stripStyle(html);
  const out = [];
  for (const re of TOKEN_RES) {
    const m = h.match(re);
    if (m) out.push(...m.map((s) => s.replace(/\s+/g, ' ')));
  }
  return out.sort();
}

function multisetDiff(a, b) {
  const m = new Map();
  for (const x of a) m.set(x, (m.get(x) || 0) + 1);
  for (const x of b) m.set(x, (m.get(x) || 0) - 1);
  const missing = [], extra = [];
  for (const [k, v] of m) {
    if (v > 0) missing.push(k);
    else if (v < 0) extra.push(k);
  }
  return { missing, extra };
}

function textOf(html) {
  const $ = cheerio.load(html);
  $('style,script').remove();
  return $.root().text().replace(/\s+/g, ' ').trim();
}

const IGNORED_TAGS = new Set(['style', 'script', 'colgroup', 'col']);

function tagSeq(html) {
  const $ = cheerio.load(html);
  const seq = [];
  $('body *').each((i, el) => {
    if (!IGNORED_TAGS.has(el.tagName)) seq.push(el.tagName);
  });
  return seq;
}

const SIG_ATTRS = ['name', 'id', 'value', 'href', 'src', 'action', 'for', 'type', 'alt', 'title',
  'colspan', 'rowspan', 'onclick', 'target', 'method', 'placeholder', 'checked', 'selected', 'disabled', 'readonly'];

function attrSig(html) {
  const $ = cheerio.load(html);
  const out = [];
  $('body *').each((i, el) => {
    for (const a of SIG_ATTRS) {
      if (el.attribs && el.attribs[a] !== undefined) out.push(`${el.tagName}|${a}=${el.attribs[a]}`);
    }
  });
  return out.sort();
}

/* ---------- checks that must ALWAYS pass (nothing of the user's content changes) ---------- */
function checkTokens(original, output) {
  const { missing, extra } = multisetDiff(tokens(original), tokens(output));
  const p = [];
  if (missing.length) p.push(`Dynamic fields missing or altered: ${missing.slice(0, 8).join('  |  ')}`);
  if (extra.length) p.push(`Unexpected dynamic-looking tokens added: ${extra.slice(0, 8).join('  |  ')}`);
  return p;
}

function checkUntouched(original, output) {
  const p = [];
  const ta = textOf(original), tb = textOf(output);
  if (ta !== tb) {
    let i = 0;
    while (i < ta.length && ta[i] === tb[i]) i++;
    p.push(`Visible text changed near: "…${ta.slice(Math.max(0, i - 25), i + 40)}…" vs "…${tb.slice(Math.max(0, i - 25), i + 40)}…"`);
  }
  if (tagSeq(original).join(',') !== tagSeq(output).join(',')) {
    p.push('HTML tag structure changed (an element was added, removed or reordered). Do NOT change structure — put it in <proposed_changes> instead.');
  }
  const { missing, extra } = multisetDiff(attrSig(original), attrSig(output));
  if (missing.length || extra.length) {
    p.push(`Functional attributes changed (name/id/value/href/src/colspan…): ${[...missing, ...extra].slice(0, 6).join('  |  ')}`);
  }
  return p;
}

/* ---------- layout rules the user asked for ---------- */
const styleOf = (el) => ((el.attribs && el.attribs.style) || '').toLowerCase().replace(/\s+/g, '');
const widthFromStyle = (s) => {
  const m = /(?:^|;)width:([^;]+)/.exec(s);
  return m ? m[1] : null;
};

function checkRules(html, W) {
  const $ = cheerio.load(html);
  const issues = [];

  // body margin / padding 0
  const bs = styleOf($('body')[0] || {});
  if (!/margin:0(px)?(;|$)/.test(bs) || !/padding:0(px)?(;|$)/.test(bs)) {
    issues.push('<body> must have inline style="margin:0;padding:0;..." exactly.');
  }

  // main table
  const tops = $('body table').filter((i, el) => $(el).parents('table').length === 0);
  const main = tops.first();
  if (!main.length) {
    issues.push('No <table> found in body.');
    return issues;
  }
  const mw = widthFromStyle(styleOf(main[0]));
  const attrW = (main.attr('width') || '').trim();
  const okMain = mw === `${W}px` || (!mw && attrW === String(W));
  if (!okMain) issues.push(`Main (outermost) table width must be exactly ${W}px (style="width:${W}px" and width="${W}").`);

  // inner widths must be %
  const bad = [];
  main.find('*').each((i, el) => {
    const sw = widthFromStyle(styleOf(el));
    const aw = ((el.attribs && el.attribs.width) || '').trim().toLowerCase();
    for (const v of [sw, aw]) {
      if (v && v !== 'auto' && !v.endsWith('%')) bad.push(`<${el.tagName}> width "${v}"`);
    }
  });
  if (bad.length) issues.push(`Elements inside the main table must use % widths only. Fix: ${bad.slice(0, 12).join(', ')}`);

  // <style> rules giving px width to inner elements, or banned layout props
  const css = $('style').map((i, e) => $(e).text()).get().join('\n');
  const re = /([^{}@]+)\{([^}]*)\}/g;
  let m;
  const cssBad = [];
  while ((m = re.exec(css))) {
    const sel = m[1].trim();
    const decl = m[2].toLowerCase().replace(/\s+/g, '');
    const w = /(?:^|;)width:([^;]+)/.exec(decl);
    if (w && !w[1].endsWith('%') && w[1] !== 'auto') {
      try {
        $(sel).each((i, el) => {
          if (el !== main[0] && main.find(el).length) cssBad.push(`${sel} { width:${w[1]} }`);
        });
      } catch (e) { /* ignore selector errors */ }
    }
  }
  if (cssBad.length) issues.push(`CSS gives non-% width to inner elements: ${[...new Set(cssBad)].slice(0, 8).join(' ; ')}`);

  const all = css.toLowerCase() + ' ' + $('[style]').map((i, e) => styleOf(e)).get().join(' ');
  if (/display:(flex|grid|inline-flex|inline-grid)|float:(left|right)|position:(absolute|fixed)/.test(all.replace(/\s+/g, ''))) {
    issues.push('Layout must be table-only: remove flex/grid/float/absolute/fixed positioning.');
  }
  return issues;
}

module.exports = { tokens, checkTokens, checkUntouched, checkRules, textOf, tagSeq };
