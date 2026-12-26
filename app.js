const API_BASE = "https://ve.dolarapi.com/v1";
const BCV_TODAY_API_BASE = "https://bcv.today/api/v1";
const TIME_ZONE = "America/Caracas";
// El BCV suele publicar el valor del lunes el viernes al final de la tarde.
// Si el banco cambia la hora de actualización, basta con cambiar este valor a 17.
const FRIDAY_MONDAY_SWITCH_HOUR = 18;
const CACHE_KEY = "valor-local-cache-v1";
const REFRESH_INTERVAL = 10 * 60 * 1000;
const REQUEST_TIMEOUT = 12000;

const HISTORY_LIMIT = 30;
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const dom = {
  refreshButton: document.querySelector("#refreshButton"),
  headerUpdated: document.querySelector("#headerUpdated"),
  consultedAt: document.querySelector("#consultedAt"),
  effectiveDateLabel: document.querySelector("#effectiveDateLabel"),
  dateRuleNote: document.querySelector("#dateRuleNote"),
  dataState: document.querySelector("#dataState"),
  footerMessage: document.querySelector("#footerMessage"),
  usdCard: document.querySelector("#usdCard"),
  usdValue: document.querySelector("#usdValue"),
  usdUpdated: document.querySelector("#usdUpdated"),
  usdNote: document.querySelector("#usdNote"),
  usdSparkline: document.querySelector("#usdSparkline"),
  eurCard: document.querySelector("#eurCard"),
  eurValue: document.querySelector("#eurValue"),
  eurUpdated: document.querySelector("#eurUpdated"),
  eurNote: document.querySelector("#eurNote"),
  parallelCard: document.querySelector("#parallelCard"),
  parallelTitle: document.querySelector("#parallelTitle"),
  parallelSubtitle: document.querySelector("#parallelSubtitle"),
  parallelSource: document.querySelector("#parallelSource"),
  parallelValue: document.querySelector("#parallelValue"),
  parallelValueCaption: document.querySelector("#parallelValueCaption"),
  parallelBuy: document.querySelector("#parallelBuy"),
  parallelSell: document.querySelector("#parallelSell"),
  parallelOrders: document.querySelector("#parallelOrders"),
  parallelMethodNote: document.querySelector("#parallelMethodNote"),
  parallelUpdated: document.querySelector("#parallelUpdated"),
  parallelGap: document.querySelector("#parallelGap"),
  trendChart: document.querySelector("#trendChart"),
  trendStart: document.querySelector("#trendStart"),
  trendLatest: document.querySelector("#trendLatest"),
  trendEnd: document.querySelector("#trendEnd"),
  toast: document.querySelector("#toast"),
  calculatorAmount: document.querySelector("#calculatorAmount"),
  calculatorCurrency: document.querySelector("#calculatorCurrency"),
  calculatorResult: document.querySelector("#calculatorResult"),
  calculatorSource: document.querySelector("#calculatorSource"),
  p2pExplanation: document.querySelector("#p2pExplanation"),
  copyQuoteButton: document.querySelector("#copyQuoteButton"),
  shareQuoteButton: document.querySelector("#shareQuoteButton"),
  copyResultButton: document.querySelector("#copyResultButton"),
  trendPeriod: document.querySelector("#trendPeriod"),
  trendRangeButtons: document.querySelectorAll("[data-range]"),
  rateCards: document.querySelectorAll(".rate-card[data-currency]"),
};

let activeController = null;
let toastTimeout = null;
let currentQuotes = null;
let currentPlan = null;
let historyItems = [];
let trendRange = 7;
let lastCalculatorText = "";
let lastLoadAt = 0;
let refreshTimer = null;
let hideTrendTooltip = () => {};

function getCaracasDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const year = Number(values.year);
  const month = Number(values.month);
  const day = Number(values.day);
  const hour = Number(values.hour);
  const dateOnly = new Date(Date.UTC(year, month - 1, day));

  return {
    year,
    month,
    day,
    hour,
    weekday: dateOnly.getUTCDay(),
    dateOnly,
  };
}

function addDays(date, days) {
  const result = new Date(date.getTime());
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}

function getDatePlan(now = new Date()) {
  const today = getCaracasDateParts(now);
  let effectiveDate = today.dateOnly;
  const isWeekend = today.weekday === 0 || today.weekday === 6;
  const isMonday = today.weekday === 1;
  const isFridayAfterBankUpdate = today.weekday === 5
    && today.hour >= FRIDAY_MONDAY_SWITCH_HOUR;
  const usesMondayDate = isWeekend || isFridayAfterBankUpdate || isMonday;

  if (today.weekday === 5 && isFridayAfterBankUpdate) {
    effectiveDate = addDays(today.dateOnly, 3);
  }
  if (today.weekday === 6) effectiveDate = addDays(today.dateOnly, 2);
  if (today.weekday === 0) effectiveDate = addDays(today.dateOnly, 1);

  // El lunes puede no tener una fila propia: el BCV suele publicar entonces la
  // tasa con vigencia del martes. Nunca se acepta una respuesta vieja por tener
  // solamente un monto válido.
  const targetDates = usesMondayDate
    ? [effectiveDate, addDays(effectiveDate, 1)]
    : [effectiveDate];

  return {
    today,
    effectiveDate,
    isWeekend,
    isMonday,
    isFridayAfterBankUpdate,
    usesMondayDate,
    targetDates,
  };
}

