/**
 * CagApp — Backend Google Apps Script (Google Sheets)
 * Sincronização em tempo real para o casal via GitHub Pages PWA.
 *
 * COMO CONFIGURAR (leva 2 minutos):
 * 1. Crie uma planilha no Google Sheets (ex.: "CagApp").
 * 2. Vá em Extensões -> Apps Script.
 * 3. Apague o conteúdo padrão e cole TODO este arquivo em Code.gs.
 * 4. (Opcional, recomendado) Defina uma senha em API_SECRET abaixo
 *    (deixe '' se preferir usar sem senha).
 * 5. Clique em Implantar -> Nova implantação -> Tipo: App da Web:
 *      - Descrição: CagApp v1
 *      - Executar como: Eu
 *      - Quem pode acessar: Qualquer pessoa
 * 6. Copie a URL gerada (termina em /exec) e cole em Configurações (⚙) no CagApp!
 * 7. Depois, use "Copiar link mágico" no CagApp e mande no WhatsApp para o seu amor.
 */

const API_SECRET = ''; // Opcional: coloque uma senha compartilhada, ex: 'jora-cagapp-2026'
const SHEET_ENTRIES = 'Registros';
const SHEET_CONFIG = 'Config';

const ENTRIES_HEADERS = ['id', 'personId', 'personName', 'timestamp', 'dateKey', 'note'];
const CONFIG_HEADERS = ['key', 'value'];

function getSpreadsheet_() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

function isAuthorized_(token) {
  if (!API_SECRET) return true;
  return Boolean(token) && String(token).trim() === API_SECRET;
}

function jsonResponse_(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}

function getOrCreateSheet_(name, headers) {
  const ss = getSpreadsheet_();
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  const lastRow = sheet.getLastRow();
  if (lastRow === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length)
      .setFontWeight('bold')
      .setBackground('#7D4E2D')
      .setFontColor('#FFFFFF');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function readEntries_() {
  const sheet = getOrCreateSheet_(SHEET_ENTRIES, ENTRIES_HEADERS);
  const values = sheet.getDataRange().getValues();
  if (values.length <= 1) return [];

  const entries = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const id = row[0] ? String(row[0]).trim() : '';
    const personId = row[1] ? String(row[1]).trim() : '';
    if (!id || !personId) continue;

    let timestamp = row[3];
    if (timestamp instanceof Date) {
      timestamp = timestamp.toISOString();
    } else {
      timestamp = String(timestamp || '').trim();
    }

    let dateKey = row[4];
    if (dateKey instanceof Date) {
      dateKey = Utilities.formatDate(dateKey, Session.getScriptTimeZone(), 'yyyy-MM-dd');
    } else {
      dateKey = String(dateKey || '').trim();
    }

    entries.push({
      id: id,
      personId: personId,
      personName: String(row[2] || '').trim(),
      timestamp: timestamp,
      dateKey: dateKey,
      note: String(row[5] || '').trim(),
    });
  }

  entries.sort(function (a, b) {
    return String(b.timestamp).localeCompare(String(a.timestamp));
  });
  return entries;
}

function readConfig_() {
  const sheet = getOrCreateSheet_(SHEET_CONFIG, CONFIG_HEADERS);
  const values = sheet.getDataRange().getValues();
  const cfg = {};
  for (let i = 1; i < values.length; i++) {
    const k = String(values[i][0] || '').trim();
    if (k) {
      cfg[k] = String(values[i][1] || '').trim();
    }
  }
  return cfg;
}

function saveConfig_(updates) {
  const sheet = getOrCreateSheet_(SHEET_CONFIG, CONFIG_HEADERS);
  const current = readConfig_();
  const allowed = ['person1Name', 'person2Name', 'person1Emoji', 'person2Emoji'];
  allowed.forEach(function (k) {
    if (updates && typeof updates[k] === 'string' && updates[k].trim()) {
      current[k] = updates[k].trim();
    }
  });
  current.updatedAt = new Date().toISOString();

  const rows = [CONFIG_HEADERS];
  Object.keys(current).forEach(function (k) {
    rows.push([k, current[k]]);
  });

  sheet.clearContents();
  sheet.getRange(1, 1, rows.length, 2).setValues(rows);
  sheet.getRange(1, 1, 1, 2)
    .setFontWeight('bold')
    .setBackground('#7D4E2D')
    .setFontColor('#FFFFFF');
  return current;
}

