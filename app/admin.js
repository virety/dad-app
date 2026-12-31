if (!window.DADWeb) {
  document.getElementById("root").textContent = "Не удалось загрузить админку DAD. Обновите страницу.";
  throw new Error("DAD common.js did not load");
}
const { GUEST_DOMAIN, PHOTO_BUCKET, store, esc, productText, request: api, boundedRequest, parseSession, authUnavailable,
  createSessionManager, createPhotoIndex, photoImage, syncPhotos, isStaffRole, ownerPhotoUrl, staffTitle, staffIdentity } = window.DADWeb;
const CUTS = [8, 6, 4, 1];
const ALLERGENS = {
  gluten: "Глютен", crustaceans: "Ракообразные", molluscs: "Моллюски", fish: "Рыба", eggs: "Яйца", milk: "Молоко/лактоза",
  soy: "Соя", peanuts: "Арахис", nuts: "Орехи", sesame: "Кунжут", mustard: "Горчица", celery: "Сельдерей", sulfites: "Сульфиты",
};
const DAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

const price = (p) => p == null ? "—" : Number(p).toLocaleString("ru-RU") + " ₽";
const cutText = (a) => a === 1 ? "целиком" : "1/" + a;
const unitText = (u) => u === "ml" ? "мл" : u === "pc" ? "шт" : u === "diameter" ? "см" : u === "cut" ? "" : "г";
const CAKE_DIAMETERS = [18, 25];
const cakeMultiplier = (amount) => amount === 18 ? 2 : 3;
const CAKE_CATEGORIES = new Set(["custards", "cream-cheese"]);
const CAKE_EXCLUSIONS = new Set(["butter-cookie", "dubai-cheese", "snickers", "raspberry-pistachio"]);
const CASSEROLE = "c1794787945", MOCHI_CHEESE = "c1795649043";
const RICH_JUICE = "rich-juice";
// Copies have independent prices, photos and stock but keep the original product's options.
const productKind = item => item?.catalogSourceId || item?.id;
const isMochi = item => ["mochi", MOCHI_CHEESE].includes(productKind(item));
const hasFlavorNutrition = item => isMochi(item) || productKind(item) === RICH_JUICE;
const flavorNameLimit = item => productKind(item) === RICH_JUICE ? 40 : 60;
const cakeSizesAllowed = (section, category, id) => section === "desserts" && CAKE_CATEGORIES.has(category) && !CAKE_EXCLUSIONS.has(id);
const cakeSizeText = (amount) => `диаметр ${amount} см`;
const emptyPastryHistory = () => ({ query: "", from: "", to: "", rows: [], more: false, loaded: false, loading: false, request: 0 });

const S = {
  session: store.get("session", null), role: null, roleState: null, tab: store.get("adminTab", "menu"),
  mode: null, shift: {}, team: null,
  bundled: null, custom: [], prices: {}, photos: store.get("photos", {}), stop: new Set(), stock: {}, addons: [], promos: [], hours: null, paused: false,
  structure: null, folders: {},
  query: "", edit: null, addon: null, promo: null, audience: null, stats: null, statsFrom: null, statsTo: null,
  promoPosts: [], promoPostsError: "", promoPost: null, discount: null,
  intake: { data: null, error: null, busy: false, key: "", portion: 1, fields: {} },
  pastryHistory: emptyPastryHistory(),
  pastryAct: { day: "", busy: false, error: null, report: null },
  stockChange: null, writeoff: { day: "", report: null, busy: false, error: null },
  login: { text: "", error: null, busy: false },
  catalogReady: false, catalogError: false,
};

// ── Supabase ────────────────────────────────────────────────────────────────
const sessionManager = createSessionManager(S, {
  onReplace(session) {
    S.role = null;
    S.roleState = session ? "checking" : null;
    clearWorkspace();
  },
  onExpire: render,
});
const { saveSession, token } = sessionManager;

async function authed(path, opts = {}) {
  const tk = await token();
  if (!tk) throw new Error(S.session ? "Нет связи с сервером." : "Войдите заново");
  return api(path, { ...opts, token: tk });
}
const rpc = (name, args) => authed("/rest/v1/rpc/" + name, { method: "POST", body: args });
const upsert = (table, rows) => authed("/rest/v1/" + table, { method: "POST", body: rows, prefer: "resolution=merge-duplicates,return=minimal" });
const enc = encodeURIComponent;
const isAdmin = () => S.role === "admin" || S.role === "manager";
const isPastry = () => S.role === "pastry";
const onShift = () => S.mode === "shift" && Boolean(S.shift.data?.active_id);
const mayWriteOff = () => isAdmin() || (S.role === "staff" && onShift());

/** Readable text of a server error. */
function problem(e) {
  const t = e?.message || String(e);
  if (t.includes("pastry_storage_changed")) return "Остаток на складе изменился. Проверьте новое количество перед пересчётом.";
  if (t.includes("pastry_storage_reserved")) return "Часть запаса уже заказана. Сначала запишите передачу на витрину.";
  if (t.includes("pastry_storage_short")) return "На складе меньше, чем указано для передачи. Проверьте количество.";
  if (t.includes("pastry_storage_in_use")) return "На складе есть запас. Снять позицию с учёта нельзя. Списать можно только свободный остаток на витрине.";
  if (t.includes("pastry_writeoff_exceeds_stock")) return "Списать больше доступного остатка нельзя.";
  if (t.includes("pastry_bad_item")) return "Позиция или порция изменилась. Обновите каталог.";
  if (t.includes("pastry_writeoff_reason_required")) return "Укажите причину списания.";
  if (t.includes("shift_required")) return "Откройте смену, чтобы списывать остатки.";
  if (/too_many/.test(t)) return "Не больше 3 рассылок в сутки.";
  if (/flavor_exists/.test(t)) return "Такой вкус уже есть.";
  if (/bad_flavor/.test(t)) return "Введите название вкуса длиной до 60 символов.";
  if (/forbidden|row-level|permission|42501/.test(t)) return "Нет прав на это действие.";
  if (/Failed to fetch|NetworkError/.test(t)) return "Нет связи с сервером.";
  const m = t.match(/"message":"([^"]+)"/);
  return m ? m[1] : t.slice(0, 200);
}
function toast(text) {
  document.querySelector(".toast")?.remove();
  const d = document.createElement("div"); d.className = "toast"; d.textContent = text; document.body.append(d);
  setTimeout(() => d.remove(), 2600);
}

// ── Translation RU → EN / 中文 (MyMemory, free, no key; only menu text is sent) ──
async function translate(text, to) {
  const source = text.trim(); if (!source) return "";
  const parts = []; let cur = "";
  for (const s of source.split(/(?<=[.!?…])\s+/)) {
    if (cur && new TextEncoder().encode(cur + " " + s).length > 450) { parts.push(cur); cur = s; } else cur = cur ? cur + " " + s : s;
  }
  if (cur) parts.push(cur);
  const out = [];
  for (const p of parts) {
    try {
      const r = await fetch(`https://api.mymemory.translated.net/get?q=${enc(p)}&langpair=ru|${to}`).then(r => r.json());
      if (r.quotaFinished || !r.responseData?.translatedText) return null;
      out.push(r.responseData.translatedText);
    } catch { return null; }
  }
  return out.join(" ");
}
/** The English (and Chinese) field follows the Russian one a moment after typing stops, unless typed by hand. */
const timers = {};
function autoTranslate(ruId, targets) {
  const ru = document.getElementById(ruId); if (!ru) return;
  const initial = ru.value;
  for (const [id] of targets) document.getElementById(id)?.addEventListener("input", e => { e.target.dataset.hand = "1"; });
  ru.addEventListener("input", () => {
    clearTimeout(timers[ruId]);
    timers[ruId] = setTimeout(async () => {
      if (!ru.value.trim() || ru.value === initial) return;
      for (const [id, lang] of targets) {
        const f = document.getElementById(id);
        if (!f || f.dataset.hand) continue;
        const v = await translate(ru.value, lang);
        if (v != null && !f.dataset.hand) f.value = v;
      }
    }, 800);
  });
}

// ── Data ────────────────────────────────────────────────────────────────────
async function loadAll() {
  const generation = sessionManager.generation;
  const read = (path) => boundedRequest(signal => api(path, { signal }));
  void photoIndex.refresh();
  const bundled = S.bundled ? Promise.resolve() : boundedRequest(signal => fetch("menu.json?v=2.0.35", { signal }).then(r => r.json())).then(menu => {
    S.bundled = menu;
    renderCatalogWhenIdle();
  });
  const [, custom, prices, stop, stock, addons, promos, settings, promoPosts] = await Promise.all([
    bundled,
    read("/rest/v1/menu_items?select=*&order=created_at.asc"),
    read("/rest/v1/prices?select=item_id,amount,price"),
    read("/rest/v1/stoplist?select=item_id"),
    read("/rest/v1/stock?select=item_id,cut,left_units").catch(() => []),
    read("/rest/v1/addons?select=*&order=kind.asc,name.asc").catch(() => []),
    read("/rest/v1/promos?select=*&order=created_at.asc").catch(() => []),
    read("/rest/v1/settings?select=key,value&key=in.(orders_paused,hours,milk_extra,menu_structure)"),
    isAdmin() ? boundedRequest(signal => authed("/rest/v1/promo_posts?select=*&order=created_at.desc", { signal })).catch(() => null) : null,
  ]);
  if (generation !== sessionManager.generation) return;
  S.custom = custom;
  S.prices = {}; for (const p of prices) (S.prices[p.item_id] ||= {})[p.amount] = p.price;
  S.stop = new Set(stop.map(r => r.item_id));
  S.stock = Object.fromEntries(stock.map(r => [r.item_id, r]));
  S.addons = addons; S.promos = promos;
  if (isAdmin()) {
    S.promoPostsError = promoPosts ? "" : "Не удалось загрузить публикации.";
    if (promoPosts) S.promoPosts = promoPosts;
  }
  const v = Object.fromEntries(settings.map(r => [r.key, r.value]));
  S.structure = v.menu_structure ?? {
    version: 1, revision: 0,
    sections: S.bundled.sections.map(({ id, title, categories }) => ({
      id, title, hidden: false, categories: categories.map(({ id, title }) => ({ id, title, hidden: false })),
    })),
  };
  if (S.folders.copy) {
    const source = catalog().find(r => r.item.id === S.folders.copy);
    if (!source || !sections().some(s => s.id === source.section && s.categories.some(c => c.id === source.category))) S.folders.copy = null;
  }
  S.paused = v.orders_paused === true;
  S.hours = Array.isArray(v.hours) && v.hours.length === 7 ? v.hours : null;
  S.milkExtra = v.milk_extra && typeof v.milk_extra === "object" ? v.milk_extra : {};
  S.catalogReady = true;
  S.catalogError = false;
}

function renderCatalogWhenIdle() {
  if (!S.role || !["menu", "sections"].includes(S.tab) || S.edit || document.querySelector(".folder-dialog[open]")) return;
  const active = document.activeElement;
  if (active?.id !== "q" && ["INPUT", "TEXTAREA", "SELECT"].includes(active?.tagName)) return;
  render();
  if (active?.id === "q") {
    const search = document.getElementById("q");
    search?.focus({ preventScroll: true });
    search?.setSelectionRange(active.selectionStart, active.selectionEnd);
  }
}

const photoIndex = createPhotoIndex(photos => {
  if (JSON.stringify(S.photos) === JSON.stringify(photos)) return;
  S.photos = photos;
  renderCatalogWhenIdle();
});

function rememberPhoto(id, path) {
  photoIndex.edited();
  if (path) S.photos[id] = path;
  else delete S.photos[id];
  store.set("photos", S.photos);
}

/** Every item with where it is listed: admin edits (menu_items) replace bundled ones; added items are in their category. */
function catalog() {
  const bundledIds = new Set(), rows = [];
  const byId = Object.fromEntries(S.custom.map(c => [c.id, c]));
  for (const s of S.bundled?.sections || []) for (const c of s.categories) for (const item of c.items) {
    bundledIds.add(item.id);
    const e = byId[item.id];
    rows.push({ item: e ? e.item : item, base: item, baseCategory: c.id, section: e?.section_id || s.id, category: e?.category_id || c.id, bundled: true, edited: !!e });
  }
  for (const c of S.custom) if (!bundledIds.has(c.id)) rows.push({ item: c.item, section: c.section_id, category: c.category_id, bundled: false, edited: false, created: c.created_at });
  // The raw data in S.custom retains archived flavors for restoring an existing photo and price.
  for (const row of rows) if (isMochi(row.item)) {
    row.item = { ...row.item, flavors: (row.item.flavors || []).filter(f => !f.hidden) };
  }
  return rows;
}
const isFresh = (row) => row.created && Date.now() - Date.parse(row.created) < 14 * 864e5;
function sections() {
  const all = S.structure?.sections ?? S.bundled.sections;
  return all.filter(s => !s.hidden).map(s => ({
    id: s.id, title: s.title.ru,
    categories: s.categories.filter(c => !c.hidden).map(c => ({ id: c.id, title: c.title.ru })),
  }));
}
function productPhoto(id, large = false) {
  const image = photoImage([S.photos[id]], large ? "full" : "small");
  return `<div class="${large ? "photo-big" : "thumb"} product-photo">${image}<span aria-hidden="true">DAD</span></div>`;
}
const amounts = (item) => [...new Set(item.variants.map(v => v.amount))];
const priceOf = (item, amount, flavor) => (flavor && S.prices[item.id + ":" + flavor]?.[amount])
  ?? S.prices[item.id]?.[amount] ?? item.variants.find(v => v.amount === amount)?.price ?? item.price ?? null;
const isCut = (item) => item.variants.some(v => v.unit === "cut");
const cakeSizes = (row) => cakeSizesAllowed(row.section, row.category, productKind(row.item))
  && row.item.variants.some(variant => variant.unit === "cut" && variant.amount === 1) ? CAKE_DIAMETERS : [];
const amountText = (item, a) => { const v = item.variants.find(v => v.amount === a); return v.unit === "cut" ? cutText(a) : v.unit === "pc" ? "шт" : (v.unit === "g" ? v.nutritionWeightGrams ?? a : a) + " " + unitText(v.unit); };

// ── Shell ───────────────────────────────────────────────────────────────────
const TABS = [
  ["menu", "Меню и цены", true], ["sections", "Разделы", "owner"], ["stock", "Остатки и стоп-лист", false], ["intake", "Передачи кондитеров", true], ["promos", "Акции и рассылка", true],
  ["discounts", "Скидки гостям", "owner"], ["addons", "Добавки", true], ["hours", "Часы работы", true], ["stats", "Статистика", "owner"],
];
function render() {
  const root = document.getElementById("root");
  if (!S.session || !S.role) { root.innerHTML = renderLogin(); return; }
  if (S.mode === "choose") { root.innerHTML = window.DADWeb.modeChoice(S.session, S.role, true); return; }
  if (S.mode === "verify") {
    root.innerHTML = `<main class="shift-entry">${renderShift()}
      <button class="link" data-act="choose-mode">Сменить режим</button></main>`;
    return;
  }
  if (isAdmin() && S.tab === "intake" && S.pastryAct.report) {
    root.innerHTML = renderPastryActPreview(S.pastryAct.report);
    return;
  }
  if (isAdmin() && S.tab === "stock" && S.writeoff.report) {
    root.innerHTML = renderWriteoffReport(S.writeoff.report);
    return;
  }
  const tabs = TABS.filter(([id, , need]) => isPastry() ? id === "intake"
    : need === false || (need === true && isAdmin()) || (need === "owner" && S.role === "admin"));
  tabs.unshift(["shift", "Моя смена"]);
  if (!tabs.some(t => t[0] === S.tab)) S.tab = tabs[0][0];
  const content = { shift: renderShift, menu: renderMenu, sections: renderSections, stock: renderStock, intake: renderPastryIntake, promos: renderPromos, discounts: renderGuestDiscount, addons: renderAddons, hours: renderHours, stats: renderStats }[S.tab];
  const body = S.catalogReady || (S.bundled && S.tab === "menu") || ["shift", "stats", "intake"].includes(S.tab) ? content()
    : S.catalogError ? '<p class="error">Каталог пока недоступен.</p><button class="btn line" data-act="catalog-retry">Повторить</button>'
    : '<p class="sub" role="status">Загружаем каталог…</p>';
  const y = window.scrollY, panel = document.querySelector(".panel")?.scrollTop;
  root.innerHTML = `<div class="layout"><nav><div class="brand"><div class="logo">DAD</div>${onShift() ? "На смене" : "Админка"}</div>
    ${tabs.map(([id, title]) => `<button class="${S.tab === id ? "on" : ""}" data-tab="${id}">${isPastry() && id === "intake" ? "Мои передачи" : title}</button>`).join("")}
    <div class="who">${staffIdentity(S.session, S.role)}<br>
      <button class="link" data-act="signout">Выйти</button> · <a href="./#guest">Меню гостя</a></div></nav><main>${body}</main></div>`;
  window.scrollTo(0, y);
  const p = document.querySelector(".panel"); if (p && panel) p.scrollTop = panel;
  syncPhotos(root);
  afterRender();
}
function renderLogin() {
  const l = S.login;
  return `<div class="login"><div class="logo" style="width:72px;height:72px;font-size:22px;margin:0 auto 16px">DAD</div>
    <h1 style="text-align:center">Админка</h1><p class="sub" style="text-align:center">Для владельца, управляющих, бариста и кондитеров.</p>
    ${S.roleState === "checking" ? '<p class="sub" role="status">Проверяем доступ сотрудника…</p>' : ""}
    ${S.roleState === "denied" ? '<p class="error">У этого аккаунта нет прав сотрудника. Войдите другим.</p>' : ""}
    ${S.roleState === "offline" ? '<p class="error">Сервер пока не отвечает. Вход сохранён.</p><button class="link" data-act="staff-retry">Повторить проверку доступа</button>' : ""}
    <form id="login"><label class="f">Телефон или логин</label><input class="field" id="l-text" autocomplete="username" value="${esc(l.text)}" autofocus>
    <label class="f">Пароль</label><input class="field" id="l-pass" type="password" autocomplete="current-password">
    ${l.error ? `<div class="error">${esc(l.error)}</div>` : ""}
    <div style="margin-top:16px"><button class="btn" style="width:100%" ${l.busy ? "disabled" : ""}>${l.busy ? "…" : "Войти"}</button></div></form><p><a href="../privacy.html" class="link" target="_blank" rel="noopener">Политика конфиденциальности</a></p></div>`;
}
async function signIn(text, password) {
  const generation = sessionManager.generation;
  const dd = text.replace(/\D/g, ""), phone = /^[\d\s()+-]+$/.test(text.trim());
  const digits = dd.length === 11 && dd[0] === "8" ? "7" + dd.slice(1) : dd.length === 10 ? "7" + dd : dd;
  const email = text.includes("@") ? text.trim().toLowerCase() : phone && digits.length >= 10 ? digits + GUEST_DOMAIN : text.trim().toLowerCase() + "@dad.cafe";
  const data = await boundedRequest(signal => api("/auth/v1/token?grant_type=password", { method: "POST", body: { email, password }, signal }));
  if (generation !== sessionManager.generation) return false;
  const session = parseSession(data);
  if (!session.access || !session.refresh || !session.id) throw new Error("Invalid sign-in response");
  saveSession(session);
  return true;
}
async function loadRole() {
  const generation = sessionManager.generation;
  if (!S.session) return;
  S.roleState = "checking"; render();
  try {
    const rows = await boundedRequest(signal => authed("/rest/v1/staff?select=role", { signal }));
    if (generation !== sessionManager.generation) return;
    S.role = isStaffRole(rows[0]?.role) ? rows[0].role : null;
    S.roleState = S.role ? "ready" : "denied";
    if (S.role) S.mode = window.DADWeb.consumeMode("employee") ? "verify" : "choose";
  } catch {
    if (generation !== sessionManager.generation) return;
    S.roleState = "offline";
  }
  render();
}

async function openStaffWorkspace() {
  const generation = sessionManager.generation;
  await loadRole();
  if (!S.role || generation !== sessionManager.generation) return;
  if (S.mode === "verify") void updateShift();
}

async function loadWorkspace() {
  const generation = sessionManager.generation;
  if (S.tab === "stats" && S.role === "admin") { void loadStats(); void loadStaffHours(); }
  if (S.tab === "promos") void loadAudience();
  if (S.tab === "intake") void loadPastryIntake();
  try { await loadAll(); }
  catch (error) {
    if (generation !== sessionManager.generation) return;
    S.catalogError = !S.catalogReady;
    toast(problem(error));
  }
  if (generation !== sessionManager.generation) return;
  if (S.tab === "menu") renderCatalogWhenIdle();
  else if (!S.edit && !S.addon && !S.promo && !S.promoPost
    && !S.stockChange && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) render();
}

function clearWorkspace() {
  closePromoPost();
  S.mode = S.team = null;
  clearTimeout(S.shift.timer);
  S.shift = {};
  S.structure = null;
  S.folders = {};
  S.promoPosts = [];
  S.edit = S.addon = S.promo = S.audience = S.stats = S.discount = null;
  S.planned = S.recent = null;
  S.catalogReady = false;
  S.catalogError = false;
  S.intake = { data: null, error: null, busy: false, pending: null, key: "", portion: 1, fields: {} };
  clearTimeout(S.pastryHistory.timer);
  S.pastryHistory = emptyPastryHistory();
  S.pastryAct = { day: "", busy: false, error: null, report: null };
  S.stockChange = null;
  S.writeoff = { day: "", report: null, busy: false, error: null };
}

// ── Personal shift ──────────────────────────────────────────────────────────
// Enable together with the server-side radius check after the test period.
const REQUIRE_SHIFT_LOCATION = false;
const timedRpc = (name, body) => boundedRequest(signal => authed("/rest/v1/rpc/" + name, { method: "POST", body, signal }));
const shiftTime = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Vladivostok", dateStyle: "short", timeStyle: "medium" });
const shiftClock = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Vladivostok", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
function durationText(seconds) {
  const whole = Math.floor(Math.max(0, seconds));
  return [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60].map(n => String(n).padStart(2, "0")).join(":");
}

function renderShift() {
  const { data, busy, error } = S.shift;
  const active = Boolean(data?.active_id), disabled = busy ? "disabled" : "";
  const heading = active ? "Смена открыта" : data ? "Смена не открыта" : "Моя смена";
  const clock = data?.server_now && shiftClock.format(new Date(data.server_now));
  const outside = !active && clock && (clock < "08:30" || clock >= "21:00");
  const since = active ? Math.max(0, (Date.parse(data.server_now) - Date.parse(data.counted_start || data.started_at)) / 1000) : 0;
  const busyLabel = busy === "open" ? (REQUIRE_SHIFT_LOCATION ? "Проверяем местоположение…" : "Открываем смену…") : busy === "close" ? "Завершаем смену…" : "Проверяем смену…";
  const history = data?.history?.filter(row => row.ended_at) || [];
  return `<section class="shift">
    <h1>Моя смена</h1><p class="sub">${staffIdentity(S.session, S.role)}</p>
    <div class="card shift-actions">
      <strong class="${active ? "ok" : ""}">${heading}</strong>
      ${active ? `<span>Начало · ${shiftTime.format(new Date(data.started_at))}</span>
        <span>${clock < "09:00" ? "Учёт времени начнётся в 09:00" : "Отработано · " + durationText(since)}</span>`
        : "<span>Открыть смену можно с 08:30. Часы учитываются с 09:00 до 21:00 по Владивостоку.</span>"}
      ${active && data.scheduled_end ? `<span>Смена завершится автоматически · ${shiftTime.format(new Date(data.scheduled_end))}</span>` : ""}
      ${busy ? `<span role="status">${busyLabel}</span>` : ""}
      ${error ? `<div class="error" role="alert">${esc(error)}</div>` : ""}
      ${!onShift() && data ? `${REQUIRE_SHIFT_LOCATION ? "<p>Для входа в смену нужно быть в радиусе 20 м от кофейни. Разрешите точную геолокацию. Место проверим один раз, без дальнейшего отслеживания.</p>" : ""}
        <button class="btn" data-act="shift-open" ${outside ? "disabled" : disabled}>${active ? "Продолжить смену" : "Открыть смену"}</button>` : ""}
      ${active ? `<button class="btn danger" data-act="shift-close" ${disabled}>Завершить смену</button>
        <span class="small">При выходе из аккаунта или переходе в меню гостя смена останется открытой.</span>` : ""}
      ${error || (data && !busy) ? `<button class="link" data-act="shift-refresh" ${disabled}>Обновить данные</button>` : ""}
    </div>
    ${isAdmin() && S.mode === "verify" ? `<button class="btn line" data-act="remote-admin" ${["open", "close"].includes(busy) ? "disabled" : ""}>Открыть админку без входа в смену</button>` : ""}
    ${data ? `<div class="grid2">
      <div class="tile"><b>${durationText(data.today_seconds)}</b><span>Сегодня</span></div>
      <div class="tile"><b>${durationText(data.month_seconds)}</b><span>За месяц</span></div>
    </div><span class="small">Часы, минуты и секунды с учётом текущей смены. Первого числа начинается новый месяц учёта.</span>
    ${history.length ? `<h2>Последние смены</h2><ul class="intake-history">${history.map(row => `<li>
      <b>${durationText(row.seconds)}</b><br>${shiftTime.format(new Date(row.started_at))} — ${shiftTime.format(new Date(row.ended_at))}
    </li>`).join("")}</ul>` : ""}` : ""}
  </section>`;
}

