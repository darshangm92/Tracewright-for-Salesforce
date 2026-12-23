// Settings tab (section 5.2): API keys per cloud provider (SEC-01, LLM-13), models (LLM-02, LLM-11), GEN-11 budget, advanced limits and pricing
// (LLM-03, 05, 06, 08, 09, GEN-06 batch size, GEN-09 review model),
// production allowlist (SF-02), other sites (SEC-05), masking (SEC-02), unstable patterns (REC-04),
// Salesforce selector config (rule 0.1 #4), developer base URL (LLM-12), clear all data; LLM-10 local model (Ollama,
// owner decisions 49 and 50).
import { TIMEOUT_MIN_S, TIMEOUT_MAX_S, BATCH_SIZE_MIN, BATCH_SIZE_MAX, DEFAULT_MODEL, STORAGE_KEYS } from '../../shared/constants.js';
import { clampBatchSize } from '../../shared/batching.js';
import { defaultSettings, editedLimitTables } from '../../shared/settings.js';
import { sfConfig, sfUrl, masking } from '../../shared/dual.js';
import { formatUsd, monthKey } from '../../background/llm/usage.js';
import { shotUsageText } from '../../shared/screenshots.js';
import { allShotMeta } from '../lib/shots.js';
import { PRESETS, SOURCES, LAYOUTS, PROFILES_MAX, PROFILE_COLUMNS_MAX, allProfiles, duplicateProfile, validateProfile } from '../../shared/exporters/tm-profiles.js';
import { h, setChildren, field, checkbox, select, message, debounce, confirmDialog, announce, toast } from '../lib/ui.js';
import { state, saveSettings, savePanel, sendMessage, refreshKeyStatus, modelIds, keyBlock, savedOptionLabel, unavailableReason, nav } from '../lib/store.js';
import { PROVIDERS, CLOUD_PROVIDERS, PROVIDER_DEFAULT_MODELS, hostPermissionFor } from '../../shared/providers.js';
import { checkLocalUrl, ollamaOriginsSetting, isLocalModel, modelLabel, toLocalModelId, DEFAULT_LOCAL_URL } from '../../shared/local-model.js';

export const id = 'settings';
export const label = 'Settings';

const els = {};

export function mount(container) {
  els.key = h('div', { class: 'section', id: 'api-keys' });
  els.models = h('div', { class: 'section' });
  els.local = h('div', { class: 'section', id: 'local-model' });
  els.usage = h('div', { class: 'section' });
  els.budget = h('div', { class: 'section' });
  els.advanced = h('div', { class: 'section' });
  els.allowlist = h('div', { class: 'section' });
  els.sites = h('div', { class: 'section' });
  els.masking = h('div', { class: 'section' });
  els.unstable = h('div', { class: 'section' });
  els.sfcfg = h('div', { class: 'section' });
  els.dev = h('div', { class: 'section' });
  els.danger = h('div', { class: 'section' });
  els.help = h('div', { class: 'section', id: 'help' });
  els.profiles = h('div', { class: 'section', id: 'export-profiles' });
  setChildren(container, els.key, els.models, els.local, els.usage, els.budget, els.advanced, els.allowlist, els.sites, els.masking, els.unstable, els.sfcfg, els.profiles, els.dev, els.help, els.danger);
  renderKey();
  renderModels();
  renderLocal();
  renderUsage();
  renderBudget();
  renderAdvanced();
  renderAllowlist();
  renderSites();
  renderMasking();
  renderUnstable();
  renderSfConfig();
  renderDev();
  renderProfiles();
  renderHelp();
  renderDanger();
}

// ------------------------------------------------------------ UX-02 help (owner decision 60)

/** UX-02 Settings > Help > Show getting started: shows the card again on the Record tab, milestones kept. */
function renderHelp() {
  const show = async () => {
    await saveSettings({ onboarding: { dismissed: false, reopened: true } });
    announce('Getting started is shown on the Record tab.');
    nav.go('record', 'getting-started-title');
  };
  setChildren(els.help,
    h('h2', { text: 'Help' }),
    h('p', { class: 'hint', text: 'The getting-started checklist on the Record tab: open an org, record a flow, choose how to generate, generate test cases. Steps you completed stay ticked.' }),
    h('button', { type: 'button', class: 'btn', text: 'Show getting started', on: { click: show } }));
}

export function update(changed) {
  // SEC-01 the key section depends on the key state (saved, encrypted, locked).
  if ((changed.has('keyStatus') || changed.has('settings')) && keyViewSig() !== lastKeyView) renderKey();
  // Decision 65.1 rule 6: the development override changes whether Chrome will ask; only that sentence is redrawn.
  else if (changed.has('settings') && els.keyAccess) { showRemember(); describeAccess(currentKeyProvider(), els.keyAccess); }
  if (changed.has('modelCache') || changed.has('localModelCache') || changed.has('providerModelCache') || changed.has('keyStatus')) { renderModels(); renderAdvanced(); }
  if (changed.has('localModelCache')) renderLocal();
  if (changed.has('usage')) renderUsage();
}

// ------------------------------------------------------------ SEC-01 / LLM-11 / LLM-13 API keys

let keyMsg = null;
let lastKeyView = '';
/** LLM-13 The provider whose key the section shows (Groq until the user picks another). */
let keyProvider = '';

/** LLM-13 The provider shown: the one picked, else the last one picked (panel state), else Groq. */
function currentKeyProvider() {
  if (!keyProvider) keyProvider = CLOUD_PROVIDERS.includes(state.panel.keyProvider) ? state.panel.keyProvider : 'groq';
  return keyProvider;
}

/** SEC-01 / LLM-13 A provider's key status (Groq's is also kept at the top level of state.keyStatus). */
function statusOf(p) {
  const k = (state.keyStatus.providers || {})[p];
  return k || (p === 'groq' ? state.keyStatus : { saved: false, where: '', encrypted: false, locked: false, rejected: false });
}

/**
 * What the key form shows. Not the dev settings and not "Remember key": re-rendering the form would erase a key or
 * passphrase being typed (decision 158); both are followed on their own, see update().
 */
function keyViewSig() {
  return JSON.stringify([state.keyStatus, currentKeyProvider()]);
}

/** SEC-01 / decision 158 "Remember key" in place: its checkbox and the passphrase field, which keeps its text while hidden. */
function showRemember() {
  const on = !!state.settings.rememberKey;
  els.remember.checked = on;
  if (els.newPass) els.newPass.hidden = !on;
}

