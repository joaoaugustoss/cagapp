import {
  computeCoupleStats,
  formatLastPoopLabel,
  getEntryDateKey,
  pluralizeDays,
  toLocalDateKey,
} from './stats.js';
import {
  buildMagicLink,
  generateId,
  hasPendingQueue,
  loadConfig,
  loadEntries,
  pingSheets,
  pushAddToSheets,
  pushConfigToSheets,
  pushDeleteToSheets,
  queueAddEntry,
  queueDeleteEntry,
  resolveTheme,
  saveConfig,
  saveEntries,
  syncWithSheets,
} from './storage.js';

// ==========================================================================
// Estado da Aplicação
// ==========================================================================
const loaded = loadConfig();
const state = {
  config: loaded.config,
  entries: loadEntries(),
  activeTab: 'hoje', // 'hoje' | 'casal' | 'historico'
  historyFilter: 'all', // 'all' | 'p1' | 'p2'
  calYear: new Date().getFullYear(),
  calMonth: new Date().getMonth(),
  selectedDateKey: null,
  syncState: 'local', // 'local' | 'syncing' | 'synced' | 'pending' | 'error'
  pendingDeleteId: null,
};

// Elementos do DOM
const pageContent = document.getElementById('page-content');
const topAppBar = document.getElementById('top-app-bar');
const topBarSubtitle = document.getElementById('top-bar-subtitle');
const syncStatusBtn = document.getElementById('sync-status-btn');
const syncStatusLabel = document.getElementById('sync-status-label');
const syncProgress = document.getElementById('sync-progress');

const settingsDialog = document.getElementById('settings-dialog');
const settingsDialogBody = document.getElementById('settings-dialog-body');
const customLogDialog = document.getElementById('custom-log-dialog');
const confirmDialog = document.getElementById('confirm-dialog');
const confirmDialogBody = document.getElementById('confirm-dialog-body');

const snackbarEl = document.getElementById('m3-snackbar');
const snackbarText = document.getElementById('snackbar-text');
const snackbarActionBtn = document.getElementById('snackbar-action');
let snackbarTimer = null;
let snackbarActionHandler = null;

// ==========================================================================
// Helpers
// ==========================================================================
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getPersonInfo(personId) {
  if (personId === 'p2') {
    return {
      id: 'p2',
      name: state.config.person2Name || 'Amor',
      emoji: state.config.person2Emoji || '👑',
    };
  }
  return {
    id: 'p1',
    name: state.config.person1Name || 'João',
    emoji: state.config.person1Emoji || '🧻',
  };
}

function applyTheme() {
  const effective = resolveTheme(state.config.theme);
  document.documentElement.setAttribute('data-theme', effective);
  const metaTheme = document.getElementById('meta-theme-color');
  if (metaTheme) {
    metaTheme.setAttribute('content', effective === 'dark' ? '#18120F' : '#7D4E2D');
  }
  const iconName = effective === 'dark' ? 'light_mode' : 'dark_mode';
  const topIcon = document.getElementById('top-theme-icon');
  const railIcon = document.getElementById('rail-theme-icon');
  if (topIcon) topIcon.textContent = iconName;
  if (railIcon) railIcon.textContent = iconName;
}

function toggleTheme() {
  const current = resolveTheme(state.config.theme);
  state.config.theme = current === 'dark' ? 'light' : 'dark';
  saveConfig(state.config);
  applyTheme();
}

function showSnackbar(message, options = {}) {
  const { duration = 4200, actionLabel = '', onAction = null } = options;
  clearTimeout(snackbarTimer);
  snackbarText.textContent = message;
  snackbarActionHandler = onAction;

  if (actionLabel && typeof onAction === 'function') {
    snackbarActionBtn.textContent = actionLabel;
    snackbarActionBtn.hidden = false;
  } else {
    snackbarActionBtn.hidden = true;
  }

  snackbarEl.classList.add('visible');
  snackbarTimer = setTimeout(() => {
    snackbarEl.classList.remove('visible');
    snackbarActionHandler = null;
  }, duration);
}

function updateSyncBadge() {
  let badgeState = state.syncState;
  let label = 'Modo local';

  if (!state.config.appsScriptUrl) {
    badgeState = 'local';
    label = 'Modo local';
  } else if (state.syncState === 'syncing') {
    label = 'Sincronizando…';
  } else if (hasPendingQueue()) {
    badgeState = 'pending';
    label = 'Pendente';
  } else if (state.syncState === 'error') {
    label = 'Offline';
  } else {
    badgeState = 'synced';
    label = 'Sincronizado';
  }

  syncStatusBtn.dataset.state = badgeState;
  syncStatusLabel.textContent = label;
  syncProgress.hidden = state.syncState !== 'syncing';
}

function mergeRemoteConfig(remoteCfg) {
  if (!remoteCfg || typeof remoteCfg !== 'object') return;
  let changed = false;
  ['person1Name', 'person2Name', 'person1Emoji', 'person2Emoji'].forEach((k) => {
    if (remoteCfg[k] && remoteCfg[k] !== state.config[k]) {
      state.config[k] = remoteCfg[k];
      changed = true;
    }
  });
  if (changed) saveConfig(state.config);
}