function appendEntryIfMissing_(entry) {
  if (!entry || !entry.id || !entry.personId) return false;
  const sheet = getOrCreateSheet_(SHEET_ENTRIES, ENTRIES_HEADERS);
  const values = sheet.getDataRange().getValues();
  const targetId = String(entry.id).trim();

  for (let i = 1; i < values.length; i++) {
    if (String(values[i][0]).trim() === targetId) {
      return false; // Idempotente: já existe
    }
  }

  const ts = String(entry.timestamp || new Date().toISOString());
  const dateKey = String(entry.dateKey || ts.slice(0, 10));
  sheet.appendRow([
    targetId,
    String(entry.personId).trim(),
    String(entry.personName || '').trim(),
    ts,
    dateKey,
    String(entry.note || '').trim(),
  ]);
  return true;
}

function deleteEntryById_(id) {
  if (!id) return false;
  const sheet = getOrCreateSheet_(SHEET_ENTRIES, ENTRIES_HEADERS);
  const values = sheet.getDataRange().getValues();
  const targetId = String(id).trim();
  for (let i = values.length - 1; i >= 1; i--) {
    if (String(values[i][0]).trim() === targetId) {
      sheet.deleteRow(i + 1);
      return true;
    }
  }
  return false;
}

/**
 * GET:
 *  - ?action=ping&token=... -> testa conexão
 *  - ?action=sync&token=... -> retorna todos os registros e configurações
 */
function doGet(e) {
  try {
    const params = (e && e.parameter) ? e.parameter : {};
    if (!isAuthorized_(params.token)) {
      return jsonResponse_({ ok: false, error: 'Token inválido (verifique o API_SECRET).' });
    }

    const action = params.action || 'sync';
    if (action === 'ping') {
      const ss = getSpreadsheet_();
      return jsonResponse_({
        ok: true,
        app: 'CagApp',
        spreadsheetName: ss.getName(),
        serverTime: new Date().toISOString(),
        config: readConfig_(),
      });
    }

    if (action === 'sync') {
      return jsonResponse_({
        ok: true,
        updatedAt: new Date().toISOString(),
        entries: readEntries_(),
        config: readConfig_(),
      });
    }

    return jsonResponse_({ ok: false, error: 'Ação GET desconhecida: ' + action });
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err) });
  }
}

/**
 * POST (aceita text/plain JSON sem preflight CORS vindo do GitHub Pages):
 *  - action: 'add'       -> adiciona 1 registro
 *  - action: 'delete'    -> remove 1 registro por id
 *  - action: 'batchSync' -> aplica fila offline (adds + deletes) e devolve estado atualizado
 *  - action: 'saveConfig'-> salva nomes/emojis do casal
 */
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const body = JSON.parse(raw);

    if (!isAuthorized_(body.token)) {
      return jsonResponse_({ ok: false, error: 'Token inválido (verifique o API_SECRET).' });
    }

    lock.waitLock(15000);
    const action = body.action || '';

    if (action === 'add') {
      appendEntryIfMissing_(body.entry);
      return jsonResponse_({
        ok: true,
        updatedAt: new Date().toISOString(),
        entries: readEntries_(),
        config: readConfig_(),
      });
    }

    if (action === 'delete') {
      deleteEntryById_(body.id);
      return jsonResponse_({
        ok: true,
        updatedAt: new Date().toISOString(),
        entries: readEntries_(),
        config: readConfig_(),
      });
    }

    if (action === 'batchSync') {
      const adds = Array.isArray(body.adds) ? body.adds : [];
      const deletes = Array.isArray(body.deletes) ? body.deletes : [];
      adds.forEach(function (entry) { appendEntryIfMissing_(entry); });
      deletes.forEach(function (id) { deleteEntryById_(id); });
      if (body.config && typeof body.config === 'object') {
        saveConfig_(body.config);
      }
      return jsonResponse_({
        ok: true,
        updatedAt: new Date().toISOString(),
        entries: readEntries_(),
        config: readConfig_(),
      });
    }

    if (action === 'saveConfig') {
      const saved = saveConfig_(body.config || {});
      return jsonResponse_({
        ok: true,
        updatedAt: new Date().toISOString(),
        config: saved,
      });
    }

    return jsonResponse_({ ok: false, error: 'Ação POST desconhecida: ' + action });
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err) });
  } finally {
    try {
      lock.releaseLock();
    } catch (_) {
      // ignore if lock wasn't acquired
    }
  }
}