function renderKey() {
  lastKeyView = keyViewSig();
  const provider = currentKeyProvider();
  const info = PROVIDERS[provider];
  const k = statusOf(provider);
  const input = h('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: info.placeholder });
  const show = h('button', {
    type: 'button', class: 'btn btn-small', text: 'Show', 'aria-pressed': 'false',
    on: { click: () => { const on = input.type === 'password'; input.type = on ? 'text' : 'password'; show.textContent = on ? 'Hide' : 'Show'; show.setAttribute('aria-pressed', String(on)); } },
  });
  els.keyStatus = h('p', { class: 'hint', role: 'status' });
  els.keyMsg = h('div', { 'aria-live': 'polite' });
  const remember = checkbox('Remember key on this computer', state.settings.rememberKey, (v) => saveSettings({ rememberKey: v }));
  els.remember = remember.querySelector('input');
  // SEC-01 optional passphrase for a remembered key (plan assumption 6); used only while "Remember key" is on.
  const newPass = h('input', { type: 'password', autocomplete: 'new-password', spellcheck: 'false' });
  els.newPass = k.encrypted ? null : field('Passphrase (optional)', newPass, 'Encrypts the remembered key (AES-GCM). You unlock it once per browser session. A forgotten passphrase cannot be recovered; you would enter the key again.');
  const pick = (v) => {
    keyProvider = v;
    keyMsg = null;
    savePanel({ keyProvider: v });
    renderKey();
  };
  // Decision 65.2: each encrypted key keeps its own lock; the list shows which ones are locked.
  const choices = CLOUD_PROVIDERS.map((p) => { const st = statusOf(p); return { value: p, label: `${PROVIDERS[p].label}${st.saved ? (st.locked ? ' (key saved, locked)' : ' (key saved)') : ''}` }; });
  // Decision 65.1 rule 6: why Chrome will ask for access, shown before the prompt (filled once Chrome answers).
  els.keyAccess = h('p', { class: 'hint', id: 'key-access' });
  describeAccess(provider, els.keyAccess);
  const save = async () => {
    const v = input.value.trim();
    if (!v) { setMsg('error', `Paste your ${info.label} API key first.`); return; }
    // SEC-05 / LLM-13: the provider's host is an optional permission, asked for now (a click is a user gesture).
    const perm = hostPermissionFor(provider, state.settings);
    if (perm && !(await chrome.permissions.contains({ origins: [perm] }))) {
      const granted = await chrome.permissions.request({ origins: [perm] }).catch(() => false);
      if (!granted) { setMsg('error', `Chrome did not grant access to ${info.host}, so the key was not saved. ${info.label} cannot be used without it.`); return; }
    }
    const passphrase = state.settings.rememberKey ? newPass.value : '';
    const res = await sendMessage({ type: 'key:save', provider, key: v, remember: state.settings.rememberKey, passphrase });
    if (res.ok) { input.value = ''; newPass.value = ''; }
    await refreshKeyStatus();
    const saved = res.ok ? (passphrase ? 'Key saved and encrypted.' : 'Key saved.') : res.error || 'The key could not be saved.';
    if (!res.ok || provider === 'groq') { setMsg(res.ok ? 'ok' : 'error', saved); return; }
    // LLM-13: test another provider's key at once; that loads its model list for the pickers.
    setMsg('info', `${saved} Testing it and loading the ${info.label} models…`);
    const t = await sendMessage({ type: 'key:test', provider });
    if (!t.ok) { setMsg('error', `${saved} ${t.error}`); return; }
    setMsg('ok', `${saved} Key works (${modelCount(t.count)}).${await adoptDefaultModel(provider, t.models)}`);
  };
  const test = async () => {
    setMsg('info', 'Testing the key…');
    const res = await sendMessage({ type: 'key:test', provider });
    setMsg(res.ok ? 'ok' : 'error', res.ok ? `Key works (${modelCount(res.count)}).` : res.error);
  };
  const remove = async () => {
    const ok = await confirmDialog(`Remove the ${info.label} key?`, `Generation with ${info.label} models stops working until you add a key again.`, 'Remove', true);
    if (!ok) return;
    await sendMessage({ type: 'key:save', provider, key: '', remember: false });
    // SEC-05: give the optional host permission back when its key is gone.
    if (!info.required) await chrome.permissions.remove({ origins: [info.permission] }).catch(() => false);
    await refreshKeyStatus();
    setMsg('ok', 'Key removed.');
  };
  setChildren(els.key,
    h('h2', { text: 'API keys' }),
    h('p', { class: 'hint', text: 'Add a key for each provider you want to use; their models then appear wherever you choose a model. Each key is sent only to its own provider.' }),
    field('Provider', select(choices, provider, pick, { id: 'key-provider' })),
    field('API key', input, `${info.keyHelp} It is sent only to ${info.host}.`),
    els.keyAccess,
    h('div', { class: 'row' }, show),
    remember,
    h('p', { class: 'hint', text: 'Off: the key is kept only until the browser closes.' }),
    els.newPass,
    h('div', { class: 'row', style: 'margin-top:6px' },
      h('button', { type: 'button', class: 'btn btn-primary', text: 'Save key', on: { click: save } }),
      h('button', { type: 'button', class: 'btn', text: 'Test key', id: 'key-test', on: { click: test } }),
      h('button', { type: 'button', class: 'btn btn-danger', text: 'Remove key', on: { click: remove } })),
    encryptionSection(provider),
    els.keyStatus,
    els.keyMsg);
  showRemember();
  renderKeyStatus();
  if (keyMsg) setMsg(keyMsg[0], keyMsg[1]);
}

/** LLM-11 "N models", with the singular for one. */
const modelCount = (n) => `${n} model${n === 1 ? '' : 's'}`;

/**
 * SEC-05 / decision 65.1 rule 6 The sentence that says, before Chrome's prompt, which site Save key asks for and why;
 * empty for Groq (its access is part of the extension) and with the development override.
 */
async function describeAccess(provider, el) {
  const perm = hostPermissionFor(provider, state.settings);
  if (!perm) { el.hidden = true; return; }
  const info = PROVIDERS[provider];
  const granted = await chrome.permissions.contains({ origins: [perm] }).catch(() => false);
  el.hidden = false;
  el.textContent = granted
    ? `Chrome lets Tracewright reach ${info.host}, the only site this key is sent to. Removing the key also removes this access.`
    : `When you click Save key, Chrome asks to let Tracewright reach ${info.host}: the only site this key is sent to, and needed to test the key, list its models and run them. If you do not allow it, the key is not saved. No other provider gets access.`;
}

/**
 * LLM-13 After the first key of a provider is saved: when the default model is still the built-in one, cannot run (its
 * provider has no key) and no Groq key was ever saved in this profile, use this provider's first model instead, so
 * Generate works at once. Decision 65.4 rules 5 and 6: a Groq selection the user had (a Groq key was saved before) is
 * never changed here; it stays, marked unavailable, until the user chooses. Returns the sentence to add, or ''.
 */
async function adoptDefaultModel(provider, models) {
  const ids = (models || []).map((m) => m.id);
  if (!ids.length || state.settings.model !== DEFAULT_MODEL || !keyBlock([state.settings.model])) return '';
  const groqState = (await chrome.storage.local.get(STORAGE_KEYS.keyState))[STORAGE_KEYS.keyState];
  if (groqState && groqState.version > 0) return '';
  const first = (PROVIDER_DEFAULT_MODELS[provider] || []).find((m) => ids.includes(m)) || ids[0];
  await saveSettings({ model: first });
  return ` Default model set to ${modelLabel(first)}.`;
}

/** SEC-01 Unlock, lock, encrypt, change passphrase, remove encryption (for the provider shown). */
function encryptionSection(provider) {
  const k = statusOf(provider);
  if (!k.saved || k.where !== 'local') return null;
  const pass = h('input', { type: 'password', autocomplete: k.encrypted ? 'current-password' : 'new-password', spellcheck: 'false' });
  const run = async (type, okText) => {
    const res = await sendMessage({ type, provider, passphrase: pass.value });
    pass.value = '';
    await refreshKeyStatus();
    setMsg(res.ok ? 'ok' : 'error', res.ok ? okText : res.error || 'That did not work.');
  };
  if (k.encrypted && k.locked) {
    return h('fieldset', {}, h('legend', { text: 'Encrypted key: locked' }),
      field('Passphrase', pass, 'Unlocks the key until the browser closes.'),
      h('button', { type: 'button', class: 'btn btn-primary', text: 'Unlock', on: { click: () => run('key:unlock', 'Key unlocked until the browser closes.') } }));
  }
  if (k.encrypted) {
    return h('fieldset', {}, h('legend', { text: 'Encrypted key: unlocked' }),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn', text: 'Lock now', on: { click: () => run('key:lock', 'Key locked.') } }),
        h('button', { type: 'button', class: 'btn', text: 'Remove encryption', on: { click: () => run('key:decrypt', 'Encryption removed. The key is remembered without a passphrase.') } })),
      field('New passphrase', pass),
      h('button', { type: 'button', class: 'btn btn-small', text: 'Change passphrase', on: { click: () => run('key:encrypt', 'Passphrase changed.') } }));
  }
  return h('fieldset', {}, h('legend', { text: 'Encrypt the remembered key' }),
    field('Passphrase', pass, 'At least 8 characters. A forgotten passphrase cannot be recovered.'),
    h('button', { type: 'button', class: 'btn btn-small', text: 'Encrypt key', on: { click: () => run('key:encrypt', 'Key encrypted. It stays unlocked until the browser closes.') } }));
}