function shiftError(error) {
  const text = error?.message || "";
  if (text.includes("shift_device_busy")) return "На этом устройстве уже открыта смена другого сотрудника. Сначала нужно завершить её.";
  if (text.includes("shift_other_device")) return "Вы уже открыли смену на другом устройстве. Завершите её и откройте новую здесь.";
  if (text.includes("shift_device_required")) return "Не удалось определить устройство. Разрешите сайту сохранять данные и обновите страницу.";
  if (text.includes("shift_closed")) return "Смену можно открыть с 08:30 до 21:00 по Владивостоку.";
  if (REQUIRE_SHIFT_LOCATION) {
    if (text.includes("shift_too_far")) return "Вы слишком далеко от кофейни. Подойдите ближе, в радиус 20 м.";
    if (text.includes("shift_inaccurate")) return "Для входа нужна точность до 20 м. Включите точное местоположение и повторите попытку.";
    if (text.includes("shift_location_expired")) return "Местоположение устарело. Повторите проверку.";
    if (error?.code === 1) return "Нет доступа к геолокации. Разрешите её для этого сайта в настройках браузера и повторите проверку.";
    if (error?.code === 2 || error?.code === 3) return "Не удалось определить местоположение. Включите геолокацию и повторите проверку.";
  }
  if (text.includes("forbidden")) return "Нет доступа. Проверьте, что вы вошли в аккаунт сотрудника.";
  return "Не удалось проверить смену. Обновите данные и повторите попытку.";
}

async function shiftLocation() {
  if (!REQUIRE_SHIFT_LOCATION) return { p_lat: null, p_lon: null, p_accuracy: null, p_measured_at: null };
  if (!navigator.geolocation) throw { code: 2 };
  const { coords, timestamp } = await new Promise((resolve, reject) =>
    navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }));
  if (!Number.isFinite(timestamp) || Date.now() - timestamp > 60000) throw new Error("shift_location_expired");
  if (!Number.isFinite(coords.accuracy) || coords.accuracy <= 0 || coords.accuracy > 20) throw new Error("shift_inaccurate");
  return { p_lat: coords.latitude, p_lon: coords.longitude,
    p_accuracy: coords.accuracy, p_measured_at: new Date(timestamp).toISOString() };
}

// One random identifier per browser profile, independent of the signed-in account.
async function shiftDeviceId() {
  const key = "dadShiftDeviceId";
  const getOrCreate = () => {
    const saved = store.get(key, "");
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(saved)) return saved;
    const id = crypto.randomUUID();
    store.set(key, id);
    if (store.get(key, null) !== id) throw new Error("shift_device_required");
    return id;
  };
  try { return navigator.locks?.request ? await navigator.locks.request(key, getOrCreate) : getOrCreate(); }
  catch { throw new Error("shift_device_required"); }
}

function leaveShift() {
  S.mode = "verify";
  S.tab = "shift";
  S.discount = null;
  S.stockChange = null;
  S.pastryAct.report = S.writeoff.report = null;
  window.scrollTo(0, 0);
}
function expireShift() {
  const shift = S.shift;
  if (!shift.deadline || Date.now() < shift.deadline) return false;
  clearTimeout(shift.timer);
  S.shift = {};
  if (S.mode === "shift") leaveShift();
  if (S.mode === "verify" || S.tab === "shift") {
    toast("Смена завершена автоматически");
    void updateShift();
  }
  return true;
}
function scheduleShiftEnd(shift, data) {
  clearTimeout(shift.timer);
  shift.deadline = null;
  if (!data.active_id) {
    // Recheck at the boundary even if the screen was opened a few seconds early.
    const now = Date.parse(data.server_now);
    const localDay = new Date(now + 10 * 3600000).toISOString().slice(0, 10);
    const opening = Date.parse(localDay + "T08:30:00+10:00");
    const closing = Date.parse(localDay + "T21:00:00+10:00");
    const next = now < opening ? opening : now < closing ? closing : opening + 86400000;
    shift.timer = setTimeout(() => { if (shift === S.shift) void updateShift("read", true); }, next - now + 100);
    return;
  }
  if (!data.scheduled_end) return;
  const remaining = Date.parse(data.scheduled_end) - Date.parse(data.server_now);
  if (!(remaining > 0)) throw new Error("shift_closed");
  shift.deadline = Date.now() + remaining;
  shift.timer = setTimeout(() => { if (shift === S.shift) expireShift(); }, remaining);
}

async function updateShift(action = "read", quiet = false) {
  const shift = S.shift;
  if (!S.role || shift.busy || (quiet && (shift.refreshing || document.hidden))) return;
  const id = shift.data?.active_id;
  if (action === "close" && (!id || !confirm("Завершить текущую смену?"))) return;
  const request = shift.request = {};
  if (quiet) shift.refreshing = true;
  else {
    shift.refreshing = false;
    shift.busy = action;
    shift.error = "";
    render();
  }
  const current = () => S.shift === shift && shift.request === request;
  try {
    let data;
    if (action === "open") {
      const device = await shiftDeviceId();
      const position = await shiftLocation();
      if (!current()) return;
      data = await timedRpc("open_staff_shift", { ...position, p_device_id: device });
    } else if (action === "close") data = await timedRpc("close_staff_shift", { p_shift_id: id });
    else data = await timedRpc("staff_shift_state", {});
    if (!current()) return;
    if (!data || (action === "open" && !data.active_id)) throw new Error("shift_unavailable");
    scheduleShiftEnd(shift, data);
    shift.data = data;
    if (action === "open") {
      S.mode = "shift";
      S.tab = "shift";
      void loadWorkspace();
    } else if (action === "close" || (S.mode === "shift" && id !== data.active_id)) {
      leaveShift();
      if (action === "close") toast("Смена завершена");
    }
  } catch (error) {
    if (current() && error?.message?.includes("shift_closed") && onShift()) {
      shift.data = null;
      leaveShift();
      shift.error = shiftError(error);
    }
    if (current() && !quiet) shift.error = shiftError(error);
  } finally {
    if (current()) {
      shift.busy = null;
      shift.refreshing = false;
      if (!quiet || S.mode === "verify" || S.tab === "shift") render();
    }
  }
}

// ── Owner's menu folders ────────────────────────────────────────────────────
function folderLocation() {
  const section = S.structure.sections.find(s => !s.hidden && s.id === S.folders.section);
  const category = section?.categories.find(c => !c.hidden && c.id === S.folders.category);
  return { section, category, children: section?.categories ?? S.structure.sections };
}

function renderSections() {
  if (S.role !== "admin") return "";
  const { section, category, children } = folderLocation();
  const rows = catalog(), copied = rows.find(r => r.item.id === S.folders.copy);
  const active = children.filter(f => !f.hidden), archived = children.filter(f => f.hidden);
  const lastSection = !section && active.length === 1;
  const plurals = new Intl.PluralRules("ru");
  const quantity = (n, one, few, many) => n + " " + ({ one, few, many })[plurals.select(n)];
  const heading = category?.title.ru || section?.title.ru || "Разделы";
  const folderIcon = '<svg class="folder-icon" width="40" height="40" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 7V5a2 2 0 0 1 2-2h5l3 3h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2ZM2 9h20" /></svg>';
  const folderRow = folder => {
    const id = esc(folder.id);
    const count = rows.filter(r => section ? r.section === section.id && r.category === folder.id : r.section === folder.id).length;
    const label = `<span class="folder-label"><b>${esc(folder.title.ru)}</b>
      <span>${section ? "" : quantity(folder.categories.length, "категория", "категории", "категорий") + " · "}${quantity(count, "блюдо", "блюда", "блюд")}</span></span>`;
    return `<li class="folder-row">${folder.hidden
      ? `<div class="folder-main">${folderIcon}${label}</div><button class="btn line sm" data-folder="restore" data-id="${id}">Восстановить</button>`
      : `<button class="folder-main" data-folder="open" data-id="${id}">${folderIcon}${label}<span aria-hidden="true">›</span></button>
        <div class="folder-actions"><button data-folder="rename" data-id="${id}">Переименовать</button>
          <button class="warn" data-folder="archive" data-id="${id}" ${lastSection ? "disabled" : ""}>Удалить</button></div>`}
    </li>`;
  };
  const dishRow = ({ item }) => {
    const id = esc(item.id);
    return `<li class="folder-row">
      <button class="folder-main" data-edit="${id}">${productPhoto(item.id)}
        <span class="folder-label"><b>${esc(item.name.ru)}${item.catalogSourceId ? '<span class="tag">копия</span>' : ""}${item.hidden ? '<span class="tag w">скрыто</span>' : ""}${S.stop.has(item.id) ? '<span class="tag w">стоп</span>' : ""}</b>
          <span>${amounts(item).map(a => esc(amountText(item, a) + " · " + price(priceOf(item, a)))).join(" / ")}</span></span>
      </button>
      <div class="folder-actions"><button data-folder="move" data-id="${id}">Переместить</button>
        <button data-folder="copy" data-id="${id}">Копировать</button></div>
    </li>`;
  };
  const list = category ? rows.filter(r => r.section === section.id && r.category === category.id).map(dishRow) : active.map(folderRow);
  return `<div class="folders">
    ${section ? `<div class="folder-path"><button class="link" data-folder="root">Разделы</button> ›
      ${category ? `<button class="link" data-folder="back">${esc(section.title.ru)}</button> › ` : ""}${esc(heading)}
    </div>` : ""}
    <div class="folder-head"><h1>${esc(heading)}</h1>
      ${category ? '<button class="btn" data-folder="new-item">+ Новая позиция</button>'
        : `<button class="btn" data-folder="create">+ ${section ? "Новая категория" : "Новый раздел"}</button>`}</div>
    <p class="sub">${category ? "Нажмите на блюдо, чтобы открыть его карточку." : section
      ? "Откройте категорию, чтобы увидеть блюда." : "Откройте раздел, чтобы увидеть категории и блюда."}</p>
    ${copied ? `<div class="folder-copy" role="status"><span>Скопировано «<b>${esc(copied.item.name.ru)}</b>»</span>
      <button class="btn sm" data-folder="paste">Вставить…</button><button class="link small" data-folder="clear">Отмена</button></div>` : ""}
    ${list.length ? `<ul class="folder-list">${list.join("")}</ul>` : `<p class="folder-empty">${category
      ? "В категории пока нет блюд. Создайте позицию или перенесите её из другой категории."
      : section ? "В разделе пока нет категорий." : "В меню пока нет разделов."}</p>`}
    ${lastSection ? '<p class="note">В меню должен остаться хотя бы один раздел.</p>' : ""}
    ${!category && archived.length ? `<h2>Удалённые ${section ? "категории" : "разделы"}</h2>
      <ul class="folder-list archived">${archived.map(folderRow).join("")}</ul>` : ""}
    <dialog class="folder-dialog" aria-labelledby="folder-title"></dialog>
  </div>${S.edit ? `<div class="drawer-bg" data-act="close-edit"></div>${renderEditor()}` : ""}`;
}

function folderAction(action, id) {
  if (S.role !== "admin" || S.tab !== "sections" || !S.catalogReady || S.edit) return;
  const { section, category, children } = folderLocation();
  const folder = children.find(f => f.id === id);
  switch (action) {
    case "root": S.folders.section = S.folders.category = null; break;
    case "back": S.folders.category = null; break;
    case "open":
      if (!folder || folder.hidden) return;
      if (section) S.folders.category = id;
      else Object.assign(S.folders, { section: id, category: null });
      break;
    case "new-item": startNew(section.id, category.id); return render();
    case "copy": S.folders.copy = id; break;
    case "clear": S.folders.copy = null; return render();
    case "move": case "paste": return transferDish(action === "paste", id || S.folders.copy);
    case "create": case "rename": case "archive": case "restore": return editFolder(action, section, folder);
    default: return;
  }
  render();
  document.querySelector(".folders").scrollIntoView({ block: "start" });
}

function editFolder(action, section, folder) {
  const kind = section ? "категорию" : "раздел";
  const [heading, label] = {
    create: [section ? "Новая категория" : "Новый раздел", "Создать"],
    rename: ["Переименовать " + kind, "Сохранить"],
    archive: ["Удалить " + kind + "?", "Удалить"],
    restore: ["Восстановить " + kind, "Восстановить"],
  }[action];
  const title = folder?.title || {};
  const naming = action !== "archive";
  const fields = naming ? `
    <label class="f" for="folder-ru">Название · русский *</label>
    <input class="field" id="folder-ru" value="${esc(title.ru)}" required maxlength="80" autofocus>
    <label class="f" for="folder-en">English</label>
    <input class="field" id="folder-en" value="${esc(title.en === title.ru ? "" : title.en)}" maxlength="80">
    <label class="f" for="folder-zh">中文</label>
    <input class="field" id="folder-zh" value="${esc(title.zh === title.ru ? "" : title.zh)}" maxlength="80">
    <p class="note">Если перевод не указан, гости увидят русское название.</p>`
    : `<p>«<b>${esc(title.ru)}</b>» исчезнет из меню гостей. Все ${section ? "" : "категории и "}блюда сохранятся.
      Восстановить ${kind} можно будет здесь же.</p>`;
  folderDialog(heading, label, fields, () => {
    // Do not mutate the live catalog until the server has accepted this revision.
    const next = structuredClone(S.structure.sections);
    const siblings = section ? next.find(s => s.id === section.id).categories : next;
    let target = siblings.find(f => f.id === folder?.id);
    if (action === "create") {
      target = { id: (section ? "category-" : "section-") + crypto.randomUUID(), ...(section ? {} : { categories: [] }) };
      siblings.push(target);
    }
    if (naming) {
      const ru = val("folder-ru").trim();
      if (!ru) throw new Error("Введите название.");
      if (siblings.some(f => f !== target && !f.hidden && f.title.ru.trim().toLowerCase() === ru.toLowerCase())) {
        throw new Error("Такое название уже есть в этой папке.");
      }
      target.title = { ru, en: val("folder-en").trim() || ru, zh: val("folder-zh").trim() || ru };
    }
    target.hidden = !naming;
    return { operation: "save", payload: { sections: next }, success: {
      create: section ? "Категория создана" : "Раздел создан",
      rename: "Название сохранено", archive: section ? "Категория удалена" : "Раздел удалён",
      restore: section ? "Категория восстановлена" : "Раздел восстановлен",
    }[action] };
  });
}

function transferDish(copy, id) {
  const row = catalog().find(r => r.item.id === id);
  if (!row) return toast("Позиция больше недоступна.");
  const destinations = sections().map(s => ({
    ...s, categories: s.categories.filter(c => copy || c.id !== row.category),
  })).filter(s => s.categories.length);
  if (!destinations.length) return toast("Сначала создайте другую категорию.");
  const { section, category } = folderLocation();
  const options = (items, current) => items.map(({ id, title }) =>
    `<option value="${esc(id)}" ${id === current ? "selected" : ""}>${esc(title)}</option>`).join("");
  const label = copy ? "Вставить" : "Переместить";
  const fields = `<p>«<b>${esc(row.item.name.ru)}</b>»</p>
    <label class="f" for="dest-section">Раздел</label>
    <select class="field" id="dest-section" required>${options(destinations, section?.id)}</select>
    <label class="f" for="dest-category">Категория</label>
    <select class="field" id="dest-category" required></select>
    <p class="note">${copy ? "У копии будут те же цены и фото. Правки копии не затронут оригинал."
      : "Блюдо исчезнет из прежней категории. Его карточка и цены сохранятся."}</p>`;
  folderDialog(label + (copy ? " копию" : " блюдо"), label, fields, () => ({
    operation: copy ? "copy" : "move",
    payload: { sections: S.structure.sections, id, source_section: row.section, source_category: row.category,
      section_id: val("dest-section"), category_id: val("dest-category"), item: row.base },
    success: copy ? "Копия добавлена" : "Блюдо перемещено",
  }));
  const update = () => {
    const choices = destinations.find(s => s.id === val("dest-section")).categories;
    document.getElementById("dest-category").innerHTML = '<option value="">Выберите категорию</option>' + options(choices, category?.id);
  };
  document.getElementById("dest-section").onchange = update;
  update();
}

function folderDialog(heading, label, fields, request) {
  const dialog = document.querySelector(".folder-dialog");
  dialog.innerHTML = `<form><h2 id="folder-title">${heading}</h2>${fields}
    <div class="error" role="alert"></div>
    <div class="folder-actions"><button class="btn ${label === "Удалить" ? "danger" : ""}" type="submit">${label}</button>
      <button class="btn line" type="button">Отмена</button></div></form>`;
  const form = dialog.querySelector("form"), submit = form.querySelector('[type="submit"]');
  const error = form.querySelector(".error");
  const revision = S.structure.revision, generation = sessionManager.generation;
  dialog.oncancel = event => { if (submit.disabled) event.preventDefault(); };
  form.querySelector('[type="button"]').onclick = () => dialog.close();
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled || S.role !== "admin" || sessionManager.generation !== generation) return;
    error.textContent = "";
    let change;
    try { change = request(); }
    catch (e) { error.textContent = problem(e); return; }
    const busy = saving => {
      for (const control of form.elements) control.disabled = saving;
      submit.textContent = saving ? "Сохраняем…" : label;
    };
    busy(true);
    const { operation, payload, success } = change;
    let message = success;
    try {
      const saved = await boundedRequest(signal => authed("/rest/v1/rpc/manage_menu_structure", {
        method: "POST", signal, body: { p_operation: operation, p_revision: revision, p_payload: payload },
      }));
      if (sessionManager.generation !== generation) return;
      S.structure = saved;
      if (operation !== "save") {
        Object.assign(S.folders, { section: payload.section_id, category: payload.category_id });
        if (operation === "copy") S.folders.copy = null;
      }
    } catch (e) {
      if (sessionManager.generation !== generation) return;
      if (/structure_conflict|invalid_destination|item_missing/.test(e.message)) {
        message = "Меню изменилось. Проверьте данные и повторите действие.";
      } else if (authUnavailable(e)) {
        message = "Сервер не ответил. Проверьте, сохранились ли изменения.";
      } else {
        busy(false);
        error.textContent = /invalid_structure/.test(e.message) ? "Проверьте названия разделов и категорий." : problem(e);
        return;
      }
    }
    // An acknowledged write must not be repeated if refreshing the catalog fails.
    try { await loadAll(); }
    catch {
      if (sessionManager.generation !== generation) return;
      S.catalogReady = false;
      S.catalogError = true;
      message += " Обновите каталог.";
    }
    if (sessionManager.generation !== generation) return;
    dialog.close();
    render();
    toast(message);
  };
  dialog.showModal();
}

// ── Menu and prices ─────────────────────────────────────────────────────────
function renderMenu() {
  const q = S.query.trim().toLowerCase();
  const rows = catalog().filter(r => !q || [r.item.name.ru, r.item.name.en].some(n => n?.toLowerCase().includes(q)));
  const active = sections(), hasCategories = active.some(s => s.categories.length);
  let html = "";
  for (const s of active) for (const c of s.categories) {
    const list = rows.filter(r => r.section === s.id && r.category === c.id);
    if (!list.length) continue;
    html += `<tr class="cat"><td colspan="4">${esc(s.title)} · ${esc(c.title)}</td></tr>` + list.map(r => {
      const it = r.item;
      const whole = priceOf(it, 1);
      const prices = [...amounts(it).map(a => `${amountText(it, a)} ${price(priceOf(it, a))}`),
        ...cakeSizes(r).map(a => `${cakeSizeText(a)} ${price(whole == null ? null : whole * cakeMultiplier(a))}`)].join(" · ");
      const stopped = S.stop.has(it.id), left = S.stock[it.id];
      return `<tr class="${S.catalogReady ? "click" : ""}" data-edit="${esc(it.id)}"><td style="width:56px">${productPhoto(it.id)}</td>
        <td><b>${productText(it.name.ru)}</b>${it.hidden ? '<span class="tag w">скрыто</span>' : ""}${stopped ? '<span class="tag w">стоп</span>' : ""}${!r.bundled ? '<span class="tag">добавлено</span>' : r.edited ? '<span class="tag">изменено</span>' : ""}
          <div class="small muted">${productText(it.name.en || "")}${it.flavors ? ` · ${it.flavors.length} вкусов/сортов` : ""}</div></td>
        <td class="small">${esc(prices)}</td><td class="small">${left ? `осталось ${exactStockText(left.left_units, left.cut)}` : ""}</td></tr>`;
    }).join("");
  }
  const milks = [["lactoseFree", "Безлактозное"], ["banana", "Банановое"], ["coconut", "Кокосовое"], ["almond", "Миндальное"]];
  // Sizes of the drinks that offer another milk (200 flat white, 300 and 400 the others).
  const sizes = [...new Set(catalog().flatMap(r => r.item.variants.filter(v => v.milk && v.milk !== "regular").map(v => v.amount)))].sort((a, b) => a - b);
  const cur = (a, k) => S.milkExtra?.[a]?.[k] ?? (typeof S.milkExtra?.[k] === "number" ? S.milkExtra[k] : 0);
  return `<h1>Меню и цены</h1><p class="sub">Изменения сразу видят гости в приложениях и на сайте.</p>
    ${S.catalogReady ? "" : S.catalogError ? '<p class="error">Не удалось загрузить актуальные позиции и цены. <button class="link" data-act="catalog-retry">Повторить</button></p>'
      : '<p class="note" role="status">Загружаем актуальные позиции и цены…</p>'}
    <p class="note" style="margin:-8px 0 16px">Цену кофе на альтернативном молоке задайте в самом напитке: блок «Цены» → «на альт. молоке».</p>
    <div class="split"><div><div class="row menu-tools" style="margin-bottom:12px"><input class="field" id="q" placeholder="Поиск по меню" value="${esc(S.query)}" style="max-width:360px">
      <button class="btn" data-act="new-item" ${S.catalogReady && hasCategories ? "" : "disabled"}>+ Новая позиция</button></div>
    ${S.catalogReady && !hasCategories ? `<p class="note">${S.role === "admin"
      ? 'Создайте или восстановите категорию на вкладке «Разделы».' : "Нет доступных категорий. Обратитесь к владельцу."}</p>` : ""}
      <div class="table-scroll"><table class="menu-table"><thead><tr><th></th><th>Позиция</th><th>Цены</th><th>Остаток</th></tr></thead><tbody>${html}</tbody></table></div></div>
    ${S.edit ? `<div class="drawer-bg" data-act="close-edit"></div>${renderEditor()}` : ""}</div>`;
}

