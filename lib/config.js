const PROVIDERS = ['gemini', 'mistral', 'anthropic'];
const NAME = { gemini: 'Gemini', mistral: 'Mistral', anthropic: 'Claude' };
const KEY_ENV = { gemini: 'GEMINI_API_KEY', mistral: 'MISTRAL_API_KEY', anthropic: 'ANTHROPIC_API_KEY' };
const DEFAULT_MODEL = {
  gemini: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  mistral: process.env.MISTRAL_MODEL || 'mistral-small-latest',
  anthropic: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5'
};

// One env var can hold several keys separated by commas: KEY1,KEY2,KEY3
function envKeys(pv) {
  return (process.env[KEY_ENV[pv]] || '').split(',').map((s) => s.trim()).filter((k) => k.length > 8);
}

const authOk = (req) => !process.env.ACCESS_PASSWORD || req.headers['x-access-password'] === process.env.ACCESS_PASSWORD;

// model name ends up in a URL, so only allow safe characters
const safeModel = (m, pv) => (typeof m === 'string' && /^[A-Za-z0-9._:\-]{2,100}$/.test(m.trim()) ? m.trim() : DEFAULT_MODEL[pv]);

// prefs = { order:[providers to use, in priority], models:{provider:model}, auto:bool }
function buildChain(prefs) {
  const p = prefs || {};
  const wanted = Array.isArray(p.order) ? p.order.filter((x) => PROVIDERS.includes(x)) : [];
  const order = wanted.length
    ? [...new Set(wanted)]
    : [...new Set([(process.env.AI_PROVIDER || '').toLowerCase(), ...PROVIDERS])].filter((x) => PROVIDERS.includes(x));
  const chain = [];
  for (const pv of order) {
    const keys = envKeys(pv);
    keys.forEach((key, i) =>
      chain.push({
        id: `env-${pv}-${i}`,
        provider: pv,
        key,
        model: safeModel(p.models && p.models[pv], pv),
        label: NAME[pv] + (keys.length > 1 ? ` key ${i + 1}` : '')
      })
    );
  }
  return p.auto === false ? chain.slice(0, 1) : chain;
}

module.exports = { PROVIDERS, NAME, KEY_ENV, DEFAULT_MODEL, envKeys, authOk, safeModel, buildChain };