function setMsg(kind, text) {
  keyMsg = [kind, text];
  setChildren(els.keyMsg, message(kind, text));
  announce(text);
}

function renderKeyStatus() {
  if (!els.keyStatus) return;
  const provider = currentKeyProvider();
  const k = statusOf(provider);
  els.keyStatus.textContent = !k.saved ? 'No key saved.' : k.encrypted ? `A key is saved, encrypted with a passphrase (${k.locked ? 'locked' : 'unlocked until the browser closes'}).` : `A key is saved (${k.where === 'local' ? 'remembered on this computer' : 'until the browser closes'}).`;
  // UX-04 / owner decision 62: set by the worker when the provider answered 401 or 403 to this key.
  if (k.saved && k.rejected) els.keyStatus.textContent += ` ${PROVIDERS[provider].label} rejected this key the last time it was used. Check it, then save it again or use Test key.`;
  const others = CLOUD_PROVIDERS.filter((p) => p !== provider && statusOf(p).saved).map((p) => PROVIDERS[p].label);
  if (others.length) els.keyStatus.textContent += ` Other keys saved: ${others.join(', ')}.`;
}

// ------------------------------------------------------------ LLM-02 models

let modelsMsg = '';
function renderModels() {
  const cache = state.modelCache;
  const list = modelIds().map((id) => ({ value: id, label: modelLabel(id) }));
  if (!list.some((o) => o.value === state.settings.model)) list.unshift({ value: state.settings.model, label: savedOptionLabel(state.settings.model) });
  // LLM-02 / LLM-13: every provider with a saved key (Groq alone when there is none, which says a key is missing).
  const refresh = async () => {
    modelsMsg = 'Refreshing…';
    renderModels();
    const saved = CLOUD_PROVIDERS.filter((p) => statusOf(p).saved);
    const providers = saved.length ? saved : ['groq'];
    const out = [];
    for (const p of providers) out.push([p, await sendMessage({ type: 'models:refresh', provider: p })]);
    if (out.length === 1) {
      const res = out[0][1];
      modelsMsg = res.ok ? `Found ${res.count} chat models.` : res.error;
    } else {
      modelsMsg = out.map(([p, res]) => `${PROVIDERS[p].label}: ${res.ok ? `${res.count} chat models` : res.error}`).join(' · ');
    }
    renderModels();
  };
  setChildren(els.models,
    h('h2', { text: 'Models' }),
    field('Default model', select(list, state.settings.model, (v) => saveSettings({ model: v }))),
    unavailableReason(state.settings.model) ? message('warning', unavailableReason(state.settings.model)) : null,
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn btn-small', text: 'Refresh model list', on: { click: refresh } }),
      h('span', { class: 'hint', text: cache ? `Groq list refreshed ${new Date(cache.fetchedAt).toLocaleString()}` : 'Groq: using the built-in list.' })),
    modelsMsg ? h('p', { class: 'hint', role: 'status', text: modelsMsg }) : null);
}

// ------------------------------------------------------------ LLM-10 local model (owner decisions 49 and 50)