/** The form's state: e = { id, isNew, row, section, category, unit, portions, … } kept between redraws. */
function startEdit(id) {
  const row = catalog().find(r => r.item.id === id);
  const it = row.item, cuts = it.variants.every(v => v.unit === "cut") ? it.variants.map(v => v.amount) : null;
  const single = !cuts && it.variants.length === 1 ? it.variants[0] : null;
  S.edit = { id, isNew: false, row, section: row.section, category: row.category, simple: !!(cuts || single),
    unit: cuts ? "cut" : single?.unit || "g", portions: cuts || [], amount: single?.unit === "g" ? single.nutritionWeightGrams ?? single.amount : single?.unit === "ml" ? single.amount : "",
    allergens: new Set((single || it.variants[0]).allergens || []), error: null, busy: false };
}
function startNew(section, category = "") {
  const s = sections().find(s => section ? s.id === section && s.categories.some(c => c.id === category) : s.categories.length);
  if (!s) return;
  S.edit = { id: null, isNew: true, row: null, section: s.id, category, simple: true, unit: s.id === "desserts" ? "pc" : "g", portions: [...CUTS], amount: "",
    allergens: new Set(), error: null, busy: false };
}
const val = (id) => document.getElementById(id)?.value ?? "";
/** Reads the typed fields into the form state before a redraw. */
function keepEditor() {
  const e = S.edit; if (!e || !document.getElementById("e-name-ru")) return;
  e.typed = Object.fromEntries([...document.querySelectorAll(".panel [id^=e-]")].map(f => [f.id, f.value]));
}
const nutritionMilks = { regular: "обычное", lactoseFree: "безлактозное", banana: "банановое", coconut: "кокосовое", almond: "миндальное" };
const nutritionFields = [["kcal", "Ккал"], ["protein", "Белки"], ["fat", "Жиры"], ["carbs", "Углеводы"]];
function readNutrition(fields, prefix) {
  const values = nutritionFields.map(([key]) => (fields[prefix + key] || "").trim());
  if (values.every(value => value === "")) return null;
  if (values.some(value => !/^\d+(?:[.,]\d+)?$/.test(value) || !Number.isFinite(Number(value.replace(",", "."))))) {
    throw new Error("Заполните все четыре значения КБЖУ числами от нуля или оставьте всю строку пустой.");
  }
  const [kcal, protein, fat, carbs] = values.map(value => Number(value.replace(",", ".")));
  return { kcal: Math.round(kcal), protein, fat, carbs };
}
function readWeight(value) {
  if (value == null || !value.trim()) return null;
  const grams = Number(value);
  if (!Number.isInteger(grams) || grams <= 0 || grams > 1000000) throw new Error("Укажите вес в граммах целым положительным числом.");
  return grams;
}
function sliceWeight(whole, amount) {
  return whole > 0 ? Math.round(whole / amount) : null;
}
function renderCutNutrition(edit, value) {
  const cuts = edit.row?.item.variants.filter(v => v.unit === "cut") || [];
  const original = cuts.find(v => v.amount === 1)?.nutritionWeightGrams;
  const whole = value("e-weight", original);
  const rows = CUTS.filter(a => edit.portions.includes(a)).map(amount => {
    const variant = cuts.find(v => v.amount === amount);
    const name = cutText(amount);
    const weight = variant?.nutritionWeightGrams;
    // A blank override follows the whole cake, including when its weight changes.
    const custom = weight === sliceWeight(original, amount) ? "" : weight;
    const id = "e-c-weight-" + amount;
    return `<div class="cut-row"><b>${name}</b><div class="flavor-fields">
      ${amount === 1 ? "" : `<label class="f">Вес, г<input class="field" inputmode="numeric" aria-label="${name} · Вес, г"
        id="${id}" data-cut-weight="${amount}" value="${value(id, custom)}" placeholder="${sliceWeight(whole, amount) ?? ""}"></label>`}
      ${nutritionFields.map(([key, label]) => {
        const field = `e-c-${key}-${amount}`;
        return `<label class="f">${label}<input class="field" inputmode="decimal" aria-label="${name} · ${label}" id="${field}" value="${value(field, variant?.nutrition?.[key])}"></label>`;
      }).join("")}
    </div></div>`;
  });
  return `<h2>Вес и КБЖУ на порцию</h2>
    <label class="f">Вес целого изделия, г<input class="field" type="number" min="1" id="e-weight" value="${whole}"></label>
    ${edit.portions.some(a => a !== 1) ? '<p class="note">Укажите вес кусочка или оставьте поле пустым для расчёта по весу целого изделия.</p>' : ""}
    ${rows.join("")}
    ${edit.portions.includes(1) && edit.portions.length > 1 ? '<button class="link small" data-act="kbju-split">Посчитать КБЖУ порций из строки «целиком»</button>' : ""}`;
}
function withNutrition(variant, nutrition, grams = variant.nutritionWeightGrams) {
  const same = nutrition
    ? nutritionFields.every(([key]) => variant.nutrition?.[key] === nutrition[key])
    : variant.nutrition == null;
  const next = { ...variant };
  if (same && (grams ?? null) === (variant.nutritionWeightGrams ?? null)) return next;
  if (grams) next.nutritionWeightGrams = grams;
  else delete next.nutritionWeightGrams;
  delete next.nutrition;
  delete next.per100;
  if (!same) delete next.nutritionEstimated;
  if (nutrition) {
    next.nutrition = nutrition;
    if (grams) next.per100 = Object.fromEntries(nutritionFields.map(([key]) =>
      [key, Number((nutrition[key] * 100 / grams).toFixed(key === "kcal" ? 0 : 4))]));
  }
  return next;
}
function renderItemPhotos(edit) {
  const disabled = edit.busy ? "disabled" : "";
  const coverId = edit.id + ":news";
  const separate = edit.newsMode ? edit.newsMode === "separate" : !!S.photos[coverId];
  const product = edit.isNew
    ? `<h2>Фото товара</h2><label class="btn line">Выбрать фото<input type="file" accept="image/*" hidden id="e-newphoto" ${disabled}></label>
      ${edit.newPhoto ? `<span class="small photo-filename">${esc(edit.newPhoto.name)}</span>` : ""}`
    : `<div style="margin:14px 0">${productPhoto(edit.id, true)}
      <label class="btn line sm" style="margin-top:8px">Загрузить фото<input type="file" accept="image/*" hidden data-photo="${esc(edit.id)}" ${disabled}></label></div>`;
  if (edit.row?.bundled) return product;
  const preview = separate ? edit.newsPhoto : edit.newPhoto;
  const key = separate ? coverId : edit.id;
  return product + `<fieldset class="card news-photo-options"><legend><b>Фото в ленте «Новинки»</b></legend>
    <div class="row">
      <label><input type="radio" name="news-photo" value="product" data-news-mode ${separate ? "" : "checked"} ${disabled}> Фото товара</label>
      <label><input type="radio" name="news-photo" value="separate" data-news-mode ${separate ? "checked" : ""} ${disabled}> Отдельное фото</label>
    </div>
    ${preview ? '<div class="photo-big product-photo"><img id="news-preview" alt="Фото для ленты"></div>'
      : S.photos[key] ? productPhoto(key, true) : ""}
    ${separate ? `<label class="btn line sm" style="margin-top:10px">Выбрать фото для новинки<input type="file" accept="image/*" hidden id="e-newsphoto" ${disabled}></label>
      ${edit.newsPhoto ? `<span class="small photo-filename">${esc(edit.newsPhoto.name)}</span>` : ""}` : ""}
    <p class="note">Нажмите «Сохранить», чтобы обновить фото в ленте. В карточке останется фото товара.${separate && edit.section === "desserts"
      ? " Обложка также появится в уведомлении о новом десерте. Для отправки нужно загрузить и фото товара." : ""}</p>
  </fieldset>`;
}
function renderFlavors(item, value, busy) {
  const flavors = item.flavors || [], mochi = isMochi(item), juice = productKind(item) === RICH_JUICE;
  const title = mochi ? "Вкусы моти" : juice ? "Вкусы сока" : flavors.some(f => f.group) ? "Сорта" : "Вкусы";
  const help = mochi ? "Укажите вес и КБЖУ за 1 шт. Если вес вкуса не указан, действует общий вес. Если КБЖУ неизвестны, оставьте все четыре поля пустыми."
    : juice ? "Укажите КБЖУ за порцию каждого вкуса. Общие КБЖУ действуют, пока ни у одного вкуса нет своих значений." : "";
  const sizes = amounts(item);
  return `<h2>${title}</h2>
    <p class="note">${help} Без отдельной цены действует цена позиции. После правок нажмите «Сохранить».</p>
    ${flavors.map(f => {
      const photo = item.id + ":" + f.id;
      const nameField = (lang, label) => {
        const id = `e-fname-${f.id}-${lang}`;
        return `<label class="f">${label}<input class="field" maxlength="${flavorNameLimit(item)}" aria-label="${esc(f.name.ru)} · ${label}"
          id="${esc(id)}" value="${value(id, f.name[lang])}" ${lang === "ru" ? "required" : ""}></label>`;
      };
      return `<div class="menu-flavor">
        <div class="row">${productPhoto(photo)}
          <label class="link small">Загрузить фото<input type="file" accept="image/*" hidden data-photo="${esc(photo)}" ${busy ? "disabled" : ""}></label>
          ${f.group ? `<span class="small muted">${esc(f.group.ru)}</span>` : ""}
          ${mochi || juice ? `<button class="link small warn" data-act="remove-flavor" data-id="${esc(f.id)}" ${busy ? "disabled" : ""}>Убрать вкус</button>` : ""}
        </div>
        ${nameField("ru", "Название · русский *")}
        <div class="grid2">${nameField("en", "English")}${nameField("zh", "中文")}</div>
        <div class="flavor-fields">
          ${sizes.map(a => {
            const id = `e-fp-${f.id}-${a}`;
            return `<label class="f">Цена, ₽${sizes.length > 1 ? " · " + esc(amountText(item, a)) : ""}
              <input class="field" type="number" min="0" id="${esc(id)}" value="${value(id, S.prices[photo]?.[a])}"></label>`;
          }).join("")}
          ${mochi ? `<label class="f">Вес, г<input class="field" type="number" min="1" aria-label="${esc(f.name.ru)} · Вес, г" id="e-fw-${esc(f.id)}" value="${value("e-fw-" + f.id, f.nutritionWeightGrams)}"></label>` : ""}
          ${hasFlavorNutrition(item) ? nutritionFields.map(([key, label]) => {
            const id = `e-fn-${f.id}-${key}`;
            return `<label class="f">${label}<input class="field" inputmode="decimal" aria-label="${esc(f.name.ru)} · ${label}" id="${esc(id)}" value="${value(id, f.nutrition?.[key])}"></label>`;
          }).join("") : ""}
        </div>
      </div>`;
    }).join("")}
    ${flavors.length ? "" : `<p class="note">${mochi ? "Моти недоступны" : "Сок недоступен"} для заказа, пока нет вкусов.</p>`}
    ${mochi ? '<p class="note">Чтобы вернуть убранный вкус с его фото, ценой и КБЖУ, добавьте его под прежним названием.</p>' : ""}`;
}
function renderEditor() {
  const e = S.edit, it = e.row?.item, typed = e.typed || {};
  const v = (id, fallback) => esc(typed[id] ?? fallback ?? "");
  const secs = sections(), cats = secs.find(s => s.id === e.section)?.categories || [];
  const hasPreorders = cakeSizesAllowed(e.section, e.category, productKind(it)) && e.unit === "cut" && e.portions.includes(1);
  const flavors = it?.flavors || [];
  const juice = productKind(it) === RICH_JUICE, mochi = isMochi(it);
  const flavorLimit = flavorNameLimit(it);
  const units = e.section === "desserts" ? [["pc", "штучно / целиком"], ["cut", "порциями"]] : [["g", "граммы"], ["ml", "мл"], ["pc", "штука"]];
  // Keep the original unit visible when a dish has been moved across sections.
  if (e.simple && !units.some(([unit]) => unit === e.unit)) units.push([e.unit, e.unit === "cut" ? "порциями" : unitText(e.unit)]);
  // One price per portion of a cake, per size of a drink, or one for a single serving ("one").
  const priceFields = e.simple && e.unit !== "cut" ? [["one", "Цена", it && !isCut(it) ? priceOf(it, it.variants[0].amount) : ""]]
    : (e.simple ? CUTS.filter(a => e.portions.includes(a)) : amounts(it)).map(a => [a, e.simple ? cutText(a) : amountText(it, a), it ? priceOf(it, a) : ""]);
  const single = it && !isCut(it) && it.variants.length === 1 ? it.variants[0] : null;
  const n = single?.nutrition;
  const dessert = e.section === "desserts";
  return `<div class="panel"><div class="row editor-heading"><h2>${e.isNew ? "Новая позиция" : "Редактирование"}</h2>
      <button class="link" data-act="close-edit">Закрыть</button></div>
    ${e.isNew ? "" : renderItemPhotos(e)}
    <div class="grid2"><div><label class="f">Раздел</label><select class="field" id="e-section">${secs.map(s => `<option value="${esc(s.id)}" ${s.id === e.section ? "selected" : ""}>${esc(s.title)}</option>`).join("")}</select></div>
      <div><label class="f">Категория</label><select class="field" id="e-category"><option value="">—</option>${cats.map(c => `<option value="${esc(c.id)}" ${c.id === e.category ? "selected" : ""}>${esc(c.title)}</option>`).join("")}</select></div></div>
    <label class="f">Название · русский *</label><input class="field" id="e-name-ru" value="${v("e-name-ru", it?.name.ru)}">
    <div class="grid2"><div><label class="f">English · переводится сам</label><input class="field" id="e-name-en" value="${v("e-name-en", it?.name.en)}"></div>
      <div><label class="f">中文 · переводится сам</label><input class="field" id="e-name-zh" value="${v("e-name-zh", it?.name.zh)}"></div></div>
    <label class="f">Описание · русский</label><textarea class="field" id="e-desc-ru">${v("e-desc-ru", it?.description?.ru)}</textarea>
    <div class="grid2"><div><label class="f">English</label><textarea class="field" id="e-desc-en">${v("e-desc-en", it?.description?.en)}</textarea></div>
      <div><label class="f">中文</label><textarea class="field" id="e-desc-zh">${v("e-desc-zh", it?.description?.zh)}</textarea></div></div>
    <label class="f">Состав · русский</label><input class="field" id="e-ingr-ru" value="${v("e-ingr-ru", it?.ingredients?.ru)}">
    <label class="f">Состав · English</label><input class="field" id="e-ingr-en" value="${v("e-ingr-en", it?.ingredients?.en)}">
    ${e.simple ? `<h2>Порция</h2><div class="chips">${units.map(([u, t]) => `<button class="chip ${e.unit === u ? "on" : ""}" data-unit="${u}">${t}</button>`).join("")}</div>
      ${e.unit === "pc" || dessert && e.unit === "ml" ? `<label class="f">${mochi ? "Общий вес одной штуки, г" : e.unit === "pc" ? "Вес одной штуки, г" : "Вес порции, г"}<input class="field" type="number" min="1" id="e-weight" value="${v("e-weight", single?.nutritionWeightGrams)}"></label>` : ""}
      ${e.unit === "cut" ? `<div class="note">На сколько частей режем (можно несколько):</div><div class="chips" style="margin-top:6px">${CUTS.map(a => `<button class="chip ${e.portions.includes(a) ? "on" : ""}" data-portion="${a}">${cutText(a)}</button>`).join("")}</div>`
        : e.unit !== "pc" ? `<label class="f">${e.unit === "ml" ? "Объём, мл" : "Вес, г"}</label><input class="field" id="e-amount" type="number" min="1" value="${v("e-amount", e.amount)}" style="max-width:160px">` : ""}
      ${e.unit !== "cut" ? `<label class="f">КБЖУ на порцию (если есть)</label><div class="grid3" style="grid-template-columns:repeat(4,1fr)">
        ${[["kcal", "Ккал"], ["protein", "Б"], ["fat", "Ж"], ["carbs", "У"]].map(([k, t]) => `<input class="field" id="e-n-${k}" placeholder="${t}" value="${v("e-n-" + k, n?.[k])}">`).join("")}</div>`
        : renderCutNutrition(e, v)}
      <label class="f">Аллергены</label><div class="chips">${Object.entries(ALLERGENS).map(([k, t]) => `<button class="chip ${e.allergens.has(k) ? "on" : ""}" data-allergen="${k}">${t}</button>`).join("")}</div>`
      : `<h2>${dessert ? "Вес и " : ""}КБЖУ на порцию</h2><div class="table-scroll"><table><thead><tr><th>Вариант</th>${dessert ? "<th>Вес, г</th>" : ""}${nutritionFields.map(([, label]) => `<th>${label}</th>`).join("")}</tr></thead><tbody>
        ${it.variants.map((variant, index) => `<tr><td>${esc(amountText(it, variant.amount))}${variant.milk ? " · " + esc(nutritionMilks[variant.milk] || variant.milk) : ""}</td>
          ${dessert ? `<td><input class="field" inputmode="numeric" aria-label="${esc(amountText(it, variant.amount))} · Вес, г" id="e-v-${index}-weight" value="${v(`e-v-${index}-weight`, variant.nutritionWeightGrams ?? (variant.unit === "g" ? variant.amount : ""))}" style="min-width:70px"></td>` : ""}
          ${nutritionFields.map(([key, label]) => `<td><input class="field" inputmode="decimal" aria-label="${label}" id="e-v-${index}-${key}" value="${v(`e-v-${index}-${key}`, variant.nutrition?.[key])}" style="min-width:70px"></td>`).join("")}</tr>`).join("")}</tbody></table></div>`}
    <h2>Цены, ₽</h2><div class="grid3">${priceFields.map(([a, label, p]) => `<div><label class="f">${esc(label)}</label><input class="field" type="number" min="0" id="e-price-${a}" value="${v("e-price-" + a, p)}"></div>`).join("")}</div>
    ${hasPreorders ? `<p class="note">Целиком — стандартный торт 14 см. Вес и цена предзаказа рассчитываются автоматически. Для 18 см — ×2, для 25 см — ×3.</p>` : ""}
    ${it && it.variants.some(x => x.milk && x.milk !== "regular") ? `<div class="grid3">${amounts(it).map(a => `<div><label class="f">${a} мл · на альт. молоке</label>
      <input class="field" type="number" min="0" id="e-alt-${a}" placeholder="как на обычном" value="${v("e-alt-" + a, S.prices[it.id + ":alt"]?.[a])}"></div>`).join("")}</div>
      <p class="note">Полная цена напитка на безлактозном, банановом, кокосовом или миндальном молоке. Пусто — как на обычном.</p>` : ""}
    <p class="note">Пусто — без цены: такую позицию гость закажет только на кассе.</p>
    ${mochi || juice || flavors.length ? renderFlavors(it, v, e.busy) : ""}
    ${mochi || juice ? `<div class="grid2"><div><label class="f" for="e-flavor-ru">Новый вкус</label><input class="field" id="e-flavor-ru" maxlength="${flavorLimit}" value="${v("e-flavor-ru")}"></div>
      <div><label class="f" for="e-flavor-en">Название на английском</label><input class="field" id="e-flavor-en" maxlength="${flavorLimit}" value="${v("e-flavor-en")}"></div></div>
      <label class="f" for="e-flavor-zh">Название на китайском</label><input class="field" id="e-flavor-zh" maxlength="${flavorLimit}" value="${v("e-flavor-zh")}">
      <button class="btn line sm" style="margin-top:8px" data-act="add-flavor" ${e.busy ? "disabled" : ""}>+ Добавить вкус</button>` : ""}
    ${e.isNew ? renderItemPhotos(e) : ""}
    ${e.error ? `<div class="error" role="alert">${esc(e.error)}</div>` : ""}
    <div class="row" style="margin-top:18px;flex-wrap:wrap"><button class="btn" data-act="save-item" ${e.busy ? "disabled" : ""}>${e.busy ? "…" : e.isNew ? "Добавить в меню" : "Сохранить"}</button>
      ${!e.isNew && it.hidden ? `<button class="btn line" data-act="unhide">Вернуть в меню</button>` : ""}
      ${!e.isNew && !it.hidden ? `<button class="btn danger" data-act="hide">${e.row.bundled ? "Убрать из меню" : "Удалить"}</button>` : ""}
      ${!e.isNew && e.row.edited ? `<button class="link" data-act="restore">Вернуть как было</button>` : ""}</div>
    ${!e.isNew && !e.row.bundled ? `<label class="row small" style="margin-top:12px;gap:8px"><input type="checkbox" data-newbadge="${esc(it.id)}" ${isFresh(e.row) ? "checked" : ""}>
      Показывать в «Новинках» (новые позиции стоят там 14 дней, потом переезжают в свою категорию)</label>` : ""}
    ${e.isNew ? `<p class="note">Сначала позиция будет в «Новинках» 14 дней, потом переедет в выбранную категорию.</p>` : ""}</div>`;
}
const loc = (ru, en, zh) => { ru = ru.trim(); return ru ? { ru, en: en.trim() || ru, ...(zh.trim() ? { zh: zh.trim() } : {}) } : null; };
const sameFlavorName = (a, b) => a?.trim().toLowerCase() === b.trim().toLowerCase();