// ==========================================================================
// Ações de Registro & Sincronização
// ==========================================================================
async function performSync({ silent = false } = {}) {
  if (!state.config.appsScriptUrl) {
    state.syncState = 'local';
    updateSyncBadge();
    return false;
  }

  state.syncState = 'syncing';
  updateSyncBadge();

  try {
    const data = await syncWithSheets(state.config);
    if (Array.isArray(data.entries)) {
      state.entries = data.entries;
      saveEntries(state.entries);
    }
    mergeRemoteConfig(data.config);
    state.config.lastSyncedAt = data.updatedAt || new Date().toISOString();
    saveConfig(state.config);
    state.syncState = 'synced';
    updateSyncBadge();
    render();
    if (!silent) showSnackbar('Planilha sincronizada!');
    return true;
  } catch (err) {
    state.syncState = hasPendingQueue() ? 'pending' : 'error';
    updateSyncBadge();
    if (!silent) {
      showSnackbar(`Sem conexão com a planilha (${err.message})`);
    }
    return false;
  }
}

async function logPoop({ personId, dateObj = new Date(), note = '' }) {
  const person = getPersonInfo(personId);
  const entry = {
    id: generateId(),
    personId: person.id,
    personName: person.name,
    timestamp: dateObj.toISOString(),
    dateKey: toLocalDateKey(dateObj),
    note: String(note || '').trim(),
  };

  // Atualização otimista imediata
  state.entries = [entry, ...state.entries].sort((a, b) =>
    String(b.timestamp).localeCompare(String(a.timestamp))
  );
  saveEntries(state.entries);
  render();

  if (navigator.vibrate) {
    try { navigator.vibrate([18, 30, 14]); } catch { /* noop */ }
  }

  const timeFormatted = dateObj.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  });
  showSnackbar(`${person.emoji} ${person.name} registrou às ${timeFormatted}!`, {
    duration: 5000,
    actionLabel: 'Desfazer',
    onAction: () => deleteEntry(entry.id, { skipConfirm: true, silentUndo: true }),
  });

  if (state.config.appsScriptUrl) {
    state.syncState = 'syncing';
    updateSyncBadge();
    try {
      const data = await pushAddToSheets(state.config, entry);
      if (Array.isArray(data.entries)) {
        state.entries = data.entries;
        saveEntries(state.entries);
      }
      mergeRemoteConfig(data.config);
      state.config.lastSyncedAt = data.updatedAt || new Date().toISOString();
      saveConfig(state.config);
      state.syncState = 'synced';
      updateSyncBadge();
      render();
    } catch {
      queueAddEntry(entry);
      state.syncState = 'pending';
      updateSyncBadge();
    }
  }
}

async function deleteEntry(id, { skipConfirm = false, silentUndo = false } = {}) {
  if (!skipConfirm) {
    const found = state.entries.find((e) => e.id === id);
    if (!found) return;
    const person = getPersonInfo(found.personId);
    const fmt = formatLastPoopLabel(found);
    state.pendingDeleteId = id;
    confirmDialogBody.textContent = `Remover o registro de ${person.name} (${fmt.headline})?`;
    confirmDialog.showModal();
    return;
  }

  const existed = state.entries.some((e) => e.id === id);
  if (!existed) return;

  state.entries = state.entries.filter((e) => e.id !== id);
  saveEntries(state.entries);
  render();

  if (silentUndo) {
    showSnackbar('Registro desfeito.');
  } else {
    showSnackbar('Registro removido.');
  }

  if (state.config.appsScriptUrl) {
    state.syncState = 'syncing';
    updateSyncBadge();
    try {
      const data = await pushDeleteToSheets(state.config, id);
      if (Array.isArray(data.entries)) {
        state.entries = data.entries;
        saveEntries(state.entries);
      }
      state.config.lastSyncedAt = data.updatedAt || new Date().toISOString();
      saveConfig(state.config);
      state.syncState = 'synced';
      updateSyncBadge();
      render();
    } catch {
      queueDeleteEntry(id);
      state.syncState = 'pending';
      updateSyncBadge();
    }
  }
}

function spawnCagueiParticles(stageEl) {
  if (!stageEl) return;
  const symbols = ['+1', '💩', '✨', '+1', '🧻'];
  symbols.forEach((sym, idx) => {
    const el = document.createElement('span');
    el.className = 'float-particle';
    el.textContent = sym;
    const spread = (idx - 2) * 34 + (Math.random() * 14 - 7);
    el.style.setProperty('--dx0', `${spread * 0.35}px`);
    el.style.setProperty('--dx1', `${spread * 0.85}px`);
    el.style.setProperty('--dx2', `${spread * 1.25}px`);
    stageEl.appendChild(el);
    setTimeout(() => el.remove(), 900);
  });
}

