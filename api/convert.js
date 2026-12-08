const { checkTokens, checkUntouched, checkRules } = require('../lib/validate');

const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
const TOTAL_MS = 56000; // Vercel function limit is 60s
const MAX_ATTEMPTS = 3;

const SYSTEM = `You are a pixel-accurate HTML/CSS styling engine for TABLE-BASED layouts (email / ERP / school-document style templates).

You receive (1) a reference IMAGE of the target design and (2) the user's HTML. Your job: add CSS so the HTML renders as close to the image as possible.

ABSOLUTE RULES
1. NEVER change content. Do not edit, add, remove, reorder or retype any text, any dynamic field/placeholder (e.g. {{name}}, {$x}, <?php ?>, <%= %>, [[x]], \${x}), any attribute such as name/id/value/href/src/colspan/rowspan/onclick, nor any tag. Copy them byte-for-byte.
2. Only add presentation: inline style="" attributes and/or ONE <style> block, plus presentational table attributes (bgcolor, align, valign, cellpadding, cellspacing, border, width). Both internal and inline CSS are fine.
3. Layout is TABLE-ONLY. Never use flex, grid, float or absolute/fixed positioning. Use table / tr / td structure that already exists.
4. <body> must carry style="margin:0;padding:0;" (you may add background/font there too).
5. The outermost (main) table gets the width the user gives, in px, written BOTH as width="N" and style="width:Npx;". Use margin:0 auto on it if the design is centered.
6. EVERY element inside the main table (nested tables, td, th, img, input, etc.) may only have widths in % (e.g. width="50%", style="width:100%"). No px widths inside. Heights, padding, borders, font-size may be px.
7. Match the image closely: background colours, text colours, font family (use a sensible web-safe stack), font sizes and weights, borders and border colours, cell padding, alignment, row heights, column width proportions (as %), header/footer bands, zebra rows, etc. Estimate hex colours carefully from the image.
8. If the image can only be matched by a STRUCTURAL change (adding/removing/merging/reordering elements, changing text, adding a spacer row, wrapping something, etc.) DO NOT do it. Leave the HTML untouched for that part and list it under <proposed_changes>. The user will approve or reject each one.

OUTPUT FORMAT (exactly, nothing else outside these tags):
<html_output>
...complete HTML document...
</html_output>
<proposed_changes>
[{"id":"c1","description":"short, concrete change","reason":"why the image needs it"}]
</proposed_changes>
Use [] when no structural change is needed.`;

function parseOut(t) {
  const h = /<html_output>([\s\S]*?)<\/html_output>/.exec(t);
  const c = /<proposed_changes>([\s\S]*?)<\/proposed_changes>/.exec(t);
  let html = h ? h[1].trim() : null;
  if (html) html = html.replace(/^```(?:html)?\s*/i, '').replace(/```\s*$/, '').trim();
  let changes = [];
  if (c) {
    try {
      const raw = c[1].trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) changes = parsed.filter((x) => x && x.id && x.description);
    } catch (e) { /* ignore */ }
  }
  return { html, changes };
}


/* ================= providers ================= */
const PROVIDERS = ['gemini', 'mistral', 'anthropic'];
const KEY_ENV = { gemini: 'GEMINI_API_KEY', mistral: 'MISTRAL_API_KEY', anthropic: 'ANTHROPIC_API_KEY' };
const DEFAULT_MODEL = {
  gemini: process.env.GEMINI_MODEL || 'gemini-2.5-pro',
  mistral: process.env.MISTRAL_MODEL || 'mistral-small-latest',
  anthropic: MODEL
};

// Keys saved in Vercel env (fallback when the browser sends none)
function envChain() {
  const order = [(process.env.AI_PROVIDER || '').toLowerCase(), ...PROVIDERS];
  const seen = new Set(), out = [];
  for (const pv of order) {
    if (!PROVIDERS.includes(pv) || seen.has(pv)) continue;
    seen.add(pv);
    const key = process.env[KEY_ENV[pv]];
    if (key) out.push({ id: 'env-' + pv, provider: pv, key, model: DEFAULT_MODEL[pv], label: `${pv} (server key)` });
  }
  return out;
}