function flavorEdits(item, fields) {
  const changes = new Map();
  for (const f of item?.flavors || []) {
    const prefix = `e-fname-${f.id}-`;
    const name = loc(fields[prefix + "ru"], fields[prefix + "en"], fields[prefix + "zh"]);
    if (!name) throw new Error("Введите название вкуса «" + f.name.ru + "».");
    const names = {};
    for (const lang of ["ru", "en", "zh"]) {
      if (name[lang] !== f.name[lang]) names[lang] = name[lang];
    }
    const change = {};
    if (Object.keys(names).length) change.names = names;
    if (hasFlavorNutrition(item)) {
      let nutrition;
      try { nutrition = readNutrition(fields, `e-fn-${f.id}-`); }
      catch (error) { throw new Error("«" + name.ru + "». " + error.message); }
      if (nutritionFields.some(([key]) => f.nutrition?.[key] !== nutrition?.[key])) change.nutrition = nutrition;
    }
    if (isMochi(item) && `e-fw-${f.id}` in fields) {
      const weight = readWeight(fields[`e-fw-${f.id}`]);
      if ((f.nutritionWeightGrams ?? null) !== weight) change.weight = weight;
    }
    if (Object.keys(change).length) changes.set(f.id, change);
  }
  if (!changes.size) return null;

  // Match by ID, never by name or position. Merge edits onto the latest list, including archived flavors.
  return flavors => {
    for (const id of changes.keys()) if (!flavors.some(f => f.id === id && !f.hidden)) {
      throw new Error("Список вкусов изменился. Откройте позицию заново.");
    }
    const updated = flavors.map(f => {
      const change = changes.get(f.id);
      if (!change) return f;
      const next = withNutrition(f, "nutrition" in change ? change.nutrition : f.nutrition, change.weight);
      if (change.names) {
        next.name = { ...f.name, ...change.names };
        if (!next.name.zh) delete next.name.zh;
      }
      return next;
    });
    for (const [id, change] of changes) {
      for (const [lang, name] of Object.entries(change.names || {})) {
        if (name && updated.some(f => f.id !== id && sameFlavorName(f.name[lang], name))) throw new Error("flavor_exists");
      }
    }
    return updated;
  };
}
async function saveFlavorEdit(row, changeFlavors) {
  const editor = S.edit;
  if (!isAdmin() || editor?.id !== row.id) throw new Error("forbidden");
  const path = "/rest/v1/menu_items?id=eq." + enc(row.id);
  const [latest] = await boundedRequest(signal => api(path + "&select=*", { signal }));
  if (S.edit !== editor) throw new Error("Редактирование завершено.");
  const original = editor.row.item;
  const current = latest?.item || editor.row.base;
  if (!current) throw new Error("Позиция больше недоступна.");
  const item = { ...current };
  const body = { item };
  // Only apply fields changed in this editor. Keep archived flavors and other edits made since opening.
  if (row.item) {
    for (const [key, before] of [["section_id", editor.row.section], ["category_id", editor.row.category]]) {
      if (row[key] !== before) body[key] = row[key];
    }
    for (const key of ["name", "description", "ingredients"]) {
      const next = row.item[key], before = original[key];
      if (!next && before) delete item[key];
      if (!next) continue;
      for (const lang of key === "ingredients" ? ["ru", "en"] : ["ru", "en", "zh"]) {
        if (next[lang] === before?.[lang]) continue;
        item[key] = { ...item[key] };
        if (next[lang]) item[key][lang] = next[lang]; else delete item[key][lang];
      }
    }
    for (const key of ["price", "variants", "hidden"]) {
      if (JSON.stringify(row.item[key]) === JSON.stringify(original[key])) continue;
      if (key in row.item) item[key] = row.item[key]; else delete item[key];
    }
  }
  if (changeFlavors) item.flavors = changeFlavors(current.flavors || []);
  if (!latest) {
    // A bundled item can be reset to the original menu in the editor.
    if (editor.row.edited) throw new Error("Позиция изменилась. Откройте её заново.");
    return upsert("menu_items", [{ ...row, item }]);
  }
  const saved = await authed(path, { method: "PATCH", body, prefer: "return=representation" });
  if (!saved?.length) throw new Error("Не удалось сохранить позицию. Откройте её заново.");
}
async function saveMenuEdit(row, changeFlavors) {
  const editor = S.edit;
  // Older apps don't yet know these bundled categories.
  if (["assorted-drinks", "lemonades"].includes(editor.row?.baseCategory)) {
    row.created_at = "2026-01-01T00:00:00Z";
  }
  if (editor.row?.item.flavors || hasFlavorNutrition(editor.row?.item)) return saveFlavorEdit(row, changeFlavors);
  await upsert("menu_items", [row]);
}
async function editFlavor(removeId = null) {
  const e = S.edit;
  if (!isAdmin() || !e || e.busy || !hasFlavorNutrition(e.row?.item)) return;
  keepEditor();
  const ru = (e.typed["e-flavor-ru"] || "").trim(), en = (e.typed["e-flavor-en"] || "").trim();
  if (removeId) {
    const flavor = e.row.item.flavors?.find(f => f.id === removeId);
    if (!flavor || !confirm("Убрать вкус «" + flavor.name.ru + "» из меню?")) return;
  } else if (!ru) { e.error = "Введите название вкуса."; return render(); }
  else if (e.row.item.flavors?.some(f => f.name.ru.toLowerCase() === ru.toLowerCase())) {
    e.error = "Такой вкус уже есть."; return render();
  }
  let restored = false;
  e.busy = true; e.error = null; render();
  try {
    await saveMenuEdit({ id: e.id, section_id: e.row.section, category_id: e.row.category }, flavors => {
      if (removeId) return isMochi(e.row.item)
        ? flavors.map(f => f.id === removeId ? { ...f, hidden: true } : f)
        : flavors.filter(f => f.id !== removeId);
      const zh = (e.typed["e-flavor-zh"] || "").trim();
      const name = loc(ru, en, zh);
      const existing = flavors.find(f => sameFlavorName(f.name.ru, ru));
      if (existing && !(isMochi(e.row.item) && existing.hidden)) throw new Error("flavor_exists");
      if (isMochi(e.row.item) && flavors.some(f => f !== existing && (sameFlavorName(f.name.en, name.en) || (zh && sameFlavorName(f.name.zh, zh))))) {
        throw new Error("flavor_exists");
      }
      if (existing) restored = true;
      if (existing) return flavors.map(f => f !== existing ? f : { ...f, hidden: false,
        name: { ...f.name, ru, ...(en ? { en } : {}), ...(zh ? { zh } : {}) } });
      return [...flavors, { id: "f-" + crypto.randomUUID(), name }];
    });
    await loadAll();
    e.row = catalog().find(r => r.item.id === e.id);
    if (!removeId) e.typed["e-flavor-ru"] = e.typed["e-flavor-en"] = e.typed["e-flavor-zh"] = "";
    toast(removeId ? "Вкус убран" : restored ? "Вкус возвращён" : "Вкус добавлен. Теперь загрузите фото в его строке.");
  } catch (error) { e.error = problem(error); }
  e.busy = false; render();
}
async function saveNewsPhoto(edit, itemId) {
  const key = itemId + ":news";
  if (edit.newsMode === "separate" && edit.newsPhoto && edit.newsUpload !== edit.newsPhoto) {
    await uploadPhoto(key, edit.newsPhoto);
    edit.newsUpload = edit.newsPhoto;
  } else if (edit.newsMode === "product" && S.photos[key]) {
    await authed(`/rest/v1/photos?item_id=eq.${enc(key)}`, { method: "DELETE" });
    rememberPhoto(key, null);
    edit.newsUpload = null;
  }
}
async function saveItem() {
  if (!isAdmin() || !S.edit) return;
  keepEditor();
  const e = S.edit, it = e.row?.item, t = e.typed;
  e.section = t["e-section"]; e.category = t["e-category"];
  const name = loc(t["e-name-ru"], t["e-name-en"], t["e-name-zh"]);
  if (!name) { e.error = "Введите название."; return render(); }
  if (!sections().find(s => s.id === e.section)?.categories.some(c => c.id === e.category)) {
    e.error = "Выберите доступную категорию."; return render();
  }
  if (e.busy) return;
  if (e.newsMode === "separate" && !e.newsPhoto && !S.photos[e.id + ":news"]) {
    e.error = "Выберите фото для новинки.";
    return render();
  }
  let variants, changeFlavors;
  try {
    changeFlavors = flavorEdits(it, t);
    const old = it?.variants || [];
    if (!e.simple) {
      variants = old.map((variant, index) => {
        const prefix = `e-v-${index}-`;
        const grams = (prefix + "weight") in t ? readWeight(t[prefix + "weight"]) : variant.nutritionWeightGrams;
        return withNutrition(variant, readNutrition(t, prefix), grams);
      });
    } else {
      const allergens = Object.keys(ALLERGENS).filter(k => e.allergens.has(k));
      const mayContain = [...new Set(old.flatMap(v => v.mayContain || []))].filter(a => !e.allergens.has(a));
      const weight = readWeight(t["e-weight"]);
      const buildVariant = (unit, amount, prefix, suffix = "") => {
        const previous = old.find(v => v.unit === unit && v.amount === amount) || {};
        const fields = suffix ? Object.fromEntries(nutritionFields.map(([key]) => [prefix + key, t[prefix + key + suffix]])) : t;
        let grams = previous.nutritionWeightGrams;
        if (unit === "g" && (grams || e.section === "desserts")) grams = Number(t["e-amount"]);
        if (unit === "cut") {
          grams = amount === 1 ? weight : readWeight(t["e-c-weight-" + amount]) ?? sliceWeight(weight, amount);
          if (grams === 0) throw new Error("Проверьте вес целого изделия и размер порции.");
        } else if ("e-weight" in t) grams = weight;
        return withNutrition({ ...previous, amount, unit, allergens, mayContain }, readNutrition(fields, prefix), grams);
      };
      if (e.unit === "cut") {
        if (!e.portions.length) throw new Error("Выберите хотя бы одну порцию.");
        variants = CUTS.filter(amount => e.portions.includes(amount)).map(amount => buildVariant("cut", amount, "e-c-", "-" + amount));
      } else {
        const entered = e.unit === "pc" ? (old.length === 1 && old[0].unit === "pc" ? old[0].amount : 1) : Number(t["e-amount"]);
        const fixedKey = e.unit === "g" && old.length === 1 && old[0].unit === "g" && (old[0].nutritionWeightGrams || e.section === "desserts");
        const amount = fixedKey ? old[0].amount : entered;
        if (!Number.isInteger(entered) || entered <= 0 || entered > 1000000) throw new Error("Укажите вес или объём целым числом.");
        variants = [buildVariant(e.unit, amount, "e-n-")];
      }
    }
  } catch (error) {
    e.error = error.message;
    return render();
  }
  const item = { ...(it || {}), id: it?.id || e.id || (e.draftId ||= "c" + crypto.randomUUID().replaceAll("-", "")), name, variants, price: null,
    description: loc(t["e-desc-ru"], t["e-desc-en"], t["e-desc-zh"]), ingredients: loc(t["e-ingr-ru"], t["e-ingr-en"], "") };
  for (const k of ["description", "ingredients"]) if (!item[k]) delete item[k];
  delete item.price;
  const hasFlavors = !!it?.flavors || hasFlavorNutrition(item);
  const oldSizes = it ? amounts(it) : [], sizes = amounts(item);
  const keepPrices = it && (hasFlavors || e.section === "desserts") && oldSizes.length === sizes.length &&
    sizes.every(a => oldSizes.includes(a) && t[e.simple && e.unit !== "cut" ? "e-price-one" : "e-price-" + a] === String(priceOf(it, a) ?? ""));
  if (keepPrices && "price" in it) item.price = it.price;
  if (hasFlavors && e.unit === "pc" && !e.allergens.size) {
    if (!it.variants[0].allergens) delete variants[0].allergens;
    if (!it.variants[0].mayContain) delete variants[0].mayContain;
  }
  for (const variant of variants) {
    const field = e.simple && e.unit !== "cut" ? "e-price-one" : "e-price-" + variant.amount;
    if (t[field] === "") delete variant.price;
  }
  // Prices: one per size; empty removes the price (then guests order it at the counter).
  const priceRows = [], drop = [];
  const setPrice = (id, a, raw) => { const p = parseInt(raw); if (raw !== undefined && raw !== "" && !isNaN(p)) priceRows.push({ item_id: id, amount: a, price: p }); else if (raw === "") drop.push([id, a]); };
  for (const a of sizes) {
    const raw = e.simple && e.unit !== "cut" ? t["e-price-one"] : t["e-price-" + a];
    if (keepPrices || (hasFlavors && raw === String(priceOf(it, a) ?? ""))) continue;
    setPrice(item.id, a, raw);
  }
  // The price on another milk, per size («cappuccino:alt»).
  for (const a of sizes) {
    const raw = t["e-alt-" + a]; if (raw === undefined) continue;
    if (hasFlavors && raw === String(S.prices[item.id + ":alt"]?.[a] ?? "")) continue;
    if (raw === "") { if (S.prices[item.id + ":alt"]?.[a] != null) drop.push([item.id + ":alt", a]); } else setPrice(item.id + ":alt", a, raw);
  }
  for (const f of item.flavors || []) for (const a of sizes) {
    const raw = t[`e-fp-${f.id}-${a}`]; if (raw === undefined) continue;
    if (raw === String(S.prices[item.id + ":" + f.id]?.[a] ?? "")) continue;
    if (raw === "") { if (S.prices[item.id + ":" + f.id]?.[a] != null) drop.push([item.id + ":" + f.id, a]); } else setPrice(item.id + ":" + f.id, a, raw);
  }
  e.busy = true; e.error = null; render();
  try {
    const row = { id: item.id, section_id: e.section, category_id: e.category, item };
    // The launch notification can be queued once the item and its product photo are both present.
    if (e.isNew) {
      await saveNewsPhoto(e, item.id);
      if (e.newsMode === "separate" && e.newPhoto && e.productUpload !== e.newPhoto) {
        await uploadPhoto(item.id, e.newPhoto);
        e.productUpload = e.newPhoto;
      }
    }
    if (e.isNew && !e.id) {
      await authed("/rest/v1/menu_items", { method: "POST", body: [row], prefer: "return=minimal" });
      e.id = item.id;
    } else await saveMenuEdit(row, changeFlavors);
    if (!e.isNew) await saveNewsPhoto(e, item.id);
    if (priceRows.length) await upsert("prices", priceRows);
    for (const [id, a] of drop) if (S.prices[id]?.[a] != null || id === item.id) await authed(`/rest/v1/prices?item_id=eq.${enc(id)}&amount=eq.${a}`, { method: "DELETE" });
    if (e.isNew && e.newPhoto) {
      if (e.productUpload !== e.newPhoto) await uploadPhoto(item.id, e.newPhoto);
      e.newPhoto = null;
    }
    await loadAll();
    toast(e.isNew ? "Добавлено в меню" : "Сохранено");
    startEdit(item.id);
    if (S.tab === "sections") Object.assign(S.folders, { section: e.section, category: e.category });
  } catch (err) { e.error = problem(err); e.busy = false; }
  render();
}
async function setHidden(hidden) {
  const e = S.edit, item = { ...e.row.item, hidden };
  try {
    if (!hidden || e.row.bundled) await saveMenuEdit({ id: item.id, section_id: e.row.section, category_id: e.row.category, item });
    else await authed(`/rest/v1/menu_items?id=eq.${enc(item.id)}`, { method: "DELETE" });
    await loadAll(); toast(hidden ? "Убрано из меню" : "Вернулось в меню");
    if (!hidden || e.row.bundled) startEdit(item.id); else S.edit = null;
  } catch (err) { e.error = problem(err); }
  render();
}

const PHOTO_CROP_RATIOS = { wide: 16 / 9, square: 1, portrait: 3 / 4 };
const clampCrop = (value) => Math.min(1, Math.max(0, value));

function photoCropRegion(width, height, ratio, zoom, horizontal, vertical) {
  const cropWidth = Math.min(width, height * ratio) / zoom;
  const cropHeight = cropWidth / ratio;
  return { width: cropWidth, height: cropHeight, x: (width - cropWidth) * horizontal, y: (height - cropHeight) * vertical };
}

function drawPhotoCrop(canvas, image, crop, maxSize) {
  const scale = Math.min(1, maxSize / Math.max(crop.width, crop.height));
  canvas.width = Math.max(1, Math.round(crop.width * scale));
  canvas.height = Math.max(1, Math.round(crop.height * scale));
  const context = canvas.getContext("2d", { alpha: false });
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, canvas.width, canvas.height);
}

function selectPhotoCrop(dialog, image, file, suggestedRatio) {
  const ratio = document.getElementById("photo-crop-ratio");
  const zoom = document.getElementById("photo-crop-zoom");
  const preview = dialog.querySelector("canvas");
  const error = document.getElementById("photo-crop-error");
  const apply = document.getElementById("photo-crop-apply");
  const original = document.getElementById("photo-crop-original");
  const width = image.naturalWidth, height = image.naturalHeight;
  let x = 0.5, y = 0.5, pointer, closed = false;
  const region = () => photoCropRegion(width, height, PHOTO_CROP_RATIOS[ratio.value] || width / height, Number(zoom.value), x, y);
  const redraw = () => drawPhotoCrop(preview, image, region(), 540);
  const move = (horizontal, vertical) => {
    x = clampCrop(x + horizontal);
    y = clampCrop(y + vertical);
    redraw();
  };
  const events = new AbortController();
  const on = (target, name, handler) => target.addEventListener(name, handler, { signal: events.signal });

  return new Promise((resolve) => {
    const finish = (file) => {
      if (closed) return;
      closed = true;
      events.abort();
      if (dialog.open) dialog.close();
      preview.width = preview.height = 1;
      resolve(file);
    };
    ratio.value = suggestedRatio;
    zoom.value = "1";
    error.hidden = true;
    apply.disabled = original.disabled = false;
    on(ratio, "change", () => { x = y = 0.5; redraw(); });
    on(zoom, "input", redraw);
    on(preview, "pointerdown", (event) => {
      if (!event.isPrimary || event.button !== 0) return;
      pointer = event;
      preview.setPointerCapture(event.pointerId);
    });
    on(preview, "pointermove", (event) => {
      if (pointer?.pointerId !== event.pointerId) return;
      const crop = region(), frame = preview.getBoundingClientRect();
      move((pointer.clientX - event.clientX) * crop.width / frame.width / Math.max(1, width - crop.width),
        (pointer.clientY - event.clientY) * crop.height / frame.height / Math.max(1, height - crop.height));
      pointer = event;
    });
    on(preview, "lostpointercapture", () => { pointer = null; });
    on(preview, "keydown", (event) => {
      const delta = { ArrowLeft: [-0.05, 0], ArrowRight: [0.05, 0], ArrowUp: [0, -0.05], ArrowDown: [0, 0.05] }[event.key];
      if (delta) { event.preventDefault(); move(...delta); }
    });
    on(original, "click", () => finish(file));
    on(document.getElementById("photo-crop-cancel"), "click", () => finish(null));
    on(dialog, "cancel", (event) => { event.preventDefault(); finish(null); });
    on(dialog, "close", () => { if (!dialog.open) finish(null); });
    on(apply, "click", async () => {
      apply.disabled = original.disabled = true;
      error.hidden = true;
      try {
        const canvas = document.createElement("canvas");
        drawPhotoCrop(canvas, image, region(), 1400);
        const jpeg = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.94));
        if (closed) return;
        if (!jpeg) throw new Error("Кадр не сохранился. Попробуйте другой формат.");
        finish(new File([jpeg], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" }));
      } catch (err) {
        if (closed) return;
        error.textContent = problem(err);
        error.hidden = false;
        apply.disabled = original.disabled = false;
      }
    });
    redraw();
    dialog.showModal();
  });
}

let photoCropBusy = false;
async function photoFileForUpload(input, suggestedRatio = "original") {
  const file = input.files?.[0];
  input.value = "";
  if (!file || photoCropBusy) return null;
  photoCropBusy = true;
  const source = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = source;
    await image.decode();
    return await selectPhotoCrop(document.getElementById("photo-crop"), image, file, suggestedRatio);
  } catch {
    toast("Не удалось открыть фото. Выберите JPG, PNG или WebP.");
    return null;
  } finally {
    URL.revokeObjectURL(source);
    photoCropBusy = false;
  }
}

async function uploadJpeg(path, image, scale, quality) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  const jpeg = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", quality));
  if (!jpeg) throw new Error("Не удалось обработать фото.");
  await authed(`/storage/v1/object/${PHOTO_BUCKET}/${path}`, { method: "POST", body: jpeg, raw: true,
    type: "image/jpeg", extra: { "cache-control": "max-age=31536000" } });
}

/** A photo for an item or a flavor ("mochi:banana"): made smaller in the browser, then put into storage. */
async function uploadPhoto(id, file) {
  const img = await createImageBitmap(file);
  const path = `${id.replace(/:/g, "_")}-${Math.floor(Date.now() / 1000)}.jpg`;
  // A new name every time, so phones may keep it for a year; the small copy (t/…) is what the menu lists show.
  try {
    await uploadJpeg(path, img, Math.min(1, 1400 / Math.max(img.width, img.height)), 0.82);
    await uploadJpeg(`t/${path}`, img, Math.min(1, 360 / Math.min(img.width, img.height)), 0.78);
  } finally { img.close(); }
  await upsert("photos", [{ item_id: id, path }]);
  rememberPhoto(id, path);
}