function toApiDate(date) {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}/${month}/${day}`;
}

function toIsoDate(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

function dateMatches(rawDate, targetDate) {
  if (!rawDate) return false;
  return String(rawDate).slice(0, 10) === toIsoDate(targetDate);
}

function formatLongDate(date) {
  return new Intl.DateTimeFormat("es-VE", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(date);
}

function formatRate(value) {
  if (!Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("es-VE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

function formatPercent(value) {
  if (!Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : "";
  return `${sign}${new Intl.NumberFormat("es-VE", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(value)}%`;
}

// "28 dic": día y mes corto sin el punto ni el guion que agrega es-VE.
function formatDayMonth(date) {
  const parts = new Intl.DateTimeFormat("es-VE", {
    timeZone: "UTC",
    day: "2-digit",
    month: "short",
  }).formatToParts(date);
  const day = parts.find((part) => part.type === "day")?.value ?? "";
  const month = (parts.find((part) => part.type === "month")?.value ?? "").replace(/\.$/, "");
  return `${day} ${month}`.trim();
}

function formatUpdatedAt(value) {
  if (!value) return "Sin fecha";
  // Una fecha solo-día ("2026-12-28") es un día calendario, no medianoche UTC:
  // convertirla a Caracas la mostraba como el día anterior a las 8:00 p. m.
  if (DATE_ONLY_PATTERN.test(String(value).trim())) {
    const dateOnly = new Date(`${String(value).trim()}T00:00:00Z`);
    return Number.isNaN(dateOnly.getTime()) ? "Sin fecha" : formatDayMonth(dateOnly);
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "Sin fecha";

  return new Intl.DateTimeFormat("es-VE", {
    timeZone: TIME_ZONE,
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(parsed);
}

function formatTime(value = new Date()) {
  return new Intl.DateTimeFormat("es-VE", {
    timeZone: TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
  }).format(value);
}

function formatConsultedAt(value = new Date()) {
  return new Intl.DateTimeFormat("es-VE", {
    timeZone: TIME_ZONE,
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(value);
}

function formatHourLabel(hour) {
  const suffix = hour >= 12 ? "p. m." : "a. m.";
  const displayHour = hour % 12 || 12;
  return `${displayHour}:00 ${suffix}`;
}

function firstFinite(candidates) {
  const value = candidates.find((candidate) => (
    candidate !== null
    && candidate !== undefined
    && candidate !== ""
    && Number.isFinite(Number(candidate))
  ));
  return value === undefined ? null : Number(value);
}

function pickValue(quote) {
  return firstFinite([
    quote?.promedio,
    quote?.rate,
    quote?.value,
    quote?.venta,
    quote?.sell,
    quote?.compra,
    quote?.buy,
  ]);
}

function normalizeQuote(raw, key, plan, mode = "live", effectiveDate = plan.effectiveDate) {
  const value = pickValue(raw);
  if (!Number.isFinite(value)) throw new Error(`La respuesta de ${key} no tiene un monto válido.`);

  return {
    key,
    value,
    source: raw.fuente || (key === "parallel" ? "paralelo" : "oficial"),
    label: raw.nombre || (key === "parallel" ? "Paralelo" : key === "eur" ? "Euro" : "Dólar"),
    updatedAt: raw.fechaActualizacion || raw.fecha || null,
    buy: firstFinite([raw.compra, raw.buy]),
    sell: firstFinite([raw.venta, raw.sell]),
    effectiveDate: effectiveDate.toISOString(),
    mode,
  };
}

async function fetchJsonFrom(base, path, signal, cacheMode = "no-store") {
  const response = await fetch(`${base}${path}`, {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: cacheMode,
    signal,
  });

  if (!response.ok) {
    throw new Error(`DolarApi respondió ${response.status}.`);
  }

  return response.json();
}

async function fetchJson(path, signal) {
  return fetchJsonFrom(API_BASE, path, signal);
}

async function fetchLocalJson(path, signal, cacheMode) {
  return fetchJsonFrom("", path, signal, cacheMode);
}

async function fetchBcvTodayQuote(key, targetDate, signal) {
  const raw = await fetchJsonFrom(
    BCV_TODAY_API_BASE,
    `/history/${toIsoDate(targetDate)}.json`,
    signal,
  );
  const currency = key === "eur" ? "EUR" : "USD";
  const value = firstFinite([raw?.[currency]]);

  if (!Number.isFinite(value) || !dateMatches(raw?.effective_date, targetDate)) {
    throw new Error(`BCV Today no tiene ${currency} para ${toIsoDate(targetDate)}.`);
  }

  return {
    fuente: "oficial",
    nombre: key === "eur" ? "Euro" : "Dólar",
    promedio: value,
    fecha: raw.effective_date,
    fechaActualizacion: raw.updated_at || raw.effective_date,
  };
}

function historicalPath(key, targetDate) {
  const currency = key === "eur" ? "euros" : "dolares";
  return `/historicos/${currency}/oficial/${toApiDate(targetDate)}`;
}

async function fetchHistoricalCandidate(key, plan, targetDate, signal) {
  try {
    const raw = await fetchJson(historicalPath(key, targetDate), signal);
    const responseDate = raw.fecha || raw.fechaActualizacion;
    if (!dateMatches(responseDate, targetDate)) {
      throw new Error(`DolarApi devolvió una fecha distinta a ${toIsoDate(targetDate)}.`);
    }
    return normalizeQuote(raw, key, plan, "target-date", targetDate);
  } catch (dolarApiError) {
    const raw = await fetchBcvTodayQuote(key, targetDate, signal);
    return normalizeQuote(raw, key, plan, "latest-bcv", targetDate);
  }
}

async function fetchOfficial(key, plan, signal) {
  const livePath = key === "eur" ? "/euros/oficial" : "/dolares/oficial";

  if (!plan.usesMondayDate) {
    const raw = await fetchJson(livePath, signal);
    return normalizeQuote(raw, key, plan, "live");
  }

  for (const targetDate of plan.targetDates) {
    try {
      return await fetchHistoricalCandidate(key, plan, targetDate, signal);
    } catch {
      // Prueba lunes y luego martes: el BCV puede publicar la siguiente tasa
      // hábil sin crear una entrada independiente para el lunes.
    }
  }

  const raw = await fetchJson(livePath, signal);
  return normalizeQuote(raw, key, plan, "monday-fallback");
}

async function fetchBinance(plan, signal) {
  try {
    // Siempre la misma URL: el CDN la comparte 60 s (dato suficientemente
    // fresco) y no se crean claves de caché nuevas con parámetros únicos.
    const raw = await fetchLocalJson("/api/binance", signal, "no-store");
    const mode = raw.fuente === "binance-p2p" ? "binance-p2p" : "parallel-fallback";
    return normalizeQuote(raw, "parallel", plan, mode);
  } catch (error) {
    // Permite que el dashboard siga funcionando si se sirve como estático.
    const raw = await fetchJson("/dolares/paralelo", signal);
    return normalizeQuote(raw, "parallel", plan, "parallel-fallback");
  }
}

function readCache() {
  try {
    const saved = JSON.parse(localStorage.getItem(CACHE_KEY));
    if (!saved?.quotes) return null;
    return saved;
  } catch {
    return null;
  }
}

function writeCache(snapshot) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    // El panel sigue funcionando aunque el almacenamiento esté bloqueado.
  }
}

function fallbackQuote(key, plan, cached) {
  const cachedQuote = cached?.quotes?.[key];
  const cachedValue = firstFinite([cachedQuote?.value]);
  if (!(cachedValue > 0)) {
    // Sin caché previo no se inventa una tasa: la tarjeta queda "No disponible".
    return {
      key,
      value: null,
      source: null,
      label: key === "parallel" ? "Dólar Binance" : key === "eur" ? "Euro" : "Dólar",
      updatedAt: null,
      buy: null,
      sell: null,
      effectiveDate: plan.effectiveDate.toISOString(),
      mode: "unavailable",
    };
  }
  const source = cachedQuote;
  return {
    key,
    value: cachedValue,
    source: source.source,
    label: source.label,
    updatedAt: source.updatedAt,
    buy: firstFinite([source.buy]),
    sell: firstFinite([source.sell]),
    effectiveDate: plan.effectiveDate.toISOString(),
    mode: "local-fallback",
  };
}

async function loadHistory(signal) {
  const raw = await fetchJson("/historicos/dolares/oficial", signal);
  if (!Array.isArray(raw)) return [];

  return raw
    .map((item) => ({
      value: pickValue(item),
      date: item.fecha || item.fechaActualizacion || null,
    }))
    .filter((item) => (
      Number.isFinite(item.value)
      && item.value > 0
      && item.date
      && !Number.isNaN(new Date(item.date).getTime())
    ))
    .sort((a, b) => new Date(a.date) - new Date(b.date))
    .slice(-HISTORY_LIMIT);
}

function setLoadingState(isLoading) {
  dom.refreshButton.disabled = isLoading;
  dom.refreshButton.classList.toggle("is-loading", isLoading);
}

function renderDatePlan(plan) {
  const effectiveLabel = formatLongDate(plan.effectiveDate);
  const fridaySwitchLabel = formatHourLabel(FRIDAY_MONDAY_SWITCH_HOUR);

  dom.consultedAt.textContent = formatConsultedAt();
  dom.effectiveDateLabel.textContent = capitalize(effectiveLabel);
  dom.dateRuleNote.textContent = plan.isMonday
    ? "Si no existe una tasa propia del lunes, dólar y euro BCV toman la tasa oficial más reciente con vigencia hábil."
    : plan.usesMondayDate
      ? "Dólar y euro BCV buscan el monto del lunes y luego la siguiente tasa hábil. Si todavía no se publica, se muestra el último dato disponible."
    : `Viernes usa su propio monto hasta las ${fridaySwitchLabel}; después salta al lunes siguiente. Sábado y domingo también toman el lunes.`;
}

function getParallelSourceLabel(quote) {
  if (quote?.mode === "binance-p2p") return "Binance P2P";
  if (quote?.mode === "parallel-fallback") return "Respaldo de DolarApi";
  if (quote?.mode === "unavailable") return "No disponible";
  return "Respaldo local";
}

function getParallelCalculatorLabel(quote) {
  return quote?.mode === "binance-p2p" ? "USDT Binance P2P" : "Paralelo (respaldo)";
}

function getQuoteStatus(quote) {
  switch (quote?.mode) {
    case "live":
      return "dato actual";
    case "monday":
      return "histórico del lunes";
    case "target-date":
      return "tasa oficial por fecha";
    case "latest-bcv":
      return "última tasa oficial BCV";
    case "monday-fallback":
      return "respaldo: fecha objetivo aún no publicada";
    case "binance-p2p":
      return "P2P en vivo";
    case "parallel-fallback":
      return "respaldo de DolarApi";
    case "local-fallback":
      return "respaldo local";
    case "unavailable":
      return "no disponible";
    default:
      return "estado no disponible";
  }
}

function capitalize(value) {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

function renderQuoteCard(card, valueNode, updatedNode, noteNode, quote, plan, baseClass = "") {
  card.classList.toggle("is-stale", !["live", "monday", "target-date", "latest-bcv"].includes(quote.mode));
  valueNode.textContent = formatRate(quote.value);
  updatedNode.textContent = formatUpdatedAt(quote.updatedAt);

  if (quote.mode === "monday") {
    noteNode.textContent = "Monto del lunes";
  } else if (quote.mode === "target-date") {
    noteNode.textContent = "Tasa oficial publicada";
  } else if (quote.mode === "latest-bcv") {
    noteNode.textContent = "Última tasa oficial BCV";
  } else if (quote.mode === "monday-fallback") {
    noteNode.textContent = "Último BCV disponible";
  } else if (quote.mode === "local-fallback") {
    noteNode.textContent = "Respaldo local";
  } else if (quote.mode === "unavailable") {
    noteNode.textContent = "No disponible";
  } else {
    noteNode.textContent = baseClass || "Promedio BCV";
  }
}

function setCalculatorOutput(result, source, copyText = "") {
  dom.calculatorResult.textContent = result;
  dom.calculatorSource.textContent = source;
  lastCalculatorText = copyText;
  dom.copyResultButton.disabled = !copyText;
}

function renderCalculator() {
  const amountText = dom.calculatorAmount.value.trim();
  const amount = Number(amountText);
  const currency = dom.calculatorCurrency.value;
  const quotes = currentQuotes;

  if (!amountText || !Number.isFinite(amount) || amount < 0) {
    setCalculatorOutput("Ingresa un monto válido para calcular.", "Fuente: esperando un monto y cotizaciones disponibles.");
    return;
  }
  if (!quotes) {
    setCalculatorOutput("Las cotizaciones todavía están cargando.", "Fuente: esperando cotizaciones.");
    return;
  }

  const positive = (value) => (Number.isFinite(value) && value > 0 ? value : null);
  const binanceIsLive = quotes.parallel?.mode === "binance-p2p";
  // Cada moneda con su tasa en Bs. El paralelo de respaldo solo sirve como
  // destino (referencia), nunca como origen: no es una cotización USDT real.
  const currencies = [
    { key: "bs", label: "Bs.", rate: 1, source: null },
    { key: "usd", label: "USD BCV", rate: positive(quotes.usd?.value), source: "dólar BCV" },
    {
      key: "usdt",
      label: getParallelCalculatorLabel(quotes.parallel),
      rate: positive(quotes.parallel?.value),
      source: getParallelSourceLabel(quotes.parallel),
    },
    { key: "eur", label: "EUR BCV", rate: positive(quotes.eur?.value), source: "euro BCV" },
  ];
  const origin = currencies.find((item) => item.key === currency);

  if (currency === "usdt" && !binanceIsLive) {
    setCalculatorOutput(
      "USDT Binance P2P no está disponible para convertir ahora.",
      `${getParallelSourceLabel(quotes.parallel)}: la tarjeta muestra un valor separado como referencia.`,
    );
    return;
  }
  if (!origin?.rate) {
    setCalculatorOutput(`No hay una cotización válida para ${origin?.label ?? "esa moneda"}.`, "Fuente no disponible.");
    return;
  }

  const amountInBs = amount * origin.rate;
  const targets = currencies.filter((item) => item.key !== origin.key && item.rate);
  if (!targets.length) {
    setCalculatorOutput("No hay cotizaciones válidas para convertir este monto.", "Fuente no disponible: faltan cotizaciones válidas.");
    return;
  }

  const formatAmount = (item, value) => (item.key === "bs" ? `Bs. ${formatRate(value)}` : `${formatRate(value)} ${item.label}`);
  const lines = targets.map((item) => formatAmount(item, amountInBs / item.rate));
  const originText = formatAmount(origin, amount);
  const sources = currencies
    .filter((item) => item.source && item.rate && (item.key === origin.key || targets.includes(item)))
    .map((item) => item.source);
  const fallbackNotice = binanceIsLive ? "" : " Binance no está disponible; el paralelo es solo referencia.";

  // Resultado principal en grande y el resto como equivalentes cruzados.
  const [mainLine, ...equivalentLines] = lines;
  const equivalents = document.createElement("ul");
  equivalents.className = "calculator-equivalents";
  equivalents.append(...equivalentLines.map((line) => Object.assign(document.createElement("li"), { textContent: line })));
  dom.calculatorResult.replaceChildren(
    Object.assign(document.createElement("span"), { className: "calculator-origin", textContent: `${originText} =` }),
    Object.assign(document.createElement("span"), { className: "calculator-main", textContent: mainLine }),
    equivalents,
  );
  dom.calculatorSource.textContent = `Fuentes usadas: ${[...new Set(sources)].join(", ")}.${fallbackNotice}`;
  lastCalculatorText = [`${originText} equivalen a:`, ...lines.map((line) => `• ${line}`), `Consulta: ${formatConsultedAt()}`].join("\n");
  dom.copyResultButton.disabled = false;
}

function buildQuoteText() {
  if (!currentQuotes) return "Cotizaciones todavía no disponibles.";
  const { usd, eur, parallel } = currentQuotes;
  const gap = Number.isFinite(usd?.value) && usd.value > 0 && Number.isFinite(parallel?.value)
    ? ((parallel.value - usd.value) / usd.value) * 100
    : null;
  const absoluteGap = Number.isFinite(usd?.value) && Number.isFinite(parallel?.value)
    ? parallel.value - usd.value
    : null;
  const direction = Number.isFinite(gap) ? gap >= 0 ? "sobre" : "bajo" : null;
  const effectiveDate = currentPlan ? formatLongDate(currentPlan.effectiveDate) : "fecha no disponible";
  return [
    "Valor local · Cotizaciones",
    `Consulta: ${formatConsultedAt()}`,
    `Fecha objetivo BCV: ${effectiveDate}`,
    `Dólar BCV: Bs. ${formatRate(usd?.value)} · dato: ${formatUpdatedAt(usd?.updatedAt)} · estado: ${getQuoteStatus(usd)}`,
    `Euro BCV: Bs. ${formatRate(eur?.value)} · dato: ${formatUpdatedAt(eur?.updatedAt)} · estado: ${getQuoteStatus(eur)}`,
    `${parallel?.mode === "binance-p2p" ? "USDT Binance P2P" : "Paralelo (respaldo)"}: Bs. ${formatRate(parallel?.value)} · fuente: ${getParallelSourceLabel(parallel)} · dato: ${formatUpdatedAt(parallel?.updatedAt)} · estado: ${getQuoteStatus(parallel)}`,
    Number.isFinite(gap) && Number.isFinite(absoluteGap)
      ? `${parallel?.mode === "binance-p2p" ? "Binance" : "Paralelo (respaldo)"} está ${formatPercent(gap)} ${direction} BCV · diferencia absoluta: Bs. ${formatRate(Math.abs(absoluteGap))}`
      : "Brecha respecto a BCV: no disponible",
  ].join("\n");
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // El contexto puede no tener permiso de portapapeles; continúa con el respaldo.
    }
  }
  const helper = document.createElement("textarea");
  helper.value = text;
  helper.setAttribute("readonly", "");
  helper.style.position = "fixed";
  helper.style.opacity = "0";
  document.body.append(helper);
  helper.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  helper.remove();
  return copied;
}

function renderQuotes(quotes, plan) {
  currentQuotes = quotes;
  const resolvedDate = quotes.usd?.effectiveDate && quotes.eur?.effectiveDate
    && quotes.usd.effectiveDate === quotes.eur.effectiveDate
    ? new Date(quotes.usd.effectiveDate)
    : plan.effectiveDate;
  currentPlan = { ...plan, effectiveDate: resolvedDate };
  renderDatePlan(currentPlan);
  renderQuoteCard(dom.usdCard, dom.usdValue, dom.usdUpdated, dom.usdNote, quotes.usd, currentPlan);
  renderQuoteCard(dom.eurCard, dom.eurValue, dom.eurUpdated, dom.eurNote, quotes.eur, currentPlan);

  const parallelIsLive = quotes.parallel.mode === "binance-p2p";
  const parallelSourceLabel = getParallelSourceLabel(quotes.parallel);
  dom.parallelCard.classList.toggle("is-stale", !parallelIsLive);
  dom.parallelTitle.textContent = parallelIsLive ? "USDT Binance" : "Paralelo (respaldo)";
  dom.parallelSubtitle.textContent = parallelIsLive ? "Mercado P2P de USDT" : parallelSourceLabel;
  dom.parallelSource.textContent = parallelSourceLabel;
  dom.parallelSource.href = parallelIsLive
    ? "https://p2p.binance.com/"
      : "https://dolarapi.com/docs/venezuela/";
  dom.parallelValue.textContent = formatRate(quotes.parallel.value);
  dom.parallelValueCaption.textContent = parallelIsLive
    ? "promedio por 1 USDT"
    : "valor de respaldo; no es una cotización P2P Binance";
  dom.parallelBuy.textContent = formatRate(quotes.parallel.buy);
  dom.parallelSell.textContent = formatRate(quotes.parallel.sell);
  dom.parallelOrders.hidden = !parallelIsLive;
  dom.parallelMethodNote.textContent = parallelIsLive
    ? "USDT/VES · anuncios de comerciantes · todos los métodos de pago · hasta 20 anuncios por lado"
    : `Binance P2P no está disponible; se muestra ${parallelSourceLabel.toLowerCase()} como referencia del dato actual.`;
  dom.p2pExplanation.textContent = parallelIsLive
    ? "Binance P2P consulta el par USDT/VES con anuncios de comerciantes y todos los métodos de pago. Comprar USDT usa el menor anuncio BUY, vender USDT el mayor SELL y el promedio mostrado es (compra + venta) / 2. No representa una cantidad real recibida ni enumera métodos individuales."
    : `Binance P2P no está disponible. La tarjeta, la brecha y la calculadora muestran ${parallelSourceLabel.toLowerCase()}; no representan anuncios, comerciantes ni métodos de pago de Binance.`;
  dom.parallelUpdated.textContent = formatUpdatedAt(quotes.parallel.updatedAt);

  const gap = Number.isFinite(quotes.usd.value) && quotes.usd.value > 0 && Number.isFinite(quotes.parallel.value)
    ? ((quotes.parallel.value - quotes.usd.value) / quotes.usd.value) * 100
    : null;
  const absoluteGap = Number.isFinite(quotes.usd.value) && Number.isFinite(quotes.parallel.value)
    ? quotes.parallel.value - quotes.usd.value
    : null;
  dom.parallelGap.textContent = Number.isFinite(gap) && Number.isFinite(absoluteGap)
    ? `${parallelIsLive ? "Binance" : "Paralelo (respaldo)"} está ${formatPercent(gap)} ${gap >= 0 ? "sobre" : "bajo"} BCV · Bs. ${formatRate(Math.abs(absoluteGap))}`
    : "Brecha respecto a BCV no disponible";
  renderCalculator();
  markSelectedCard();
}

function markSelectedCard() {
  const currency = dom.calculatorCurrency.value;
  dom.rateCards.forEach((card) => card.classList.toggle("is-selected", card.dataset.currency === currency));
}

// Tocar una tarjeta la usa como moneda de origen del conversor.
function selectCardCurrency(card) {
  dom.calculatorCurrency.value = card.dataset.currency;
  renderCalculator();
  markSelectedCard();
  dom.calculatorAmount.focus({ preventScroll: true });
  document.querySelector(".converter")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function createChartPath(points) {
  return points.map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(" ");
}

function makeChartData(items, width = 620, height = 170) {
  const values = items.map((item) => item.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const spread = max - min || Math.max(max * 0.012, 1);
  const left = 8;
  const right = width - 8;
  const top = 16;
  const bottom = height - 23;
  const points = values.map((value, index) => ({
    x: left + (index * (right - left)) / Math.max(values.length - 1, 1),
    y: bottom - ((value - min) / spread) * (bottom - top),
  }));
  return { points, min, max, width, height, bottom };
}

function renderSparkline(container, items) {
  if (!items.length) {
    container.replaceChildren();
    return;
  }

  const { points, width, height, bottom } = makeChartData(items, 620, 48);
  const line = createChartPath(points);
  const area = `${line} L${points.at(-1).x.toFixed(2)},${bottom} L${points[0].x.toFixed(2)},${bottom} Z`;
  container.innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">
      <path d="${area}" class="spark-area"></path>
      <path d="${line}" class="spark-line"></path>
    </svg>
  `;
}