let localMsg = null;
let localTestModel = '';
function renderLocal() {
  const l = state.settings.local;
  const origin = new URL(chrome.runtime.getURL('')).origin;
  const setting = ollamaOriginsSetting(origin);
  const cache = state.localModelCache;
  const chk = checkLocalUrl(l.url);
  const listed = cache && chk.ok && cache.url === chk.url ? cache.models || [] : null;
  const say = (kind, text) => { localMsg = [kind, text]; renderLocal(); };
  const url = h('input', { type: 'url', value: l.url, spellcheck: 'false', placeholder: DEFAULT_LOCAL_URL });
  const saveUrl = async () => {
    const c = checkLocalUrl(url.value);
    if (!c.ok) { say('error', `${c.error} The URL was not saved.`); return; }
    // SEC-05 / LLM-10: [::1] is an optional host permission, asked for only when the user chooses it.
    if (c.permission && !(await chrome.permissions.contains({ origins: [c.permission] }))) {
      const ok = await chrome.permissions.request({ origins: [c.permission] });
      if (!ok) { say('error', 'Chrome did not grant access to [::1], so the URL was not saved. Use http://localhost or http://127.0.0.1 instead.'); return; }
    }
    await saveSettings({ local: { url: c.url } });
    say('ok', `Saved ${c.url}. Refresh the local model list.`);
  };
  const refresh = async () => {
    say('info', 'Reading the local model list...');
    const res = await sendMessage({ type: 'local:refresh' });
    say(res.ok ? 'ok' : 'error', res.ok ? (res.count ? `Found ${res.count} local model${res.count === 1 ? '' : 's'}. They are listed after the cloud models wherever you choose a model. Use Test to check that Ollama accepts requests from this extension.` : 'Ollama answered, but has no chat models. Run "ollama pull <model>" on this computer, then refresh.') : res.error);
  };
  const testModel = listed && listed.length ? (listed.includes(localTestModel) ? localTestModel : listed[0]) : '';
  const test = async () => {
    say('info', `Sending a short test request to ${testModel}... (a model that is not loaded yet can take a while)`);
    const res = await sendMessage({ type: 'local:test', model: toLocalModelId(testModel) });
    say(res.ok ? 'ok' : 'error', res.ok ? `Ollama answered in ${(res.durationMs / 1000).toFixed(1)} s. This extension can use your local models.` : res.error);
  };
  const usesLocal = isLocalModel(state.settings.model);
  setChildren(els.local,
    h('details', { open: l.enabled || !!localMsg },
      h('summary', {}, h('h2', { text: 'Local model (Ollama)', style: 'display:inline' })),
      h('div', { style: 'margin-top:8px' },
        h('p', { class: 'hint', text: 'Optional and off by default. Runs models on this computer with Ollama instead of a cloud provider, for any operation: choose a local model wherever you choose a model. Requests are masked exactly like cloud requests (Ollama may log them), cost $0.00, and are counted apart from cloud usage. Only this computer is allowed: localhost, 127.0.0.1 or [::1].' }),
        checkbox('Use local models on this computer (Ollama)', !!l.enabled, (v) => { saveSettings({ local: { enabled: v } }).then(renderLocal); }, { id: 'local-enabled' }),
        l.enabled ? [
          field('Local model URL', url, 'Ollama\'s OpenAI-compatible API. Default: http://localhost:11434/v1.'),
          h('div', { class: 'row' },
            h('button', { type: 'button', class: 'btn btn-small', text: 'Save URL', on: { click: saveUrl } }),
            h('button', { type: 'button', class: 'btn btn-small', text: 'Refresh local models', disabled: !chk.ok, on: { click: refresh } })),
          listed && listed.length ? h('div', { class: 'row', style: 'margin-top:6px' },
            field('Test with', select(listed, testModel, (v) => { localTestModel = v; })),
            h('button', { type: 'button', class: 'btn btn-small', text: 'Test local model', on: { click: test } })) : null,
          listed ? h('p', { class: 'hint', text: listed.length ? `Local models: ${listed.join(', ')}.` : 'No local chat models listed.' }) : null,
          h('fieldset', {}, h('legend', { text: 'Allow this extension in Ollama' }),
            h('p', { class: 'hint', text: 'Ollama answers only the browser origins it allows, and an extension is not allowed by default: listing models works, but every request to a model gets HTTP 403. Allow this extension only, with this exact setting for the Ollama server (no spaces; to keep an existing OLLAMA_ORIGINS value, add this origin after a comma):' }),
            h('div', { class: 'row' },
              h('code', { id: 'ollama-origins', text: setting }),
              h('button', { type: 'button', class: 'btn btn-small', text: 'Copy', 'aria-label': 'Copy the OLLAMA_ORIGINS setting', on: { click: () => navigator.clipboard.writeText(setting).then(() => toast('Copied.')) } })),
            h('ul', {},
              h('li', { text: 'Windows: quit Ollama from the taskbar. In Settings, search "environment variables", open "Edit environment variables for your account", add OLLAMA_ORIGINS with the value after the = sign, then start Ollama again.' }),
              h('li', { text: `macOS: run launchctl setenv OLLAMA_ORIGINS "${origin}" in Terminal, then quit and reopen Ollama.` }),
              h('li', { text: `Linux (systemd): run systemctl edit ollama.service, add Environment="${setting}" under [Service], then systemctl daemon-reload and systemctl restart ollama.` })),
            h('p', { class: 'hint', text: 'Do not use * or chrome-extension://*: they let any website or every installed extension use your models. The id in this setting belongs to this copy of Tracewright; loading it from another folder gives a new id, and the setting must change with it.' })),
        ] : null,
        !l.enabled && usesLocal ? message('warning', `Your default model ${modelLabel(state.settings.model)} is a local model, but local models are off. Turn them on, or choose a cloud model.`) : null,
        localMsg ? message(localMsg[0], localMsg[1]) : null)));
}

// ------------------------------------------------------------ LLM-09 usage

function renderUsage() {
  const u = state.usage;
  const m = u && u.months && u.months[monthKey()];
  setChildren(els.usage,
    h('h2', { text: 'Usage this month' }),
    m ? h('div', { class: 'stat-row' },
      h('span', {}, 'Calls ', h('strong', { text: String(m.calls) })),
      h('span', {}, 'Tokens ', h('strong', { text: `${m.inputTokens.toLocaleString()} in / ${m.outputTokens.toLocaleString()} out` })),
      h('span', {}, 'Cost ', h('strong', { text: formatUsd(m.costUsd) + (m.unpricedCalls ? ` (+${m.unpricedCalls} unpriced)` : '') })))
      : h('p', { class: 'hint', text: 'No calls yet this month.' }),
    // Owner decision 49: local calls are counted apart from Groq's, at a known $0.00.
    m && m.local ? h('div', { class: 'stat-row', id: 'usage-local' },
      h('span', {}, 'Local model calls ', h('strong', { text: String(m.local.calls) })),
      h('span', {}, 'Tokens ', h('strong', { text: `${m.local.inputTokens.toLocaleString()} in / ${m.local.outputTokens.toLocaleString()} out` })),
      h('span', {}, 'Cost ', h('strong', { text: '$0.00 (on this computer)' }))) : null,
    h('p', { class: 'hint', text: 'Costs use the pricing table below. Check prices on each provider’s pricing page; a model without a row has an unknown cost.' }));
}

// ------------------------------------------------------------ GEN-11 / decision 34 budget

