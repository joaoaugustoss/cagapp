/**
 * CagApp — Motor de contagem, datas e sequências (streaks)
 * Calcula dias seguidos cagando, dias sem cagar, recordes e placar do casal.
 */

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Converte Date ou ISO string para chave local YYYY-MM-DD.
 */
export function toLocalDateKey(input = new Date()) {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return '';
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Normaliza a chave de data de um registro (usa dateKey se válido, senão deriva do timestamp).
 */
export function getEntryDateKey(entry) {
  if (entry && typeof entry.dateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(entry.dateKey)) {
    return entry.dateKey;
  }
  if (entry && entry.timestamp) {
    return toLocalDateKey(entry.timestamp);
  }
  return '';
}

/**
 * Converte YYYY-MM-DD para timestamp UTC ao meio-dia (evita bugs de horário de verão).
 */
function dateKeyToUtcNoon(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  return Date.UTC(y, m - 1, d, 12, 0, 0);
}

/**
 * Retorna a diferença exata em dias de calendário: keyA - keyB.
 */
export function diffCalendarDays(keyA, keyB) {
  return Math.round((dateKeyToUtcNoon(keyA) - dateKeyToUtcNoon(keyB)) / MS_PER_DAY);
}

/**
 * Desloca uma chave YYYY-MM-DD em `deltaDays` dias.
 */
export function shiftDateKey(dateKey, deltaDays) {
  const utc = new Date(dateKeyToUtcNoon(dateKey) + deltaDays * MS_PER_DAY);
  const y = utc.getUTCFullYear();
  const m = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const d = String(utc.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Calcula estatísticas completas e sequências de uma pessoa.
 */
export function computePersonStats(entries, personId, nowDate = new Date()) {
  const todayKey = toLocalDateKey(nowDate);
  const currentMonthPrefix = todayKey.slice(0, 7); // YYYY-MM
  const sevenDaysAgoKey = shiftDateKey(todayKey, -6);

  const personEntries = (Array.isArray(entries) ? entries : [])
    .filter((e) => e && e.personId === personId && getEntryDateKey(e))
    .slice()
    .sort((a, b) => {
      const timeCmp = String(b.timestamp || '').localeCompare(String(a.timestamp || ''));
      if (timeCmp !== 0) return timeCmp;
      return getEntryDateKey(b).localeCompare(getEntryDateKey(a));
    });

  const dayCounts = Object.create(null);
  let todayCount = 0;
  let monthCount = 0;
  let weekCount = 0;

  for (const entry of personEntries) {
    const dk = getEntryDateKey(entry);
    dayCounts[dk] = (dayCounts[dk] || 0) + 1;
    if (dk === todayKey) todayCount += 1;
    if (dk.startsWith(currentMonthPrefix)) monthCount += 1;
    if (dk >= sevenDaysAgoKey && dk <= todayKey) weekCount += 1;
  }

  const uniqueDays = Object.keys(dayCounts).sort(); // crescente YYYY-MM-DD
  const totalCount = personEntries.length;
  const lastEntry = personEntries.length > 0 ? personEntries[0] : null;

  if (uniqueDays.length === 0) {
    return {
      personId,
      totalCount: 0,
      todayCount: 0,
      monthCount: 0,
      weekCount: 0,
      uniqueDaysCount: 0,
      lastEntry: null,
      lastDateKey: null,
      daysSinceLast: null,
      poopStreak: 0,
      poopStreakActiveToday: false,
      poopStreakPendingToday: false,
      bestPoopStreak: 0,
      noPoopStreak: null,
      bestNoPoopStreak: 0,
      avgPerWeek: 0,
      dayCounts,
    };
  }

  // Filtra dias até hoje para o cálculo de streaks atuais (ignora eventuais datas futuras)
  const daysUpToToday = uniqueDays.filter((d) => d <= todayKey);
  const lastDateKey = daysUpToToday.length > 0
    ? daysUpToToday[daysUpToToday.length - 1]
    : uniqueDays[uniqueDays.length - 1];

  const rawDiff = diffCalendarDays(todayKey, lastDateKey);
  const daysSinceLast = Math.max(0, rawDiff);

  // 1) Melhor sequência cagando & maior pausa entre registros
  let bestPoopStreak = 1;
  let runningPoop = 1;
  let maxGapBetweenPoops = 0;

  for (let i = 1; i < uniqueDays.length; i++) {
    const gap = diffCalendarDays(uniqueDays[i], uniqueDays[i - 1]);
    if (gap === 1) {
      runningPoop += 1;
      if (runningPoop > bestPoopStreak) bestPoopStreak = runningPoop;
    } else if (gap > 1) {
      runningPoop = 1;
      const dryDaysBetween = gap - 1;
      if (dryDaysBetween > maxGapBetweenPoops) {
        maxGapBetweenPoops = dryDaysBetween;
      }
    }
  }

  // 2) Sequência atual cagando (dias consecutivos com >= 1 cocô)
  // Se foi hoje -> conta a partir de hoje.
  // Se foi ontem (e hoje ainda não terminou) -> mantém a sequência ativa com aviso "cague hoje pra manter!".
  // Se faz 2+ dias -> sequência quebrada (0).
  const daySet = new Set(daysUpToToday);
  let poopStreak = 0;
  let poopStreakActiveToday = false;
  let poopStreakPendingToday = false;

  if (daySet.has(todayKey)) {
    poopStreakActiveToday = true;
    let cursor = todayKey;
    while (daySet.has(cursor)) {
      poopStreak += 1;
      cursor = shiftDateKey(cursor, -1);
    }
  } else if (daySet.has(shiftDateKey(todayKey, -1))) {
    poopStreakPendingToday = true;
    let cursor = shiftDateKey(todayKey, -1);
    while (daySet.has(cursor)) {
      poopStreak += 1;
      cursor = shiftDateKey(cursor, -1);
    }
  }

  // 3) Sequência atual sem cagar (dias desde o último registro: 0 = foi hoje, 1 = último foi ontem, 2+ = N dias sem ir)
  const noPoopStreak = daysSinceLast;
  const bestNoPoopStreak = Math.max(maxGapBetweenPoops, noPoopStreak);

  // Média semanal desde o primeiro registro
  const firstDay = uniqueDays[0];
  const spanDays = Math.max(1, diffCalendarDays(todayKey, firstDay) + 1);
  const weeks = Math.max(1, spanDays / 7);
  const avgPerWeek = Math.round((totalCount / weeks) * 10) / 10;

  return {
    personId,
    totalCount,
    todayCount,
    monthCount,
    weekCount,
    uniqueDaysCount: uniqueDays.length,
    lastEntry,
    lastDateKey,
    daysSinceLast,
    poopStreak,
    poopStreakActiveToday,
    poopStreakPendingToday,
    bestPoopStreak,
    noPoopStreak,
    bestNoPoopStreak,
    avgPerWeek,
    dayCounts,
  };
}

/**
 * Calcula estatísticas combinadas do casal.
 */
export function computeCoupleStats(entries, nowDate = new Date()) {
  const p1 = computePersonStats(entries, 'p1', nowDate);
  const p2 = computePersonStats(entries, 'p2', nowDate);
  const todayKey = toLocalDateKey(nowDate);

  const p1Days = new Set(Object.keys(p1.dayCounts));
  const p2Days = new Set(Object.keys(p2.dayCounts));
  const syncDays = [];
  for (const dk of p1Days) {
    if (p2Days.has(dk)) syncDays.push(dk);
  }
  syncDays.sort();

  // Sequência de dias em que AMBOS cagaram
  const syncSet = new Set(syncDays);
  let coupleSyncStreak = 0;
  if (syncSet.has(todayKey)) {
    let cursor = todayKey;
    while (syncSet.has(cursor)) {
      coupleSyncStreak += 1;
      cursor = shiftDateKey(cursor, -1);
    }
  } else if (syncSet.has(shiftDateKey(todayKey, -1))) {
    let cursor = shiftDateKey(todayKey, -1);
    while (syncSet.has(cursor)) {
      coupleSyncStreak += 1;
      cursor = shiftDateKey(cursor, -1);
    }
  }

  return {
    p1,
    p2,
    totalCombined: p1.totalCount + p2.totalCount,
    todayCombined: p1.todayCount + p2.todayCount,
    monthCombined: p1.monthCount + p2.monthCount,
    syncDaysCount: syncDays.length,
    coupleSyncStreak,
    bothPoopedToday: p1.todayCount > 0 && p2.todayCount > 0,
  };
}

/**
 * Formata data/hora do último cocô em português amigável.
 */
export function formatLastPoopLabel(entry, nowDate = new Date()) {
  if (!entry) {
    return {
      headline: 'Nenhum registro ainda',
      detail: 'Toque em "Caguei" para começar',
      relative: '',
    };
  }

  const todayKey = toLocalDateKey(nowDate);
  const yesterdayKey = shiftDateKey(todayKey, -1);
  const dk = getEntryDateKey(entry);
  const d = new Date(entry.timestamp);
  const hasValidTime = !Number.isNaN(d.getTime());

  const timeStr = hasValidTime
    ? d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    : '';

  const [y, m, day] = dk.split('-');
  const shortDate = `${day}/${m}/${y}`;
  const dayMonth = `${day}/${m}`;

  let headline = shortDate;
  if (dk === todayKey) {
    headline = timeStr ? `Hoje às ${timeStr}` : 'Hoje';
  } else if (dk === yesterdayKey) {
    headline = timeStr ? `Ontem às ${timeStr}` : 'Ontem';
  } else {
    headline = timeStr ? `${dayMonth} às ${timeStr}` : shortDate;
  }

  let relative = '';
  if (hasValidTime) {
    const diffMs = nowDate.getTime() - d.getTime();
    const diffMin = Math.floor(diffMs / 60000);
    if (diffMin < 1 && diffMs >= -60000) {
      relative = 'agora mesmo';
    } else if (diffMin >= 1 && diffMin < 60) {
      relative = `há ${diffMin} min`;
    } else {
      const diffHours = Math.floor(diffMin / 60);
      if (diffHours >= 1 && diffHours < 24 && dk === todayKey) {
        relative = `há ${diffHours}h`;
      } else {
        const diffDays = Math.max(0, diffCalendarDays(todayKey, dk));
        if (diffDays === 1) relative = 'ontem';
        else if (diffDays > 1) relative = `há ${diffDays} dias`;
      }
    }
  }

  return {
    headline,
    detail: shortDate,
    relative,
  };
}

export function pluralizeDays(n) {
  if (n === 1) return '1 dia';
  return `${n} dias`;
}