// Keys sent from the browser, in the user's priority order
function userChain(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((p) => p && PROVIDERS.includes(p.provider) && typeof p.key === 'string' && p.key.trim().length > 8)
    .slice(0, 12)
    .map((p, i) => ({
      id: String(p.id || `u${i}`),
      provider: p.provider,
      key: p.key.trim(),
      model: (p.model || '').trim() || DEFAULT_MODEL[p.provider],
      label: (p.label || '').trim() || `${p.provider} …${p.key.trim().slice(-4)}`
    }));
}

function toGeminiContents(messages) {
  return messages.map((m) => {
    const blocks = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content;
    const parts = blocks.map((b) =>
      b.type === 'image' ? { inline_data: { mime_type: b.source.media_type, data: b.source.data } } : { text: b.text }
    );
    return { role: m.role === 'assistant' ? 'model' : 'user', parts };
  });
}

function toMistralMessages(messages) {
  const out = [{ role: 'system', content: SYSTEM }];
  for (const m of messages) {
    if (typeof m.content === 'string') { out.push({ role: m.role, content: m.content }); continue; }
    out.push({
      role: m.role,
      content: m.content.map((b) =>
        b.type === 'image'
          ? { type: 'image_url', image_url: `data:${b.source.media_type};base64,${b.source.data}` }
          : { type: 'text', text: b.text }
      )
    });
  }
  return out;
}

async function post(url, headers, body, signal) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal });
  let data = {};
  try { data = await r.json(); } catch (e) { /* non-json */ }
  if (!r.ok) {
    const msg = (data && (data.error && (data.error.message || data.error))) || data.message || `HTTP ${r.status}`;
    throw Object.assign(new Error(typeof msg === 'string' ? msg : JSON.stringify(msg)), { status: r.status });
  }
  return data;
}

async function callProvider(p, messages, signal) {
  if (p.provider === 'gemini') {
    const d = await post(
      `https://generativelanguage.googleapis.com/v1beta/models/${p.model}:generateContent`,
      { 'x-goog-api-key': p.key },
      { systemInstruction: { parts: [{ text: SYSTEM }] }, contents: toGeminiContents(messages), generationConfig: { temperature: 0.2, maxOutputTokens: 16000 } },
      signal
    );
    const c = (d.candidates || [])[0];
    if (!c) throw new Error('Empty response (safety block?)');
    return { text: ((c.content && c.content.parts) || []).map((x) => x.text || '').join(''), truncated: c.finishReason === 'MAX_TOKENS' };
  }
  if (p.provider === 'mistral') {
    const d = await post(
      'https://api.mistral.ai/v1/chat/completions',
      { authorization: `Bearer ${p.key}` },
      { model: p.model, messages: toMistralMessages(messages), temperature: 0.2, max_tokens: 16000 },
      signal
    );
    const c = (d.choices || [])[0];
    if (!c) throw new Error('Empty response');
    return { text: c.message.content || '', truncated: c.finish_reason === 'length' };
  }
  const d = await post(
    'https://api.anthropic.com/v1/messages',
    { 'x-api-key': p.key, 'anthropic-version': '2023-06-01' },
    { model: p.model, max_tokens: 12000, system: SYSTEM, messages },
    signal
  );
  return {
    text: (d.content || []).filter((b) => b.type === 'text').map((b) => b.text).join(''),
    truncated: d.stop_reason === 'max_tokens'
  };
}

const LIMIT_RE = /quota|rate.?limit|resource_exhausted|exhaust|too many|credit|billing|insufficient|capacity|overload|unavailable|timeout|timed out|abort/i;
const isLimit = (e) => [429, 402, 503, 529].includes(e.status) || LIMIT_RE.test(e.message || '');