function renderBudget() {
  const b = state.settings.budget;
  const cap = (key, labelText) => {
    const input = h('input', {
      type: 'number', min: '0', step: '0.01', value: b[key] == null ? '' : String(b[key]), placeholder: 'No cap',
      on: { change: (e) => { const v = e.target.value === '' ? null : Math.max(0, Number(e.target.value)); saveSettings({ budget: { [key]: Number.isFinite(v) ? v : null } }); } },
    });
    return field(labelText, input);
  };
  const actions = [{ value: 'confirm', label: 'Ask me to confirm' }, { value: 'block', label: 'Block the run' }];
  setChildren(els.budget,
    h('h2', { text: 'Budget' }),
    h('div', { class: 'grid-2' }, cap('perRunUsd', 'Per-run cap (USD)'), cap('monthlyUsd', 'Monthly cap (USD)')),
    h('fieldset', {}, h('legend', { text: 'When a run is over a cap' }),
      h('div', { class: 'radio-col' }, actions.map((a) => h('label', { class: 'check' },
        h('input', { type: 'radio', name: 'budget-action', value: a.value, checked: b.action === a.value, on: { change: () => saveSettings({ budget: { action: a.value } }) } }), a.label)))),
    h('p', { class: 'hint', text: 'Caps cover every model call: generation (all batches count as one run), review, regenerate, scripts and Fix with AI. They are checked against the estimate before a run and against actual cost after each call. When a cap is set and the model has no price, you are asked once before the operation (all its batches included), because the cap cannot be checked. Without a cap you are not asked; the cost is shown and recorded as unknown, never as $0.' }));
}

// ------------------------------------------------------------ LLM-03 / 05 / 08 / 09 advanced

/** Generic editable table. Field edits save after a pause; add/remove re-render. */
function editableTable(caption, columns, rows, onSave, blank) {
  let data = structuredClone(rows);
  const wrap = h('div');
  const save = debounce(() => onSave(data), 400);
  const draw = () => {
    setChildren(wrap,
      h('table', { class: 'table-edit' },
        h('caption', { class: 'visually-hidden', text: caption }),
        h('thead', {}, h('tr', {}, columns.map((c) => h('th', { scope: 'col', text: c.label })), h('th', {}, h('span', { class: 'visually-hidden', text: 'Actions' })))),
        h('tbody', {}, data.map((row, i) => h('tr', {},
          columns.map((c) => h('td', {}, c.type === 'checkbox'
            ? h('input', { type: 'checkbox', checked: !!row[c.key], 'aria-label': `${c.label}, row ${i + 1}`, on: { change: (e) => { row[c.key] = e.target.checked; save(); } } })
            : h('input', {
              type: c.type || 'text', value: row[c.key] == null ? '' : String(row[c.key]), 'aria-label': `${c.label}, row ${i + 1}`,
              step: c.step || null, min: c.min != null ? String(c.min) : null,
              on: { input: (e) => { row[c.key] = c.type === 'number' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value; save(); } },
            }))),
          h('td', {}, h('button', { type: 'button', class: 'btn btn-small', text: 'Remove', 'aria-label': `Remove row ${i + 1}`, on: { click: () => { data.splice(i, 1); onSave(data); draw(); } } })))))),
      h('button', { type: 'button', class: 'btn btn-small', text: 'Add row', style: 'margin-top:4px', on: { click: () => { data.push({ ...blank }); draw(); } } }));
  };
  draw();
  return h('fieldset', {}, h('legend', { text: caption }), wrap);
}

function renderAdvanced() {
  const s = state.settings;
  const timeout = h('input', {
    type: 'number', min: String(TIMEOUT_MIN_S), max: String(TIMEOUT_MAX_S), value: String(s.timeoutSec),
    on: { change: (e) => { const v = Math.min(TIMEOUT_MAX_S, Math.max(TIMEOUT_MIN_S, Number(e.target.value) || 120)); e.target.value = String(v); saveSettings({ timeoutSec: v }); } },
  });
  const maxTokens = h('input', {
    type: 'number', min: '256', value: s.maxTokens == null ? '' : String(s.maxTokens), placeholder: 'Model cap',
    on: { change: (e) => saveSettings({ maxTokens: e.target.value === '' ? null : Math.max(256, Number(e.target.value)) }) },
  });
  const tpmRows = Object.entries(s.tpmLimits || {}).map(([model, tpm]) => ({ model, tpm }));
  const d = defaultSettings();
  const batch = h('input', {
    type: 'number', min: String(BATCH_SIZE_MIN), max: String(BATCH_SIZE_MAX), value: String(s.generation.batchSize),
    on: { change: (e) => { const v = clampBatchSize(e.target.value); e.target.value = String(v); saveSettings({ generation: { batchSize: v } }); } },
  });
  const models = modelIds();
  const reviewOptions = [{ value: 'auto', label: 'Automatic (a different model from the generator)' }, ...models.map((m) => ({ value: m, label: modelLabel(m) }))];
  if (s.reviewModel !== 'auto' && !models.includes(s.reviewModel)) reviewOptions.push({ value: s.reviewModel, label: savedOptionLabel(s.reviewModel) });
  setChildren(els.advanced,
    h('details', {},
      h('summary', {}, h('h2', { text: 'Advanced limits and pricing', style: 'display:inline' })),
      h('div', { style: 'margin-top:8px' },
        h('div', { class: 'grid-2' },
          field(`Timeout (${TIMEOUT_MIN_S} to ${TIMEOUT_MAX_S} s)`, timeout),
          field('Max output tokens', maxTokens, 'Empty: use the model cap below.')),
        h('div', { class: 'grid-2' },
          field(`Batch size (${BATCH_SIZE_MIN} to ${BATCH_SIZE_MAX} cases)`, batch, 'More cases than this are generated in sequential calls.'),
          field('Review model', select(reviewOptions, s.reviewModel, (v) => saveSettings({ reviewModel: v })), 'Automatic: gpt-oss-120b output is reviewed by gpt-oss-20b; output from an Anthropic, OpenAI, Gemini or OpenRouter model by another model of the same provider; anything else by gpt-oss-120b. A model never reviews its own output: a run generated by the chosen model is refused.')),
        checkbox('Stream responses (live progress)', s.stream !== false, (v) => saveSettings({ stream: v })),
        editableTable('Output caps per model (regex on the model id)', [
          { key: 'pattern', label: 'Model pattern' }, { key: 'cap', label: 'Cap', type: 'number', min: 256 },
        ], s.outputCaps, (rows) => saveSettings({ outputCaps: rows.filter((r) => r.pattern) }), { pattern: '', cap: 8192 }),
        // Owner decision 66 rules 4 and 6.
        h('p', { class: 'hint', text: 'Starting values, not verified against each provider’s documentation or real requests. The first matching row wins; the last row (8,192) applies only to a model no other row matches. If a provider refuses a limit, lower its row.' }),
        editableTable('Tokens-per-minute limits (from your provider plan)', [
          { key: 'model', label: 'Model id' }, { key: 'tpm', label: 'Tokens/min', type: 'number', min: 1 },
        ], tpmRows, (rows) => saveSettings({ tpmLimits: Object.fromEntries(rows.filter((r) => r.model && r.tpm).map((r) => [r.model, r.tpm])) }), { model: '', tpm: null }),
        editableTable('Pricing, USD per 1M tokens', [
          { key: 'model', label: 'Model id' }, { key: 'input', label: 'Input', type: 'number', step: '0.001', min: 0 },
          { key: 'output', label: 'Output', type: 'number', step: '0.001', min: 0 }, { key: 'verified', label: 'Verified', type: 'checkbox' },
        ], s.pricing, (rows) => saveSettings({ pricing: rows.filter((r) => r.model) }), { model: '', input: 0, output: 0, verified: false }),
        // Owner decision 66 rule 6: nothing here is described as verified until it is checked.
        h('p', { class: 'hint', text: 'Rows not marked Verified show "check pricing" next to costs. The starting prices are Groq’s and are not verified; Anthropic, OpenAI, Gemini and OpenRouter have no starting prices, so their cost is unknown (never $0) until you add a row.' }),
        h('button', {
          type: 'button', class: 'btn btn-small', text: 'Reset limits and pricing to defaults',
          on: { click: async () => {
            // Owner decision 66 rule 5: warn before replacing rows the user edited.
            const edited = editedLimitTables(state.settings);
            if (edited.length) {
              const ok = await confirmDialog('Replace your edited rows?', `Reset replaces your edited ${edited.join(', ')} with the starting values (not verified) and restores the timeout, max output tokens, batch size, review model and streaming. Your rows cannot be restored afterwards.`, 'Replace', true);
              if (!ok) return;
            }
            await saveSettings({ outputCaps: d.outputCaps, pricing: d.pricing, tpmLimits: {}, timeoutSec: d.timeoutSec, maxTokens: null, stream: true, reviewModel: 'auto', generation: { batchSize: d.generation.batchSize } });
            renderAdvanced();
            toast('Defaults restored.');
          } },
        }))));
}