// ── What is left and the stop-list ──────────────────────────────────────────
function exactStockText(units, cut) {
  if (units == null) return "Не учитывается";
  if (!cut) return units + " шт.";
  const whole = Math.floor(units / 24), remainder = units % 24;
  if (!remainder) return whole + " целых";
  const divisor = [12, 8, 6, 4, 3, 2, 1].find(value => remainder % value === 0 && 24 % value === 0);
  const fraction = `${remainder / divisor}/${24 / divisor} торта`;
  return whole ? `${whole} целых + ${fraction}` : fraction;
}
function stockActionAllowed(action, current) {
  if (action === "write_off") return mayWriteOff() && current > 0;
  return (isAdmin() || (S.role === "staff" && onShift())) && (action === "adjust" || (action === "untrack" && current != null));
}
function openStockChange(key, mode = "adjust") {
  const entry = pastryIntakeEntries().find(row => row.key === key);
  const current = S.stock[key]?.left_units ?? null;
  if (!entry || !stockActionAllowed(mode, current)) return;
  S.stockChange = { ...entry, current, mode, busy: false, error: "", request: null };
  render();
  document.getElementById("stock-action")?.focus();
}
function renderStockChange() {
  const edit = S.stockChange;
  if (!edit) return "";
  const disabled = edit.busy ? "disabled" : "";
  const cut = edit.counted === "cut", writingOff = edit.mode === "write_off";
  const portionTitle = size => cut ? size === 1 ? "Целые торты" : "Кусочки по 1/" + size : "Штук";
  const portionFields = edit.portions.map(portion => `<label>${portionTitle(portion)}
    <input class="field" data-stock-portion="${portion}" type="number" inputmode="numeric" min="0" max="100000" step="1" placeholder="0" ${disabled}></label>`).join("");
  const actions = { adjust: "Указать остаток", write_off: "Списать", untrack: "Снять с учёта" };
  return `<div class="drawer-bg" data-act="stock-change-close"></div><section class="panel" aria-label="Изменение остатка">
    <div class="row" style="justify-content:space-between"><h2>${actions[edit.mode]}</h2><button class="link" data-act="stock-change-close" ${disabled}>Закрыть</button></div>
    <p><b>${esc(edit.title)}</b><br>Доступно для продажи · ${esc(exactStockText(edit.current, cut))}</p>
    <label class="f" for="stock-action">Действие</label><select class="field" id="stock-action" ${disabled}>
      ${Object.entries(actions).filter(([mode]) => stockActionAllowed(mode, edit.current)).map(([mode, title]) =>
        `<option value="${mode}" ${edit.mode === mode ? "selected" : ""}>${title}</option>`).join("")}
    </select>
    ${edit.mode === "adjust" ? `<p>Укажите, сколько осталось всего. В общий остаток входят витрина и склад кондитера без заказанных порций. Это количество заменит прежнее без списания.</p>
      <div class="intake-fields">${portionFields}</div>`
      : writingOff ? `<p>Количество вычтем из свободного остатка на витрине. Списание попадёт в журнал.</p>
        <div class="grid2"><div><label class="f" for="stock-quantity">Количество</label><input class="field" id="stock-quantity" type="number" inputmode="numeric" min="1" max="100000" step="1" ${disabled}></div>
        <div><label class="f" for="stock-portion">Порция</label><select class="field" id="stock-portion" ${disabled}>${edit.portions.map(size => `<option value="${size}">${cut ? size === 1 ? "Целый торт" : "Кусочек 1/" + size : "Штука"}</option>`).join("")}</select></div></div>`
      : "<p>Количество больше не будет ограничивать продажи этой позиции.</p>"}
    ${isAdmin() || writingOff ? `<label class="f" for="stock-reason">${writingOff ? "Причина списания *" : "Причина (по желанию)"}</label>
      <input class="field" id="stock-reason" maxlength="200" ${writingOff ? "required" : ""} ${disabled}>` : ""}
    <p class="error" id="stock-change-error" role="alert">${esc(edit.error)}</p>
    <button class="btn" data-act="stock-change-save" ${disabled}>${edit.mode === "adjust" ? "Сохранить остаток" : actions[edit.mode]}</button>
  </section>`;
}
async function saveStockChange() {
  const edit = S.stockChange;
  if (!edit || edit.busy || !stockActionAllowed(edit.mode, edit.current)) return;
  const showError = message => { document.getElementById("stock-change-error").textContent = message; };
  const cut = edit.counted === "cut", reason = document.getElementById("stock-reason")?.value.trim() || "";
  let quantity = null, portion = null;
  if (edit.mode === "write_off") {
    quantity = Number(val("stock-quantity"));
    portion = Number(val("stock-portion"));
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100000 || !reason) return showError("Укажите количество и причину списания.");
  } else if (edit.mode === "adjust") {
    const inputs = [...document.querySelectorAll("[data-stock-portion]")];
    const amounts = inputs.map(input => Number(input.value || "0"));
    if (inputs.some(input => !input.validity.valid) || inputs.every(input => input.value === "") || amounts.some(amount => !Number.isInteger(amount) || amount < 0))
      return showError("Укажите фактическое количество. Если остатка нет, введите 0.");
    quantity = amounts.reduce((total, amount, index) => total + amount * (cut ? 24 / Number(inputs[index].dataset.stockPortion) : 1), 0);
    if (quantity > 100000) return showError("Количество превышает допустимый предел.");
  }
  const form = { p_key: edit.key, p_cut: cut, p_action: edit.mode, p_quantity: quantity, p_portion: portion,
    p_expected_units: edit.current, p_reason: reason || null };
  const signature = JSON.stringify(form);
  if (edit.request?.signature !== signature) edit.request = { signature, id: crypto.randomUUID() };
  edit.busy = true;
  const controls = document.querySelectorAll(".panel input, .panel select, .panel button");
  controls.forEach(control => { control.disabled = true; });
  try {
    if (isAdmin() || edit.mode === "write_off") {
      await rpc("adjust_pastry_stock", { ...form, p_request_id: edit.request.id });
    } else {
      // Baristas retain their direct stock-count access. Guard against overwriting a concurrent order.
      const row = { item_id: edit.key, cut, left_units: quantity };
      if (edit.current == null) await authed("/rest/v1/stock", { method: "POST", body: [row] });
      else {
        const changed = await authed(`/rest/v1/stock?item_id=eq.${enc(edit.key)}&left_units=eq.${edit.current}`, {
          method: edit.mode === "untrack" ? "DELETE" : "PATCH",
          ...(edit.mode === "adjust" ? { body: { cut, left_units: quantity } } : {}), prefer: "return=representation",
        });
        if (!changed?.length) throw new Error("pastry_stock_changed");
      }
    }
    if (S.stockChange !== edit) return;
    await loadAll();
    if (S.stockChange !== edit) return;
    S.stockChange = null;
    render();
    toast("Остаток обновлён");
  } catch (error) {
    if (S.stockChange !== edit) return;
    if (/pastry_stock_changed|23505/.test(error.message)) {
      await loadAll().catch(() => {});
      edit.current = S.stock[edit.key]?.left_units ?? null;
      if (!stockActionAllowed(edit.mode, edit.current)) edit.mode = "adjust";
      edit.error = "Остаток уже изменился. Проверьте новое количество.";
      edit.busy = false;
      render();
    } else {
      edit.busy = false;
      controls.forEach(control => { control.disabled = false; });
      showError(problem(error));
    }
  }
}
async function openWriteoffReport() {
  if (!isAdmin() || S.writeoff.busy) return;
  const view = S.writeoff;
  view.day = val("writeoff-day") || vlDate.format();
  view.busy = true;
  view.error = null;
  render();
  try {
    const report = await rpc("pastry_writeoff_act", { p_day: view.day });
    if (view === S.writeoff && S.tab === "stock" && isAdmin()) view.report = report;
  } catch (error) {
    view.error = problem(error);
  } finally {
    view.busy = false;
    render();
  }
}
function renderWriteoffReport(report) {
  const when = time => time ? intakeTime.format(new Date(time)) : "—";
  const changes = { adjust: "Исправление", untrack: "Снято с учёта" };
  const transferRows = (report.writeoffs || []).map(row => `<tr><td>${esc(when(row.occurred_at))}</td><td>${esc(row.item_name)}</td>
    <td>${esc(row.portion > 1 ? row.quantity + " × " + cutText(row.portion) : row.quantity + " " + row.unit)}</td>
    <td>${esc(row.reason)}</td><td>${esc(row.employee || "—")}</td></tr>`).join("");
  const adjustmentRows = (report.adjustments || []).map(row => `<tr><td>${esc(when(row.occurred_at))}</td><td>${esc(row.item_name)}</td>
    <td>${esc(changes[row.action] || row.action)}<br>${esc(exactStockText(row.before_units, row.cut))} → ${esc(exactStockText(row.after_units, row.cut))}</td>
    <td>${esc(row.reason || "—")}</td><td>${esc(row.employee || "—")}</td></tr>`).join("");
  const headings = third => `<thead><tr><th>Время</th><th>Позиция</th><th>${third}</th><th>Причина</th><th>Сотрудник</th></tr></thead>`;
  return `<main class="pastry-act-preview">
    <div class="row pastry-act-toolbar"><button class="btn line" data-act="writeoff-close">К остаткам</button><button class="btn" data-act="writeoff-print">Печать / PDF</button></div>
    <article class="pastry-act-document">
      <header class="pastry-act-heading"><h1>Акт списания DAD</h1><time datetime="${esc(report.shift_day)}">${esc(report.shift_day.split("-").reverse().join("."))}</time></header>
      <p class="pastry-act-address">Владивосток, ул. Адмирала Фокина, 14</p>
      <table class="pastry-act-table">${headings("Количество")}<tbody>${transferRows}</tbody></table>
      ${adjustmentRows ? `<h2>Изменения остатков без списания</h2><table class="pastry-act-table">${headings("Изменение")}<tbody>${adjustmentRows}</tbody></table>` : ""}
      <div class="pastry-act-signatures"><div class="pastry-act-line"><span>Составил</span><span></span></div><div class="pastry-act-line"><span>Утвердил</span><span></span></div></div>
    </article></main>`;
}
const pastryStockRow = (row) => row.section === "desserts" || row.item.id === CASSEROLE;
const stockEntries = (row) => {
  const item = row.item;
  const counted = pastryStockRow(row) ? (isCut(item) ? "cut" : "pc") : null;
  return [
    { title: item.name.ru, key: item.id, counted: item.flavors?.length || isMochi(item) ? null : counted },
    ...(item.flavors || []).map(f => ({ title: "· " + f.name.ru, key: item.id + ":" + f.id, counted })),
    ...cakeSizes(row).map(a => ({ title: "· " + cakeSizeText(a) + " · предзаказ", key: item.id + ":diameter:" + a, counted: null })),
  ];
};
function renderStock() {
  const q = S.query.trim().toLowerCase();
  const rows = catalog().filter(r => !r.item.hidden
    && (!q || [r.item.name.ru, ...(r.item.flavors || []).map(f => f.name.ru)].some(name => name.toLowerCase().includes(q))));
  const line = (title, key, counted) => {
    const left = S.stock[key], on = !S.stop.has(key);
    return `<tr><td>${productText(title)}</td>
      <td><button class="switch ${on ? "on" : ""}" data-stop="${esc(key)}" role="switch" aria-checked="${on}" aria-label="В продаже · ${esc(title)}"></button></td>
      <td class="small ${on ? "" : "warn"}">${on ? "в наличии" : "стоп-лист"}</td>
      <td>${counted ? `<div class="row stock-controls"><b>${esc(exactStockText(left?.left_units, counted === "cut"))}</b>
        <button class="btn line sm" data-stock-change="${esc(key)}">Указать остаток</button>
        ${stockActionAllowed("write_off", left?.left_units) ? `<button class="btn danger sm" data-stock-change="${esc(key)}" data-action="write_off">Списать</button>` : ""}</div>` : ""}</td></tr>`;
  };
  let html = "";
  for (const s of sections()) for (const c of s.categories) {
    const list = rows.filter(r => r.section === s.id && r.category === c.id);
    if (!list.length) continue;
    html += `<tr class="cat"><td colspan="4">${esc(s.title)} · ${esc(c.title)}</td></tr>`;
    for (const r of list) {
      for (const { title, key, counted } of stockEntries(r)) html += line(key === r.item.id ? title : r.item.name.ru + " " + title, key, counted);
    }
  }
  return `<h1>Остатки и стоп-лист</h1><p class="sub">${isAdmin() ? "Остаток для продажи включает витрину и склад кондитера. Заказанные порции уже вычтены." : "Укажите, сколько осталось. При оформлении заказа остаток уменьшается автоматически."}</p>
    <div class="card row" style="justify-content:space-between;margin-bottom:16px"><div><b>Приём заказов из приложения</b>
      <div class="small ${S.paused ? "warn" : "muted"}">${S.paused ? "На паузе, включая предзаказы" : "Самовывоз доступен зарегистрированным гостям"}</div></div>
      <button class="switch ${S.paused ? "" : "on"}" data-act="pause" role="switch" aria-checked="${!S.paused}" aria-label="Приём заказов из приложения"></button></div>
    <input class="field" id="q" placeholder="Поиск по меню" value="${esc(S.query)}" style="max-width:360px;margin-bottom:12px">
    ${isAdmin() ? `<div class="row intake-actions" style="margin-bottom:12px"><label>Дата списаний <input type="date" id="writeoff-day" value="${esc(S.writeoff.day || vlDate.format())}"></label>
      <button class="btn line sm" data-act="writeoff-open" ${S.writeoff.busy ? "disabled" : ""}>Журнал и бланк списания</button></div>
      ${S.writeoff.error ? `<p class="error" role="alert">${esc(S.writeoff.error)}</p>` : ""}` : ""}
    <div class="table-scroll"><table class="stock-table"><thead><tr><th>Позиция</th><th></th><th></th><th>Остаток</th></tr></thead><tbody>${html}</tbody></table></div>${renderStockChange()}`;
}

// ── Pastry handoffs ─────────────────────────────────────────────────────────
function pastryIntakeEntries() {
  return catalog().filter(row => !row.item.hidden && pastryStockRow(row)).flatMap(row =>
    stockEntries(row).filter(entry => entry.counted).map(entry => ({
      ...entry,
      title: entry.key === row.item.id ? entry.title : `${row.item.name.ru} ${entry.title}`,
      portions: entry.counted === "cut" ? [1, ...CUTS.filter(size => size !== 1 && row.item.variants.some(
        variant => variant.unit === "cut" && variant.amount === size))] : [1],
    })));
}

const intakeTime = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Vladivostok", dateStyle: "short", timeStyle: "short" });
const intakePortionText = (cut, portion) => !cut ? "шт." : portion === 1 ? "целый торт" : `порция 1/${portion}`;
const intakePendingKey = () => "pastry-intake:" + S.session?.email;
function pendingIntake() {
  const pending = S.intake.pending || store.get(intakePendingKey(), null);
  return pending?.key?.includes(":diameter:") ? null : pending;
}

function renderIntakeRows(transfers, showEmployee) {
  return `<ul class="intake-history">${transfers.map(transfer => `<li class="word-label">
    <b>${productText(transfer.item_name)}</b> · ${transfer.quantity} шт.${transfer.portion === 1 ? "" : ` по 1/${transfer.portion}`}
    <div class="small word-label">${intakeTime.format(new Date(transfer.received_at))}${showEmployee ? ` · ${productText(transfer.employee)}` : ""}</div></li>`).join("")}</ul>`;
}

function renderPastryHistoryResults() {
  const history = S.pastryHistory;
  if (history.error) return `<p class="error" role="status">${esc(history.error)}</p>`;
  const rows = history.rows.length ? renderIntakeRows(history.rows, true) : "";
  if (history.loading || !history.loaded) return `${rows}<p role="status">Загрузка…</p>`;
  if (!rows) return `<p role="status">Передач по этим фильтрам нет.</p>`;
  return rows + (history.more ? `<button class="btn line" style="margin-top:12px" data-act="history-more">Показать ещё</button>` : "");
}

function renderPastryHistory() {
  const history = S.pastryHistory;
  return `<section><div class="row intake-actions"><h2 id="history-heading">История передач</h2><button class="btn line sm" data-act="history-refresh">Обновить</button></div>
    <div class="intake-history-filters" aria-labelledby="history-heading">
      <div class="chips"><button class="chip" data-history-days="1">Сегодня</button><button class="chip" data-history-days="7">7 дней</button><button class="chip" data-history-days="all">Все даты</button></div>
      <label class="f" for="history-query">Поиск</label><input class="field" id="history-query" type="search" maxlength="120" autocomplete="off" placeholder="Название позиции или имя кондитера" value="${esc(history.query)}">
      <div class="intake-fields"><div><label class="f" for="history-from">С даты</label><input class="field" id="history-from" type="date" value="${esc(history.from)}"></div>
        <div><label class="f" for="history-to">По дату</label><input class="field" id="history-to" type="date" value="${esc(history.to)}"></div></div>
    </div><div id="intake-history-results" aria-live="polite">${renderPastryHistoryResults()}</div></section>`;
}

function updatePastryHistoryResults() {
  const results = document.getElementById("intake-history-results");
  if (results) results.innerHTML = renderPastryHistoryResults();
}

async function loadPastryHistory(more = false) {
  if (!isAdmin() || S.tab !== "intake") return;
  const history = S.pastryHistory;
  if (more && (history.loading || !history.more)) return;
  clearTimeout(history.timer);
  const request = ++history.request;
  const cursor = more ? history.rows.at(-1) : null;
  if (!more) { history.rows = []; history.more = false; }
  history.loading = true;
  history.error = null;
  updatePastryHistoryResults();
  try {
    if (history.from && history.to && history.from > history.to) throw new Error("Дата начала должна быть не позже даты окончания.");
    const page = await rpc("pastry_transfer_history", {
      p_query: history.query, p_from: history.from || null, p_to: history.to || null,
      ...(cursor ? { p_before_time: cursor.received_at, p_before_id: cursor.request_id } : {}),
    });
    if (history !== S.pastryHistory || request !== history.request) return;
    history.rows = [...history.rows, ...page.transfers];
    history.more = page.has_more;
    history.loaded = true;
  } catch (error) {
    if (history !== S.pastryHistory || request !== history.request) return;
    history.error = problem(error);
  } finally {
    if (history === S.pastryHistory && request === history.request) {
      history.loading = false;
      if (S.tab === "intake") updatePastryHistoryResults();
    }
  }
}

const vlDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Vladivostok", year: "numeric", month: "2-digit", day: "2-digit" });

function renderPastryActControls() {
  const act = S.pastryAct, today = vlDate.format();
  return `<section aria-labelledby="pastry-act-heading">
    <h2 id="pastry-act-heading">Акт перемещения</h2>
    <div class="row pastry-act-controls"><div><label class="f" for="pastry-act-day">Дата акта</label>
      <input class="field" id="pastry-act-day" type="date" value="${esc(act.day || today)}" max="${today}" required ${act.busy ? "disabled" : ""}></div>
      <button class="btn line" type="button" data-act="pastry-act-open" ${act.busy ? "disabled" : ""}>${act.busy ? "Собираем акт…" : "Открыть акт"}</button></div>
    ${act.error ? `<p class="error" role="status">${esc(act.error)}</p>` : ""}
  </section>`;
}

function renderPastryActPreview(report) {
  const groups = new Map();
  for (const { item_name, portion, quantity } of report.transfers) {
    const key = JSON.stringify([item_name, portion]);
    const row = groups.get(key) || { name: item_name, portion, quantity: 0 };
    row.quantity += quantity;
    groups.set(key, row);
  }
  const rows = [...groups.values()].map((row, i) => `<tr><td>${i + 1}</td><td>${esc(row.name)}${row.portion === 1 ? "" : ` (1/${esc(row.portion)})`}</td>
    <td>шт.</td><td>${esc(row.quantity)}</td></tr>`).join("");
  const line = (label, value = "") => `<div class="pastry-act-line"><span>${label}</span><span>${value}</span></div>`;
  return `<main class="pastry-act-preview">
    <div class="row pastry-act-toolbar"><button class="btn line" data-act="pastry-act-close">К передачам</button>
      <button class="btn" data-act="pastry-act-print">Печать / сохранить PDF</button></div>
    <article class="pastry-act-document">
      <div class="pastry-act-heading"><h1>Акт о перемещении товара «DAD»</h1>
        <time datetime="${esc(report.shift_day)}">${esc(report.shift_day.split("-").reverse().join("."))}</time></div>
      <p class="pastry-act-address">Фокина, 14</p>
      ${line("Откуда", "Кондитерская")}${line("Куда", "Бар (витрина)")}
      <table class="pastry-act-table"><colgroup><col style="width:13%"><col style="width:50%"><col style="width:18%"><col style="width:19%"></colgroup>
        <thead><tr><th scope="col">№ п/п</th><th scope="col">Наименование товара</th><th scope="col">Ед. изм.</th><th scope="col">Кол-во</th></tr></thead>
        <tbody>${rows}</tbody></table>
      <div class="pastry-act-signatures">${line("Отпустил")}${line("Принял")}${line("Утвердил")}</div>
    </article>
  </main>`;
}

async function openPastryAct() {
  const act = S.pastryAct;
  if (!isAdmin() || S.tab !== "intake" || act.busy) return;
  const day = document.getElementById("pastry-act-day").value;
  if (!day || day > vlDate.format()) {
    act.error = "Выберите дату акта не позже сегодняшней.";
    return render();
  }
  Object.assign(act, { day, busy: true, error: null });
  render();
  try {
    const report = await rpc("pastry_transfer_act", { p_day: day });
    if (S.pastryAct === act && S.tab === "intake" && isAdmin()) {
      if (report?.shift_day !== day || !report.transfers?.length) act.error = "За эту дату передач нет.";
      else act.report = report;
    }
  } catch (error) {
    act.error = problem(error);
  } finally {
    act.busy = false;
    if (S.pastryAct === act && S.tab === "intake" && isAdmin()) {
      render();
      document.querySelector(act.report ? '[data-act="pastry-act-close"]' : '[data-act="pastry-act-open"]')?.focus();
    }
  }
}

function closePastryAct() {
  S.pastryAct.report = null;
  render();
  document.querySelector('[data-act="pastry-act-open"]')?.focus();
}

function selectPastryHistoryDays(days) {
  if (!isAdmin() || S.tab !== "intake") return;
  const today = Date.now();
  S.pastryHistory.from = days === "all" ? "" : vlDate.format(today - (Number(days) - 1) * 86400000);
  S.pastryHistory.to = days === "all" ? "" : vlDate.format(today);
  document.getElementById("history-from").value = S.pastryHistory.from;
  document.getElementById("history-to").value = S.pastryHistory.to;
  void loadPastryHistory();
}

// Both figures come from one server snapshot. Orders reduce the total before physical handoff.
const displayNeed = balance => Math.max(0, (balance?.store_units ?? 0) - (balance?.total_units ?? 0));
function pastryBalanceText(entry, balance) {
  if (!balance) return "";
  const amount = units => esc(exactStockText(units, entry.counted === "cut"));
  const available = Math.max(0, balance.total_units - (balance.store_units ?? 0));
  const need = displayNeed(balance);
  return `<div>На витрине свободно · <b>${amount(available)}</b></div>
    <div>На складе · <b>${balance.store_units == null ? "не посчитано" : amount(balance.store_units)}</b></div>
    ${need ? `<div class="warn"><b>Передать на витрину · ${amount(need)}</b> для заказов</div>` : ""}`;
}

function renderPastryBalances(entries, balances) {
  const counted = entries.filter(entry => balances?.[entry.key]);
  if (!counted.length) return "";
  const due = counted.filter(entry => displayNeed(balances[entry.key]));
  const rows = list => `<ul class="intake-history">${list.map(entry =>
    `<li class="word-label"><b>${productText(entry.title)}</b>${pastryBalanceText(entry, balances[entry.key])}</li>`).join("")}</ul>`;
  return `<section><div class="row intake-actions"><h2>Витрина и склад</h2>
    <button class="btn line sm" data-act="intake-refresh" ${S.intake.busy ? "disabled" : ""}>Обновить</button></div>
    ${rows(due)}${due.length < counted.length ? `<details><summary>${due.length ? "Остальные позиции" : "Все позиции"} · ${counted.length - due.length}</summary>
      ${rows(counted.filter(entry => !displayNeed(balances[entry.key])))}</details>` : ""}</section>`;
}

function renderPastryIntake() {
  const state = S.intake, pastry = isPastry(), data = state.data;
  const heading = `<h1>${pastry ? "Мои передачи" : "Передачи кондитеров"}</h1>`;
  if (!data) return heading + `<p role="status">${state.error ? esc(state.error) : "Загрузка…"}</p>` +
    (state.error ? `<button class="btn line" data-act="intake-refresh">Повторить</button>` : "");
  const pending = pastry ? pendingIntake() : null;
  const open = new Set(data.opening_keys);
  const entries = pastryIntakeEntries(), balances = data.balances;
  const options = entries.filter(entry => pastry ? open.has(entry.key) || pending?.key === entry.key : !open.has(entry.key));
  if (pastry && balances) options.sort((a, b) => Number(!!displayNeed(balances[b.key])) - Number(!!displayNeed(balances[a.key])));
  if (pending && !options.some(entry => entry.key === pending.key)) {
    options.unshift({ key: pending.key, title: pending.title || pending.key, counted: pending.cut ? "cut" : "pc", portions: [pending.portion] });
  }
  const current = options.find(entry => entry.key === (pending?.key || state.key)) || options[0];
  const balance = pastry && current && balances?.[current.key];
  const counting = balance && !pending && state.storage?.key === current.key;
  const handoff = pastry && !counting;
  const disabled = state.busy || !!pending ? "disabled" : "";
  const portion = current?.portions.includes(state.portion) ? state.portion : 1;
  const form = current ? `<div class="card">
    <label class="f" for="intake-item">Позиция</label>
    <select class="field" id="intake-item" ${counting ? "disabled" : disabled}>${options.map(entry => `<option value="${esc(entry.key)}" ${entry.key === current.key ? "selected" : ""}>${pastry && displayNeed(balances?.[entry.key]) ? "Передать · " : ""}${esc(entry.title)}</option>`).join("")}</select>
    ${balance ? `<div style="margin:12px 0">${pastryBalanceText(current, balance)}</div>
      ${counting ? `<p>Укажите весь готовый к продаже запас на складе без витрины. Если запаса нет, введите 0.</p>`
        : `<button class="btn storage-action" data-act="storage-start" data-key="${esc(current.key)}" ${disabled}>${balance.store_units == null ? "Хранение · посчитать склад" : "Хранение · Пересчитать склад"}</button>
          ${displayNeed(balance) ? '<p class="note">Чтобы уменьшить запас, сначала запишите передачу на витрину.</p>' : ""}`}` : ""}
    <div class="intake-fields">${(handoff ? [1] : current.portions).map(size => `<div>
      <label class="f" for="intake-count-${size}">${handoff ? "Количество, шт." : esc(intakePortionText(current.counted === "cut", size))}</label>
      <input class="field" id="intake-count-${size}" type="number" inputmode="numeric" min="${handoff ? 1 : 0}" max="100000" step="1"
        value="${esc(pending?.quantity ?? state.fields[size] ?? "")}" ${disabled}></div>`).join("")}
    ${handoff && current.counted === "cut" ? `<div><label class="f" for="intake-portion">Размер</label><select class="field" id="intake-portion" ${disabled}>${current.portions.map(size =>
      `<option value="${size}" ${(pending?.portion ?? portion) === size ? "selected" : ""}>${esc(intakePortionText(true, size))}</option>`).join("")}</select></div>` : ""}</div>
    <div class="row intake-actions"><button class="btn ${counting ? "storage-action" : pastry ? "display-action" : ""}" data-act="${counting ? "storage-save" : "intake-save"}" data-key="${esc(current.key)}" ${state.busy ? "disabled" : ""}>${state.busy ? "Сохраняем…" : counting ? "Хранение · сохранить остаток" : pastry ? pending ? "Повторить передачу на витрину" : "Записать передачу на витрину" : "Сохранить начальный остаток"}</button>
      ${counting ? `<button class="link" data-act="storage-cancel" ${disabled}>Отмена</button>` : ""}</div>
  </div>` : `<p class="note">${pastry ? "Передачи станут доступны после начального подсчёта управляющим." : "Начальные остатки всех позиций внесены."}</p>`;
  const todayRows = data.transfers.length ? renderIntakeRows(data.transfers, false) : "<p>Сегодня передач ещё нет.</p>";
  const history = pastry
    ? `<h2>Передачи за сегодня</h2>${todayRows}`
    : renderPastryHistory();
  return heading + `<div class="row intake-actions"><h2>${counting ? "Остаток на складе" : pastry ? "Новая передача" : "Начальные остатки"}</h2>
    ${pastry ? `<button class="btn line sm" data-act="intake-refresh" ${state.busy ? "disabled" : ""}>Обновить</button>` : ""}</div>` +
    (pastry ? "" : `<p class="sub">Внесите фактическое количество по каждой позиции. Если ничего нет, укажите 0.</p>`) + form +
    (state.error ? `<p class="error" role="status">${esc(state.error)}</p>` : "") +
    (pastry ? renderPastryBalances(entries.filter(e => open.has(e.key) && e.key !== current?.key && displayNeed(balances?.[e.key])), balances)
      : renderPastryBalances(entries.filter(e => open.has(e.key)), balances) + renderPastryActControls()) + history;
}