// ==========================================================================
// Renderização das Telas
// ==========================================================================
function setActiveTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll('.nav-dest').forEach((btn) => {
    const isActive = btn.dataset.tab === tab;
    btn.classList.toggle('active', isActive);
    if (isActive) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderHojeTab(couple) {
  const activeId = state.config.activePersonId === 'p2' ? 'p2' : 'p1';
  const partnerId = activeId === 'p1' ? 'p2' : 'p1';

  const me = getPersonInfo(activeId);
  const partner = getPersonInfo(partnerId);
  const myStats = couple[activeId];
  const partnerStats = couple[partnerId];

  const lastInfo = formatLastPoopLabel(myStats.lastEntry);
  const partnerLast = formatLastPoopLabel(partnerStats.lastEntry);

  // Mensagem da sequência cagando
  let poopStreakStatus = 'Toque em "Caguei" para começar';
  if (myStats.poopStreak > 0 && myStats.poopStreakActiveToday) {
    poopStreakStatus = myStats.poopStreak >= 3
      ? 'Ritmo impecável hoje!'
      : 'Sequência garantida hoje!';
  } else if (myStats.poopStreak > 0 && myStats.poopStreakPendingToday) {
    poopStreakStatus = 'Cague hoje pra manter!';
  } else if (myStats.totalCount > 0) {
    poopStreakStatus = 'Recomece sua sequência hoje';
  }

  // Mensagem da sequência sem cagar
  const hasRecords = myStats.noPoopStreak !== null;
  const dryDisplay = hasRecords ? String(myStats.noPoopStreak) : '—';
  const dryUnit = hasRecords ? (myStats.noPoopStreak === 1 ? 'dia' : 'dias') : '';
  const isDryAlert = hasRecords && myStats.noPoopStreak >= 3;

  let dryStatus = 'Sem registros ainda';
  if (hasRecords) {
    if (myStats.noPoopStreak === 0) {
      dryStatus = 'Alívio em dia — foi hoje!';
    } else if (myStats.noPoopStreak === 1) {
      dryStatus = 'Último cocô foi ontem';
    } else if (myStats.noPoopStreak === 2) {
      dryStatus = `Desde ${lastInfo.detail} · beba água!`;
    } else {
      dryStatus = `Desde ${lastInfo.detail} · hora de fibra!`;
    }
  }

  const todayChipText = myStats.todayCount === 0
    ? 'Ainda não foi hoje'
    : myStats.todayCount === 1
      ? '1 vez hoje'
      : `${myStats.todayCount} vezes hoje`;

  const p1Info = getPersonInfo('p1');
  const p2Info = getPersonInfo('p2');

  return `
    <div class="m3-segmented" role="tablist" aria-label="Selecionar pessoa">
      <button
        type="button"
        class="m3-seg-btn ${activeId === 'p1' ? 'active' : ''}"
        data-person="p1"
        id="switch-p1"
        role="tab"
        aria-selected="${activeId === 'p1'}"
      >
        <span class="seg-emoji">${escapeHtml(p1Info.emoji)}</span>
        <span>${escapeHtml(p1Info.name)}</span>
        <span class="seg-count-badge">${couple.p1.totalCount}</span>
      </button>

      <button
        type="button"
        class="m3-seg-btn ${activeId === 'p2' ? 'active' : ''}"
        data-person="p2"
        id="switch-p2"
        role="tab"
        aria-selected="${activeId === 'p2'}"
      >
        <span class="seg-emoji">${escapeHtml(p2Info.emoji)}</span>
        <span>${escapeHtml(p2Info.name)}</span>
        <span class="seg-count-badge">${couple.p2.totalCount}</span>
      </button>
    </div>

    <section class="hero-card" data-person="${activeId}" aria-label="Registrar cocô">
      <div class="hero-header">
        <div class="hero-person-meta">
          <div class="hero-avatar" aria-hidden="true">${escapeHtml(me.emoji)}</div>
          <div>
            <p class="hero-greeting">${escapeHtml(me.name)}</p>
            <p class="hero-sub">${myStats.monthCount} no mês · ${myStats.weekCount} na semana</p>
          </div>
        </div>

        <div class="hero-total-pill">
          <span class="hero-total-value" id="hero-total-count">${myStats.totalCount}</span>
          <span class="hero-total-label">${myStats.totalCount === 1 ? 'cocô' : 'cocôs'}</span>
        </div>
      </div>

      <div class="caguei-stage" id="caguei-stage">
        <button type="button" class="caguei-btn" id="caguei-btn" aria-label="Registrar cocô agora">
          <span class="caguei-btn-emoji" aria-hidden="true">💩</span>
          <span class="caguei-btn-label">Caguei</span>
          <span class="caguei-btn-hint">+1 agora</span>
        </button>
      </div>

      <div class="last-poop-strip">
        <div class="last-poop-left">
          <div class="last-poop-icon" aria-hidden="true">
            <span class="material-symbols-rounded">schedule</span>
          </div>
          <div>
            <div class="last-poop-kicker">Último cocô</div>
            <div class="last-poop-value" id="last-poop-value">${escapeHtml(lastInfo.headline)}</div>
          </div>
        </div>
        ${lastInfo.relative ? `<span class="last-poop-rel">${escapeHtml(lastInfo.relative)}</span>` : ''}
      </div>

      <div class="hero-footer-actions">
        <span class="today-pill">
          <span class="material-symbols-rounded" style="font-size:16px">check_circle</span>
          ${escapeHtml(todayChipText)}
        </span>

        <button type="button" class="m3-text-btn" id="open-custom-log-btn">
          <span class="material-symbols-rounded" style="font-size:18px">edit_calendar</span>
          Outra data
        </button>
      </div>
    </section>

    <section class="streak-grid" aria-label="Sequências">
      <article class="streak-card poop-streak" id="card-poop-streak">
        <div class="streak-card-top">
          <span class="streak-label">Dias cagando</span>
          <span class="streak-icon-wrap" aria-hidden="true">
            <span class="material-symbols-rounded filled">local_fire_department</span>
          </span>
        </div>
        <div class="streak-number-row">
          <span class="streak-number" id="poop-streak-value">${myStats.poopStreak}</span>
          <span class="streak-unit">${myStats.poopStreak === 1 ? 'dia' : 'dias'}</span>
        </div>
        <div class="streak-status">${escapeHtml(poopStreakStatus)}</div>
        <div class="streak-record">
          <span class="material-symbols-rounded" style="font-size:15px">emoji_events</span>
          Recorde: ${pluralizeDays(myStats.bestPoopStreak)}
        </div>
      </article>

      <article class="streak-card dry-streak ${isDryAlert ? 'alert' : ''}" id="card-dry-streak">
        <div class="streak-card-top">
          <span class="streak-label">Dias sem cagar</span>
          <span class="streak-icon-wrap" aria-hidden="true">
            <span class="material-symbols-rounded filled">${isDryAlert ? 'warning' : 'hourglass_bottom'}</span>
          </span>
        </div>
        <div class="streak-number-row">
          <span class="streak-number" id="dry-streak-value">${dryDisplay}</span>
          ${dryUnit ? `<span class="streak-unit">${dryUnit}</span>` : ''}
        </div>
        <div class="streak-status">${escapeHtml(dryStatus)}</div>
        <div class="streak-record">
          <span class="material-symbols-rounded" style="font-size:15px">history</span>
          Maior pausa: ${pluralizeDays(myStats.bestNoPoopStreak)}
        </div>
      </article>
    </section>

    <button type="button" class="m3-card partner-peek" id="partner-peek-btn" aria-label="Ver placar do casal">
      <div class="partner-peek-left">
        <div class="partner-avatar ${partnerId}" aria-hidden="true">${escapeHtml(partner.emoji)}</div>
        <div>
          <div class="partner-peek-title">${escapeHtml(partner.name)}</div>
          <div class="partner-peek-meta">
            Último: ${escapeHtml(partnerLast.headline)}
          </div>
        </div>
      </div>
      <div class="partner-peek-chips">
        <span class="mini-stat-chip" title="Dias cagando">🔥 ${partnerStats.poopStreak}d</span>
        <span class="mini-stat-chip" title="Total">${partnerStats.totalCount}</span>
      </div>
    </button>
  `;
}

function renderCasalTab(couple) {
  const p1 = getPersonInfo('p1');
  const p2 = getPersonInfo('p2');

  let leaderText = 'Empate técnico no placar geral!';
  if (couple.p1.totalCount > couple.p2.totalCount) {
    const diff = couple.p1.totalCount - couple.p2.totalCount;
    leaderText = `${p1.name} lidera por +${diff} ${diff === 1 ? 'cocô' : 'cocôs'}!`;
  } else if (couple.p2.totalCount > couple.p1.totalCount) {
    const diff = couple.p2.totalCount - couple.p1.totalCount;
    leaderText = `${p2.name} lidera por +${diff} ${diff === 1 ? 'cocô' : 'cocôs'}!`;
  }

  const renderPersonColumn = (person, stats) => {
    const last = formatLastPoopLabel(stats.lastEntry);
    const noPoopText = stats.noPoopStreak === null ? '—' : pluralizeDays(stats.noPoopStreak);
    return `
      <article class="person-compare-card">
        <div class="person-compare-head">
          <div class="partner-avatar ${person.id}" aria-hidden="true">${escapeHtml(person.emoji)}</div>
          <div>
            <h3 class="person-compare-name">${escapeHtml(person.name)}</h3>
            <div class="person-compare-total">${stats.totalCount} ${stats.totalCount === 1 ? 'registro' : 'registros'} no total</div>
          </div>
        </div>
        <div class="compare-rows">
          <div class="compare-row"><span>Hoje</span><strong>${stats.todayCount}</strong></div>
          <div class="compare-row"><span>Este mês</span><strong>${stats.monthCount}</strong></div>
          <div class="compare-row"><span>Dias cagando</span><strong>🔥 ${pluralizeDays(stats.poopStreak)}</strong></div>
          <div class="compare-row"><span>Dias sem cagar</span><strong>⏳ ${noPoopText}</strong></div>
          <div class="compare-row"><span>Recorde cagando</span><strong>🏆 ${pluralizeDays(stats.bestPoopStreak)}</strong></div>
          <div class="compare-row"><span>Maior pausa</span><strong>${pluralizeDays(stats.bestNoPoopStreak)}</strong></div>
          <div class="compare-row"><span>Último</span><strong>${escapeHtml(last.headline)}</strong></div>
        </div>
      </article>
    `;
  };

  const recentFeed = state.entries.slice(0, 12);

  return `
    <section class="couple-banner" aria-label="Resumo do casal">
      <div class="couple-banner-top">
        <div>
          <h2>Placar ${escapeHtml(p1.name)} &amp; ${escapeHtml(p2.name)}</h2>
          <p>${escapeHtml(leaderText)}</p>
        </div>
        <span style="font-size:2rem" aria-hidden="true">${couple.bothPoopedToday ? '💞' : '🧻'}</span>
      </div>

      <div class="couple-kpis">
        <div class="couple-kpi-box">
          <div class="couple-kpi-val">${couple.totalCombined}</div>
          <div class="couple-kpi-lbl">Total juntos</div>
        </div>
        <div class="couple-kpi-box">
          <div class="couple-kpi-val">${couple.todayCombined}</div>
          <div class="couple-kpi-lbl">Hoje juntos</div>
        </div>
        <div class="couple-kpi-box">
          <div class="couple-kpi-val">${couple.syncDaysCount}</div>
          <div class="couple-kpi-lbl">Dias em sincronia</div>
        </div>
      </div>
    </section>

    <section class="versus-grid" aria-label="Comparação individual">
      ${renderPersonColumn(p1, couple.p1)}
      ${renderPersonColumn(p2, couple.p2)}
    </section>

    <h3 class="section-title">
      <span class="material-symbols-rounded">history</span>
      Atividade recente do casal
    </h3>

    ${recentFeed.length === 0
      ? `<div class="empty-state">
          <span class="material-symbols-rounded">sentiment_satisfied</span>
          <p>Nenhum registro ainda. Volte na aba <strong>Hoje</strong> e toque em <strong>Caguei</strong>!</p>
        </div>`
      : `<div class="entry-list">${recentFeed.map(renderEntryRow).join('')}</div>`
    }
  `;
}

function renderEntryRow(entry) {
  const person = getPersonInfo(entry.personId);
  const fmt = formatLastPoopLabel(entry);
  return `
    <div class="entry-item">
      <div class="entry-left">
        <div class="entry-avatar ${person.id}" aria-hidden="true">${escapeHtml(person.emoji)}</div>
        <div>
          <div class="entry-title">${escapeHtml(person.name)} · ${escapeHtml(fmt.headline)}</div>
          <div class="entry-sub">
            ${escapeHtml(fmt.detail)}${entry.note ? ` · ${escapeHtml(entry.note)}` : ''}
          </div>
        </div>
      </div>
      <button
        type="button"
        class="m3-icon-btn delete-entry-btn"
        data-delete-id="${escapeHtml(entry.id)}"
        aria-label="Remover registro"
        title="Remover registro"
      >
        <span class="material-symbols-rounded">delete_outline</span>
      </button>
    </div>
  `;
}

function renderHistoricoTab(couple) {
  const p1 = getPersonInfo('p1');
  const p2 = getPersonInfo('p2');
  const todayKey = toLocalDateKey(new Date());

  const year = state.calYear;
  const month = state.calMonth;
  const firstOfMonth = new Date(year, month, 1);
  const startWeekday = firstOfMonth.getDay(); // 0 = Dom
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const rawMonthLabel = firstOfMonth.toLocaleDateString('pt-BR', {
    month: 'long',
    year: 'numeric',
  });
  const monthLabel = rawMonthLabel.charAt(0).toUpperCase() + rawMonthLabel.slice(1);

  const cells = [];
  for (let i = 0; i < startWeekday; i++) {
    cells.push('<div class="cal-day empty"></div>');
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const dk = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const hasP1 = (couple.p1.dayCounts[dk] || 0) > 0;
    const hasP2 = (couple.p2.dayCounts[dk] || 0) > 0;
    const showP1 = hasP1 && (state.historyFilter === 'all' || state.historyFilter === 'p1');
    const showP2 = hasP2 && (state.historyFilter === 'all' || state.historyFilter === 'p2');

    const classes = ['cal-day'];
    if (dk === todayKey) classes.push('today');
    if (dk === state.selectedDateKey) classes.push('selected');

    cells.push(`
      <button type="button" class="${classes.join(' ')}" data-cal-day="${dk}" aria-label="${day} de ${monthLabel}">
        <span>${day}</span>
        <span class="cal-dots">
          ${showP1 ? '<span class="cal-dot p1"></span>' : ''}
          ${showP2 ? '<span class="cal-dot p2"></span>' : ''}
        </span>
      </button>
    `);
  }

  const filteredEntries = state.entries.filter((e) => {
    if (state.historyFilter !== 'all' && e.personId !== state.historyFilter) return false;
    if (state.selectedDateKey && getEntryDateKey(e) !== state.selectedDateKey) return false;
    return true;
  });

  const selectedLabel = state.selectedDateKey
    ? state.selectedDateKey.split('-').reverse().join('/')
    : '';

  return `
    <div class="filter-chips" role="group" aria-label="Filtrar por pessoa">
      <button type="button" class="m3-chip ${state.historyFilter === 'all' ? 'active' : ''}" data-filter="all">
        Todos (${state.entries.length})
      </button>
      <button type="button" class="m3-chip ${state.historyFilter === 'p1' ? 'active' : ''}" data-filter="p1">
        ${escapeHtml(p1.emoji)} ${escapeHtml(p1.name)} (${couple.p1.totalCount})
      </button>
      <button type="button" class="m3-chip ${state.historyFilter === 'p2' ? 'active' : ''}" data-filter="p2">
        ${escapeHtml(p2.emoji)} ${escapeHtml(p2.name)} (${couple.p2.totalCount})
      </button>
    </div>

    <section class="calendar-card" aria-label="Calendário mensal">
      <div class="cal-header">
        <button type="button" class="m3-icon-btn" id="cal-prev-btn" aria-label="Mês anterior">
          <span class="material-symbols-rounded">chevron_left</span>
        </button>
        <span class="cal-month-label">${escapeHtml(monthLabel)}</span>
        <button type="button" class="m3-icon-btn" id="cal-next-btn" aria-label="Próximo mês">
          <span class="material-symbols-rounded">chevron_right</span>
        </button>
      </div>

      <div class="cal-weekdays" aria-hidden="true">
        <span>D</span><span>S</span><span>T</span><span>Q</span><span>Q</span><span>S</span><span>S</span>
      </div>

      <div class="cal-days">
        ${cells.join('')}
      </div>

      <div class="cal-legend">
        <div class="legend-items">
          <span class="legend-item"><span class="cal-dot p1"></span> ${escapeHtml(p1.name)}</span>
          <span class="legend-item"><span class="cal-dot p2"></span> ${escapeHtml(p2.name)}</span>
        </div>
        ${state.selectedDateKey
          ? `<button type="button" class="m3-text-btn" id="clear-date-filter" style="height:28px;font-size:0.76rem">Limpar dia (${selectedLabel})</button>`
          : '<span>Toque num dia para filtrar</span>'
        }
      </div>
    </section>

    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
      <h3 class="section-title">
        <span class="material-symbols-rounded">list_alt</span>
        ${state.selectedDateKey ? `Registros de ${selectedLabel}` : 'Todos os registros'}
      </h3>
      <button type="button" class="m3-tonal-btn" id="history-add-btn" style="height:34px;font-size:0.8rem">
        <span class="material-symbols-rounded" style="font-size:18px">add</span>
        Adicionar
      </button>
    </div>

    ${filteredEntries.length === 0
      ? `<div class="empty-state">
          <span class="material-symbols-rounded">event_busy</span>
          <p>Nenhum registro encontrado para este filtro.</p>
        </div>`
      : `<div class="entry-list">${filteredEntries.slice(0, 60).map(renderEntryRow).join('')}</div>`
    }
  `;
}

function render() {
  const couple = computeCoupleStats(state.entries, new Date());
  const p1 = getPersonInfo('p1');
  const p2 = getPersonInfo('p2');
  topBarSubtitle.textContent = `${p1.name} & ${p2.name}`;

  if (state.activeTab === 'hoje') {
    pageContent.innerHTML = renderHojeTab(couple);
  } else if (state.activeTab === 'casal') {
    pageContent.innerHTML = renderCasalTab(couple);
  } else {
    pageContent.innerHTML = renderHistoricoTab(couple);
  }

  bindPageEvents();
}

function bindPageEvents() {
  // Troca de pessoa na aba Hoje
  const sw1 = document.getElementById('switch-p1');
  const sw2 = document.getElementById('switch-p2');
  if (sw1) {
    sw1.addEventListener('click', () => {
      state.config.activePersonId = 'p1';
      saveConfig(state.config);
      render();
    });
  }
  if (sw2) {
    sw2.addEventListener('click', () => {
      state.config.activePersonId = 'p2';
      saveConfig(state.config);
      render();
    });
  }

  // Botão principal "Caguei"
  const cagueiBtn = document.getElementById('caguei-btn');
  if (cagueiBtn) {
    cagueiBtn.addEventListener('click', () => {
      logPoop({ personId: state.config.activePersonId });
      const freshBtn = document.getElementById('caguei-btn');
      const freshStage = document.getElementById('caguei-stage');
      if (freshBtn) {
        freshBtn.classList.remove('pop');
        void freshBtn.offsetWidth;
        freshBtn.classList.add('pop');
      }
      spawnCagueiParticles(freshStage);
    });
  }

  // Registrar outra data
  const openCustomBtn = document.getElementById('open-custom-log-btn');
  if (openCustomBtn) {
    openCustomBtn.addEventListener('click', () => openCustomLogModal());
  }

  const historyAddBtn = document.getElementById('history-add-btn');
  if (historyAddBtn) {
    historyAddBtn.addEventListener('click', () => openCustomLogModal(state.selectedDateKey));
  }

  // Peek do parceiro -> aba Casal
  const partnerPeekBtn = document.getElementById('partner-peek-btn');
  if (partnerPeekBtn) {
    partnerPeekBtn.addEventListener('click', () => setActiveTab('casal'));
  }

  // Filtros do histórico
  pageContent.querySelectorAll('[data-filter]').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.historyFilter = chip.dataset.filter;
      render();
    });
  });

  // Navegação do calendário
  const calPrev = document.getElementById('cal-prev-btn');
  const calNext = document.getElementById('cal-next-btn');
  if (calPrev) {
    calPrev.addEventListener('click', () => {
      state.calMonth -= 1;
      if (state.calMonth < 0) {
        state.calMonth = 11;
        state.calYear -= 1;
      }
      render();
    });
  }
  if (calNext) {
    calNext.addEventListener('click', () => {
      state.calMonth += 1;
      if (state.calMonth > 11) {
        state.calMonth = 0;
        state.calYear += 1;
      }
      render();
    });
  }

  pageContent.querySelectorAll('[data-cal-day]').forEach((dayBtn) => {
    dayBtn.addEventListener('click', () => {
      const dk = dayBtn.dataset.calDay;
      state.selectedDateKey = state.selectedDateKey === dk ? null : dk;
      render();
    });
  });

  const clearDateBtn = document.getElementById('clear-date-filter');
  if (clearDateBtn) {
    clearDateBtn.addEventListener('click', () => {
      state.selectedDateKey = null;
      render();
    });
  }

  // Botões de excluir registro
  pageContent.querySelectorAll('.delete-entry-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      deleteEntry(btn.dataset.deleteId);
    });
  });
}