function renderTrend(allItems, currentValue) {
  const items = allItems.slice(-trendRange);
  const periodLabel = `${trendRange} días · BCV`;
  dom.trendPeriod.textContent = periodLabel;
  if (!items.length) {
    dom.trendChart.innerHTML = '<div class="chart-empty">La serie histórica no está disponible.</div>';
    dom.trendStart.textContent = "Sin histórico";
    dom.trendLatest.textContent = formatRate(currentValue);
    dom.trendEnd.textContent = "dato actual";
    return;
  }

  // El SVG se dibuja al ancho real del contenedor para que textos y puntos
  // no se encojan en móvil ni dejen márgenes vacíos en escritorio.
  const chartWidth = Math.max(260, Math.round(dom.trendChart.clientWidth || 620));
  const { points, min, max, width, height, bottom } = makeChartData(items, chartWidth);
  const line = createChartPath(points);
  const area = `${line} L${points.at(-1).x.toFixed(2)},${bottom} L${points[0].x.toFixed(2)},${bottom} Z`;
  const gridY = [22, 66, 110, 151];
  // Se rotulan tantas fechas como quepan (~1 cada 80 px) para que no se encimen.
  const maxLabels = Math.max(3, Math.floor(width / 80));
  const labelStep = Math.max(1, Math.ceil(items.length / maxLabels));
  const labels = items.map((item, index) => {
    const isLast = index === items.length - 1;
    if (!isLast && index % labelStep !== 0) return "";
    if (!isLast && items.length - 1 - index < labelStep / 2) return "";
    return `<text x="${points[index].x.toFixed(2)}" y="166" text-anchor="${index === 0 ? "start" : isLast ? "end" : "middle"}" class="chart-label">${formatDayMonth(new Date(item.date))}</text>`;
  }).join("");
  const pointRadius = items.length > 10 ? 1.8 : 2.5;
  const circles = points.map((point, index) => `<circle cx="${point.x.toFixed(2)}" cy="${point.y.toFixed(2)}" r="${index === points.length - 1 ? 4.5 : pointRadius}" class="chart-point"></circle>`).join("");

  dom.trendChart.innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Evolución del dólar BCV en los últimos ${items.length} días">
      ${gridY.map((y) => `<line x1="8" y1="${y}" x2="${width - 8}" y2="${y}" class="chart-grid"></line>`).join("")}
      <path d="${area}" class="chart-area"></path>
      <path d="${line}" class="chart-line"></path>
      ${circles}
      ${labels}
      <line class="chart-cursor" x1="0" y1="16" x2="0" y2="${bottom}" visibility="hidden"></line>
      <circle class="chart-focus" r="5.5" cx="0" cy="0" visibility="hidden"></circle>
      <text x="${width - 8}" y="13" text-anchor="end" class="chart-scale">máx. ${formatRate(max)}</text>
      <text x="8" y="13" text-anchor="start" class="chart-scale">mín. ${formatRate(min)}</text>
      <rect class="chart-hit" x="0" y="0" width="${width}" height="${height}" fill="transparent"></rect>
    </svg>
    <div class="chart-tooltip" role="status" hidden></div>
  `;
  attachTrendTooltip(items, points, width);

  dom.trendStart.textContent = formatDayMonth(new Date(items[0].date));
  dom.trendLatest.textContent = `Bs. ${formatRate(items.at(-1).value)}`;
  dom.trendEnd.textContent = formatDayMonth(new Date(items.at(-1).date));
}

function attachTrendTooltip(items, points, width) {
  const svg = dom.trendChart.querySelector("svg");
  const tooltip = dom.trendChart.querySelector(".chart-tooltip");
  const cursor = svg.querySelector(".chart-cursor");
  const focus = svg.querySelector(".chart-focus");

  const show = (event) => {
    const box = svg.getBoundingClientRect();
    if (!box.width) return;
    const x = ((event.clientX - box.left) / box.width) * width;
    let index = 0;
    points.forEach((point, i) => {
      if (Math.abs(point.x - x) < Math.abs(points[index].x - x)) index = i;
    });
    const point = points[index];
    cursor.setAttribute("x1", point.x);
    cursor.setAttribute("x2", point.x);
    focus.setAttribute("cx", point.x);
    focus.setAttribute("cy", point.y);
    cursor.setAttribute("visibility", "visible");
    focus.setAttribute("visibility", "visible");
    tooltip.textContent = `${formatDayMonth(new Date(items[index].date))} · Bs. ${formatRate(items[index].value)}`;
    tooltip.hidden = false;
    const chartBox = dom.trendChart.getBoundingClientRect();
    const left = box.left - chartBox.left + (point.x / width) * box.width;
    tooltip.style.left = `${Math.min(Math.max(left, 60), chartBox.width - 60)}px`;
    tooltip.style.top = `${box.top - chartBox.top + (point.y / 170) * box.height}px`;
    // Cerca del techo el tooltip va debajo del punto para no cortarse ni
    // tapar el encabezado y los botones 7d/30d.
    tooltip.classList.toggle("is-below", point.y < 60);
  };
  const hide = () => {
    tooltip.hidden = true;
    cursor.setAttribute("visibility", "hidden");
    focus.setAttribute("visibility", "hidden");
  };

  svg.addEventListener("pointermove", show);
  svg.addEventListener("pointerdown", show);
  svg.addEventListener("pointerleave", hide);
  svg.addEventListener("pointercancel", hide);
  hideTrendTooltip = hide;
}

// Tocar fuera del gráfico cierra el tooltip (en móvil no hay pointerleave).
document.addEventListener("pointerdown", (event) => {
  if (!dom.trendChart.contains(event.target)) hideTrendTooltip();
});

function setTrendRange(range) {
  trendRange = range;
  dom.trendRangeButtons.forEach((button) => {
    button.setAttribute("aria-pressed", String(Number(button.dataset.range) === range));
  });
  renderTrend(historyItems, currentQuotes?.usd?.value);
}

async function loadDashboard() {
  const plan = getDatePlan();
  const cached = readCache();
  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT);
  activeController?.abort();
  activeController = controller;
  // Una consulta reemplazada por otra más nueva no debe tocar DOM, caché ni
  // el estado de carga. El aborto por timeout sí sigue: muestra respaldos.
  const isSuperseded = () => activeController !== controller
    || (controller.signal.aborted && !timedOut);

  setLoadingState(true);
  renderDatePlan(plan);
  dom.dataState.textContent = "Consultando…";
  dom.footerMessage.textContent = "Actualización automática activa";

  lastLoadAt = Date.now();
  // El histórico viaja en paralelo con las cotizaciones y se pinta al llegar.
  const historyRequest = loadHistory(controller.signal);
  historyRequest.catch(() => {});

  const quoteRequests = [
    fetchOfficial("usd", plan, controller.signal),
    fetchOfficial("eur", plan, controller.signal),
    fetchBinance(plan, controller.signal),
  ];

  const [usdResult, eurResult, parallelResult] = await Promise.allSettled(quoteRequests);
  if (isSuperseded()) {
    clearTimeout(timeout);
    return;
  }
  const resultMap = { usd: usdResult, eur: eurResult, parallel: parallelResult };
  const quotes = {};
  const failures = [];

  for (const key of Object.keys(resultMap)) {
    const result = resultMap[key];
    if (result.status === "fulfilled") {
      quotes[key] = result.value;
    } else {
      failures.push(key);
      quotes[key] = fallbackQuote(key, plan, cached);
    }
  }

  renderQuotes(quotes, plan);
  dom.headerUpdated.textContent = `Sincronizado ${formatTime()}`;

  let history = null;
  try {
    history = await historyRequest;
  } catch {
    history = null;
  }
  if (isSuperseded()) {
    clearTimeout(timeout);
    return;
  }
  // Si el refresco falla (offline) se conserva el último gráfico válido.
  if (history?.length) historyItems = history;
  renderTrend(historyItems, quotes.usd.value);
  renderSparkline(dom.usdSparkline, historyItems.slice(-7));

  const binanceLive = quotes.parallel.mode === "binance-p2p";
  const fallbackLabels = failures.map((key) => key === "parallel" ? "Binance" : key === "eur" ? "euro BCV" : "dólar BCV");
  if (!binanceLive) fallbackLabels.push("Binance");
  const uniqueFallbackLabels = [...new Set(fallbackLabels)];
  const allLive = failures.length === 0 && binanceLive;
  document.body.classList.toggle("is-degraded", !allLive);
  dom.dataState.textContent = allLive
    ? "En vivo · cada 10 min"
    : `Sin conexión: ${uniqueFallbackLabels.join(", ")}`;
  dom.footerMessage.textContent = allLive
    ? `Última consulta ${formatTime()}`
    : "Revisa tu conexión y vuelve a actualizar";
  if (!allLive) showToast("Se mantuvo el último dato disponible mientras vuelve la conexión.");

  // Solo se guardan cotizaciones reales; los huecos conservan el caché previo.
  const cachedQuotes = { ...(cached?.quotes || {}) };
  for (const [key, quote] of Object.entries(quotes)) {
    if (Number.isFinite(quote.value) && quote.mode !== "unavailable") cachedQuotes[key] = quote;
  }
  writeCache({ savedAt: new Date().toISOString(), quotes: cachedQuotes });
  clearTimeout(timeout);
  setLoadingState(false);
}

dom.refreshButton.addEventListener("click", () => {
  loadDashboard().catch(() => {
    dom.dataState.textContent = "No se pudo actualizar. Intenta de nuevo.";
    setLoadingState(false);
  });
});

dom.calculatorAmount.addEventListener("input", renderCalculator);
dom.calculatorCurrency.addEventListener("change", () => {
  renderCalculator();
  markSelectedCard();
});
dom.rateCards.forEach((card) => {
  card.addEventListener("click", (event) => {
    if (event.target.closest("a")) return;
    selectCardCurrency(card);
  });
  card.addEventListener("keydown", (event) => {
    if (event.target !== card || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    selectCardCurrency(card);
  });
});
dom.copyResultButton.addEventListener("click", async () => {
  if (!lastCalculatorText) return;
  const copied = await copyText(lastCalculatorText);
  showToast(copied ? "Resultado copiado." : "No se pudo copiar el resultado.");
});
let resizeFrame = null;
let lastChartWidth = 0;
window.addEventListener("resize", () => {
  cancelAnimationFrame(resizeFrame);
  resizeFrame = requestAnimationFrame(() => {
    const width = dom.trendChart.clientWidth;
    if (!historyItems.length || Math.abs(width - lastChartWidth) < 4) return;
    lastChartWidth = width;
    renderTrend(historyItems, currentQuotes?.usd?.value);
  });
});
dom.trendRangeButtons.forEach((button) => {
  button.addEventListener("click", () => setTrendRange(Number(button.dataset.range)));
});
dom.copyQuoteButton.addEventListener("click", async () => {
  const copied = await copyText(buildQuoteText());
  showToast(copied ? "Cotización copiada." : "No se pudo copiar la cotización.");
});
dom.shareQuoteButton.addEventListener("click", async () => {
  const text = buildQuoteText();
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title: "Valor local · Cotizaciones", text });
      showToast("Cotización compartida.");
      return;
    } catch (error) {
      if (error?.name === "AbortError") {
        showToast("Compartir cancelado");
        return;
      }
      // Otros errores o indisponibilidad usan el respaldo de copia.
    }
  }
  const copied = await copyText(text);
  showToast(copied ? "Compartir no está disponible; cotización copiada." : "No se pudo compartir ni copiar la cotización.");
});

function showToast(message) {
  dom.toast.textContent = message;
  dom.toast.classList.add("is-visible");
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => dom.toast.classList.remove("is-visible"), 5000);
}

loadDashboard().catch(() => {
  dom.dataState.textContent = "No se pudo consultar la API.";
  setLoadingState(false);
});

function stopAutoRefresh() {
  clearInterval(refreshTimer);
  refreshTimer = null;
}

function startAutoRefresh() {
  stopAutoRefresh();
  refreshTimer = setInterval(() => {
    if (!document.hidden) loadDashboard().catch(() => {});
  }, REFRESH_INTERVAL);
}

// Pestaña oculta: no se consulta nada. Al volver se refresca si el último
// dato tiene 10 min o más y se reanuda el intervalo.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    stopAutoRefresh();
    return;
  }
  if (Date.now() - lastLoadAt >= REFRESH_INTERVAL) loadDashboard().catch(() => {});
  startAutoRefresh();
});

if (!document.hidden) startAutoRefresh();

if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch(() => {
      // Sin service worker la app funciona igual, solo sin modo instalable/offline.
    });
  });
}