function pastryIntakeError(error) {
  const messages = {
    pastry_opening_required: "Управляющий ещё не внёс начальный остаток этой позиции.",
    pastry_already_opened: "Начальный остаток уже записан. Обновите данные.",
    pastry_stock_not_counted: "Учёт этой позиции отключён. Попросите включить его.",
    pastry_stock_limit: "Количество превышает допустимый остаток.",
    pastry_bad_item: "Позиция изменилась. Обновите список.",
    pastry_bad_quantity: "Проверьте количество и размер.",
    pastry_request_conflict: "Передача изменилась. Обновите список.",
  };
  const code = Object.keys(messages).find(key => error.message.includes(key));
  return messages[code] || problem(error);
}

function editStorage(key) {
  const state = S.intake, balance = state.data?.balances?.[key];
  if (S.tab !== "intake" || !isPastry() || state.busy || pendingIntake()) return;
  if (key) {
    if (state.storage || !state.data?.opening_keys.includes(key) || !balance) return;
    state.storage = { key, revision: balance.revision, handoffFields: state.fields };
    state.key = key;
    state.fields = {};
  } else {
    if (!state.storage) return;
    state.fields = state.storage.handoffFields;
    state.storage = null;
  }
  state.error = null;
  render();
  document.getElementById("intake-count-1")?.focus();
}

async function loadPastryIntake(notice = null) {
  if (S.tab !== "intake" || (!isPastry() && !isAdmin()) || S.intake.busy) return;
  const state = S.intake;
  state.busy = true;
  state.error = null;
  if (state.data) render();
  try {
    state.data = await rpc("pastry_intake_state", {});
    const draft = state.storage;
    if (draft && state.data.balances?.[draft.key]?.revision !== draft.revision) {
      state.storage = null;
      state.fields = {};
      notice ||= problem(new Error("pastry_storage_changed"));
    }
    state.error = notice;
  } catch (error) { state.error = [notice, pastryIntakeError(error)].filter(Boolean).join(" "); }
  state.busy = false;
  if (S.intake === state && S.tab === "intake") {
    render();
    if (state.data && isAdmin() && !S.pastryHistory.loaded && !S.pastryHistory.loading) void loadPastryHistory();
  }
}

let syncingBalances = false;
async function syncPastryBalances() {
  const state = S.intake;
  const idle = () => S.intake === state && S.tab === "intake" && !document.hidden
    && isPastry() && state.data && !state.storage && !state.busy && !state.error && !pendingIntake()
    && !Object.values(state.fields).some(Boolean) && !document.activeElement?.matches("input, select, button");
  if (syncingBalances || !idle()) return;
  syncingBalances = true;
  const before = state.data;
  try {
    const next = await rpc("pastry_intake_state", {});
    if (idle() && state.data === before && JSON.stringify(before) !== JSON.stringify(next)) {
      state.data = next;
      render();
    }
  } catch { /* Keep the last snapshot until reconnect. */ }
  finally { syncingBalances = false; }
}

async function savePastryIntake(key, counting = false) {
  const state = S.intake, pastry = isPastry();
  if (S.tab !== "intake" || state.busy || !state.data || (!pastry && !isAdmin())) return;
  const entry = pastryIntakeEntries().find(entry => entry.key === key);
  const pendingKey = intakePendingKey();
  let pending = pastry ? pendingIntake() : null;
  if (!entry && !pending) return;
  const balance = state.data.balances?.[key], draft = state.storage;
  if (counting !== !!draft || (counting && (!pastry || pending || draft.key !== key || !balance
      || balance.revision !== draft.revision || !state.data.opening_keys.includes(key)))) return;
  const handoff = pastry && !counting;
  const sizes = handoff ? [1] : entry.portions;
  const values = sizes.map(size => state.fields[size] || "");
  const cut = entry?.counted === "cut";
  const portion = handoff && entry?.portions.includes(state.portion) ? state.portion : 1;
  const units = sizes.reduce((total, size, i) => total + Number(values[i]) * (cut ? 24 / (handoff ? portion : size) : 1), 0);
  const invalidInput = sizes.some(size => document.getElementById(`intake-count-${size}`)?.validity.badInput);
  if (!pending && (invalidInput || values.every(value => value === "") || values.some(value => !/^\d*$/.test(value)) || units > 100000 || (handoff && Number(values[0]) < 1))) {
    state.error = handoff ? "Укажите количество целым числом." : "Укажите целое количество. Если остатка нет, введите 0.";
    return render();
  }
  // A lost response may mean the last transfer already debited storage. Retry it with the same ID.
  if (handoff && !pending && balance?.store_units != null && units > balance.store_units) {
    state.error = problem(new Error("pastry_storage_short"));
    return render();
  }
  state.busy = true;
  state.error = null;
  let refreshAfterError = false;
  try {
    if (counting) {
      if (draft.request?.units !== units) draft.request = { units, id: crypto.randomUUID() };
      render();
      await rpc("set_pastry_storage", { p_request_id: draft.request.id, p_key: key, p_cut: cut, p_units: units, p_revision: draft.revision });
      state.storage = null;
      if (S.intake === state) toast("Остаток на складе сохранён");
    } else if (pastry) {
      pending ||= { id: crypto.randomUUID(), key, title: entry.title, cut, quantity: Number(values[0]), portion };
      state.pending = pending;
      store.set(pendingKey, pending);
      render();
      await rpc("receive_pastry", { p_request_id: pending.id, p_key: pending.key, p_cut: pending.cut, p_quantity: pending.quantity, p_portion: pending.portion });
      state.pending = null;
      store.set(pendingKey, null);
      if (S.intake === state) toast("Передача записана");
    } else {
      render();
      await rpc("set_pastry_opening", { p_key: key, p_cut: cut, p_units: units });
      if (S.intake === state) toast("Начальный остаток сохранён");
    }
    state.fields = {};
    if (handoff) state.key = "";
  } catch (error) {
    const rejected = error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429;
    refreshAfterError = /pastry_storage_(changed|reserved|short|in_use)/.test(error.message);
    if (counting && refreshAfterError) { state.storage = null; state.fields = {}; }
    if (handoff && (rejected || refreshAfterError)) { state.pending = null; store.set(pendingKey, null); }
    state.error = handoff && pending && !rejected && !refreshAfterError
      ? "Ответ сервера не получен. Подтвердите эту же передачу повторно." : pastryIntakeError(error);
  } finally {
    state.busy = false;
  }
  if (S.intake !== state || S.tab !== "intake") return;
  if (state.error) return refreshAfterError ? loadPastryIntake(state.error) : render();
  if (!pastry) {
    try { S.stock = Object.fromEntries((await api("/rest/v1/stock?select=item_id,cut,left_units")).map(row => [row.item_id, row])); }
    catch { /* The committed opening is reloaded separately. */ }
  }
  await loadPastryIntake();
}

// ── Personal discounts (owner only) ─────────────────────────────────────────
function discountScopes() {
  const scopes = [{ id: "all", title: "Всё меню" }];
  for (const section of sections()) {
    scopes.push({ id: "section:" + section.id, title: "Весь раздел «" + section.title + "»" });
    for (const category of section.categories) if (category.id !== "new") {
      scopes.push({ id: "cat:" + category.id, title: section.title + " → " + category.title });
    }
  }
  return scopes;
}

function renderGuestDiscount() {
  if (S.role !== "admin") return "";
  const d = S.discount ||= { phone: "" };
  const locked = d.busy ? " disabled" : "";
  const scopes = discountScopes();
  const summary = ({ percent, target }) => `<div class="discount-summary">
    <strong>−${esc(percent)}%</strong><b>${esc(scopes.find(scope => scope.id === target)?.title || "Раздел или категория больше недоступны")}</b></div>`;
  const phone = ("+" + d.number).replace(/^\+7(\d{3})(\d{3})(\d{2})(\d{2})$/, "+7 $1 $2-$3-$4");
  const prompt = !d.current ? "Найдите гостя по номеру, с которым он зарегистрировался в DAD."
    : d.pending ? "Проверьте номер гостя и условия скидки." : "У гостя может быть одна персональная скидка.";
  const action = d.current?.percent ? "Изменить скидку" : "Назначить скидку";
  return `<div class="guest-discount">
    <h1>Скидки гостям</h1>
    <p class="sub">${prompt}</p>
    <div class="card">
      ${!d.current ? `<form id="discount-lookup" autocomplete="off">
        <label class="f" for="discount-phone">Телефон гостя</label>
        <div class="row"><input class="field" id="discount-phone" type="tel" placeholder="+7 900 000-00-00" maxlength="32" value="${esc(d.phone)}" required${locked}>
          <button class="btn"${locked}>${d.busy ? "Ищем…" : "Найти гостя"}</button></div></form>`
      : `<div class="row discount-guest"><strong>${esc(phone)}</strong>
          ${!d.pending ? '<button class="link" data-act="discount-reset">Другой номер</button>' : ""}</div>
        ${d.pending ? `<h2>${d.pending.percent ? action : "Отменить скидку"}?</h2>
          ${summary(d.pending.percent ? d.pending : d.current)}
          <div class="row discount-actions"><button class="btn${d.pending.percent ? "" : " danger"}" data-act="discount-confirm"${locked}>
            ${d.busy ? "Сохраняем…" : d.pending.percent ? "Подтвердить" : "Да, отменить скидку"}</button>
            <button class="link" data-act="discount-back"${locked}>Назад</button></div>`
        : `<div role="status">${d.current.percent ? `<p class="note">Действующая скидка</p>${summary(d.current)}` : "<p>Персональной скидки пока нет.</p>"}</div>
          <form id="discount-edit">
            <div class="discount-fields">
              <div><label class="f" for="discount-percent">Скидка, %</label>
                <input class="field" id="discount-percent" type="number" inputmode="numeric" min="1" max="90" step="1" placeholder="1–90" value="${esc(d.percent)}" required></div>
              <div><label class="f" for="discount-target">На что действует</label>
                <select class="field" id="discount-target" required><option value="">Выберите из меню</option>
                  ${scopes.map(s => `<option value="${esc(s.id)}"${d.target === s.id ? " selected" : ""}>${esc(s.title)}</option>`).join("")}</select></div>
            </div>
            <div class="row discount-actions"><button class="btn">${action}</button>
            ${d.current.percent ? '<button type="button" class="link warn" data-act="discount-revoke">Отменить скидку</button>' : ""}</div>
          </form>`}`}
      ${d.error ? `<p class="error" role="alert">${esc(d.error)}</p>` : ""}
    </div>
    <p class="note">Персональная скидка действует до отмены, в том числе на предзаказы. Скидки не суммируются. Если есть акция, к базовой цене позиции применяется самая выгодная скидка. Добавки и замена молока — по обычной цене.</p>
  </div>`;
}

async function guestDiscountAction(action) {
  const d = S.discount;
  if (S.role !== "admin" || S.tab !== "discounts" || !d || d.busy || expireShift()) return;
  d.error = "";
  if (action === "discount-reset") { S.discount = null; render(); return document.getElementById("discount-phone")?.focus(); }
  if (action === "discount-back") { d.pending = null; return render(); }
  if (action === "discount-revoke" && d.current?.percent) {
    d.pending = { percent: 0, target: "all" };
    return render();
  }
  if (action === "discount-edit" && d.current && !d.pending) {
    d.percent = val("discount-percent");
    d.target = val("discount-target");
    const percent = Number(d.percent);
    if (!Number.isInteger(percent) || percent < 1 || percent > 90) d.error = "Укажите целое число от 1 до 90.";
    else if (!discountScopes().some(s => s.id === d.target)) d.error = "Выберите всё меню, раздел или категорию.";
    else d.pending = { percent, target: d.target };
    return render();
  }
  const saving = action === "discount-confirm";
  if (saving) {
    if (!d.current || !d.pending) return;
  } else {
    if (action !== "discount-lookup" || d.current) return;
    d.phone = val("discount-phone").trim();
    let digits = d.phone.replace(/\D/g, "");
    if (!d.phone.startsWith("+")) {
      if (/^9\d{9}$/.test(digits)) digits = "7" + digits;
      else if (/^8\d{10}$/.test(digits)) digits = "7" + digits.slice(1);
    }
    if (!/^\+?[\d\s()-]+$/.test(d.phone) || !/^[1-9]\d{9,14}$/.test(digits) || (digits.startsWith("7") && digits.length !== 11)) {
      d.error = "Проверьте номер телефона. Например, +7 900 000-00-00.";
      return render();
    }
    d.number = digits;
  }
  d.busy = true;
  render();
  try {
    const phone = /^(8\d{10}|9\d{9})$/.test(d.number) ? "+" + d.number : d.number;
    const current = saving
      ? await timedRpc("set_guest_discount", { p_phone: phone, p_percent: d.pending.percent, p_target: d.pending.target })
      : await timedRpc("owner_guest_discount", { p_phone: phone });
    if (S.discount !== d || S.role !== "admin") return;
    if (current?.error) throw new Error(current.error);
    d.current = current;
    d.percent = current.percent ?? "";
    d.target = current.target ?? "";
    d.pending = null;
    if (saving) toast(current.percent ? "Скидка сохранена" : "Скидка отменена");
  } catch (error) {
    if (/guest_not_found/.test(error.message)) {
      d.pending = d.current = null;
      d.error = "Гость с этим номером не зарегистрирован в DAD.";
    } else if (/bad_phone/.test(error.message)) d.error = "Проверьте номер телефона.";
    else if (/bad_target|invalid_target/.test(error.message)) d.error = "Раздел или категория недоступны. Обновите меню и выберите заново.";
    else d.error = error.name === "AbortError" ? "Сервер не ответил. Проверьте скидку по номеру ещё раз." : problem(error);
  } finally {
    d.busy = false;
    if (S.discount === d && S.role === "admin") render();
  }
}

// ── Promotions and messages ─────────────────────────────────────────────────
function promoHours(p) {
  const s = (x) => x.slice(0, 5).replace(/^0/, "");
  if (!p.end_time) return p.start_time.startsWith("00:00") ? "до закрытия" : `с ${s(p.start_time)} до закрытия`;
  return p.start_time.startsWith("00:00") ? "до " + s(p.end_time) : `${s(p.start_time)}–${s(p.end_time)}`;
}
function promoDays(p) {
  const d = [...p.days].sort();
  return d.length === 7 ? "каждый день" : d.join() === "1,2,3,4,5" ? "по будням" : d.join() === "6,7" ? "по выходным" : d.map(x => DAYS[x - 1]).join(", ");
}
function targetsText(targets) {
  const names = targets.map(t => {
    const id = t.replace(/^-?(section|cat|item):/, "");
    if (t.startsWith("section:")) return sections().find(s => s.id === id)?.title || "Скрытый раздел";
    if (t.startsWith("cat:")) return sections().flatMap(s => s.categories).find(c => c.id === id)?.title;
    const n = catalog().find(r => r.item.id === id)?.item.name.ru;
    return t.startsWith("-") ? n && "кроме " + n : n;
  }).filter(Boolean);
  return names.join(", ") || "ничего не выбрано";
}
/** Promos can cover a section. Add-ons stay within their designated section. */
function targetPicker(targets, onlySection) {
  const rows = catalog();
  return sections().filter(s => !onlySection || s.id === onlySection).map(s => {
    const entire = !onlySection && targets.includes("section:" + s.id);
    return `<div style="margin-top:10px">${onlySection ? `<div class="small muted" style="font-weight:800">${esc(s.title)}</div>`
      : `<button class="chip promo-section ${entire ? "on" : ""}" data-target="section:${esc(s.id)}" aria-pressed="${entire}">${esc(s.title)} — весь раздел</button>`}
    ${s.categories.filter(c => c.id !== "new").map(c => {
      const whole = entire || targets.includes("cat:" + c.id), items = rows.filter(r => r.section === s.id && r.category === c.id && !r.item.hidden);
      const open = whole || items.some(r => targets.includes("item:" + r.item.id)) || S.expanded?.has(c.id);
      return `<div style="margin:6px 0">${entire ? `<b class="small">${esc(c.title)}</b>` : `<button class="chip ${whole ? "on" : ""}" data-target="cat:${esc(c.id)}">${esc(c.title)} — всё</button>`}
        ${open ? `<div class="chips" style="margin:6px 0 0 14px">${items.map(r => whole
          ? `<button class="chip ${targets.includes("-item:" + r.item.id) ? "off" : "on"}" data-target="-item:${esc(r.item.id)}">${esc(r.item.name.ru)}</button>`
          : `<button class="chip ${targets.includes("item:" + r.item.id) ? "on" : ""}" data-target="item:${esc(r.item.id)}">${esc(r.item.name.ru)}</button>`).join("")}</div>`
          : `<button class="link small" data-expand="${esc(c.id)}">отдельные…</button>`}</div>`;
    }).join("")}</div>`;
  }).join("");
}
function toggleTarget(list, t) {
  if (t.startsWith("section:")) {
    const id = t.slice(8), section = S.structure.sections.find(s => s.id === id);
    const nested = new Set(section.categories.map(c => "cat:" + c.id));
    for (const row of catalog()) if (row.section === id) {
      nested.add("item:" + row.item.id);
      nested.add("-item:" + row.item.id);
    }
    list = list.filter(x => !nested.has(x));
  }
  if (t.startsWith("cat:")) {
    const id = t.slice(4), items = catalog().filter(r => r.category === id).map(r => r.item.id);
    list = list.filter(x => !items.some(i => x === "item:" + i || x === "-item:" + i));
  }
  return list.includes(t) ? list.filter(x => x !== t) : [...list, t];
}
function renderPromos() {
  const p = S.promo, a = S.audience;
  return `<h1>Акции и рассылка</h1><p class="sub">Скидки по времени. Сервер сам применяет скидку к заказу; гости видят старую и новую цену.</p>
    <div class="split"><div>
      <button class="btn" data-act="new-promo">+ Новая акция</button>
      <table style="margin-top:12px"><thead><tr><th>Акция</th><th>Когда</th><th>На что</th><th></th></tr></thead><tbody>
      ${S.promos.map(x => `<tr class="click" data-promo="${esc(x.id)}"><td><b>${esc(x.title)}</b> <span class="tag w">−${x.percent}%</span></td>
        <td class="small">${promoDays(x)} · ${promoHours(x)}${x.until_date ? " · до " + x.until_date : ""}</td><td class="small">${esc(targetsText(x.targets))}</td>
        <td class="small ${x.active ? "ok" : "muted"}">${x.active ? "включена" : "выключена"}${x.announce ? " · с рассылкой" : ""}</td></tr>`).join("")
        || `<tr><td colspan="4" class="muted">Пока нет акций. Например: «−30% на десерты с 20:00».</td></tr>`}</tbody></table>
      ${renderPromoPosts()}
      <h2>Рассылка</h2>
      <div class="card"><div><b>Telegram: ${a ? a.yes : "…"}</b> · отказались: ${a ? a.no : "…"} · ещё не спрашивали: ${a ? a.unasked : "…"}</div>
        <div><b>Пуш в приложении: ${a ? a.phones ?? 0 : "…"}</b> <span class="small muted">— телефоны, где включено «Присылать акции»</span></div>
        <p class="note">По закону о рекламе акции можно присылать только тем, кто согласился. Новых гостей бот спрашивает сам после подтверждения номера; тех, кто зарегистрировался раньше, можно спросить один раз.</p>
        ${a?.unasked ? `<button class="btn line sm" data-act="ask-consent">Спросить ${a.unasked} гостей о подписке</button>` : ""}
        <label class="f">Текст сообщения</label><textarea class="field" id="b-text" rows="3" placeholder="Например: «Сегодня с 20:00 −30% на все десерты 🍰»">${esc(S.broadcastText || "")}</textarea>
        <div class="row" style="margin-top:10px;flex-wrap:wrap"><button class="btn" data-act="broadcast">Отправить сейчас</button>
          <span class="muted">или</span><input class="field" type="datetime-local" id="b-at" style="width:220px">
          <button class="btn line" data-act="broadcast-later">Запланировать</button></div>
        <p class="note">Придёт в Telegram и пушем на телефоны с приложением. Время — владивостокское. Не больше 3 рассылок в сутки; гость может отписаться.</p>
        ${(S.planned || []).length ? `<h2 style="font-size:14px;margin-top:16px">Запланировано</h2>${S.planned.map(b => `<div class="row" style="justify-content:space-between;border-top:1px solid var(--hair);padding:8px 0">
          <span><b>${esc(new Date(b.send_at).toLocaleString("ru-RU", { timeZone: "Asia/Vladivostok", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }))}</b> — ${esc(b.text)}</span>
          <button class="link warn small" data-unplan="${esc(b.id)}">отменить</button></div>`).join("")}` : ""}
        ${(S.recent || []).length ? `<div class="row" style="justify-content:space-between;margin-top:16px"><h2 style="font-size:14px;margin:0">Последние рассылки</h2>
          <button class="link warn small" data-act="clear-history">Очистить историю</button></div>${S.recent.map(b => `<div style="border-top:1px solid var(--hair);padding:8px 0">
          <div><b>${esc(new Date(b.sent_at || b.created_at).toLocaleString("ru-RU", { timeZone: "Asia/Vladivostok", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }))}</b> — ${esc(b.text)}</div>
          <div class="small ${b.push_error ? "warn" : "muted"}">Telegram: ${b.sent ?? 0} · пуш: ${b.pushed ?? "—"}${b.push_error ? " · " + esc(b.push_error) : ""}</div></div>`).join("")}` : ""}</div>
    </div>${p ? `<div class="drawer-bg" data-act="close-promo"></div>${renderPromoEditor()}` : ""}${S.promoPost ? `<div class="drawer-bg" data-act="close-promo-post"></div>${renderPromoPostEditor()}` : ""}</div>`;
}

function renderPromoPosts() {
  return `<h2>Акции в ленте меню</h2>
    <button class="btn line" data-act="new-promo-post">+ Публикация</button>
    ${S.promoPostsError ? `<p class="error">${esc(S.promoPostsError)}</p>` : ""}
    ${S.promoPosts.length ? `<table style="margin-top:12px"><thead><tr><th>Публикация</th><th>Статус</th></tr></thead><tbody>
      ${S.promoPosts.map(post => `<tr><td><button class="link word-label" data-promo-post="${esc(post.id)}">${productText(post.title)}</button></td>
        <td class="small ${post.published_at ? "ok" : "muted"}">${post.published_at ? "В ленте" : "Черновик"}</td></tr>`).join("")}</tbody></table>` : ""}`;
}

function promoPostPhoto(path) {
  return path ? ownerPhotoUrl(path.split("/").map(enc).join("/")) : "";
}

const POST_LOCALES = [["en", "English"], ["zh", "简体中文"]];
const POST_TEXT_FIELDS = [["title", "Название", 80], ["summary", "Краткое описание", 160], ["description", "Полное описание", 6000]];

function renderPostTranslations(translations, locked) {
  return `<details style="margin-top:14px"><summary class="link" style="cursor:pointer">Переводы акции</summary>
    <p class="note">Заполните перевод для английского и китайского меню. Если поле пустое, гость увидит русский текст.</p>
    ${POST_LOCALES.map(([language, name]) => `<div lang="${language}"><h2 style="margin:12px 0 0">${name}</h2>
      ${POST_TEXT_FIELDS.map(([field, label, limit]) => {
        const id = `pp-${language}-${field}`;
        const value = esc(translations[language][field]);
        const attrs = `class="field" id="${id}" maxlength="${limit}" data-post-language="${language}" data-post-field="${field}"${locked}`;
        const input = field === "title" ? `<input ${attrs} value="${value}">`
          : `<textarea ${attrs} rows="${field === "summary" ? 2 : 4}">${value}</textarea>`;
        return `<label class="f" for="${id}" lang="ru">${label} · ${name}</label>${input}`;
      }).join("")}</div>`).join("")}</details>`;
}