// ------------------------------------------------------------ SF-02 production allowlist

let allowMsg = '';
function renderAllowlist() {
  const list = state.settings.productionAllowlist || [];
  const host = h('input', { type: 'text', placeholder: 'mycompany.my.salesforce.com', spellcheck: 'false' });
  const confirmHost = h('input', { type: 'text', spellcheck: 'false' });
  const add = async () => {
    const a = host.value.trim().toLowerCase();
    const b = confirmHost.value.trim().toLowerCase();
    if (!a || a !== b) { allowMsg = 'Type the same host name in both fields to confirm.'; renderAllowlist(); return; }
    const org = sfUrl.detectOrg(`https://${a}/`);
    if (!org.isSalesforce || org.orgType !== 'Production') { allowMsg = `${a} is not a Production Salesforce host. Only Production hosts need the allowlist.`; renderAllowlist(); return; }
    if (!list.includes(a)) await saveSettings({ productionAllowlist: [...list, a] });
    allowMsg = `${a} allowed. Pages on this host show a warning bar while you work.`;
    renderAllowlist();
  };
  setChildren(els.allowlist,
    h('details', { open: list.length > 0 || !!allowMsg },
      h('summary', {}, h('h2', { text: 'Production allowlist', style: 'display:inline' })),
      h('div', { style: 'margin-top:8px' },
        h('p', { class: 'hint', text: 'Recording is blocked on Production orgs. Add a host only if you must record there.' }),
        list.length ? h('ul', {}, list.map((x) => h('li', {}, h('code', { text: x }), ' ',
          h('button', { type: 'button', class: 'btn btn-small', text: 'Remove', 'aria-label': `Remove ${x}`, on: { click: async () => { await saveSettings({ productionAllowlist: list.filter((y) => y !== x) }); allowMsg = `${x} removed.`; renderAllowlist(); } } }))))
          : h('p', { class: 'hint', text: 'No hosts allowed.' }),
        field('Host', host),
        field('Type the host again to confirm', confirmHost),
        h('button', { type: 'button', class: 'btn btn-danger', text: 'Allow this production host', on: { click: add } }),
        allowMsg ? h('p', { class: 'hint', role: 'status', text: allowMsg, style: 'margin-top:6px' }) : null)));
}

// ------------------------------------------------------------ SEC-05 optional <all_urls>

async function renderSites() {
  const granted = await chrome.permissions.contains({ origins: ['<all_urls>'] });
  const grant = async () => {
    const ok = await chrome.permissions.request({ origins: ['<all_urls>'] });
    if (ok) await sendMessage({ type: 'perm:sync' });
    renderSites();
  };
  const revoke = async () => {
    await chrome.permissions.remove({ origins: ['<all_urls>'] });
    await sendMessage({ type: 'perm:sync' });
    renderSites();
  };
  setChildren(els.sites,
    h('h2', { text: 'Record on any site' }),
    h('p', { class: 'hint', text: 'Salesforce hosts and local test pages work by default. Grant access to all sites only to record non-Salesforce apps.' }),
    granted
      ? h('div', { class: 'row' }, h('span', { text: 'Access to all sites is granted.' }), h('button', { type: 'button', class: 'btn btn-small', text: 'Revoke', on: { click: revoke } }))
      : h('button', { type: 'button', class: 'btn', text: 'Allow recording on any site', on: { click: grant } }));
}

// ------------------------------------------------------------ SEC-02 masking

function renderMasking() {
  const m = state.settings.masking;
  const err = h('div', { 'aria-live': 'polite' });
  const pattern = h('input', {
    type: 'text', class: 'mono', value: m.sensitiveFieldPattern, spellcheck: 'false',
    on: {
      input: debounce((e) => {
        try { new RegExp(e.target.value, 'i'); } catch { setChildren(err, message('error', 'This is not a valid regular expression. The previous pattern is still used.')); return; }
        setChildren(err);
        saveSettings({ masking: { sensitiveFieldPattern: e.target.value || masking.DEFAULT_SENSITIVE_FIELD_PATTERN } });
      }, 500),
    },
  });
  const enabled = new Set(m.detectors);
  const names = { SESSION: 'Salesforce session ids', SID: 'sid= URL parameters', EMAIL: 'Emails', IBAN: 'IBANs', CARD: 'Payment cards (Luhn)', SSN: 'SSN-like numbers', PHONE: 'Phone numbers' };
  setChildren(els.masking,
    h('details', {},
      h('summary', {}, h('h2', { text: 'Masking', style: 'display:inline' })),
      h('div', { style: 'margin-top:8px' },
        field('Sensitive field pattern (regex on name, id or label)', pattern, 'Matching fields and password inputs are masked at capture.'),
        err,
        h('fieldset', {}, h('legend', { text: 'Value detectors (before sending to a model)' }),
          masking.ALL_DETECTORS.map((d) => checkbox(names[d] || d, enabled.has(d), (on) => {
            if (on) enabled.add(d); else enabled.delete(d);
            saveSettings({ masking: { detectors: masking.ALL_DETECTORS.filter((x) => enabled.has(x)) } });
          }))),
        h('p', { class: 'hint', text: 'Detected values are replaced with placeholders such as <EMAIL_1>. Record ids are never masked.' }),
        h('button', { type: 'button', class: 'btn btn-small', text: 'Reset masking', on: { click: async () => { await saveSettings({ masking: defaultSettings().masking }); renderMasking(); } } }))));
}

