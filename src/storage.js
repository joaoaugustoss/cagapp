/**
 * CagApp — Armazenamento Offline-First + Sincronização Google Sheets (Apps Script)
 * Suporta link mágico de casal (#sync=...) e fila offline automática.
 */

const ENTRIES_KEY = 'cagapp_entries_v1';
const CONFIG_KEY = 'cagapp_config_v1';
const QUEUE_KEY = 'cagapp_queue_v1';

export const DEFAULT_CONFIG = {
  theme: 'auto', // 'light' | 'dark' | 'auto'
  activePersonId: 'p1',
  person1Name: 'João',
  person2Name: 'Amor',
  person1Emoji: '🧻',
  person2Emoji: '👑',
  appsScriptUrl: '',
  apiSecret: '',
  lastSyncedAt: '',
};

export function generateId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return 'cag_' + crypto.randomUUID();
  }
  return 'cag_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 9);
}

/**
 * Carrega configurações e importa automaticamente parâmetros de link mágico (#sync=...).
 */
export function loadConfig() {
  let saved = {};
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (raw) saved = JSON.parse(raw);
  } catch {
    saved = {};
  }

  const merged = { ...DEFAULT_CONFIG, ...saved };
  let importedMagicLink = false;

  try {
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const queryParams = new URLSearchParams(window.location.search);
    const incomingSync = hashParams.get('sync') || queryParams.get('sync');
    const incomingToken = hashParams.get('token') || queryParams.get('token');
    const incomingP1 = hashParams.get('p1') || queryParams.get('p1');
    const incomingP2 = hashParams.get('p2') || queryParams.get('p2');
    const incomingMe = hashParams.get('me') || queryParams.get('me');

    if (incomingSync && /^https:\/\/script\.google\.com\//.test(incomingSync.trim())) {
      merged.appsScriptUrl = incomingSync.trim();
      if (incomingToken !== null) merged.apiSecret = incomingToken.trim();
      if (incomingP1 && incomingP1.trim()) merged.person1Name = incomingP1.trim();
      if (incomingP2 && incomingP2.trim()) merged.person2Name = incomingP2.trim();
      if (incomingMe === 'p1' || incomingMe === 'p2') merged.activePersonId = incomingMe;
      importedMagicLink = true;
      saveConfig(merged);

      if (window.history && window.history.replaceState) {
        window.history.replaceState(null, '', window.location.pathname);
      }
    }
  } catch {
    // Ignora erro de parsing de URL
  }

  return { config: merged, importedMagicLink };
}

export function saveConfig(config) {
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
  } catch {
    // Ignora erro de cota
  }
}

export function resolveTheme(themePref) {
  if (themePref === 'light' || themePref === 'dark') return themePref;
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

export function loadEntries() {
  try {
    const raw = localStorage.getItem(ENTRIES_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveEntries(entries) {
  try {
    localStorage.setItem(ENTRIES_KEY, JSON.stringify(entries));
  } catch {
    // Ignora erro de cota
  }
}

export function loadQueue() {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      adds: Array.isArray(parsed.adds) ? parsed.adds : [],
      deletes: Array.isArray(parsed.deletes) ? parsed.deletes : [],
    };
  } catch {
    return { adds: [], deletes: [] };
  }
}

export function saveQueue(queue) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // Ignora erro de cota
  }
}

export function queueAddEntry(entry) {
  const q = loadQueue();
  q.deletes = q.deletes.filter((id) => id !== entry.id);
  if (!q.adds.some((e) => e.id === entry.id)) {
    q.adds.push(entry);
  }
  saveQueue(q);
}

export function queueDeleteEntry(id) {
  const q = loadQueue();
  const wasPendingAdd = q.adds.some((e) => e.id === id);
  q.adds = q.adds.filter((e) => e.id !== id);
  if (!wasPendingAdd && !q.deletes.includes(id)) {
    q.deletes.push(id);
  }
  saveQueue(q);
}

export function hasPendingQueue() {
  const q = loadQueue();
  return q.adds.length > 0 || q.deletes.length > 0;
}

/**
 * Gera um link mágico para configurar o celular do(a) noivo(a) com 1 clique.
 */
export function buildMagicLink(config, forPartner = true) {
  if (!config.appsScriptUrl) return '';
  const base = window.location.origin + window.location.pathname;
  const params = new URLSearchParams();
  params.set('sync', config.appsScriptUrl.trim());
  if (config.apiSecret) params.set('token', config.apiSecret.trim());
  params.set('p1', config.person1Name || 'João');
  params.set('p2', config.person2Name || 'Amor');
  if (forPartner) {
    params.set('me', config.activePersonId === 'p1' ? 'p2' : 'p1');
  }
  return `${base}#${params.toString()}`;
}

/**
 * Testa a conexão com o Apps Script (?action=ping).
 */
export async function pingSheets(appsScriptUrl, apiSecret = '') {
  const url = new URL(appsScriptUrl.trim());
  url.searchParams.set('action', 'ping');
  if (apiSecret) url.searchParams.set('token', apiSecret.trim());

  const res = await fetch(url.toString(), { method: 'GET', redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'Resposta inválida do Apps Script');
  return data;
}

/**
 * Sincronização completa (envia fila offline se houver, ou faz GET sync).
 */
export async function syncWithSheets(config) {
  if (!config.appsScriptUrl) {
    throw new Error('Planilha não configurada');
  }

  const queue = loadQueue();
  let data;

  if (queue.adds.length > 0 || queue.deletes.length > 0) {
    const res = await fetch(config.appsScriptUrl.trim(), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      redirect: 'follow',
      body: JSON.stringify({
        action: 'batchSync',
        token: config.apiSecret || '',
        adds: queue.adds,
        deletes: queue.deletes,
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Erro ao sincronizar fila');
    saveQueue({ adds: [], deletes: [] });
  } else {
    const url = new URL(config.appsScriptUrl.trim());
    url.searchParams.set('action', 'sync');
    if (config.apiSecret) url.searchParams.set('token', config.apiSecret.trim());

    const res = await fetch(url.toString(), { method: 'GET', redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Erro ao ler planilha');
  }

  return data;
}

/**
 * Envia 1 novo registro imediatamente para o Apps Script.
 */
export async function pushAddToSheets(config, entry) {
  const res = await fetch(config.appsScriptUrl.trim(), {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    redirect: 'follow',
    body: JSON.stringify({
      action: 'add',
      token: config.apiSecret || '',
      entry,
    }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'Erro ao gravar registro');
  return data;
}

/**
 * Remove 1 registro por ID no Apps Script.
 */
export async function pushDeleteToSheets(config, id) {
  const res = await fetch(config.appsScriptUrl.trim(), {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    redirect: 'follow',
    body: JSON.stringify({
      action: 'delete',
      token: config.apiSecret || '',
      id,
    }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'Erro ao excluir registro');
  return data;
}

/**
 * Salva nomes e emojis do casal na aba Config da planilha.
 */
export async function pushConfigToSheets(config) {
  if (!config.appsScriptUrl) return null;
  const res = await fetch(config.appsScriptUrl.trim(), {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    redirect: 'follow',
    body: JSON.stringify({
      action: 'saveConfig',
      token: config.apiSecret || '',
      config: {
        person1Name: config.person1Name,
        person2Name: config.person2Name,
        person1Emoji: config.person1Emoji,
        person2Emoji: config.person2Emoji,
      },
    }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'Erro ao salvar configurações na planilha');
  return data;
}