function renderPromoPostEditor() {
  const post = S.promoPost, typed = post.typed;
  const src = post.preview || promoPostPhoto(post.image_path);
  const locked = post.busy ? " disabled" : "";
  return `<div class="panel" aria-label="Публикация в ленте меню">
    <div class="row" style="justify-content:space-between"><h2 style="margin:0">${post.updated_at ? "Публикация" : "Новая публикация"}</h2>
      <button class="link" data-act="close-promo-post"${locked}>Закрыть</button></div>
    <label class="f" for="pp-title">Название</label><input class="field" id="pp-title" maxlength="80" value="${esc(typed.title)}"${locked}>
    <label class="f" for="pp-summary">Краткое описание в ленте</label><textarea class="field" id="pp-summary" maxlength="160" rows="2"${locked}>${esc(typed.summary)}</textarea>
    <label class="f" for="pp-description">Полное описание акции</label><textarea class="field" id="pp-description" maxlength="6000" rows="6"${locked}>${esc(typed.description)}</textarea>
    ${renderPostTranslations(post.localized, locked)}
    <label class="f" for="pp-photo">Фото акции</label>
    ${src ? `<div><img id="pp-preview" src="${esc(src)}" alt="Фото акции" style="display:block;width:100%;max-height:230px;object-fit:contain;border-radius:16px;margin-bottom:8px"></div>
      <p id="pp-preview-error" class="note" hidden>Фото не открылось. Можно выбрать его заново.</p>` : ""}
    <input class="field" id="pp-photo" type="file" accept="image/*"${locked}>
    ${post.file ? `<p class="note">${esc(post.file.name)}</p>` : ""}
    ${src ? `<button class="link" data-act="clear-promo-post-photo"${locked}>Убрать фото</button>` : ""}
    ${post.error ? `<p class="error" role="alert">${esc(post.error)}</p>` : ""}
    <div class="row" style="margin-top:16px">
      ${post.published_at ? `<button class="btn" data-act="save-promo-post"${locked}>Сохранить</button><button class="btn line" data-act="unpublish-promo-post"${locked}>Снять с публикации</button>`
        : `<button class="btn" data-act="publish-promo-post"${locked}>Опубликовать</button><button class="btn line" data-act="save-promo-post"${locked}>Сохранить черновик</button>`}
    </div></div>`;
}

function closePromoPost() {
  if (S.promoPost?.preview) URL.revokeObjectURL(S.promoPost.preview);
  S.promoPost = null;
}

function openPromoPost(row = {}) {
  closePromoPost();
  S.promo = null;
  const localized = Object.fromEntries(POST_LOCALES.map(([language]) => [language,
    Object.fromEntries(POST_TEXT_FIELDS.map(([key]) => [key, row.translations?.[language]?.[key] || ""]))]));
  S.promoPost = { ...row, id: row.id || crypto.randomUUID(), file: null, preview: "", uploadedPath: null, busy: false, error: "",
    typed: { title: row.title || "", summary: row.summary || "", description: row.description || "" }, localized };
  render();
}

function loadPromoPostPhoto(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const finish = (ok) => {
      clearTimeout(timer);
      image.onload = image.onerror = null;
      if (ok) resolve(image);
      else reject(new Error("Фото пока недоступно. Попробуйте сохранить ещё раз."));
    };
    const timer = setTimeout(() => finish(false), 15000);
    image.onload = () => finish(image.naturalWidth > 0);
    image.onerror = () => finish(false);
    image.src = src;
  });
}

async function promoPostImage(file, preview) {
  let image;
  try { image = await createImageBitmap(file); }
  catch {
    try { image = await loadPromoPostPhoto(preview); }
    catch { throw new Error("Выберите фото в JPG, PNG или WebP."); }
  }
  const path = `promo-posts/${crypto.randomUUID()}.jpg`;
  try { await uploadJpeg(path, image, Math.min(1, 1400 / Math.max(image.width, image.height)), 0.82); }
  finally { image.close?.(); }
  return path;
}

async function savePromoPost(action) {
  const post = S.promoPost;
  if (!isAdmin() || !post || post.busy) return;
  const fields = Object.fromEntries(Object.entries(post.typed).map(([k, v]) => [k, v.trim()]));
  if (action !== "unpublish" && (!fields.title || !fields.summary || !fields.description)) {
    post.error = "Заполните название, краткое и полное описание.";
    return render();
  }
  post.busy = true; post.error = ""; render();
  try {
    let body = { published_at: null };
    if (action !== "unpublish") {
      if (post.file) {
        post.uploadedPath ||= await promoPostImage(post.file, post.preview);
        await loadPromoPostPhoto(`${promoPostPhoto(post.uploadedPath)}?verify=${Date.now()}`);
      }
      const translations = Object.fromEntries(POST_LOCALES.map(([language]) => [language,
        Object.fromEntries(Object.entries(post.localized[language]).map(([key, value]) => [key, value.trim()]).filter(([, value]) => value))])
        .filter(([, text]) => Object.keys(text).length));
      body = { ...fields, translations, image_path: post.uploadedPath || post.image_path || null, published_at: post.published_at || (action === "publish" ? "now" : null) };
    }
    const table = "/rest/v1/promo_posts";
    const rows = post.updated_at
      ? await authed(`${table}?id=eq.${enc(post.id)}&updated_at=eq.${enc(post.updated_at)}`,
          { method: "PATCH", body, prefer: "return=representation" })
      : await authed(table, { method: "POST", body: [{ id: post.id, ...body }], prefer: "resolution=merge-duplicates,return=representation" });
    if (!rows?.[0]) throw new Error("Публикацию уже изменили. Откройте её заново.");
    S.promoPosts = [rows[0], ...S.promoPosts.filter(item => item.id !== post.id)];
    closePromoPost();
    toast(action === "publish" ? "Акция появилась в ленте" : action === "unpublish" ? "Акция снята с публикации" : "Публикация сохранена");
  } catch (e) { post.error = problem(e); }
  finally { post.busy = false; render(); }
}
function renderPromoEditor() {
  const p = S.promo, t = p.typed || {};
  const v = (id, f) => esc(t[id] ?? f ?? "");
  return `<div class="panel"><div class="row" style="justify-content:space-between"><h2 style="margin:0">${p.id ? "Акция" : "Новая акция"}</h2><button class="link" data-act="close-promo">Закрыть</button></div>
    <label class="f">Название *</label><input class="field" id="p-title" value="${v("p-title", p.title)}" placeholder="Вечерние десерты">
    <label class="f">English · переводится сам</label><input class="field" id="p-title-en" value="${v("p-title-en", p.title_en)}">
    <div class="grid3"><div><label class="f">Скидка, % *</label><input class="field" id="p-percent" type="number" min="1" max="90" value="${v("p-percent", p.percent)}"></div>
      <div><label class="f">С</label><input class="field" id="p-from" type="time" value="${v("p-from", p.start_time?.slice(0, 5))}"></div>
      <div><label class="f">До (пусто — до закрытия)</label><input class="field" id="p-to" type="time" value="${v("p-to", p.end_time?.slice(0, 5))}"></div></div>
    <label class="f">Дни</label><div class="chips">${DAYS.map((d, i) => `<button class="chip ${p.days.includes(i + 1) ? "on" : ""}" data-day="${i + 1}">${d}</button>`).join("")}</div>
    <label class="f">Последний день (необязательно)</label><input class="field" id="p-until" type="date" value="${v("p-until", p.until_date)}" style="max-width:200px">
    <p class="note">Скидка действует на заказы, сделанные в это время, и на предзаказ к этому же времени сегодня.</p>
    <h2>На что</h2><p class="note">Выберите раздел целиком, категории или отдельные позиции. Чтобы исключить позицию из выбранного раздела или категории, нажмите на неё.</p>${targetPicker(p.targets)}
    <h2>Сообщение гостям</h2><p class="note">Необязательно. Придёт подписчикам в Telegram и пушем в приложении ровно в момент начала акции, раз в день.</p>
    <textarea class="field" id="p-announce" placeholder="С 20:00 −30% на десерты 🍰">${v("p-announce", p.announce)}</textarea>
    <div style="margin-top:10px"><button class="chip ${p.active ? "on" : ""}" data-act="promo-active">Акция включена</button></div>
    ${p.error ? `<div class="error">${esc(p.error)}</div>` : ""}
    <div class="row" style="margin-top:16px"><button class="btn" data-act="save-promo">Сохранить</button>${p.id ? `<button class="btn danger" data-act="delete-promo">Удалить</button>` : ""}</div></div>`;
}
const keepForm = (obj, prefix) => { if (obj) obj.typed = Object.fromEntries([...document.querySelectorAll(`.panel [id^=${prefix}]`)].map(f => [f.id, f.value])); };
async function savePromo() {
  keepForm(S.promo, "p-");
  const p = S.promo, t = p.typed, pct = parseInt(t["p-percent"]);
  const row = { title: t["p-title"].trim(), title_en: t["p-title-en"].trim() || null, percent: pct, targets: p.targets, days: [...p.days].sort(),
    start_time: t["p-from"] || "00:00", end_time: t["p-to"] || null, until_date: t["p-until"] || null, announce: t["p-announce"].trim() || null, active: p.active };
  if (p.id) row.id = p.id;
  if (!row.title || !(pct >= 1 && pct <= 90) || !row.days.length || !row.targets.some(x => !x.startsWith("-"))) {
    p.error = "Заполните название, скидку 1–90%, дни и выберите, на что акция."; return render();
  }
  try { await upsert("promos", [row]); await loadAll(); S.promo = null; toast("Акция сохранена"); } catch (e) { p.error = problem(e); }
  render();
}

/** Who gets offers, and the messages planned for later. */
async function loadAudience() {
  const generation = sessionManager.generation;
  try {
    const [a, planned, recent] = await Promise.all([rpc("promo_audience", {}),
      authed("/rest/v1/broadcasts?sent=is.null&send_at=not.is.null&select=id,text,send_at&order=send_at.asc"),
      authed("/rest/v1/broadcasts?kind=eq.offer&sent=not.is.null&select=*&order=created_at.desc&limit=5").catch(() => [])]);
    if (generation !== sessionManager.generation) return;
    S.audience = a; S.planned = planned; S.recent = recent;
  } catch {}
  if (generation === sessionManager.generation) render();
}
/** "2026-11-15T20:00" typed as Vladivostok time → the moment. */
const vlTime = (local) => new Date(local + ":00+10:00").toISOString();

// ── Add-ons ─────────────────────────────────────────────────────────────────
const ADDON_GROUPS = [["Сироп", "Сиропы"], ["Кордиал", "Кордиалы"], ["Кухня", "К блюдам"], ["Другие добавки", "Другие добавки"]];
const addonGroup = (kind) => {
  const word = kind.trim().toLowerCase().split(/\s+/, 1)[0];
  if (["сироп", "сиропы", "syrup", "syrups"].includes(word)) return "Сироп";
  if (["кордиал", "кордиалы", "cordial", "cordials"].includes(word)) return "Кордиал";
  if (word === "кухня") return "Кухня";
  return "Другие добавки";
};
const addonNameKey = (addon) => addon.name.trim().toLowerCase().replaceAll("ё", "е");
const featuredFreeAddon = (addon) => addon.price === 0 && ["корица", "сахар"].includes(addonNameKey(addon));
const addonSort = (x, y) => {
  const priority = addon => addonGroup(addon.kind) === "Сироп"
    ? ({ "карамель": 0, "соленая карамель": 1 })[addonNameKey(addon)] ?? 2 : 2;
  return priority(x) - priority(y) || x.name.localeCompare(y.name, "ru");
};
function renderAddons() {
  const a = S.addon;
  const groups = ADDON_GROUPS.map(([kind, title]) => ({ title, items: S.addons.filter(x => addonGroup(x.kind) === kind)
    .filter(x => !featuredFreeAddon(x)).sort(addonSort) }));
  groups.unshift({ title: "Бесплатные добавки", items: S.addons.filter(featuredFreeAddon).sort(addonSort) });
  return `<h1>Добавки</h1>
    <div class="split"><div><button class="btn" data-act="new-addon">+ Новая добавка</button>
      <table style="margin-top:12px"><thead><tr><th>Добавка</th><th>Цена</th><th>Где</th></tr></thead><tbody>
      ${groups.filter(group => group.items.length).map(group => `<tr class="cat"><td colspan="3">${group.title}</td></tr>` + group.items.map(x => `<tr class="click" data-addon="${esc(x.id)}">
        <td><b>${esc(x.name)}</b>${x.hidden ? '<span class="tag w">нет в наличии</span>' : ""}<div class="small muted">${esc(x.name_en || "")}</div></td>
        <td>${x.price ? "+" + price(x.price) : "бесплатно"}</td><td class="small">${esc(targetsText(x.targets))}</td></tr>`).join("")).join("")
        || `<tr><td colspan="3" class="muted">Пока пусто.</td></tr>`}</tbody></table></div>
    ${a ? `<div class="drawer-bg" data-act="close-addon"></div>${renderAddonEditor()}` : ""}</div>`;
}
function renderAddonEditor() {
  const a = S.addon, t = a.typed || {}, v = (id, f) => esc(t[id] ?? f ?? "");
  const group = addonGroup(a.kind);
  return `<div class="panel"><div class="row" style="justify-content:space-between"><h2 style="margin:0">${a.id ? "Добавка" : "Новая добавка"}</h2><button class="link" data-act="close-addon">Закрыть</button></div>
    <label class="f">Название *</label><input class="field" id="a-name" value="${v("a-name", a.name)}">
    <label class="f">English · переводится сам</label><input class="field" id="a-name-en" value="${v("a-name-en", a.name_en)}">
    <label class="f">Группа</label><div class="chips">${ADDON_GROUPS.map(([kind, title]) => `<button class="chip ${group === kind ? "on" : ""}" data-kind="${kind}" aria-pressed="${group === kind}">${title}</button>`).join("")}</div>
    <label class="f" for="a-price">Цена, ₽ (0 — бесплатно)</label><input class="field" id="a-price" type="number" min="0" max="10000" step="1" value="${v("a-price", a.price)}" style="max-width:160px">
    <h2>Где предлагать</h2><p class="note">Выберите категорию целиком или отдельные позиции. В выбранной категории можно снять отметку с любой позиции.</p>
    ${targetPicker(a.targets, group === "Кухня" ? "kitchen" : "bar")}
    <div style="margin-top:10px"><button class="chip ${a.hidden ? "on" : ""}" data-act="addon-hidden">Нет в наличии</button></div>
    ${a.error ? `<div class="error">${esc(a.error)}</div>` : ""}
    <div class="row" style="margin-top:16px"><button class="btn" data-act="save-addon">Сохранить</button>${a.id ? `<button class="btn danger" data-act="delete-addon">Удалить</button>` : ""}</div></div>`;
}
async function saveAddon() {
  keepForm(S.addon, "a-");
  const a = S.addon, t = a.typed;
  const cost = t["a-price"].trim();
  if (document.getElementById("a-price")?.validity?.badInput || !/^\d*$/.test(cost) || Number(cost) > 10000) {
    a.error = "Укажите цену от 0 до 10 000 ₽."; return render();
  }
  const row = { name: t["a-name"].trim().slice(0, 60), name_en: t["a-name-en"].trim().slice(0, 60) || null, kind: a.kind,
    price: Number(cost), targets: a.targets, hidden: a.hidden };
  if (a.id) row.id = a.id;
  if (!row.name) { a.error = "Укажите название."; return render(); }
  try { await upsert("addons", [row]); await loadAll(); S.addon = null; toast("Сохранено"); } catch (e) { a.error = problem(e); }
  render();
}

// ── Opening hours ───────────────────────────────────────────────────────────
function renderHours() {
  const week = S.hours || [0, 1, 2, 3, 4, 5, 6].map(d => ({ open: "09:00", close: d === 4 || d === 5 ? "22:00" : "21:00" }));
  return `<h1>Часы работы</h1><p class="sub">Приложения и сервер принимают заказы и предзаказы только в эти часы.</p>
    <div class="card" style="max-width:520px"><table>${DAYS.map((d, i) => `<tr><td><b>${d}</b></td>
      <td><input class="field" type="time" id="h-open-${i}" value="${week[i]?.open || ""}" ${week[i] ? "" : "disabled"}></td>
      <td><input class="field" type="time" id="h-close-${i}" value="${week[i]?.close || ""}" ${week[i] ? "" : "disabled"}></td>
      <td><label class="small"><input type="checkbox" data-dayoff="${i}" ${week[i] ? "" : "checked"}> выходной</label></td></tr>`).join("")}</table>
      <div style="margin-top:14px"><button class="btn" data-act="save-hours">Сохранить</button></div></div>`;
}
async function saveHours() {
  const week = DAYS.map((_, i) => document.querySelector(`[data-dayoff="${i}"]`).checked ? null : { open: val("h-open-" + i), close: val("h-close-" + i) });
  if (week.some(h => h && (!h.open || !h.close || h.open >= h.close))) return toast("Проверьте время: открытие раньше закрытия");
  try { await upsert("settings", [{ key: "hours", value: week }]); S.hours = week; toast("Часы сохранены"); } catch (e) { toast(problem(e)); }
}

// ── Statistics (the owner) ──────────────────────────────────────────────────
const ymd = (d) => d.toISOString().slice(0, 10);
const vlToday = () => new Date(Date.now() + 10 * 3600e3);
async function loadStaffHours(month = S.team?.month || vlDate.format().slice(0, 7)) {
  if (S.role !== "admin" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return;
  const team = S.team = { month };
  render();
  try {
    team.rows = await timedRpc("staff_monthly_hours", { p_month: month + "-01" });
  } catch { team.error = "Не удалось загрузить часы сотрудников. Попробуйте ещё раз."; }
  if (team === S.team && S.tab === "stats") render();
}
function renderStaffHours() {
  const team = S.team;
  if (S.role !== "admin" || !team) return "";
  return `<section class="card" style="margin-bottom:16px"><div class="row intake-actions">
    <h2 style="margin:0">Смены сотрудников</h2><div class="row menu-tools">
    <input aria-label="Месяц смен" type="month" class="field" id="shift-month" style="width:auto;max-width:100%" value="${esc(team.month)}">
    <button class="btn line sm" data-act="shift-month">Показать</button></div></div>
    ${team.error ? `<p class="error" role="alert">${team.error}</p>` : !team.rows ? '<p role="status">Загрузка…</p>' :
      !team.rows.length ? "<p>В этом месяце смен ещё нет.</p>" :
      `<div class="table-scroll"><table><thead><tr><th>Сотрудник</th><th>Смен</th><th>Отработано</th></tr></thead>
        <tbody>${team.rows.map(row => `<tr><td>${esc(row.employee)} · ${staffTitle(row.role)}${row.active ? ' <b class="ok">На смене</b>' : ""}</td>
        <td>${row.shift_count}</td><td>${durationText(row.seconds)}</td></tr>`).join("")}</tbody></table></div>`}
  </section>`;
}
function setPeriod(kind) {
  const today = vlToday(), d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  if (kind === "day") { S.statsFrom = S.statsTo = ymd(d); }
  if (kind === "week") { const m = new Date(d); m.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7); S.statsFrom = ymd(m); S.statsTo = ymd(d); }
  if (kind === "month") { S.statsFrom = ymd(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1))); S.statsTo = ymd(d); }
  if (kind === "30") { const m = new Date(d); m.setUTCDate(d.getUTCDate() - 29); S.statsFrom = ymd(m); S.statsTo = ymd(d); }
  S.period = kind;
}
async function loadStats() {
  const generation = sessionManager.generation;
  S.stats = null; render();
  try {
    const [days, sum] = await Promise.all([rpc("revenue_by_day", { p_from: S.statsFrom, p_to: S.statsTo }), rpc("stats_summary", { p_from: S.statsFrom, p_to: S.statsTo })]);
    if (generation !== sessionManager.generation) return;
    S.stats = { days, sum };
  } catch (e) { if (generation === sessionManager.generation) S.stats = { error: problem(e) }; }
  if (generation === sessionManager.generation) render();
}
function itemName(l) {
  const r = catalog().find(r => r.item.id === l.item_id), it = r?.item;
  const flavor = l.flavor_id && (it?.flavors?.find(f => f.id === l.flavor_id)?.name.ru || l.flavor);
  return (it?.name.ru || l.title) + (flavor ? " · " + flavor : "")
    + (l.unit === "cut" ? ` (${cutText(l.amount)})` : l.unit === "diameter" ? ` (${cakeSizeText(l.amount)})` : "");
}
function bars(title, rows) {
  if (!rows.length) return "";
  const top = Math.max(1, ...rows.map(r => r[2]));
  return `<div class="card"><h2 style="margin-top:0">${title}</h2>${rows.map(r => `<div style="margin:8px 0"><div class="row" style="justify-content:space-between"><span style="font-weight:600">${esc(r[0])}</span><b class="small">${esc(r[1])}</b></div>
    <div class="bar"><i style="width:${Math.max(2, 100 * r[2] / top)}%"></i></div></div>`).join("")}</div>`;
}
function renderStats() {
  if (!S.statsFrom) setPeriod("week");
  const st = S.stats, s = st?.sum;
  const head = `<h1>Статистика</h1>${renderStaffHours()}<p class="sub">Выданные заказы из приложения и оплаченные, за которыми не пришли. Предзаказы учитываются по дню выдачи.</p>
    <div class="row" style="flex-wrap:wrap;margin-bottom:16px">${[["day", "Сегодня"], ["week", "Неделя"], ["month", "Месяц"], ["30", "30 дней"]].map(([k, t]) => `<button class="chip ${S.period === k ? "on" : ""}" data-period="${k}">${t}</button>`).join("")}
      <input class="field" type="date" id="s-from" value="${S.statsFrom}" style="width:160px"> — <input class="field" type="date" id="s-to" value="${S.statsTo}" style="width:160px">
      <button class="btn sm" data-act="stats-dates">Показать</button>${s ? `<button class="btn line sm" data-act="csv">Выгрузить в Excel (CSV)</button>` : ""}</div>`;
  if (!st) return head + `<p class="muted">Загружаем…</p>`;
  if (st.error) return head + `<p class="error">${esc(st.error)}</p>`;
  const max = Math.max(1, ...st.days.map(d => d.revenue));
  const lost = [["не оплатили", s.unpaid], ["отменили после оплаты", s.cancelled], ["отклонено", s.rejected], ["не пришли", s.no_show]].filter(x => x[1]);
  const wd = ["", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
  return head + `<div class="tiles">
      <div class="tile"><b>${price(s.revenue)}</b><span>Выручка</span></div><div class="tile"><b>${s.checks}</b><span>Чеков</span></div>
      <div class="tile"><b>${price(s.avg_check)}</b><span>Средний чек</span></div><div class="tile"><b>${s.guests}</b><span>Гостей</span></div>
      <div class="tile"><b>${s.new_guests}</b><span>Новых гостей</span></div><div class="tile"><b>${s.ratings ? s.rating + " ★" : "—"}</b><span>Оценка (${s.ratings})</span></div>
      <div class="tile"><b>${price(s.discounts)}</b><span>Скидки по акциям</span></div></div>
    ${lost.length ? `<p class="warn" style="font-weight:700">Потери: ${lost.map(x => x[0] + " " + x[1]).join(", ")}</p>` : ""}
    ${st.days.length > 1 ? `<div class="card" style="margin-top:16px"><h2 style="margin-top:0">Выручка по дням</h2><div class="chart">${st.days.map(d =>
      `<div style="height:${100 * d.revenue / max}%" data-t="${d.day.slice(8)}.${d.day.slice(5, 7)}: ${price(d.revenue)} · ${d.checks} чек."></div>`).join("")}</div></div>` : ""}
    <div class="grid2" style="margin-top:16px;align-items:start">
      ${bars("Что продаётся", s.items.slice(0, 25).map(l => [itemName(l), `${l.qty} шт · ${price(l.revenue)}`, l.revenue]))}
      <div style="display:grid;gap:16px">
        ${bars("По часам", s.hours.map(h => [h.hour + ":00", `${h.checks} чек. · ${price(h.revenue)}`, h.checks]))}
        ${bars("По дням недели", s.weekdays.map(d => [wd[d.day], `${d.checks} чек. · ${price(d.revenue)}`, d.revenue]))}
        ${bars("Добавки", s.addons.map(a => [a.name, `${a.qty} · ${price(a.revenue)}`, a.qty]))}
        ${bars("Кто выдавал", s.staff.map(p => [p.name, String(p.done), p.done]))}
        ${s.feedback.length ? `<div class="card"><h2 style="margin-top:0">Жалобы гостей</h2>${s.feedback.map(f => `<p><b class="warn">№${f.number} · ${"★".repeat(f.rating)}</b><br>${esc(f.feedback || "без комментария")}</p>`).join("")}</div>` : ""}
      </div></div>`;
}
function downloadCsv() {
  const s = S.stats.sum, clean = (x) => String(x).replace(/;/g, ",");
  const lines = [`DAD;${S.statsFrom};${S.statsTo}`,
    ...[["Выручка", "revenue"], ["Чеков", "checks"], ["Средний чек", "avg_check"], ["Скидки по акциям", "discounts"], ["Гостей", "guests"], ["Новых гостей", "new_guests"],
      ["Не оплатили", "unpaid"], ["Отменили после оплаты", "cancelled"], ["Отклонено", "rejected"], ["Не пришли", "no_show"]].map(([t, k]) => `${t};${s[k]}`),
    "", "День;Чеков;Выручка", ...S.stats.days.map(d => `${d.day};${d.checks};${d.revenue}`),
    "", "Позиция;Штук;Выручка", ...s.items.map(l => `${clean(itemName(l))};${l.qty};${l.revenue}`),
    "", "Добавка;Штук;Выручка", ...s.addons.map(a => `${clean(a.name)};${a.qty};${a.revenue}`),
    "", "Час;Чеков;Выручка", ...s.hours.map(h => `${h.hour}:00;${h.checks};${h.revenue}`),
    "", "Сотрудник;Выдал заказов", ...s.staff.map(p => `${clean(p.name)};${p.done}`)];
  // «;» and a BOM: Russian Excel opens it in columns with Cyrillic intact.
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + lines.join("\n")], { type: "text/csv" }));
  a.download = `dad-${S.statsFrom}-${S.statsTo}.csv`; a.click();
}