// ------------------------------------------------------------ REC-04 unstable patterns

function renderUnstable() {
  const err = h('div', { 'aria-live': 'polite' });
  const ta = h('textarea', {
    class: 'mono', rows: '6', spellcheck: 'false', value: state.settings.unstablePatterns.join('\n'),
    on: {
      input: debounce((e) => {
        const lines = e.target.value.split('\n').map((x) => x.trim()).filter(Boolean);
        const bad = lines.filter((l) => { try { new RegExp(l, 'i'); return false; } catch { return true; } });
        if (bad.length) { setChildren(err, message('error', 'Invalid patterns (not saved):', bad)); return; }
        setChildren(err);
        saveSettings({ unstablePatterns: lines });
      }, 500),
    },
  });
  setChildren(els.unstable,
    h('details', {},
      h('summary', {}, h('h2', { text: 'Unstable ID patterns', style: 'display:inline' })),
      h('div', { style: 'margin-top:8px' },
        field('One regular expression per line', ta, 'Locator candidates whose id, name or test attribute matches are dropped.'),
        err,
        h('button', { type: 'button', class: 'btn btn-small', text: 'Reset to defaults', on: { click: async () => { await saveSettings({ unstablePatterns: sfConfig.unstablePatterns.slice() }); renderUnstable(); } } }))));
}

// ------------------------------------------------------------ Salesforce selector config (rule 0.1 #4)

function renderSfConfig() {
  const err = h('div', { 'aria-live': 'polite' });
  const ta = h('textarea', { class: 'mono', rows: '8', spellcheck: 'false', value: JSON.stringify(state.settings.sfConfigOverrides || {}, null, 2) });
  const apply = async () => {
    let parsed;
    try { parsed = JSON.parse(ta.value || '{}'); } catch (e) { setChildren(err, message('error', 'Not valid JSON: ' + e.message)); return; }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) { setChildren(err, message('error', 'Enter a JSON object, for example {"observe": {"toast": [".my-toast"]}}.')); return; }
    await saveSettings({ sfConfigOverrides: parsed });
    setChildren(err, message('ok', 'Selector overrides applied. Pages being recorded pick them up now.'));
  };
  setChildren(els.sfcfg,
    h('details', {},
      h('summary', {}, h('h2', { text: 'Salesforce selector config', style: 'display:inline' })),
      h('div', { style: 'margin-top:8px' },
        h('p', { class: 'hint', text: 'Override any default selector or URL pattern with JSON. Objects merge; arrays replace.' }),
        field('Overrides (JSON)', ta),
        err,
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'btn btn-small btn-primary', text: 'Apply', on: { click: apply } }),
          h('button', { type: 'button', class: 'btn btn-small', text: 'Clear overrides', on: { click: async () => { await saveSettings({ sfConfigOverrides: {} }); renderSfConfig(); } } })),
        h('details', { style: 'margin-top:8px' }, h('summary', { text: 'Show defaults' }),
          h('pre', { class: 'mono', style: 'white-space:pre-wrap;font-size:11px', text: JSON.stringify(sfConfig, null, 2) })))));
}

// ------------------------------------------------------------ LLM-12 developer options (hidden)

function renderDev() {
  if (!state.dev) { setChildren(els.dev); els.dev.hidden = true; return; }
  els.dev.hidden = false;
  const d = state.settings.dev;
  const err = h('div', { 'aria-live': 'polite' });
  const url = h('input', {
    type: 'text', class: 'mono', value: d.baseUrl, placeholder: 'http://localhost:4320/openai/v1',
    on: {
      input: debounce((e) => {
        const v = e.target.value.trim();
        if (v && !/^http:\/\/localhost(:\d+)?(\/|$)/.test(v)) { setChildren(err, message('error', 'Only http://localhost URLs are accepted.')); return; }
        setChildren(err);
        saveSettings({ dev: { baseUrl: v } });
      }, 400),
    },
  });
  setChildren(els.dev,
    h('h2', { text: 'Developer options' }),
    checkbox('Dev mode', d.enabled, (v) => saveSettings({ dev: { enabled: v } })),
    field('Model provider base URL override', url, 'Used only in dev mode, for the mock server in tests. Replaces the URL of every cloud provider.'),
    err);
}

// ------------------------------------------------------------ clear all data

// ------------------------------------------------------------ EXP-02 export profiles (owner decision 43)

/** The profile being edited (a draft in module state, so storage changes do not wipe typing). */
let profDraft = null;
let profMsg = null;

function renderProfiles() {
  const user = state.settings.exportProfiles || [];
  const ids = new Set(allProfiles(user).map((p) => p.id));
  const dup = async (p) => {
    if (user.length >= PROFILES_MAX) { profMsg = ['error', `At most ${PROFILES_MAX} profiles.`]; renderProfiles(); return; }
    const copy = duplicateProfile(p, ids);
    await saveSettings({ exportProfiles: [...user, copy] });
    profDraft = structuredClone(copy);
    profMsg = ['ok', `Created "${copy.name}". Edit it below.`];
    announce(profMsg[1]);
    renderProfiles();
  };
  const del = async (p) => {
    if (!await confirmDialog('Delete this profile?', `"${p.name}" is removed.`, 'Delete', true)) return;
    await saveSettings({ exportProfiles: user.filter((x) => x.id !== p.id) });
    if (profDraft && profDraft.id === p.id) profDraft = null;
    profMsg = ['ok', `Deleted "${p.name}".`];
    renderProfiles();
  };
  setChildren(els.profiles,
    h('h2', { text: 'Export profiles' }),
    h('p', { class: 'hint', text: 'CSV layouts for test management tools (Results > Download for). Presets are read-only: duplicate one to change its columns. Each export comes with a mapping guide.' }),
    profMsg ? message(profMsg[0], profMsg[1]) : null,
    h('ul', { class: 'profile-list' }, allProfiles(user).map((p) => h('li', {},
      h('strong', { text: p.name }), ` (${LAYOUTS[p.layout] || p.layout}${p.builtIn ? ', preset' : ''})`,
      p.status ? h('div', { class: 'hint', text: p.status }) : null,
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn btn-small', text: 'Duplicate to edit', 'aria-label': `Duplicate ${p.name}`, on: { click: () => dup(p) } }),
        !p.builtIn ? h('button', { type: 'button', class: 'btn btn-small', text: 'Edit', 'aria-label': `Edit ${p.name}`, on: { click: () => { profDraft = structuredClone(p); profMsg = null; renderProfiles(); } } }) : null,
        !p.builtIn ? h('button', { type: 'button', class: 'btn btn-small btn-danger', text: 'Delete', 'aria-label': `Delete ${p.name}`, on: { click: () => del(p) } }) : null)))),
    profDraft ? profileEditor(user) : null);
}