/* ================= handler ================= */
module.exports = async (req, res) => {
  const started = Date.now();
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });

  if (process.env.ACCESS_PASSWORD && req.headers['x-access-password'] !== process.env.ACCESS_PASSWORD) {
    return res.status(401).json({ error: 'Access password khotu ke khali chhe.' });
  }

  const { mode = 'convert', image, mediaType = 'image/jpeg', html, width, notes = '', approved = [], providers } = req.body || {};
  const W = parseInt(width, 10);
  if (!image || !html) return res.status(400).json({ error: 'Image ane HTML banne joie.' });
  if (!(W >= 100 && W <= 5000)) return res.status(400).json({ error: 'Width 100 thi 5000 px vachche rakho.' });
  if (mode === 'apply' && !approved.length) return res.status(400).json({ error: 'Koi change approve nathi karyo.' });

  const mine = userChain(providers);
  const chain = mine.length ? mine : envChain();
  if (!chain.length) {
    return res.status(400).json({ error: 'Koi API key nathi. Page par "AI providers" ma key add karo (ke Vercel env ma GEMINI_API_KEY vagere set karo).' });
  }

  const imageBlock = { type: 'image', source: { type: 'base64', media_type: mediaType, data: image } };
  let userText;
  if (mode === 'apply') {
    userText = `MODE: apply approved changes.
Main table width: ${W}px.
The user APPROVED exactly these structural changes. Apply only these, keep everything else (all text, dynamic fields, existing styling) exactly as in the current HTML, and keep following all the rules. Return proposed_changes as [].

<approved_changes>
${approved.map((a) => `- ${a.description}`).join('\n')}
</approved_changes>

<current_html>
${html}
</current_html>
${notes ? `\nExtra notes from the user: ${notes}` : ''}`;
  } else {
    userText = `MODE: style the HTML to match the reference image. No structural changes.
Main table width: ${W}px.
${notes ? `Extra notes from the user: ${notes}\n` : ''}
<original_html>
${html}
</original_html>`;
  }

  const messages = [{ role: 'user', content: [imageBlock, { type: 'text', text: userText }] }];

  // Failover: if a provider hits its limit/errors, move to the next one and CONTINUE
  // the same conversation (including any validation feedback) instead of starting over.
  let idx = 0;
  const log = [];
  const scrub = (m, p) => String(m || '').split(p.key).join('***').slice(0, 220);

  async function generate() {
    while (idx < chain.length) {
      const p = chain[idx];
      const left = TOTAL_MS - (Date.now() - started);
      if (left < 4000) throw Object.assign(new Error('Time limit'), { timeLimit: true });
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), Math.min(left, 50000));
      try {
        const r = await callProvider(p, messages, ctl.signal);
        return { ...r, p };
      } catch (e) {
        log.push({ id: p.id, label: p.label, reason: scrub(e.name === 'AbortError' ? 'Timeout' : e.message, p), limit: isLimit(e) });
        idx++;
      } finally {
        clearTimeout(timer);
      }
    }
    throw Object.assign(new Error('All providers failed'), { allFailed: true });
  }

  try {
    let last = null;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const { text, truncated, p } = await generate();
      if (truncated) return res.status(422).json({ error: 'HTML bahu moti chhe, output cut thai gayo. HTML nanu karine try karo.', log });
      const { html: out, changes } = parseOut(text);
      if (!out) {
        messages.push({ role: 'assistant', content: text });
        messages.push({ role: 'user', content: 'Output format wrong. Return <html_output> and <proposed_changes> tags exactly.' });
        continue;
      }

      const critical = [
        ...checkTokens(html, out),
        ...(mode === 'convert' ? checkUntouched(html, out) : [])
      ];
      const rules = checkRules(out, W);
      last = { out, changes, critical, rules, p };

      if (!critical.length && !rules.length) break;

      if (attempt < MAX_ATTEMPTS) {
        messages.push({ role: 'assistant', content: text });
        messages.push({
          role: 'user',
          content: `Automatic validation failed. Fix ONLY these problems and return the full output again in the same format:\n- ${[...critical, ...rules].join('\n- ')}`
        });
      }
    }

    if (!last) return res.status(502).json({ error: 'Model e sacho output na aapyo. Pachi try karo.', log });
    if (last.critical.length) {
      return res.status(422).json({ error: 'Tamara content/dynamic fields safe rahe e mate result block karyo.', details: last.critical, log });
    }
    return res.status(200).json({
      html: last.out,
      proposedChanges: mode === 'apply' ? [] : last.changes,
      warnings: last.rules,
      used: { id: last.p.id, label: last.p.label, model: last.p.model },
      log
    });
  } catch (e) {
    if (e.allFailed) {
      return res.status(502).json({
        error: 'Badha AI providers fail thaya (limit puri ke key khotu).',
        details: log.map((l) => `${l.label}: ${l.reason}`),
        log
      });
    }
    if (e.timeLimit) {
      return res.status(504).json({
        error: 'Time limit (60 sec) puri thai gayi. Fari try karo, ke nani HTML vapro.',
        details: log.map((l) => `${l.label}: ${l.reason}`),
        log
      });
    }
    return res.status(500).json({ error: e.message || 'Server error', log });
  }
};
