const { PROVIDERS, NAME, DEFAULT_MODEL, envKeys, authOk } = require('../lib/config');

async function get(url, headers) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(url, { headers, signal: ctl.signal });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((d.error && (d.error.message || d.error)) || d.message || `HTTP ${r.status}`);
    return d;
  } finally {
    clearTimeout(t);
  }
}

async function list(pv, key) {
  if (pv === 'gemini') {
    const d = await get('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', { 'x-goog-api-key': key });
    return (d.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent') && /^models\/gemini/.test(m.name) && !/tts|image|embed|live|audio|robotics|computer-use|aqa/i.test(m.name))
      .map((m) => m.name.replace('models/', ''));
  }
  if (pv === 'mistral') {
    const d = await get('https://api.mistral.ai/v1/models', { authorization: `Bearer ${key}` });
    return (d.data || []).filter((m) => m.capabilities && m.capabilities.vision).map((m) => m.id);
  }
  const d = await get('https://api.anthropic.com/v1/models?limit=100', { 'x-api-key': key, 'anthropic-version': '2023-06-01' });
  return (d.data || []).map((m) => m.id);
}

module.exports = async (req, res) => {
  if (!authOk(req)) return res.status(401).json({ error: 'Access password khotu ke khali chhe.' });

  const out = await Promise.all(
    PROVIDERS.map(async (pv) => {
      const keys = envKeys(pv);
      if (!keys.length) return null;
      const info = { id: pv, name: NAME[pv], keys: keys.length, default: DEFAULT_MODEL[pv], models: [] };
      try {
        info.models = [...new Set(await list(pv, keys[0]))].sort((a, b) => (/latest/.test(b) - /latest/.test(a)) || a.localeCompare(b));
      } catch (e) {
        info.error = String(e.message || e).split(keys[0]).join('***').slice(0, 160);
      }
      return info;
    })
  );
  res.setHeader('cache-control', 'no-store');
  return res.status(200).json({ providers: out.filter(Boolean), locked: !!process.env.ACCESS_PASSWORD });
};