function profileEditor(user) {
  const d = profDraft;
  const v = validateProfile(d);
  const redraw = () => renderProfiles();
  const save = async () => {
    const res = validateProfile(d);
    if (res.errors.length) { profMsg = ['error', res.errors.join(' ')]; redraw(); return; }
    await saveSettings({ exportProfiles: user.map((x) => (x.id === d.id ? structuredClone(d) : x)) });
    profMsg = ['ok', `Saved "${d.name}".`];
    announce(profMsg[1]);
    profDraft = null;
    redraw();
  };
  const move = (i, to) => { const [c] = d.columns.splice(i, 1); d.columns.splice(to, 0, c); redraw(); };
  return h('fieldset', { class: 'profile-editor' }, h('legend', { text: `Edit ${d.name}` }),
    field('Profile name', h('input', { type: 'text', value: d.name, maxlength: '60', on: { input: (e) => { d.name = e.target.value; } } })),
    field('Layout', select(Object.entries(LAYOUTS).map(([value, label]) => ({ value, label })), d.layout, (val) => { d.layout = val; redraw(); })),
    h('ol', { class: 'profile-cols' }, d.columns.map((c, i) => h('li', {},
      h('div', { class: 'grid-2' },
        field(`Header ${i + 1}`, h('input', { type: 'text', value: c.header, maxlength: '80', on: { input: (e) => { c.header = e.target.value; } } })),
        field(`Source ${i + 1}`, select(Object.entries(SOURCES).map(([value, label]) => ({ value, label })), c.source, (val) => { c.source = val; redraw(); }))),
      c.source === 'fixed' ? field(`Fixed text ${i + 1}`, h('input', { type: 'text', value: c.value || '', maxlength: '120', on: { input: (e) => { c.value = e.target.value; } } })) : null,
      d.layout === 'rows' ? checkbox(`Repeat on every step row (column ${i + 1})`, !!c.repeat, (on) => { c.repeat = on; }) : null,
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn btn-small', text: 'Move up', disabled: i === 0, 'aria-label': `Move column ${i + 1} up`, on: { click: () => move(i, i - 1) } }),
        h('button', { type: 'button', class: 'btn btn-small', text: 'Move down', disabled: i === d.columns.length - 1, 'aria-label': `Move column ${i + 1} down`, on: { click: () => move(i, i + 1) } }),
        h('button', { type: 'button', class: 'btn btn-small btn-danger', text: 'Remove', 'aria-label': `Remove column ${i + 1}`, on: { click: () => { d.columns.splice(i, 1); redraw(); } } }))))),
    h('button', { type: 'button', class: 'btn btn-small', text: 'Add column', disabled: d.columns.length >= PROFILE_COLUMNS_MAX, on: { click: () => { d.columns.push({ header: `Column ${d.columns.length + 1}`, source: 'empty', value: '', repeat: false, mapTo: '' }); redraw(); } } }),
    v.warnings.length ? message('warning', 'Check', v.warnings) : null,
    h('div', { class: 'row', style: 'margin-top:6px' },
      h('button', { type: 'button', class: 'btn btn-primary btn-small', text: 'Save profile', on: { click: save } }),
      h('button', { type: 'button', class: 'btn btn-small', text: 'Cancel', on: { click: () => { profDraft = null; redraw(); } } })));
}

function renderDanger() {
  const clear = async () => {
    const ok = await confirmDialog('Clear all data?', 'This deletes every API key (encrypted or not), the recording, the recordings library, screenshots, results, run history, usage totals and every setting. It cannot be undone.', 'Clear all data', true);
    if (!ok) return;
    const res = await sendMessage({ type: 'data:clearAll' });
    toast(res.ok ? 'All data cleared.' : res.error || 'Clearing failed.');
    if (res.ok) location.reload();
  };
  const capture = state.settings.capture;
  const num = (key, labelText, min, max) => field(labelText, h('input', {
    type: 'number', min: String(min), max: String(max), step: '1', value: String(capture[key]),
    on: { change: async (e) => { const v = Math.min(max, Math.max(min, Math.round(Number(e.target.value) || min))); await saveSettings({ capture: { [key]: v } }); await sendMessage({ type: 'shots:prune' }); renderShotUsage(); } },
  }));
  const delShots = async () => {
    const ok = await confirmDialog('Delete all screenshots?', 'Every stored screenshot is deleted, including those of saved recordings.', 'Delete screenshots', true);
    if (!ok) return;
    await sendMessage({ type: 'shots:deleteAll' });
    toast('Screenshots deleted.');
    renderShotUsage();
  };
  els.shotUsage = h('p', { class: 'hint', role: 'status' });
  setChildren(els.danger,
    h('h2', { text: 'Data' }),
    h('p', { class: 'hint', text: 'Everything is stored only in this browser.' }),
    // REC-09 / SEC-08 screenshot retention: the oldest go first when a cap is reached.
    h('h3', { text: 'Screenshots' }),
    h('div', { class: 'grid-2' }, num('screenshotMaxMb', 'Size cap (MB)', 10, 2000), num('screenshotMaxDays', 'Keep for (days)', 1, 365)),
    els.shotUsage,
    h('button', { type: 'button', class: 'btn btn-small', text: 'Delete all screenshots', on: { click: delShots } }),
    h('h3', { text: 'Everything' }),
    h('button', { type: 'button', class: 'btn btn-danger', text: 'Clear all data', on: { click: clear } }));
  renderShotUsage();
}

async function renderShotUsage() {
  if (!els.shotUsage) return;
  els.shotUsage.textContent = `Stored: ${shotUsageText(await allShotMeta())}.`;
}