// ==========================================================================
// Modais (Outro Horário & Configurações / Google Sheets)
// ==========================================================================
function openCustomLogModal(prefillDateKey = null) {
  const selectEl = document.getElementById('custom-log-person');
  const dateEl = document.getElementById('custom-log-date');
  const timeEl = document.getElementById('custom-log-time');
  const noteEl = document.getElementById('custom-log-note');

  const p1 = getPersonInfo('p1');
  const p2 = getPersonInfo('p2');
  selectEl.innerHTML = `
    <option value="p1">${escapeHtml(p1.emoji)} ${escapeHtml(p1.name)}</option>
    <option value="p2">${escapeHtml(p2.emoji)} ${escapeHtml(p2.name)}</option>
  `;
  selectEl.value = state.config.activePersonId || 'p1';

  const now = new Date();
  dateEl.value = prefillDateKey || toLocalDateKey(now);
  timeEl.value = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  noteEl.value = '';

  customLogDialog.showModal();
}

function openSettingsModal() {
  const cfg = state.config;
  const lastSyncStr = cfg.lastSyncedAt
    ? new Date(cfg.lastSyncedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
    : 'Nunca sincronizado';

  settingsDialogBody.innerHTML = `
    <section class="settings-section">
      <h3><span class="material-symbols-rounded" style="font-size:20px">favorite</span> Nomes do Casal</h3>
      <div class="field-row-2">
        <div class="field-group">
          <label class="field-label" for="set-p1-name">Pessoa 1</label>
          <input class="m3-input" id="set-p1-name" type="text" maxlength="24" value="${escapeHtml(cfg.person1Name)}" />
        </div>
        <div class="field-group">
          <label class="field-label" for="set-p2-name">Pessoa 2</label>
          <input class="m3-input" id="set-p2-name" type="text" maxlength="24" value="${escapeHtml(cfg.person2Name)}" />
        </div>
      </div>
      <div class="field-row-2">
        <div class="field-group">
          <label class="field-label" for="set-p1-emoji">Emoji 1</label>
          <input class="m3-input" id="set-p1-emoji" type="text" maxlength="4" value="${escapeHtml(cfg.person1Emoji)}" />
        </div>
        <div class="field-group">
          <label class="field-label" for="set-p2-emoji">Emoji 2</label>
          <input class="m3-input" id="set-p2-emoji" type="text" maxlength="4" value="${escapeHtml(cfg.person2Emoji)}" />
        </div>
      </div>
      <div class="btn-row">
        <button type="button" class="m3-tonal-btn" id="save-names-btn">
          <span class="material-symbols-rounded" style="font-size:18px">save</span>
          Salvar nomes
        </button>
      </div>
    </section>

    <section class="settings-section">
      <h3><span class="material-symbols-rounded" style="font-size:20px">cloud_sync</span> Planilha Google Sheets</h3>
      <p class="settings-hint">
        Conecte sua planilha via Google Apps Script para sincronizar os dois celulares automaticamente.
        Última sincronização: <strong>${escapeHtml(lastSyncStr)}</strong>.
      </p>

      <div class="field-group">
        <label class="field-label" for="set-script-url">URL do Web App (/exec)</label>
        <input
          class="m3-input"
          id="set-script-url"
          type="url"
          placeholder="https://script.google.com/macros/s/.../exec"
          value="${escapeHtml(cfg.appsScriptUrl)}"
        />
      </div>

      <div class="field-group">
        <label class="field-label" for="set-api-secret">API_SECRET (opcional)</label>
        <input
          class="m3-input"
          id="set-api-secret"
          type="password"
          placeholder="Deixe vazio se não definiu senha no Code.gs"
          value="${escapeHtml(cfg.apiSecret)}"
        />
      </div>

      <div class="btn-row">
        <button type="button" class="m3-filled-btn" id="save-sync-btn">
          <span class="material-symbols-rounded" style="font-size:18px">sync</span>
          Salvar e sincronizar
        </button>
        <button type="button" class="m3-outlined-btn" id="test-sync-btn">
          Testar conexão
        </button>
        <button type="button" class="m3-tonal-btn" id="copy-magic-link-btn" ${cfg.appsScriptUrl ? '' : 'disabled'}>
          <span class="material-symbols-rounded" style="font-size:18px">share</span>
          Link mágico pro mozão
        </button>
      </div>

      <details class="setup-accordion">
        <summary>
          <span class="material-symbols-rounded" style="font-size:18px">help</span>
          Como conectar a planilha (passo a passo)
        </summary>
        <ol class="setup-steps">
          <li>Crie uma planilha nova no Google Sheets (ex.: <strong>CagApp</strong>).</li>
          <li>Clique em <strong>Extensões → Apps Script</strong>.</li>
          <li>Cole o código de <code>apps-script/Code.gs</code> do repositório e salve.</li>
          <li>Clique em <strong>Implantar → Nova implantação → App da Web</strong>.</li>
          <li>Em <strong>Executar como</strong> escolha <em>Eu</em>, e em <strong>Quem pode acessar</strong> escolha <em>Qualquer pessoa</em>.</li>
          <li>Copie a URL terminada em <code>/exec</code>, cole acima e toque em <strong>Salvar e sincronizar</strong>.</li>
          <li>Toque em <strong>Link mágico pro mozão</strong> e mande no WhatsApp para configurar o outro celular em 1 clique!</li>
        </ol>
      </details>
    </section>

    <section class="settings-section">
      <h3><span class="material-symbols-rounded" style="font-size:20px">backup</span> Backup local</h3>
      <div class="btn-row">
        <button type="button" class="m3-outlined-btn" id="export-json-btn">
          <span class="material-symbols-rounded" style="font-size:18px">download</span>
          Exportar JSON
        </button>
        <button type="button" class="m3-outlined-btn" id="import-json-btn">
          <span class="material-symbols-rounded" style="font-size:18px">upload</span>
          Importar JSON
        </button>
        <input type="file" id="import-json-file" accept="application/json" hidden />
      </div>
    </section>
  `;

  // Eventos dentro do modal de configurações
  document.getElementById('save-names-btn').addEventListener('click', async () => {
    const p1Name = document.getElementById('set-p1-name').value.trim() || 'João';
    const p2Name = document.getElementById('set-p2-name').value.trim() || 'Amor';
    const p1Emoji = document.getElementById('set-p1-emoji').value.trim() || '🧻';
    const p2Emoji = document.getElementById('set-p2-emoji').value.trim() || '👑';

    state.config.person1Name = p1Name;
    state.config.person2Name = p2Name;
    state.config.person1Emoji = p1Emoji;
    state.config.person2Emoji = p2Emoji;
    saveConfig(state.config);
    render();
    showSnackbar('Nomes atualizados!');

    if (state.config.appsScriptUrl) {
      try {
        await pushConfigToSheets(state.config);
      } catch {
        // Silencioso se offline
      }
    }
  });

  document.getElementById('test-sync-btn').addEventListener('click', async () => {
    const url = document.getElementById('set-script-url').value.trim();
    const secret = document.getElementById('set-api-secret').value.trim();
    if (!url) {
      showSnackbar('Cole a URL do Google Apps Script primeiro.');
      return;
    }
    try {
      showSnackbar('Testando conexão…', { duration: 2000 });
      const res = await pingSheets(url, secret);
      showSnackbar(`Conectado à planilha "${res.spreadsheetName || 'Google Sheets'}"!`);
    } catch (err) {
      showSnackbar(`Falha na conexão: ${err.message}`);
    }
  });

  document.getElementById('save-sync-btn').addEventListener('click', async () => {
    const url = document.getElementById('set-script-url').value.trim();
    const secret = document.getElementById('set-api-secret').value.trim();
    state.config.appsScriptUrl = url;
    state.config.apiSecret = secret;
    saveConfig(state.config);
    updateSyncBadge();

    if (!url) {
      showSnackbar('Planilha desconectada. Usando modo local.');
      openSettingsModal();
      return;
    }

    // Se já houver registros locais antes de conectar, garante que subam na primeira sync
    if (state.entries.length > 0) {
      state.entries.forEach((entry) => queueAddEntry(entry));
    }

    const ok = await performSync();
    if (ok) {
      await pushConfigToSheets(state.config).catch(() => {});
      openSettingsModal();
    }
  });

  document.getElementById('copy-magic-link-btn').addEventListener('click', async () => {
    const link = buildMagicLink(state.config, true);
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      showSnackbar('Link mágico copiado! Mande no WhatsApp pro seu amor.');
    } catch {
      window.prompt('Copie este link mágico e mande pro seu amor:', link);
    }
  });

  document.getElementById('export-json-btn').addEventListener('click', () => {
    const payload = {
      app: 'CagApp',
      exportedAt: new Date().toISOString(),
      config: {
        person1Name: state.config.person1Name,
        person2Name: state.config.person2Name,
        person1Emoji: state.config.person1Emoji,
        person2Emoji: state.config.person2Emoji,
      },
      entries: state.entries,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `cagapp-backup-${toLocalDateKey(new Date())}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    showSnackbar('Backup exportado!');
  });

  const fileInput = document.getElementById('import-json-file');
  document.getElementById('import-json-btn').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const incoming = Array.isArray(parsed.entries) ? parsed.entries : [];
      const existingIds = new Set(state.entries.map((e) => e.id));
      let added = 0;
      incoming.forEach((e) => {
        if (e && e.id && e.personId && !existingIds.has(e.id)) {
          state.entries.push(e);
          existingIds.add(e.id);
          if (state.config.appsScriptUrl) queueAddEntry(e);
          added += 1;
        }
      });
      state.entries.sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));
      saveEntries(state.entries);
      render();
      showSnackbar(`Importados ${added} novos registros!`);
      if (state.config.appsScriptUrl && added > 0) performSync({ silent: true });
    } catch {
      showSnackbar('Arquivo JSON inválido.');
    }
  });

  if (!settingsDialog.open) settingsDialog.showModal();
}

// ==========================================================================
// Inicialização e Listeners Globais
// ==========================================================================
function init() {
  applyTheme();
  updateSyncBadge();
  render();

  // Navegação
  document.querySelectorAll('.nav-dest').forEach((btn) => {
    btn.addEventListener('click', () => setActiveTab(btn.dataset.tab));
  });

  // Botões do topo e rail
  document.getElementById('top-theme-btn').addEventListener('click', toggleTheme);
  document.getElementById('rail-theme-btn').addEventListener('click', toggleTheme);
  document.getElementById('top-settings-btn').addEventListener('click', openSettingsModal);
  document.getElementById('rail-settings-btn').addEventListener('click', openSettingsModal);

  syncStatusBtn.addEventListener('click', () => {
    if (state.config.appsScriptUrl) {
      performSync();
    } else {
      openSettingsModal();
    }
  });

  // Fechar modais
  document.getElementById('settings-close-btn').addEventListener('click', () => settingsDialog.close());
  document.getElementById('settings-close-x').addEventListener('click', () => settingsDialog.close());

  document.getElementById('custom-log-cancel').addEventListener('click', () => customLogDialog.close());
  document.getElementById('custom-log-close-x').addEventListener('click', () => customLogDialog.close());
  document.getElementById('custom-log-save').addEventListener('click', () => {
    const personId = document.getElementById('custom-log-person').value;
    const dateVal = document.getElementById('custom-log-date').value;
    const timeVal = document.getElementById('custom-log-time').value || '12:00';
    const noteVal = document.getElementById('custom-log-note').value;
    if (!dateVal) return;

    const [y, m, d] = dateVal.split('-').map(Number);
    const [hh, mm] = timeVal.split(':').map(Number);
    const dateObj = new Date(y, m - 1, d, hh || 12, mm || 0, 0);
    customLogDialog.close();
    logPoop({ personId, dateObj, note: noteVal });
  });

  document.getElementById('confirm-cancel-btn').addEventListener('click', () => {
    state.pendingDeleteId = null;
    confirmDialog.close();
  });
  document.getElementById('confirm-ok-btn').addEventListener('click', () => {
    const id = state.pendingDeleteId;
    state.pendingDeleteId = null;
    confirmDialog.close();
    if (id) deleteEntry(id, { skipConfirm: true });
  });

  // Snackbar action (Desfazer)
  snackbarActionBtn.addEventListener('click', () => {
    if (typeof snackbarActionHandler === 'function') {
      const fn = snackbarActionHandler;
      snackbarActionHandler = null;
      snackbarEl.classList.remove('visible');
      fn();
    }
  });

  // Elevação da Top App Bar ao rolar
  window.addEventListener('scroll', () => {
    topAppBar.classList.toggle('scrolled', window.scrollY > 8);
  }, { passive: true });

  // Auto-sync ao voltar online ou focar janela
  window.addEventListener('online', () => {
    if (state.config.appsScriptUrl) performSync({ silent: true });
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.config.appsScriptUrl) {
      performSync({ silent: true });
    }
  });

  if (loaded.importedMagicLink) {
    showSnackbar('Link mágico conectado! Sincronizando planilha…');
  }
  if (state.config.appsScriptUrl) {
    performSync({ silent: !loaded.importedMagicLink });
  }

  // Registro do Service Worker para PWA instalável
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }
}

init();