// ── Events ──────────────────────────────────────────────────────────────────
function afterRender() {
  if (S.edit && document.getElementById("e-name-ru")) {
    const preview = document.getElementById("news-preview");
    if (preview) {
      const file = S.edit.newsMode === "separate" ? S.edit.newsPhoto : S.edit.newPhoto;
      const url = URL.createObjectURL(file);
      preview.onload = preview.onerror = () => {
        if (preview.naturalWidth) preview.setAttribute("data-loaded", "");
        URL.revokeObjectURL(url);
      };
      preview.src = url;
    }
    autoTranslate("e-name-ru", [["e-name-en", "en"], ["e-name-zh", "zh-CN"]]);
    autoTranslate("e-desc-ru", [["e-desc-en", "en"], ["e-desc-zh", "zh-CN"]]);
    autoTranslate("e-ingr-ru", [["e-ingr-en", "en"]]);
  }
  if (S.promo) autoTranslate("p-title", [["p-title-en", "en"]]);
  if (S.addon) autoTranslate("a-name", [["a-name-en", "en"]]);
}
// Esc closes the open form.
document.addEventListener("keydown", (ev) => {
  if (ev.key !== "Escape") return;
  if (document.getElementById("photo-crop")?.open || document.querySelector(".folder-dialog[open]")) return;
  if (S.pastryAct.report) return closePastryAct();
  if (S.writeoff.report) { S.writeoff.report = null; return render(); }
  if (S.stockChange && !S.stockChange.busy) { S.stockChange = null; return render(); }
  if (!(S.edit || S.promo || S.addon)) return;
  S.edit = S.promo = S.addon = null; render();
});
document.addEventListener("submit", async (ev) => {
  if (["discount-lookup", "discount-edit"].includes(ev.target.id)) {
    ev.preventDefault();
    return guestDiscountAction(ev.target.id);
  }
  if (ev.target.id !== "login") return;
  ev.preventDefault();
  // The password is read before the form is drawn again (the redraw empties the field).
  const l = S.login;
  if (l.busy) return;
  const password = val("l-pass");
  l.text = val("l-text");
  l.busy = true; l.error = null;
  const generation = sessionManager.invalidate();
  render();
  try {
    if (!await signIn(l.text, password)) return;
    l.busy = false;
    void openStaffWorkspace();
  } catch (error) {
    if (generation !== sessionManager.generation) return;
    l.error = authUnavailable(error) ? "Сервер пока не отвечает. Попробуйте ещё раз." : "Неверный телефон, логин или пароль";
    l.busy = false;
    render();
  }
});
document.addEventListener("input", (ev) => {
  if (S.discount && S.role === "admin" && S.tab === "discounts") {
    if (ev.target.id === "discount-phone") S.discount.phone = ev.target.value;
    if (ev.target.id === "discount-percent") S.discount.percent = ev.target.value;
    if (ev.target.id === "discount-target") S.discount.target = ev.target.value;
  }
  if (ev.target.id === "e-weight" && S.edit?.unit === "cut") {
    for (const field of document.querySelectorAll("[data-cut-weight]")) {
      field.placeholder = sliceWeight(ev.target.value, field.dataset.cutWeight) ?? "";
    }
  }
  if (S.promoPost && ["pp-title", "pp-summary", "pp-description"].includes(ev.target.id)) {
    S.promoPost.typed[ev.target.id.slice(3)] = ev.target.value;
  }
  const { postLanguage, postField } = ev.target.dataset;
  if (postLanguage && postField && S.promoPost) S.promoPost.localized[postLanguage][postField] = ev.target.value;
  if (ev.target.id === "history-query" && isAdmin()) {
    const history = S.pastryHistory;
    history.query = ev.target.value;
    ++history.request;
    clearTimeout(history.timer);
    Object.assign(history, { rows: [], more: false, error: null, loading: true });
    updatePastryHistoryResults();
    history.timer = setTimeout(() => {
      if (S.pastryHistory !== history) return;
      history.loading = false;
      void loadPastryHistory();
    }, 280);
  }
  if (ev.target.id.startsWith("intake-count-")) {
    S.intake.key = val("intake-item");
    S.intake.fields[ev.target.id.slice("intake-count-".length)] = ev.target.value;
  }
  if (ev.target.id === "q") {
    S.query = ev.target.value; const pos = ev.target.selectionStart; render();
    const q = document.getElementById("q"); q.focus(); q.setSelectionRange(pos, pos);
  }
  if (ev.target.id === "b-text") S.broadcastText = ev.target.value;
});
document.addEventListener("error", (ev) => {
  if (ev.target.id !== "pp-preview") return;
  ev.target.parentElement?.remove();
  const note = document.getElementById("pp-preview-error");
  if (note) note.hidden = false;
}, true);
document.addEventListener("change", async (ev) => {
  if (ev.target.id === "stock-action" && S.stockChange && !S.stockChange.busy && stockActionAllowed(ev.target.value, S.stockChange.current)) {
    S.stockChange.mode = ev.target.value;
    S.stockChange.error = "";
    return render();
  }
  if (ev.target.id === "writeoff-day" && isAdmin()) {
    S.writeoff.day = ev.target.value;
    return;
  }
  if (ev.target.id === "pastry-act-day" && isAdmin()) {
    S.pastryAct.day = ev.target.value;
    return;
  }
  if (["history-from", "history-to"].includes(ev.target.id) && isAdmin()) {
    S.pastryHistory[ev.target.id === "history-from" ? "from" : "to"] = ev.target.value;
    return loadPastryHistory();
  }
  if (ev.target.id === "intake-item") {
    Object.assign(S.intake, { key: ev.target.value, portion: 1, fields: {}, error: null });
    return render();
  }
  if (ev.target.id === "intake-portion") { S.intake.key = val("intake-item"); S.intake.portion = Number(ev.target.value); return; }
  if (!isAdmin()) return;
  if (ev.target.id === "pp-photo" && S.promoPost && !S.promoPost.busy) {
    const post = S.promoPost;
    const file = await photoFileForUpload(ev.target, "wide");
    if (!file || !isAdmin() || S.promoPost !== post || post.busy) return;
    if (post.preview) URL.revokeObjectURL(post.preview);
    post.file = file;
    post.preview = URL.createObjectURL(file);
    post.uploadedPath = null;
    post.error = "";
    return render();
  }
  const d = ev.target.dataset;
  if (d.newsMode !== undefined && S.edit && !S.edit.busy) {
    keepEditor();
    S.edit.newsMode = ev.target.value;
    return render();
  }
  if (["e-newphoto", "e-newsphoto"].includes(ev.target.id) && S.edit && !S.edit.busy) {
    const edit = S.edit, news = ev.target.id === "e-newsphoto";
    const file = await photoFileForUpload(ev.target, news ? "wide" : "original");
    if (!file || !isAdmin() || S.edit !== edit || edit.busy) return;
    keepEditor();
    if (news) edit.newsMode = "separate";
    edit[news ? "newsPhoto" : "newPhoto"] = file;
    return render();
  }
  if (ev.target.id === "e-section") { keepEditor(); S.edit.section = ev.target.value; S.edit.category = "";
    if (S.edit.typed) S.edit.typed["e-category"] = "";
    if (S.edit.isNew) S.edit.unit = ev.target.value === "desserts" ? "pc" : "g"; render(); }
  if (ev.target.id === "e-category") { keepEditor(); S.edit.category = ev.target.value; render(); }
  if (d.newbadge) {
    // In «Новинки» = added less than 14 days ago; taking it out dates it back, putting it in dates it today.
    const edit = S.edit, checked = ev.target.checked;
    const created_at = checked ? new Date().toISOString() : "2020-01-01T00:00:00Z";
    ev.target.disabled = true;
    try {
      await authed(`/rest/v1/menu_items?id=eq.${enc(d.newbadge)}`, { method: "PATCH", prefer: "return=minimal", body: { created_at } });
      const row = S.custom.find(r => r.id === d.newbadge);
      if (row) row.created_at = created_at;
      edit.row.created = created_at;
      toast(checked ? "Позиция в «Новинках»" : "Убрано из «Новинок»");
    } catch (e) { toast(problem(e)); }
    if (S.edit === edit) { keepEditor(); render(); }
    return;
  }
  if (d.dayoff !== undefined) { for (const k of ["open", "close"]) document.getElementById(`h-${k}-${d.dayoff}`).disabled = ev.target.checked; }
  if (d.photo) {
    const edit = S.edit;
    const file = await photoFileForUpload(ev.target);
    if (!file || !isAdmin() || !edit || S.edit !== edit || edit.busy) return;
    keepEditor(); toast("Загружаем фото…");
    try { await uploadPhoto(d.photo, file); toast("Фото обновлено"); } catch (e) { toast(problem(e)); }
    if (S.edit === edit) { keepEditor(); render(); }
  }
});
document.addEventListener("click", async (ev) => {
  const el = ev.target.closest("[data-tab],[data-act],[data-folder],[data-history-days],[data-unplan],[data-edit],[data-unit],[data-portion],[data-allergen],[data-stop],[data-stock-change],[data-promo],[data-promo-post],[data-addon],[data-target],[data-expand],[data-day],[data-kind],[data-period]");
  if (!el) return;
  const d = el.dataset;
  if (!S.role) {
    if (d.act === "staff-retry" && S.roleState === "offline") void openStaffWorkspace();
    return;
  }
  if (d.act === "signout") { sessionManager.signOut(); return render(); }
  if (["open", "close"].includes(S.shift.busy)) return;
  if (expireShift()) return;
  if (d.act === "choose-mode") { clearTimeout(S.shift.timer); S.mode = "choose"; S.shift = {}; return render(); }
  if (d.act === "employee") { S.mode = "verify"; return updateShift(); }
  if (d.act === "shift-refresh") return updateShift();
  if (d.act === "shift-open") return updateShift("open");
  if (d.act === "shift-close") return updateShift("close");
  if (d.act === "remote-admin" && isAdmin()) {
    S.mode = "remote";
    S.tab = store.get("adminTab", "menu");
    render();
    return loadWorkspace();
  }
  if (S.mode === "choose" || S.mode === "verify") return;
  if (isPastry() && !["intake", "shift"].includes(d.tab) && !["intake-save", "intake-refresh", "storage-start", "storage-cancel", "storage-save"].includes(d.act)) return;
  if (d.folder) return folderAction(d.folder, d.id);
  if (d.historyDays) return selectPastryHistoryDays(d.historyDays);
  if (d.stockChange) return openStockChange(d.stockChange, d.action);
  if (d.act?.startsWith("discount-")) return guestDiscountAction(d.act);
  if (d.tab) { S.tab = d.tab; if (S.tab !== "discounts") S.discount = null;
    if (S.tab !== "shift") store.set("adminTab", d.tab); S.query = ""; S.stockChange = null; render();
    if (d.tab === "shift") void updateShift();
    if (d.tab === "stats" && S.role === "admin") { if (!S.stats) void loadStats(); void loadStaffHours(); }
    if (d.tab === "promos") loadAudience();
    if (d.tab === "intake") void loadPastryIntake();
    return; }
  if (d.edit) { if (isAdmin() && S.catalogReady) { startEdit(d.edit); render(); } return; }
  if (d.unit) { keepEditor(); S.edit.unit = d.unit; return render(); }
  if (d.portion) { keepEditor(); const a = +d.portion, p = S.edit.portions; S.edit.portions = p.includes(a) ? p.filter(x => x !== a) : [...p, a]; return render(); }
  if (d.allergen) { keepEditor(); const s = S.edit.allergens; s.has(d.allergen) ? s.delete(d.allergen) : s.add(d.allergen); return render(); }
  if (d.stop) {
    const key = d.stop, on = S.stop.has(key);
    try {
      if (on) await authed(`/rest/v1/stoplist?item_id=eq.${enc(key)}`, { method: "DELETE" }); else await upsert("stoplist", [{ item_id: key }]);
      on ? S.stop.delete(key) : S.stop.add(key);
    } catch (e) { toast(problem(e)); }
    return render();
  }
  if (d.unplan) {
    if (!confirm("Отменить запланированную рассылку?")) return;
    try { await authed(`/rest/v1/broadcasts?id=eq.${enc(d.unplan)}`, { method: "DELETE" }); await loadAudience(); } catch (e) { toast(problem(e)); }
    return;
  }
  if (d.promoPost && isAdmin()) {
    const post = S.promoPosts.find(p => p.id === d.promoPost);
    if (post) openPromoPost(post);
    return;
  }
  if (d.promo) { closePromoPost(); const x = S.promos.find(p => p.id === d.promo); S.promo = { ...x, days: [...x.days], targets: [...x.targets] }; return render(); }
  if (d.addon) { const x = S.addons.find(a => a.id === d.addon); S.addon = { ...x, targets: [...x.targets] }; return render(); }
  if (d.target) {
    const obj = S.tab === "promos" ? S.promo : S.addon; keepForm(obj, S.tab === "promos" ? "p-" : "a-");
    obj.targets = toggleTarget(obj.targets, d.target); return render();
  }
  if (d.expand) { keepForm(S.tab === "promos" ? S.promo : S.addon, S.tab === "promos" ? "p-" : "a-"); (S.expanded ||= new Set()).add(d.expand); return render(); }
  if (d.day) { keepForm(S.promo, "p-"); const n = +d.day; S.promo.days = S.promo.days.includes(n) ? S.promo.days.filter(x => x !== n) : [...S.promo.days, n]; return render(); }
  if (d.kind && S.addon && ADDON_GROUPS.some(([kind]) => kind === d.kind)) {
    keepForm(S.addon, "a-");
    if ((S.addon.kind === "Кухня") !== (d.kind === "Кухня")) {
      const a = S.addon;
      a.savedTargets ??= {};
      a.savedTargets[a.kind === "Кухня" ? "kitchen" : "bar"] = a.targets;
      a.targets = a.savedTargets[d.kind === "Кухня" ? "kitchen" : "bar"] || [];
    }
    S.addon.kind = d.kind; return render();
  }
  if (d.period) { setPeriod(d.period); return loadStats(); }
  switch (d.act) {
    case "catalog-retry":
      S.catalogError = false; render(); return loadWorkspace();
    case "pastry-act-open": return openPastryAct();
    case "pastry-act-close": return closePastryAct();
    case "pastry-act-print": if (isAdmin() && S.pastryAct.report) window.print(); return;
    case "stock-change-close": if (!S.stockChange?.busy) { S.stockChange = null; render(); } return;
    case "stock-change-save": return saveStockChange();
    case "writeoff-open": return openWriteoffReport();
    case "writeoff-close": S.writeoff.report = null; return render();
    case "writeoff-print": if (isAdmin() && S.writeoff.report) window.print(); return;
    case "history-refresh": return loadPastryHistory();
    case "history-more": return loadPastryHistory(true);
    case "intake-refresh": return loadPastryIntake();
    case "storage-start": return editStorage(d.key);
    case "storage-cancel": return editStorage(null);
    case "storage-save": return savePastryIntake(d.key, true);
    case "intake-save": return savePastryIntake(d.key);
    case "new-item": if (S.catalogReady) { startNew(); render(); } return;
    case "close-edit": S.edit = null; return render();
    case "save-item": return saveItem();
    case "add-flavor": return editFlavor();
    case "remove-flavor": return editFlavor(d.id);
    case "hide": if (confirm(S.edit.row.bundled ? "Убрать позицию из меню? Её можно будет вернуть." : "Удалить позицию насовсем?")) setHidden(true); return;
    case "unhide": return setHidden(false);
    case "restore":
      if (!confirm("Вернуть позицию как в исходном меню? Ваши изменения названия, описания и порций пропадут (цены останутся).")) return;
      try { await authed(`/rest/v1/menu_items?id=eq.${enc(S.edit.id)}`, { method: "DELETE" }); await loadAll(); startEdit(S.edit.id); toast("Вернули как было"); } catch (e) { S.edit.error = problem(e); }
      return render();
    case "pause":
      try { await upsert("settings", [{ key: "orders_paused", value: !S.paused }]); S.paused = !S.paused; } catch (e) { toast(problem(e)); }
      return render();
    case "new-promo-post": if (isAdmin()) openPromoPost(); return;
    case "close-promo-post": if (!S.promoPost?.busy) { closePromoPost(); render(); } return;
    case "clear-promo-post-photo": {
      const post = S.promoPost;
      if (!isAdmin() || !post || post.busy) return;
      if (post.preview) URL.revokeObjectURL(post.preview);
      Object.assign(post, { preview: "", file: null, image_path: null, uploadedPath: null });
      return render();
    }
    case "save-promo-post": return savePromoPost("save");
    case "publish-promo-post": return savePromoPost("publish");
    case "unpublish-promo-post": return savePromoPost("unpublish");
    case "new-promo": closePromoPost(); S.promo = { title: "", percent: 30, days: [1, 2, 3, 4, 5, 6, 7], start_time: "20:00", end_time: null, targets: ["cat:custards", "cat:cream-cheese", "cat:cakes"], active: true }; return render();
    case "close-promo": S.promo = null; return render();
    case "promo-active": keepForm(S.promo, "p-"); S.promo.active = !S.promo.active; return render();
    case "save-promo": return savePromo();
    case "delete-promo":
      if (!confirm("Удалить акцию?")) return;
      try { await authed(`/rest/v1/promos?id=eq.${enc(S.promo.id)}`, { method: "DELETE" }); await loadAll(); S.promo = null; } catch (e) { S.promo.error = problem(e); }
      return render();
    case "ask-consent":
      if (!confirm(`${S.audience.unasked} гостей получат в Telegram вопрос «Присылать акции DAD?». Это делается один раз.`)) return;
      try { await rpc("send_broadcast", { p_text: "", p_kind: "consent" }); toast("Вопрос отправлен"); S.audience = await rpc("promo_audience", {}); } catch (e) { toast(problem(e)); }
      return render();
    case "broadcast": case "broadcast-later": {
      const text = val("b-text").trim(), later = d.act === "broadcast-later", at = val("b-at");
      if (text.length < 3) return toast("Напишите текст сообщения");
      if (later && (!at || new Date(vlTime(at)) < new Date())) return toast("Выберите время в будущем");
      const who = `${S.audience?.yes ?? 0} в Telegram и ${S.audience?.phones ?? 0} в приложении`;
      if (!confirm(later ? `Отправить ${at.replace("T", " в ")}? Получат: ${who}.` : `Отправить сейчас? Получат: ${who}.`)) return;
      try {
        await rpc("send_broadcast", { p_text: text, p_kind: "offer", p_at: later ? vlTime(at) : null });
        S.broadcastText = ""; toast(later ? "Запланировано" : "Отправлено"); await loadAudience();
      } catch (e) { toast(problem(e)); }
      return render();
    }
    case "new-addon": S.addon = { name: "", kind: "Сироп", price: 0, targets: [], hidden: false }; return render();
    case "close-addon": S.addon = null; return render();
    case "addon-hidden": keepForm(S.addon, "a-"); S.addon.hidden = !S.addon.hidden; return render();
    case "save-addon": return saveAddon();
    case "delete-addon":
      if (!confirm("Удалить добавку?")) return;
      try { await authed(`/rest/v1/addons?id=eq.${enc(S.addon.id)}`, { method: "DELETE" }); await loadAll(); S.addon = null; } catch (e) { S.addon.error = problem(e); }
      return render();
    case "save-hours": return saveHours();
    case "clear-history":
      if (!confirm("Удалить историю отправленных рассылок? Запланированные останутся.")) return;
      try { await authed("/rest/v1/broadcasts?sent=not.is.null", { method: "DELETE" }); await loadAudience(); toast("История очищена"); } catch (e) { toast(problem(e)); }
      return render();
    case "kbju-split": {
      // The whole cake's КБЖУ divided into the portions (1/8 = a whole / 8), one decimal for Б/Ж/У.
      const whole = ["kcal", "protein", "fat", "carbs"].map(k => parseFloat(val(`e-c-${k}-1`).replace(",", ".")));
      if (whole.some(isNaN)) return toast("Сначала заполните строку «целиком»");
      for (const a of S.edit.portions.filter(a => a !== 1)) ["kcal", "protein", "fat", "carbs"].forEach((k, i) => {
        const f = document.getElementById(`e-c-${k}-${a}`); if (f) f.value = k === "kcal" ? Math.round(whole[i] / a) : Math.round(whole[i] / a * 10) / 10;
      });
      return toast("Посчитано — проверьте и нажмите «Сохранить»");
    }
    case "save-milk": {
      const sizes = [...document.querySelectorAll("[id^=milk-]")].map(f => f.id.split("-")[1]).filter((x, i, a) => a.indexOf(x) === i);
      const value = Object.fromEntries(sizes.map(a => [a, Object.fromEntries(["lactoseFree", "banana", "coconut", "almond"]
        .map(k => [k, Math.max(0, parseInt(val(`milk-${a}-${k}`)) || 0)]))]));
      try { await upsert("settings", [{ key: "milk_extra", value }]); S.milkExtra = value; toast("Доплата за молоко сохранена"); } catch (e) { toast(problem(e)); }
      return render();
    }
    case "shift-month": return loadStaffHours(val("shift-month"));
    case "stats-dates": S.statsFrom = val("s-from"); S.statsTo = val("s-to"); S.period = null; return loadStats();
    case "csv": return downloadCsv();
  }
});

window.addEventListener("storage", event => {
  if (event.key !== "session") return;
  let session;
  try { session = JSON.parse(event.newValue); } catch { return; }
  const rotated = Boolean(session && session.id === S.session?.id);
  saveSession(session, { rotated, persist: false });
  if (rotated) return;
  S.login.busy = false;
  S.login.error = null;
  if (S.session) void openStaffWorkspace();
  else render();
});
window.setInterval(syncPastryBalances, 30000);
function syncShift() {
  if (document.hidden || expireShift()) return;
  if (S.mode === "shift" || S.mode === "verify" || (S.mode === "remote" && S.tab === "shift")) void updateShift("read", true);
}
window.setInterval(syncShift, 60000);
window.addEventListener("pageshow", event => { if (event.persisted) syncShift(); });
document.addEventListener("visibilitychange", () => {
  void syncPastryBalances();
  syncShift();
  if (!document.hidden && S.role) void photoIndex.refresh();
});
window.addEventListener("online", () => {
  if (S.roleState === "offline") void openStaffWorkspace();
  else if (S.role) void photoIndex.refresh();
});

if (S.session) void openStaffWorkspace();
else render();
