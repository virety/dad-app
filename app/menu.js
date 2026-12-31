if (!window.DADWeb) {
  document.getElementById("app").textContent = "Не удалось загрузить DAD. Обновите страницу.";
  throw new Error("DAD common.js did not load");
}
const { GUEST_DOMAIN, store, esc, productText, request, boundedRequest, parseSession, authUnavailable,
  createSessionManager, createPhotoIndex, photoImage, syncPhotos, isStaffRole } = window.DADWeb;
const WEB_VERSION = document.currentScript?.src && new URL(document.currentScript.src).searchParams.get("v");
const PAYMENT_LINK = "https://qr.nspk.ru/AS1A004NVTEA9DA38MN8FKC20JTOR7HR?type=01&bank=100000000008&crc=3012";
// Opening hours from Monday, null for a day off; the owner changes them in the app (settings 'hours').
const DEFAULT_HOURS = [0, 1, 2, 3, 4, 5, 6].map(d => ({ open: "09:00", close: d === 4 || d === 5 ? "22:00" : "21:00" }));
const PHONE = "+79046283013";
const INSTAGRAM_URL = "https://www.instagram.com/dad.dreams_and_dreamers?lqvp=NmtrcnJoNXYwNHR2";
const SLOT_MINUTES = 15, PREORDER_LEAD_MINUTES = 30, PREORDER_DAYS = 2, DELIVERY_DAYS = 8, KITCHEN_LEAD_MINUTES = 20, NEW_ITEM_DAYS = 14;
const CAKE_PREORDER_DAYS = 8, CAKE_PREORDER_LEAD_MINUTES = 48 * 60;
const VLAT_OFFSET = 10 * 3600e3;  // Vladivostok is UTC+10 all year
const POLL_MS = 5000;
const PHONE_CHECK_TIMEOUT = 30 * 60e3;

const ALLERGENS = {
  gluten: ["Глютен", "Gluten", "麸质"], crustaceans: ["Ракообразные", "Crustaceans", "甲壳类"], molluscs: ["Моллюски", "Molluscs", "软体动物"],
  fish: ["Рыба", "Fish", "鱼类"], eggs: ["Яйца", "Eggs", "蛋类"], milk: ["Молоко/лактоза", "Milk/lactose", "牛奶 / 乳糖"], soy: ["Соя", "Soy", "大豆"],
  peanuts: ["Арахис", "Peanuts", "花生"], nuts: ["Орехи", "Tree nuts", "坚果"], sesame: ["Кунжут", "Sesame", "芝麻"], mustard: ["Горчица", "Mustard", "芥末"],
  celery: ["Сельдерей", "Celery", "芹菜"], sulfites: ["Сульфиты", "Sulfites", "亚硫酸盐"],
};
const MILKS = { regular: ["Обычное", "Regular"], lactoseFree: ["Безлактозное", "Lactose-free"], banana: ["Банановое", "Banana"],
  coconut: ["Кокосовое", "Coconut"], almond: ["Миндальное", "Almond"] };
const PAYMENTS = { sbp: ["СБП по QR", "SBP by QR"], card: ["Картой на кассе", "Card at the counter"], cash: ["Наличными", "Cash"] };
const OFFER_DELIVERY = false; // Only new checkout is paused. Existing delivery orders still use their own status and payment.
const SHOW_OPTIONAL_SBP = false; // Delivery and payment for existing orders still use QR.
const STATUS = {
  unpaid: ["Оплатите заказ — после оплаты он уйдёт баристе", "Please pay — then the order goes to the barista"],
  new: ["Бариста проверяет оплату и заказ", "The barista is checking the payment and the order"],
  waiting: ["Кое-чего не хватает — выберите замену", "Something ran out — choose a replacement"],
  accepted: ["Готовится", "Being prepared"], ready: ["Готов — заберите на баре", "Ready — pick it up at the bar"],
  done: ["Выдан", "Picked up", "已取餐"], rejected: ["Нет в наличии", "Out of stock"],
  cancelled: ["Отменён", "Cancelled"], no_show: ["Заказ не забрали", "Not picked up"],
};
const FINISHED = ["done", "rejected", "cancelled", "no_show"];

const DELIVERY_ADDRESS_MAX = 200;
const DELIVERY_CITY = "Владивосток";
const STREET_TYPES = "улица|ул|переулок|пер|проспект|просп|пр кт|пр т|проезд|пр|набережная|наб|площадь|пл|шоссе|тракт|бульвар|бул|б р|тупик|аллея";
const CITY_PREFIX = /^(?:г(?:ород)?\.?\s+)?владивосток(?:\s*[,;]\s*|\s+|$)/i;
const HOUSE_PREFIX = /^(?:дом\s+|д(?:\.\s*|\s+|(?=\d)))/i;
const APARTMENT_PREFIX = /^(?:квартира\s+|кв(?:\.\s*|\s+|(?=\d)))/i;
const addressPart = (value) => String(value ?? "").trim().replace(/\s+/g, " ").replace(/^[,;]+\s*|\s*[,;]+$/g, "");
function migrateDeliveryAddress(legacy) {
  const address = { street: "", house: "", apartment: "", details: "" };
  if (typeof legacy !== "string") return address;
  const original = legacy.trim().replace(CITY_PREFIX, "");
  const parts = original.split(/[,;]\s*/).map(addressPart).filter(Boolean);
  if (!parts.length) return address;
  address.street = parts.shift();
  if (parts.length && new RegExp(`^(?:${STREET_TYPES})\\.?$`, "i").test(parts[0])) address.street += " " + parts.shift();
  if (parts.length && /^\d/.test(parts[0].replace(HOUSE_PREFIX, ""))) {
    address.house = parts.shift().replace(HOUSE_PREFIX, "");
  } else {
    const combined = address.street.match(/^(.+?)\s+((?:(?:д\.?|дом)\s*)?\d+[\p{L}\d/-]*(?:\s+(?:к(?:орп(?:ус)?)?|стр(?:оение)?)\.?\s*\d+[\p{L}]*)?)$/iu);
    if (combined) { address.street = combined[1]; address.house = combined[2].replace(HOUSE_PREFIX, ""); }
  }
  if (!address.house) return { street: "", house: "", apartment: "", details: original };
  const apartment = parts.findIndex(part => APARTMENT_PREFIX.test(part));
  if (apartment !== -1) address.apartment = parts.splice(apartment, 1)[0].replace(APARTMENT_PREFIX, "");
  else if (parts.length === 1 && /^\d+[а-яa-z]?$/.test(parts[0])) address.apartment = parts.pop();
  address.details = parts.join(", ");
  return address;
}
function deliveryAddressText({ street, house, apartment, details }) {
  street = addressPart(street).replace(CITY_PREFIX, "");
  house = addressPart(house).replace(HOUSE_PREFIX, "");
  apartment = addressPart(apartment).replace(APARTMENT_PREFIX, "");
  if (!street || !house) return "";
  return [DELIVERY_CITY, street, "д. " + house, apartment && "кв. " + apartment, addressPart(details)].filter(Boolean).join(", ");
}
const deliveryAddressTooLong = (address) => Array.from(address).length > DELIVERY_ADDRESS_MAX;
const savedFavorites = store.get("favorites", []);
const cartKey = session => session?.id ? "cart:" + session.id : "cart";
const LANGUAGES = ["ru", "en", "zh"];
const LANGUAGE_LABELS = { ru: "RU", en: "EN", zh: "中文" };
const savedExclusions = store.get("excludedAllergens", []);
const savedLanguage = store.get("lang", (navigator.language || "ru").toLowerCase().split("-")[0]);
const savedPromoPosts = store.get("promoPosts", null);
const freshPromoCache = Array.isArray(savedPromoPosts?.posts) && Math.abs(Date.now() - savedPromoPosts.receivedAt) < 10 * 60e3;

const S = {
  lang: LANGUAGES.includes(savedLanguage) ? savedLanguage : "en",
  tab: "menu", query: "", freshItems: [], promoPosts: freshPromoCache ? savedPromoPosts.posts : [], promoPostId: null,
  bundled: null, menu: null, custom: store.get("catalogRows", []), structure: store.get("menuStructure", null), prices: {}, stop: new Set(store.get("stop", [])), photos: store.get("photos", {}), paused: false, hours: store.get("hours", null), addons: store.get("addons", []), promos: store.get("promos", []), milkExtra: store.get("milkExtra", {}), stock: {}, extras: null,
  cart: [],
  excludedAllergens: new Set(Array.isArray(savedExclusions) ? savedExclusions.filter(key => Object.hasOwn(ALLERGENS, key)) : []),
  navigation: [], allergenPanel: false, settingsOpen: false,
  favorites: new Set(Array.isArray(savedFavorites) ? savedFavorites : []), showHistory: false, olderOrders: [], olderBusy: false, olderEnd: false,
  session: store.get("session", null), myRef: store.get("myRef", null),
  guestMode: window.DADWeb.consumeMode("guest"), roleChecked: false,
  myOrder: null, history: [], item: null, pay: null,
  checkout: { comment: "", receiptEmail: null, later: false, day: 0, slot: null,
    fulfillment: "pickup", address: store.get("deliveryAddress", null) || migrateDeliveryAddress(store.get("address", "")),
    payment: store.get("payment", "card") === "cash" ? "cash" : "card", sbpEarlyAccess: false, prepayRequired: false, busy: false, error: null },
  profileDetails: null, profileEdit: null,
  account: { mode: "signin", phone: "", name: "", busy: false, error: null, attempt: null },
  streets: [], streetPicker: { open: false, index: -1 },
  dessertPush: { registration: null, key: null, subscription: null, busy: false, issue: null, pendingItem: null },
  bot: null,  // Telegram bot that confirms phones (settings telegram_bot), once phone_check is on
};
const t = (ru, en, zh = en) => S.lang === "ru" ? ru : S.lang === "zh" ? zh : en;
const translated = (x, lang) => x?.[lang] || (lang !== "ru" && x?.en) || x?.ru || "";
const L = (x) => translated(x, S.lang);
const price = (p) => p.toLocaleString("ru-RU") + " ₽";
const unit = (u) => u === "ml" ? t("мл", "ml") : u === "pc" ? t("шт", "pc") : u === "diameter" ? t("см", "cm") : t("г", "g");
// Desserts sold by the slice (unit "cut"): amount 8, 6 or 4 is that fraction of the cake, 1 is the whole cake.
const cutText = (a) => a === 1 ? t("целиком", "whole") : "1/" + a;
const diameterText = (a) => `${t("диаметр", "diameter")} ${a} ${unit("diameter")}`;
const CAKE_CATEGORIES = new Set(["custards", "cream-cheese"]);
const CAKE_EXCLUSIONS = new Set(["butter-cookie", "dubai-cheese", "snickers", "raspberry-pistachio"]);
const CAKE_DIAMETERS = [18, 25];
const cakeMultiplier = (amount) => amount === 18 ? 2 : 3;
const isCakePreorder = (variant) => variant?.unit === "diameter";
const cakePreorderPrice = (id, variant, flavor) => {
  if (variant.price === undefined) return null;
  const whole = flavor ? S.prices[id + ":" + flavor]?.[1] : null;
  return whole == null ? variant.price : whole * cakeMultiplier(variant.amount);
};
const offeredVariants = (item) => item.variants.filter(v => !isCakePreorder(v) || v.price != null
  || item.flavors?.some(f => cakePreorderPrice(item.id, v, f.id) != null));
const isCut = (item) => item.variants.some(v => v.unit === "cut");
// The bundled fallback has several cuts. Live counter entries usually have just one.
const defaultSlice = item => item.variants.find(v => v.unit === "cut" && v.amount === (itemCategory(item.id) === "cream-cheese" ? 6 : 4))
  || item.variants.find(v => v.unit === "cut" && v.amount > 1);
const defVariant = (item) => defaultSlice(item) || offeredVariants(item)[0];
const kbju = (n) => n ? `${esc(n.kcal)} / ${fmt(n.protein)} / ${fmt(n.fat)} / ${fmt(n.carbs)}` : "";
const fmt = (x) => (Math.round(x * 10) / 10).toLocaleString(S.lang === "ru" ? "ru-RU" : "en-US", { minimumFractionDigits: 1 });
// 8 921…, +7 921… and 921… (ten digits, without the country code) are the same Russian number.
const digits = (s) => {
  const raw = String(s).trim(), d = raw.replace(/\D/g, "");
  if (raw.startsWith("+")) return d;
  return d.length === 11 && d[0] === "8" ? "7" + d.slice(1) : d.length === 10 && d[0] === "9" ? "7" + d : d;
};
function phoneText(value, typing = false) {
  const raw = String(value ?? "");
  if (!/^[\d\s()+-]*$/.test(raw) || !/\d/.test(raw)) return raw;
  let d = digits(raw);
  if (typing && !raw.trim().startsWith("+")) {
    if (d.length < 11 && d[0] === "8") d = "7" + d.slice(1);
    else if (d.length < 11 && d[0] === "9") d = "7" + d;
  }
  if (d[0] !== "7" || d.length > 11 || (!typing && d.length !== 11)) return "+" + d;
  return ["+7", d.slice(1, 4), [d.slice(4, 7), d.slice(7, 9), d.slice(9)].filter(Boolean).join("-")].filter(Boolean).join(" ");
}
const PHONE_TEXT = phoneText(PHONE);
const cafeLinks = () => `<span class="cafe-links"><a href="tel:${PHONE}">${PHONE_TEXT}</a>
  <a href="${INSTAGRAM_URL}" target="_blank" rel="noopener noreferrer">Instagram</a></span>`;
const guestPhone = () => S.session?.email?.endsWith(GUEST_DOMAIN) ? S.session.email.slice(0, -GUEST_DOMAIN.length) : null;

const STREET_TYPE_PREFIX = new RegExp(`^(?:${STREET_TYPES})\\s+`);
const STREET_TYPE_SUFFIX = new RegExp(`\\s+(?:${STREET_TYPES})$`);
const streetSearchKey = (value) => (value.toLowerCase().replace(/ё/g, "е").match(/[\p{L}\p{N}]+/gu) || []).join(" ")
  .replace(STREET_TYPE_PREFIX, "").replace(STREET_TYPE_SUFFIX, "");
function matchingDeliveryStreets() {
  const query = streetSearchKey(S.checkout.address.street || "");
  if (query.replace(/\s/g, "").length < 2) return [];
  const prefix = [], contains = [];
  const words = query.split(" ");
  for (const { name, search } of S.streets) {
    if (search.startsWith(query)) prefix.push(name);
    else if (words.every(word => search.includes(word))) contains.push(name);
  }
  return [...prefix, ...contains].slice(0, 7);
}
function closeStreetPicker() {
  S.streetPicker.open = false;
  S.streetPicker.index = -1;
}
function setAddressField(field, value) {
  S.checkout.address[field] = value;
  store.set("deliveryAddress", S.checkout.address);
}

function chooseDeliveryStreet(name) {
  if (!matchingDeliveryStreets().includes(name)) return;
  setAddressField("street", name);
  closeStreetPicker();
  const input = document.getElementById("c-street");
  if (input) input.value = name;
  render();
}

// ── Vladivostok time ────────────────────────────────────────────────────────
// A "local" Date here holds Vladivostok wall time in its UTC fields.
const local = (d = new Date()) => new Date(d.getTime() + VLAT_OFFSET);
const fromLocal = (l) => new Date(l.getTime() - VLAT_OFFSET);
const mins = (s) => +s.slice(0, 2) * 60 + +s.slice(3, 5);
const shortTime = (s) => s.replace(/^0(\d)/, "$1");
// Hours of the day of a local date (Monday first in the stored week); null on a day off.
const dayHours = (l) => (Array.isArray(S.hours) && S.hours.length === 7 ? S.hours : DEFAULT_HOURS)[(l.getUTCDay() + 6) % 7] || null;
const minuteOf = (l) => l.getUTCHours() * 60 + l.getUTCMinutes();
const isOpen = (l = local()) => { const h = dayHours(l); return !!h && minuteOf(l) >= mins(h.open) && minuteOf(l) < mins(h.close); };
const hhmm = (l) => String(l.getUTCHours()).padStart(2, "0") + ":" + String(l.getUTCMinutes()).padStart(2, "0");
const weekday = (l) => t(
  ["вс", "пн", "вт", "ср", "чт", "пт", "сб"],
  ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  ["周日", "周一", "周二", "周三", "周四", "周五", "周六"],
)[l.getUTCDay()];
function dayName(l) {
  const today = local(); today.setUTCHours(0, 0, 0, 0);
  const d = new Date(l); d.setUTCHours(0, 0, 0, 0);
  const diff = Math.round((d - today) / 864e5);
  return diff === 0 ? t("Сегодня", "Today", "今天") : diff === 1 ? t("Завтра", "Tomorrow", "明天")
    : weekday(d) + ` ${d.getUTCDate()}.${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
const pickupText = (iso) => { const l = local(new Date(iso)); return dayName(l).toLowerCase() + ", " + hhmm(l); };
function hoursStatus(now = local()) {
  if (isOpen(now)) {
    const close = shortTime(dayHours(now).close);
    return t(`Открыто до ${close}`, `Open until ${close}`, `营业至 ${close}`);
  }
  // The next opening: later today, tomorrow or on a weekday.
  for (let off = 0; off <= 7; off++) {
    const day = new Date(now); day.setUTCDate(day.getUTCDate() + off);
    const h = dayHours(day);
    if (!h || (off === 0 && minuteOf(now) >= mins(h.open))) continue;
    const at = shortTime(h.open);
    const when = off === 0 ? t(`в ${at}`, `at ${at}`, at)
      : off === 1 ? t(`завтра в ${at}`, `tomorrow at ${at}`, `明天 ${at}`)
      : t(`${weekday(day)} в ${at}`, `${weekday(day)} at ${at}`, `${weekday(day)} ${at}`);
    return t(`Закрыто · откроемся ${when}`, `Closed · opens ${when}`, `已打烊 · ${when} 开始营业`);
  }
  return t("Закрыто", "Closed", "已打烊");
}
/** Pre-order times by day from 30 minutes after opening to 15 minutes before closing. */
function slots(days = PREORDER_DAYS, leadMinutes = PREORDER_LEAD_MINUTES) {
  const now = local(), earliest = new Date(now.getTime() + leadMinutes * 6e4), out = [];
  for (let off = 0; off < days; off++) {
    const day = new Date(now); day.setUTCHours(0, 0, 0, 0); day.setUTCDate(day.getUTCDate() + off);
    const h = dayHours(day);
    if (!h) continue;
    const last = new Date(day.getTime() + (mins(h.close) - 15) * 6e4);
    const list = [];
    for (let s = new Date(day.getTime() + (mins(h.open) + 30) * 6e4); s <= last; s = new Date(s.getTime() + SLOT_MINUTES * 6e4)) {
      if (s >= earliest) list.push(s);
    }
    if (list.length) out.push(list);
  }
  return out;
}

// ── Supabase ────────────────────────────────────────────────────────────────
async function api(path, options) {
  try {
    return await request(path, options);
  } catch (error) {
    if (typeof error.text !== "string") throw error;
    const unavailable = error.text.match(/unavailable:([\w,:-]+)/);
    const message = error.text.match(/"message":"(closed|paused|bad_time|bad_phone|invalid_email|cake_preorder_required|cake_preorder_too_soon|insufficient_stock|delivery_preorder_only|delivery_paused|prepay_required|login_required|no_price|too_many|costs_more|pilot_pickup_only|pilot_counter_only|payment_expired|order_changed|sbp_unavailable|sbp_cancel_contact|omission_unavailable|diameter_unavailable)"/);
    error.code = unavailable ? "unavailable" : message?.[1] || String(error.status);
    if (unavailable) error.ids = unavailable[1].split(",");
    throw error;
  }
}
const rpc = (name, args, token, signal) => api("/rest/v1/rpc/" + name, { method: "POST", body: args, token, signal });

const sessionManager = createSessionManager(S, {
  onReplace(session) {
    if (session?.id !== S.session?.id) {
      restoreCart(session, S.session ? [] : S.cart);
      if (S.session) {
        S.checkout.comment = "";
        S.checkout.slot = S.checkout.error = null;
        S.checkout.later = false;
      }
    }
    S.discount = null;
    if (session) queueMicrotask(() => { void refreshDiscount(); void loadProfileDetails(); });
    avatar?.reset();
    S.role = null;
    S.guestMode = S.roleChecked = false;
    S.history = [];
    if (["history", "details"].includes(S.tab)) S.tab = "account";
    S.profileEdit = null;
    S.profileDetails = profileFlight = null;
    S.checkout.receiptEmail = null;
    S.account.openIn = null;
    S.showHistory = S.olderBusy = S.olderEnd = false;
    S.olderOrders = [];
    S.checkout.busy = false;
    S.checkout.sbpEarlyAccess = S.checkout.prepayRequired = false;
    setRef(null);
    setAccountMode("signin");
  },
  onExpire: render,
});
const { saveSession, token } = sessionManager;
const avatar = window.createAvatarEditor?.({
  t, session: sessionManager, userID: () => guestPhone() && S.session.id,
  render: () => { if (S.tab === "account") render(); }
});

async function checkStaffRole() {
  const generation = sessionManager.generation;
  try {
    const access = await token();
    if (!access || generation !== sessionManager.generation) return;
    const rows = await boundedRequest(signal => api("/rest/v1/staff?select=role", { token: access, signal }));
    if (generation !== sessionManager.generation) return;
    S.role = isStaffRole(rows[0]?.role) ? rows[0].role : null;
    S.roleChecked = true;
    if (S.role || S.tab === "account") render();
  } catch {}
}

// ── Menu ────────────────────────────────────────────────────────────────────
const allItems = (m) => m.sections.flatMap(s => s.categories.flatMap(c => c.items));
const isNewRow = (c) => c.created_at && (Date.now() - Date.parse(c.created_at)) < NEW_ITEM_DAYS * 864e5;
const RICH_JUICE = "rich-juice";
let sourceIds = new Map();
const catalogId = id => sourceIds.get(id) || id;
const isMochi = id => ["mochi", "c1795649043"].includes(catalogId(id));
const requiresFlavor = id => catalogId(id) === RICH_JUICE || isMochi(id);
const validFlavor = (item, id) => !!item?.flavors?.some(f => f.id === id);
const bottledDrinks = new Set([RICH_JUICE, "water-sparkling", "water-still", "rich-soda"]);
const privacyLink = () => `<a href="../privacy.html" target="_blank" rel="noopener" class="note" style="display:block;margin:12px 0;color:inherit">${t("Политика конфиденциальности", "Privacy policy", "隐私政策")}</a>`;
const itemSections = new WeakMap();
function inheritComponent(component, original) {
  component.weightGrams ??= original.weightGrams;
  if (!component.nutrition && original.nutrition) {
    component.nutrition = original.nutrition;
    component.estimated = original.estimated;
  }
}

/** Same merge as CafeMenu.merged in the apps: admin edits replace bundled items, new ones go to «Новинки». */
function merge() {
  const m = structuredClone(S.bundled);
  const bundledItems = new Map(allItems(S.bundled).map(i => [i.id, i]));
  sourceIds = new Map(S.custom.filter(r => r.id.startsWith("copy-") && r.item.catalogSourceId)
    .map(r => [r.id, r.item.catalogSourceId]));
  const custom = S.custom.map(row => {
    const item = structuredClone(row.item);
    const original = bundledItems.get(catalogId(row.id));
    for (const variant of item.variants || []) {
      const base = original?.variants.find(v => v.amount === variant.amount && v.unit === variant.unit
        && (v.milk ?? null) === (variant.milk ?? null));
      if (!base) continue;
      variant.nutritionWeightGrams ??= base.nutritionWeightGrams;
      variant.removableSauce ??= base.removableSauce;
      if (base.removableSauce?.name?.ru && variant.removableSauce?.name?.ru === base.removableSauce.name.ru) {
        inheritComponent(variant.removableSauce, base.removableSauce);
      }
      variant.removableIngredients ??= base.removableIngredients;
      for (const component of eligibleIngredients(variant)) {
        const original = eligibleIngredients(base).find(x => x.id === component.id);
        if (original) inheritComponent(component, original);
      }
      if (catalogId(item.id) === "bowl-tuna") {
        const sauce = base?.removableIngredients?.find(ingredient => ingredient.id === "kikkoman");
        if (sauce && !variant.removableIngredients?.some(ingredient => ingredient.id === sauce.id)) variant.removableIngredients.push(sauce);
      }
    }
    return { ...row, item };
  });
  const edit = Object.fromEntries(custom.filter(c => bundledItems.has(c.id)).map(c => [c.id, c]));
  const moved = [];
  const freshRows = [];
  for (const s of m.sections) for (const c of s.categories) {
    c.items = c.items.flatMap(item => {
      const e = edit[item.id];
      if (!e) return [item];
      if (e.item.hidden) return [];
      if (e.section_id !== s.id || e.category_id !== c.id) { moved.push(e); return []; }
      return [e.item];
    });
  }
  // Resolve moves before hiding the source folder.
  if (S.structure) {
    const categories = new Map(m.sections.flatMap(s => s.categories.map(c => [c.id, c.items])));
    m.sections = S.structure.sections.filter(s => !s.hidden).map(s => ({
      ...s, categories: s.categories.filter(c => !c.hidden).map(c => ({ ...c, items: categories.get(c.id) || [] }))
    }));
  }
  for (const c of [...custom.filter(c => !bundledItems.has(c.id)), ...moved]) {
    if (c.item.hidden) continue;
    const s = m.sections.find(s => s.id === c.section_id);
    if (!s || (S.structure && !s.categories.some(cat => cat.id === c.category_id))) continue;
    const fresh = !bundledItems.has(c.id) && isNewRow(c);
    if (fresh) freshRows.push(c);
    let cat = s.categories.find(x => x.id === (fresh ? "new" : c.category_id));
    if (!cat && fresh) { cat = { id: "new", title: { ru: "Новинки", en: "New" }, items: [] }; s.categories.unshift(cat); }
    (cat || s.categories[s.categories.length - 1]).items.push(c.item);
  }
  const customCategories = new Map(custom.map(row => [row.id, row.category_id]));
  for (const section of m.sections) for (const category of section.categories) for (const item of category.items) {
    itemSections.set(item, section.id);
    if (requiresFlavor(item.id)) item.flavors = (item.flavors || []).filter(f => !f.hidden);
    // Bottled drinks in older carts were stored as one piece.
    if (bottledDrinks.has(catalogId(item.id)) && item.variants.length === 1 && item.variants[0].unit === "ml") {
      for (const line of S.cart) {
        if (line.id !== item.id || line.amount !== 1 || line.milk || (line.unit && line.unit !== "pc")) continue;
        line.amount = item.variants[0].amount;
        if (line.unit === "pc") line.unit = "ml";
      }
    }
    const p = S.prices[item.id];
    if (p) for (const v of item.variants) if (p[v.amount] != null) v.price = p[v.amount];
    const whole = item.variants.find(v => v.unit === "cut" && v.amount === 1);
    if (whole && section.id === "desserts" && !hasNutrition(whole.nutrition)) {
      const slice = item.variants.filter(v => v.unit === "cut" && v.amount > 1 && hasNutrition(v.nutrition))
        .sort((a, b) => a.amount - b.amount)[0];
      if (slice) {
        whole.nutrition = multiplyNutrition(slice.nutrition, slice.amount);
        whole.nutritionEstimated = slice.nutritionEstimated;
        whole.per100 ??= slice.per100;
      }
    }
    if (!whole || section.id !== "desserts" || !CAKE_CATEGORIES.has(customCategories.get(item.id) || category.id) || CAKE_EXCLUSIONS.has(catalogId(item.id))) continue;
    const wholePrice = whole.price ?? item.price ?? null;
    for (const amount of CAKE_DIAMETERS) {
      if (item.variants.some(v => v.amount === amount)) continue;
      item.variants.push({ amount, unit: "diameter", price: wholePrice == null ? null : wholePrice * cakeMultiplier(amount),
        nutrition: multiplyNutrition(whole.nutrition, cakeMultiplier(amount)), per100: whole.per100,
        nutritionEstimated: whole.nutritionEstimated,
        nutritionWeightGrams: whole.nutritionWeightGrams ? whole.nutritionWeightGrams * cakeMultiplier(amount) : undefined,
        allergens: whole.allergens, mayContain: whole.mayContain });
    }
  }
  if (S.structure) m.sections = m.sections.filter(s => s.categories.some(c => c.items.length));
  S.menu = m;
  S.freshItems = freshRows.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).map(row => row.item);
}
let itemsOf = { menu: null, map: new Map() };
const findItem = (id) => {
  if (!S.menu) return undefined;
  if (itemsOf.menu !== S.menu) {
    const map = new Map();
    for (const i of allItems(S.menu)) if (!map.has(i.id)) map.set(i.id, i);
    itemsOf = { menu: S.menu, map };
  }
  return itemsOf.map.get(id);
};
const safeItemId = (id) => typeof id === "string" && /^[a-z0-9][a-z0-9_-]{0,99}$/i.test(id);
function openLinkedItem(id) {
  if (!safeItemId(id) || S.item || S.tab !== "menu") return;
  const item = findItem(id);
  if (item && !item.hidden) openItemDetail(item.id);
}
const itemPrice = (item, v) => v.price ?? (v.unit === "diameter" ? null : item.price ?? null);
// Stop-list by hand, and desserts counted on the counter that ran out (table stock).
const diameterStopKey = (id, amount) => `${id}:diameter:${amount}`;
function available(id, flavor, variant) {
  const flavorKey = flavor && id + ":" + flavor;
  if (S.stop.has(id) || (flavorKey && S.stop.has(flavorKey))) return false;
  if (isCakePreorder(variant)) return cakePreorderPrice(id, variant, flavor) != null && !S.stop.has(diameterStopKey(id, variant.amount));
  return S.stock[id]?.left_units !== 0 && (!flavorKey || S.stock[flavorKey]?.left_units !== 0);
}
const itemAvailable = (item) => offeredVariants(item).some(v => (item.flavors?.length || requiresFlavor(item.id))
  ? item.flavors?.some(f => available(item.id, f.id, v)) : available(item.id, null, v));
const photoIndex = createPhotoIndex(photos => {
  if (JSON.stringify(S.photos) === JSON.stringify(photos)) return;
  S.photos = photos;
  if (S.bundled) render();
});

const promoPhoto = (path, cls) => /^promo-posts\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.(?:jpe?g|png|webp)$/i.test(path)
  ? photoImage([path], "promo", "", cls) : "";

let promoRequest;
function loadPromoPosts(timeout = 8000) {
  if (promoRequest) return promoRequest;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  promoRequest = api("/rest/v1/promo_posts?select=*&published_at=not.is.null&order=published_at.desc",
    { signal: controller.signal }).then(posts => {
    if (!Array.isArray(posts)) return false;
    // The public database policy already checks publication against the server clock.
    const fresh = posts.filter(post => safeItemId(post?.id) && post.published_at);
    const changed = JSON.stringify(S.promoPosts) !== JSON.stringify(fresh);
    S.promoPosts = fresh;
    store.set("promoPosts", { posts: fresh, receivedAt: Date.now() });
    if (!fresh.some(post => post.id === S.promoPostId)) S.promoPostId = null;
    if (changed && S.bundled) render();
    if (!changed) syncPhotos($app);
    return true;
  }).catch(() => false).finally(() => { clearTimeout(timer); promoRequest = null; });
  return promoRequest;
}

// A cold connection can time out before the first price list arrives. Retry only
// missing catalog reads, and let a newer refresh supersede any older retries.
let catalogRevision = 0;
async function loadServer(missing = null, attempt = 0) {
  const revision = ++catalogRevision;
  const retry = new Set();
  const load = path => missing && !missing.has(path) ? null :
    boundedRequest(signal => api(path, { signal }), attempt ? 16000 : 8000).catch(error => {
      if (!error.status || error.status >= 500) retry.add(path);
      return null;
    });
  const [custom, prices, stop, settings, addons, promos, stock] = await Promise.all([
    load("/rest/v1/menu_items?select=*&order=created_at.asc"),
    load("/rest/v1/prices?select=item_id,amount,price"),
    load("/rest/v1/stoplist?select=item_id"),
    load("/rest/v1/settings?select=key,value&key=in.(orders_paused,phone_check,telegram_bot,hours,milk_extra,menu_structure)"),
    load("/rest/v1/addons?select=*&order=kind.asc,name.asc"),
    load("/rest/v1/promos?select=*&order=created_at.asc"),
    load("/rest/v1/stock?select=item_id,cut,left_units"),
  ]);
  if (revision !== catalogRevision) return;
  if (retry.size && attempt < 2) {
    setTimeout(async () => {
      if (revision !== catalogRevision || document.hidden) return;
      await loadServer(retry, attempt + 1);
      if (S.bundled) render();
    }, attempt ? 3000 : 1000);
  }
  if (promos) { S.promos = promos; store.set("promos", promos); }
  if (stock) S.stock = Object.fromEntries(stock.map(r => [r.item_id, r]));
  if (custom) { S.custom = custom; store.set("catalogRows", custom); }
  if (addons) { S.addons = addons; store.set("addons", addons); }
  if (prices) { S.prices = {}; for (const p of prices) (S.prices[p.item_id] ||= {})[p.amount] = p.price; }
  if (stop) { S.stop = new Set(stop.map(r => r.item_id)); store.set("stop", [...S.stop]); }
  if (settings) {
    const v = Object.fromEntries(settings.map(r => [r.key, r.value]));
    if (v.menu_structure?.version === 1 && Array.isArray(v.menu_structure.sections)
        && v.menu_structure.revision >= (S.structure?.revision || 0)) {
      S.structure = v.menu_structure;
      store.set("menuStructure", S.structure);
    }
    S.paused = v.orders_paused === true;
    if (v.milk_extra && typeof v.milk_extra === "object") { S.milkExtra = v.milk_extra; store.set("milkExtra", v.milk_extra); }
    if (Array.isArray(v.hours) && v.hours.length === 7) { S.hours = v.hours; store.set("hours", v.hours); }
    S.bot = v.phone_check === true && typeof v.telegram_bot === "string" ? v.telegram_bot : null;
  }
  if (S.bundled) merge();
}

// ── Cart ────────────────────────────────────────────────────────────────────
const omissionIds = (line) => Array.isArray(line.omissions) ? [...new Set(line.omissions.filter(id => typeof id === "string"))].sort() : [];
const lineKey = (l) => JSON.stringify([l.id, l.amount, l.milk || null, l.flavor || null, [...(l.addons || [])].sort(), l.noSauce === true,
  omissionIds(l), l.unit === "diameter" ? l.unit : null, l.temperature || null, l.diluteIce ?? null, l.noSyrup === true, l.replacementSyrup?.id || null]);
const eligibleIngredients = (v) => Array.isArray(v?.removableIngredients) ? v.removableIngredients : [];
const selectedIngredients = (v, selection) => {
  const ids = omissionIds(selection);
  return eligibleIngredients(v).filter(ingredient => ids.includes(ingredient.id));
};
const isDeliveryCheckout = (checkout = S.checkout) => OFFER_DELIVERY && checkout.fulfillment === "delivery";
const usesQrPayment = c => isDeliveryCheckout(c) || c.prepayRequired || (SHOW_OPTIONAL_SBP && c.sbpEarlyAccess);
// Built once per menu: every price asks for it (promotions, add-ons).
let categoryOf = { menu: null, map: {} };
function itemCategory(id) {
  if (categoryOf.menu !== S.menu) {
    const map = {};
    for (const s of S.menu?.sections || []) for (const c of s.categories) if (c.id !== "new") for (const i of c.items) map[i.id] ??= c.id;
    for (const c of S.custom) map[c.id] = c.category_id;
    categoryOf = { menu: S.menu, map };
  }
  return categoryOf.map[id];
}
// "-item:<id>" leaves a drink out of a whole category (no syrup in an espresso).
const normalizedAddonName = (name) => (name || "").toLowerCase().replace(/ё/g, "е").trim();
const addonGroup = (kind) => {
  const word = normalizedAddonName(kind).split(/\s+/, 1)[0];
  if (["сироп", "сиропы", "syrup", "syrups"].includes(word)) return 0;
  if (["кордиал", "кордиалы", "cordial", "cordials"].includes(word)) return 2;
  return 1;
};
const ADDON_GROUP_NAMES = [["Сиропы", "Syrups", "糖浆"], ["Другие добавки", "Other add-ons", "其他加料"], ["Кордиалы", "Cordials", "风味浓缩液"]];
const addonNames = (a) => [normalizedAddonName(a.name), normalizedAddonName(a.name_en)];
const freeKitchenAddon = (a) => a.price === 0 && addonNames(a).some(name => ["корица", "сахар", "cinnamon", "sugar"].includes(name));
const syrupPriority = (a) => {
  const names = addonNames(a);
  if (names.some(name => ["карамель", "caramel"].includes(name))) return 0;
  if (names.some(name => ["соленая карамель", "salted caramel"].includes(name))) return 1;
  return 2;
};
const sortSyrups = (a, b) => syrupPriority(a) - syrupPriority(b) || a.name.localeCompare(b.name);
const sortAddons = (a, b) => addonGroup(a.kind) - addonGroup(b.kind)
  || (addonGroup(a.kind) === 0 ? sortSyrups(a, b) : a.name.localeCompare(b.name));
const addonGroupTitle = (group) => ADDON_GROUP_NAMES[group][S.lang === "ru" ? 0 : S.lang === "zh" ? 2 : 1];
const addonGroupTitles = (list) => [...new Set(list.map(a => addonGroupTitle(addonGroup(a.kind))))];
const addonsFor = (item) => S.addons.filter(a => !a.hidden && !a.targets.includes("-item:" + item.id)
    && (a.targets.includes("item:" + item.id) || a.targets.includes("cat:" + itemCategory(item.id))))
  .sort(sortAddons);
const addonsOf = (l) => (l.addons || []).map(id => S.addons.find(a => a.id === id && !a.hidden)).filter(Boolean);
const kitchenExtras = {
  "kitchen-rice": { image: "rice", zh: "米饭 · 150 克" },
  "kitchen-shrimp": { image: "shrimp", zh: "虾仁 · 60 克" },
  "kitchen-salmon": { image: "salmon", zh: "三文鱼 · 50 克" },
  "kitchen-bread": { image: "bread", zh: "面包 · 1 片" },
  "kitchen-egg": { image: "egg", zh: "鸡蛋 · 1 个" },
  "kitchen-avocado": { image: "avocado", zh: "牛油果 · 80 克" },
  "kitchen-bacon": { image: "bacon", zh: "培根 · 50 克" },
};
function localizedAddonName(a, lang) {
  const key = (a.name || "").trim().toLowerCase();
  const zh = a.name_zh || kitchenExtras[a.id]?.zh || window.addonZh?.[key] || window.addonZh?.[normalizedAddonName(key)];
  return translated({ ru: a.name, en: a.name_en, zh }, lang);
}
const addonName = (a) => localizedAddonName(a, S.lang);
const addonSeparator = () => t(", ", ", ", "、");
const kitchenExtra = a => a.kind === "Кухня";
const kitchenPriority = {
  breakfast: ["egg", "bacon", "avocado", "salmon"], salads: ["avocado", "shrimp", "salmon"],
  poke: ["avocado", "shrimp", "salmon"], soups: ["bread", "rice"], pasta: ["bread", "shrimp"], mains: ["rice"],
};
function renderKitchenExtras(item, offered, selection) {
  const first = kitchenPriority[itemCategory(item.id)] || [];
  const rank = a => { const i = first.indexOf(a.id.slice(8)); return i < 0 ? first.length : i; };
  const options = offered.filter(a => a.id !== "kitchen-egg" || !omissionIds(selection).includes("egg"));
  if (!options.length) return "";
  return `<section class="kitchen-extras" aria-labelledby="extra-title">
    <h4 class="label" id="extra-title">${t("Добавить к блюду", "Add to your dish", "加配菜")}</h4>
    <p class="note">${t("Можно выбрать несколько. Вес и КБЖУ указаны без добавок.", "Choose any extras. Weight and nutrition exclude extras.", "可多选。重量和营养值不含配菜。")}</p>
    <div class="extra-grid">${options.sort((a, b) => rank(a) - rank(b)).map(a => {
      const [title, portion] = addonName(a).split(/\s+·\s+(.+)/);
      const image = kitchenExtras[a.id]?.image;
      const on = !!selection.addons?.includes(a.id);
      return `<button class="dish-extra" data-dish-extra="${esc(a.id)}" aria-pressed="${on}">
        ${image ? `<img class="extra-icon" src="./addons/addon_${image}.png" alt="">` : ""}
        <span class="extra-copy"><b>${esc(title)}</b>${portion ? `<span>${esc(portion)}</span>` : ""}</span>
        <strong>${addonPrice(a)}</strong><span class="extra-mark" aria-hidden="true">${on ? "✓" : "+"}</span>
      </button>`;
    }).join("")}</div></section>`;
}
const addonPrice = (a) => a.price === 0 ? t("бесплатно", "free", "免费") : "+" + price(a.price);
const DEFAULT_DRINK_TEMPERATURE = new Map([
  ["americano", "hot"], ["cappuccino", "hot"], ["latte", "hot"],
  ["bumble-orange", "cold"], ["bumble-cherry", "cold"],
]);
const DRINK_TEMPERATURE_NAMES = {
  hot: { ru: "Горячий", en: "Hot", zh: "热饮" },
  cold: { ru: "Холодный", en: "Cold", zh: "冷饮" },
};
const BUMBLE_SYRUPS = new Map([
  ["bumble-orange", { ru: "Карамельный", en: "Caramel", zh: "焦糖" }],
  ["bumble-cherry", { ru: "Вишнёвый", en: "Cherry", zh: "樱桃" }],
]);
const drinkTemperature = (id, selection) => DEFAULT_DRINK_TEMPERATURE.has(catalogId(id))
  ? (["hot", "cold"].includes(selection.temperature) ? selection.temperature : DEFAULT_DRINK_TEMPERATURE.get(catalogId(id))) : null;
const needsIceAnswer = (id, temperature) => catalogId(id) === "tea-bag" || (catalogId(id) === "americano" && temperature === "hot");
const replacementSyrups = () => S.addons.filter(a => !a.hidden && addonGroup(a.kind) === 0)
  .sort(sortSyrups);
const NO_SYRUP_NAME = { ru: "Без сиропа", en: "No syrup", zh: "不加糖浆" };

function drinkSummary(line, language = S.lang) {
  const temperature = translated(DRINK_TEMPERATURE_NAMES[line.temperature], language);
  let ice = "";
  if (line.diluteIce === true) ice = translated({ ru: "Разбавить льдом", en: "Dilute with ice", zh: "加冰稀释" }, language);
  if (line.diluteIce === false) ice = translated({ ru: "Без льда", en: "No ice", zh: "不加冰" }, language);
  let syrup = "";
  if (line.noSyrup === true) syrup = translated(NO_SYRUP_NAME, language);
  else if (line.replacementSyrup?.name) {
    const name = localizedAddonName(line.replacementSyrup, language);
    syrup = translated({ ru: `Сироп: ${name} (замена)`, en: `Syrup: ${name} (replacement)`, zh: `糖浆：${name}（替换）` }, language);
  }
  return [temperature, ice, syrup].filter(Boolean).join(" · ");
}
/** Search in a long list: what contains the words typed (name or kind: «сироп» lists all syrups), otherwise what is
 *  close — a typo or another ending («карамел», «кормель» → «Солёная карамель»). */
function searchAddons(list, query) {
  const norm = (s) => (s || "").toLowerCase().replace(/ё/g, "е").trim();
  const words = (s) => norm(s).split(/[^\p{L}\d]+/u).filter(Boolean);
  const typed = norm(query);
  if (!typed) return { found: list, similar: false };
  // «karamel» typed on a Latin keyboard → «карамел».
  const latin = [["shch", "щ"], ["sch", "щ"], ["ch", "ч"], ["sh", "ш"], ["zh", "ж"], ["kh", "х"], ["ts", "ц"], ["yu", "ю"], ["ya", "я"], ["yo", "е"],
    ["a", "а"], ["b", "б"], ["v", "в"], ["g", "г"], ["d", "д"], ["e", "е"], ["z", "з"], ["i", "и"], ["y", "ы"], ["k", "к"], ["l", "л"], ["m", "м"],
    ["n", "н"], ["o", "о"], ["p", "п"], ["r", "р"], ["s", "с"], ["t", "т"], ["u", "у"], ["f", "ф"], ["h", "х"], ["c", "к"], ["w", "в"], ["x", "кс"], ["j", "й"], ["q", "к"]];
  const cyr = latin.reduce((s, [l, c]) => s.split(l).join(c), typed);
  if (cyr !== typed) {
    const a = findAddons(list, typed, norm, words);
    if (a.found.length && !a.similar) return a;
    const b = findAddons(list, cyr, norm, words);
    return b.found.length ? b : a;
  }
  return findAddons(list, typed, norm, words);
}
function findAddons(list, q, norm, words) {
  const searchText = (a) => [a.name, a.name_en, localizedAddonName(a, "zh"), a.kind, ...ADDON_GROUP_NAMES[addonGroup(a.kind)],
    a.price === 0 ? "бесплатно free 免费加料" : ""].join(" ");
  const exact = list.filter(a => words(q).every(w => norm(searchText(a)).includes(w)));
  if (exact.length) return { found: exact, similar: false };
  const dist = (a, b) => { const d = [...Array(b.length + 1).keys()];
    for (let i = 1; i <= a.length; i++) { let prev = d[0]; d[0] = i;
      for (let j = 1; j <= b.length; j++) { const cur = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; } }
    return d[b.length]; };
  const close = (q, w) => q.length < 3 ? w.startsWith(q) : w.startsWith(q.slice(0, 4)) || (w.length >= 4 && q.startsWith(w.slice(0, 4)))
    || Math.min(dist(q, w.slice(0, q.length + 1)), dist(q, w)) <= (q.length <= 5 ? 1 : 2);
  return { found: list.filter(a => { const ns = words(searchText(a)); return words(q).every(w => ns.some(n => close(w, n))); }), similar: true };
}
function resolve(l) {
  const item = findItem(l.id); if (!item) return null;
  if (requiresFlavor(l.id) && !validFlavor(item, l.flavor)) return null;
  const v = item.variants.find(v => v.amount === l.amount && (v.milk || null) === (l.milk || null) && (!l.unit || v.unit === l.unit));
  if (v) return { item, v };
  return l.unit === "diameter" ? { item, v: { amount: l.amount, unit: l.unit } } : null;
}
function missingKitchenAddon(line) {
  if (!line.addons?.length) return false;
  const offered = addonsFor({ id: line.id });
  return line.addons.some(id => (id.startsWith("kitchen-") || S.addons.some(a => a.id === id && kitchenExtra(a)))
    && !offered.some(a => a.id === id));
}
function cartLineAvailable(line) {
  const variant = resolve(line)?.v;
  if (missingKitchenAddon(line)) return false;
  if (!variant && (S.structure || requiresFlavor(line.id) || line.id.startsWith("copy-"))) return false;
  return (line.unit !== "diameter" || !!variant) && !cartPreparationChanged(line, variant) && available(line.id, line.flavor, variant);
}
async function refreshFlavorsForOrder() {
  const ids = [...new Set(S.cart.map(l => l.id).filter(requiresFlavor))];
  if (!ids.length) return;
  const cart = JSON.stringify(S.cart);
  const filter = ids.length === 1 ? "eq." + ids[0] : "in.(" + ids.join(",") + ")";
  const rows = await boundedRequest(signal => api("/rest/v1/menu_items?id=" + filter + "&select=*", { signal }));
  S.custom = S.custom.filter(row => !ids.includes(row.id)).concat(rows);
  merge();
  if (cart !== JSON.stringify(S.cart)) throw { code: "order_changed" };
  if (S.cart.some(l => isMochi(l.id) && !cartLineAvailable(l))) throw { code: "mochi_removed" };
  if (S.cart.some(l => catalogId(l.id) === RICH_JUICE && !cartLineAvailable(l))) throw { code: "flavor_removed" };
}
function cartPreparationChanged(line, variant) {
  const ids = omissionIds(line);
  return (line.noSauce === true && !variant?.removableSauce) || ids.length !== selectedIngredients(variant, line).length;
}
function draftVariant(item, draft) {
  return offeredVariants(item).find(v => v.amount === draft.size && (v.milk || null) === draft.milk) || defVariant(item);
}
// The controls repeat the exact recipe last chosen, without reordering the receipt.
const touchedLines = new WeakMap();
let touchOrder = 0;
// Keep one durable revision and any unacknowledged mutation with the account's local draft.
// An anonymous basket stays on this device. Only recipe choices travel to the server.
let cartState, cartTimer, cartFlight;
function sharedLines() {
  return S.cart.map(line => {
    const {id, amount, quantity, milk, flavor, addons, noSauce, omissions, temperature,
      diluteIce, noSyrup, replacementSyrup} = line;
    return {id, amount, quantity, milk, flavor, addons, noSauce, omissions, temperature,
      diluteIce, noSyrup, replacementSyrup, unit: line.unit === "diameter" ? line.unit : undefined,
      addedOrder: touchedLines.get(line)};
  });
}
function unpackCart(lines) {
  if (!Array.isArray(lines)) return [];
  return lines.filter(l => typeof l?.id === "string" && Number.isInteger(l.quantity) && l.quantity > 0 && l.quantity <= 20)
    .map(({ item_comment, addedOrder, ...line }) => {
      if (Number.isSafeInteger(addedOrder)) {
        touchOrder = Math.max(touchOrder, addedOrder);
        touchedLines.set(line, addedOrder);
      }
      // Native clients can omit empty arrays and use explicit units for ordinary portions.
      if (line.unit !== "diameter") delete line.unit;
      line.addons = (line.addons || []).slice().sort();
      return line;
    });
}
const cartSignature = lines => JSON.stringify(lines.map(l => [lineKey(l), l.quantity]));
function loadCart(session) {
  const raw = store.get(cartKey(session), []);
  const saved = raw && Array.isArray(raw.lines) && Array.isArray(raw.base) ? raw : null;
  cartState = saved ? {revision:saved.revision, epoch:saved.epoch, base:saved.base, pending:saved.pending}
    : {revision:0, epoch:-1, base:[], pending:null};
  S.cart = unpackCart(saved ? saved.lines : raw);
}
function persistCart(session = S.session) {
  const lines = sharedLines();
  if (!lines.length) S.checkout.receiptEmail = null;
  store.set(cartKey(session), session?.id ? { ...cartState, lines } : lines.length ? lines : null);
}
function saveCart(session = S.session) {
  persistCart(session);
  if (session?.id) scheduleCartSync(180);
}
function scheduleCartSync(ms = 0) {
  clearTimeout(cartTimer);
  cartTimer = setTimeout(() => {
    if (S.session?.id && !S.checkout.busy) void synchronizeCart().catch(() => {});
  }, ms);
}
function mergeServing(line) {
  const key = lineKey(line);
  const same = S.cart.find(l => l.quantity + line.quantity <= 20 && lineKey(l) === key);
  if (same) same.quantity += line.quantity; else S.cart.push(line);
  touchedLines.set(same || line, ++touchOrder);
  return same || line;
}
function restoreCart(session, anonymous) {
  clearTimeout(cartTimer);
  cartFlight = null;
  loadCart(session);
  if (!session?.id) return;
  if (anonymous.length) {
    // The anonymous selection made immediately before login is new, even for a previously used account.
    const latest = anonymous.reduce((a, b) => (touchedLines.get(a) || 0) > (touchedLines.get(b) || 0) ? a : b);
    let last;
    for (const line of anonymous) {
      const merged = mergeServing(line);
      if (line === latest) last = merged;
    }
    touchedLines.set(last, ++touchOrder);
    persistCart(session);
    store.set("cart", null);
  }
  scheduleCartSync();
}

// Replay only edits made while the server was answering. Never upload an old snapshot after checkout.
function applyCartReply(reply, sent) {
  const before = cartSignature(S.cart);
  const changes = new Map();
  function count(line, direction) {
    const key = lineKey(line), change = changes.get(key) || {delta:0};
    change.delta += direction * line.quantity;
    change.line = line;
    changes.set(key, change);
  }
  sent.forEach(l => count(l, -1));
  S.cart.forEach(l => count(l, 1));
  S.cart = unpackCart(reply.lines);
  for (let {line, delta} of changes.values()) {
    while (delta > 0) {
      const quantity = Math.min(delta, 20);
      mergeServing({...line, quantity});
      delta -= quantity;
    }
    for (let i = S.cart.length - 1; i >= 0 && delta < 0; i--) {
      if (lineKey(S.cart[i]) !== lineKey(line)) continue;
      const removed = Math.min(-delta, S.cart[i].quantity);
      S.cart[i].quantity -= removed;
      if (!S.cart[i].quantity) S.cart.splice(i, 1);
      delta += removed;
    }
  }
  cartState = {revision:reply.revision, epoch:reply.epoch, base:reply.lines, pending:null};
  persistCart();
  if (cartSignature(S.cart) !== before && S.bundled && !S.checkout.busy) render();
}
function synchronizeCart() {
  if (cartFlight) return cartFlight;
  const account = S.session?.id, generation = sessionManager.generation;
  const current = () => account && S.session?.id === account && generation === sessionManager.generation;
  const run = async () => {
    const access = await token();
    if (!access || !current()) throw {code:"auth_unavailable"};
    for (let pass = 0; pass < 3; pass++) {
      if (!cartState.pending && cartSignature(S.cart) !== cartSignature(cartState.base)) {
        cartState.pending = {p_revision:cartState.revision, p_epoch:cartState.epoch,
          p_base:cartState.base, p_lines:sharedLines(), p_mutation:crypto.randomUUID()};
        persistCart();
      }
      const request = cartState.pending, sent = request?.p_lines || sharedLines();
      // A small edit can finish uploading even if the guest closes this tab.
      const keepalive = !!request && new Blob([JSON.stringify(request)]).size < 60000;
      let reply;
      try {
        reply = await boundedRequest(signal => api("/rest/v1/rpc/sync_cart",
          {method:"POST", body:request || {}, token:access, signal, keepalive}));
      } catch (error) {
        if (current() && request && cartState.pending === request && /invalid_cart/.test(error.text)) {
          cartState.pending = null;
          persistCart();
        }
        throw error;
      }
      if (!current()) throw {code:"auth_unavailable"};
      if (!Array.isArray(reply?.lines) || !Number.isSafeInteger(reply.revision) || !Number.isSafeInteger(reply.epoch))
        throw {code:"auth_unavailable"};
      if (reply.revision < cartState.revision) return;
      // An order or clear on another device supersedes the entire offline draft,
      // including further changes made while the first mutation awaited a retry.
      const ownClear = request && reply.applied && !sent.length && reply.epoch === cartState.epoch + 1;
      const obsolete = cartState.epoch >= 0 && reply.epoch > cartState.epoch && !ownClear;
      if (request || reply.revision !== cartState.revision || cartState.epoch < 0)
        applyCartReply(reply, obsolete ? sharedLines() : sent);
      if (cartSignature(S.cart) === cartSignature(cartState.base)) return;
    }
    throw {code:"order_changed"};
  };
  const flight = run().finally(() => { if (cartFlight === flight) cartFlight = null; });
  cartFlight = flight;
  return flight;
}
restoreCart(S.session, S.session ? unpackCart(store.get("cart", [])) : []);

function lastCartLine(id, key) {
  let last;
  for (const line of S.cart) {
    if (id && line.id !== id) continue;
    if (key && lineKey(line) !== key) continue;
    if (!last || (touchedLines.get(line) || 0) >= (touchedLines.get(last) || 0)) last = line;
  }
  return last;
}
// Menu "+" always picks a standard serving, independent of any customized order.
function quickServing(item) {
  const variants = offeredVariants(item);
  const smallest = Math.min(...variants.filter(v => v.unit === "ml").map(v => v.amount));
  const v = defaultSlice(item)
    || variants.find(v => v.unit === "ml" && v.amount === smallest && (!v.milk || v.milk === "regular"))
    || (variants.length === 1 && !["ml", "cut", "diameter"].includes(variants[0].unit) ? variants[0] : null);
  if (!v) return null;
  const matcha = catalogId(item.id) === "matcha-latte";
  const flavor = item.flavors?.find(f => !f.hidden && (!matcha || f.id === "green") && available(item.id, f.id, v))?.id;
  if (!flavor && (matcha || item.flavors?.length || requiresFlavor(item.id))) return null;
  const selection = { diluteIce: false };
  // Orange Bumble already includes caramel. For cherry it replaces the syrup for free.
  if (catalogId(item.id) === "bumble-cherry") {
    const caramel = replacementSyrups().find(a => [a.name, a.name_en].some(name => /^(карамель|caramel)$/iu.test(name?.trim())));
    if (!caramel) return null;
    selection.syrupId = caramel.id;
  }
  return { v, line: cartServing(item, v, 1, flavor, [], selection) };
}
function cartServing(item, v, quantity, flavor, addons, selection) {
  if (requiresFlavor(item.id) && !validFlavor(item, flavor)) return;
  const temperature = drinkTemperature(item.id, selection);
  const askIce = needsIceAnswer(item.id, temperature);
  if (askIce && typeof selection.diluteIce !== "boolean") return;
  const bumble = BUMBLE_SYRUPS.has(catalogId(item.id)), noSyrup = bumble && selection.noSyrup === true;
  const syrup = bumble && !noSyrup && replacementSyrups().find(a => a.id === selection.syrupId);
  return { id: item.id, amount: v.amount, milk: v.milk || null, flavor: flavor || null, quantity, addons: [...new Set(addons)].sort(),
    ...(v.unit === "diameter" ? { unit: v.unit, name: item.name } : {}),
    ...(temperature ? { temperature } : {}),
    ...(askIce ? { diluteIce: selection.diluteIce } : {}),
    ...(noSyrup ? { noSyrup: true } : {}),
    ...(syrup ? { replacementSyrup: { id: syrup.id, name: syrup.name, name_en: syrup.name_en, name_zh: syrup.name_zh } } : {}),
    noSauce: selection.noSauce === true && !!v.removableSauce,
    omissions: selectedIngredients(v, selection).map(ingredient => ingredient.id) };
}
function addToCart(item, v, quantity, flavor, addons = [], selection = {}) {
  return addServing(cartServing(item, v, quantity, flavor, addons, selection));
}
function addServing(line) {
  if (!line) return;
  const added = mergeServing(line);
  saveCart();
  return added;
}
const cartCount = () => S.cart.reduce((a, l) => a + l.quantity, 0);
const hasCakePreorder = () => S.cart.some(isCakePreorder);
const variantCartCount = (item, variant, flavor) => S.cart.reduce((count, line) => count + (
  line.id === item.id && line.amount === variant.amount && (line.milk || null) === (variant.milk || null)
    && (line.flavor || null) === (flavor || null) ? line.quantity : 0), 0);
const cartUnits = (quantity) => t(`${quantity} шт.`, `${quantity} ${quantity === 1 ? "item" : "items"}`);
const NUTRIENTS = ["kcal", "protein", "fat", "carbs"];
const hasNutrition = n => n && NUTRIENTS.every(key => Number.isFinite(n[key]));
const multiplyNutrition = (n, factor) => hasNutrition(n)
  ? Object.fromEntries(NUTRIENTS.map(key => [key, n[key] * factor])) : null;
function meanNutrition(values) {
  if (!values.length) return null;
  const result = Object.fromEntries(NUTRIENTS.map(key => [key,
    values.reduce((sum, n) => sum + n[key], 0) / values.length]));
  result.kcal = Math.round(result.kcal);
  return result;
}
function nutritionSource(item, variant, flavor, preview = false) {
  const flavors = item?.flavors?.filter(f => !f.hidden) || [];
  if (!isMochi(item?.id) && !flavors.some(f => hasNutrition(f.nutrition) || hasNutrition(f.per100))) return variant;
  if (flavor || !preview) return flavors.find(f => f.id === flavor);
  if (flavors.length <= 1) return flavors[0];
  const known = flavors.map(f => f.nutrition).filter(hasNutrition);
  return { nutrition: meanNutrition(known), per100: meanNutrition(flavors.map(f => f.per100).filter(hasNutrition)),
    average: true, partial: known.length < flavors.length };
}
function missingNutrition(item) {
  switch (itemSections.get(item)) {
    case "kitchen": return t("КБЖУ уточняется у повара", "Checking nutrition with the chef", "正在向厨师确认营养信息");
    case "desserts": return t("КБЖУ уточняется у кондитера", "Checking nutrition with the pastry chef", "正在向甜点师确认营养信息");
    case "bar": return t("КБЖУ уточняется у бариста", "Checking nutrition with the barista", "正在向咖啡师确认营养信息");
    default: return t("КБЖУ уточняется", "Checking nutrition", "正在确认营养信息");
  }
}
const withoutSauce = (sauceName) => t("Без соуса", "No sauce") + (L(sauceName) ? " · " + L(sauceName) : "");
function excludedComponents(variant, selection) {
  const ingredients = selectedIngredients(variant, selection);
  return selection.noSauce === true && variant?.removableSauce ? [variant.removableSauce, ...ingredients] : ingredients;
}
function portionNutrition(source, excluded) {
  const base = source?.nutrition;
  if (!hasNutrition(base) || excluded.some(component => !hasNutrition(component.nutrition))) return null;
  return Object.fromEntries(NUTRIENTS.map(key => [key, Math.max(0, excluded.reduce((left, component) => left - component.nutrition[key], base[key]))]));
}
function servingGrams(v, source, excluded = []) {
  const weight = source?.nutritionWeightGrams ?? v.nutritionWeightGrams ?? (v.unit === "g" ? v.amount : null);
  if (!weight || excluded.some(c => !(c.weightGrams > 0))) return null;
  const grams = excluded.reduce((left, c) => left - c.weightGrams, weight);
  return grams > 0 ? grams : null;
}
function portionLabel(v, source, excluded = []) {
  const grams = servingGrams(v, source, excluded);
  const size = v.unit === "cut" ? cutText(v.amount) : v.unit === "diameter" ? diameterText(v.amount)
    : v.unit === "g" ? "" : v.amount + " " + unit(v.unit);
  return [size, grams && Math.round(grams) + " " + unit("g")].filter(Boolean).join(" · ");
}
function perHundred(variant, source, portion, excluded) {
  if (!excluded.length && hasNutrition(source?.per100)) return source.per100;
  const grams = servingGrams(variant, source, excluded);
  if (!portion || !grams) return null;
  const result = Object.fromEntries(NUTRIENTS.map(k => [k, portion[k] * 100 / grams]));
  result.kcal = Math.round(result.kcal);
  return result;
}
function cartNutrition() {
  let incomplete = false, estimate = false, count = 0;
  const total = { kcal: 0, protein: 0, fat: 0, carbs: 0 };
  for (const l of S.cart) {
    const { item, v: variant } = resolve(l) || {};
    const excluded = excludedComponents(variant, l);
    const portion = portionNutrition(nutritionSource(item, variant, l.flavor), excluded);
    if (!portion) { incomplete = true; continue; }
    count++;
    estimate ||= excluded.length > 0 || variant?.nutritionEstimated === true;
    for (const key of NUTRIENTS) total[key] += portion[key] * l.quantity;
  }
  if (!count) return null;
  total.kcal = Math.round(total.kcal);
  return { total, incomplete, estimate };
}
// These two choices are not part of the server's allowlist of ingredient IDs.
const sauceNotes = new Map([
  ["bowl-tuna:kikkoman", "Без соуса Кикоман"],
  ["c1794787945:casserole-sauce", "Без сметанного соуса"],
]);
function orderLines() {
  return S.cart.map(l => {
    const r = resolve(l); if (!r) return null;
    const f = r.item.flavors?.find(f => f.id === l.flavor);
    const notes = [drinkSummary(l, "ru")], omissions = [];
    for (const ingredient of selectedIngredients(r.v, l)) {
      const note = sauceNotes.get(l.id + ":" + ingredient.id);
      if (note) notes.push(note); else omissions.push(ingredient.id);
    }
    const preparation = notes.filter(Boolean).join(" · ");
    return { item_id: r.item.id, title: r.item.name.ru, amount: r.v.amount, unit: r.v.unit,
      milk: r.v.milk && r.v.milk !== "regular" ? MILKS[r.v.milk][0] : null, flavor_id: f?.id || null, flavor: f?.name.ru || null,
      quantity: l.quantity, price: unitPrice(l, r),
      ...(l.noSauce === true && r.v.removableSauce ? { no_sauce: true } : {}),
      ...(omissions.length ? { omissions } : {}),
      ...(preparation ? { item_comment: preparation } : {}),
      addons: addonsOf(l).map(a => ({ id: a.id, name: a.name, price: a.price })) };
  }).filter(Boolean);
}
// Personal prices are only kept for the current signed-in account, never in shared catalog storage.
let discountRequest = 0;
const ownerOrder = () => Boolean(S.session && S.discount?.owner && S.role === "admin" && S.guestMode);
const personalCheckout = () => Boolean(guestPhone() || ownerOrder());
const checkoutName = () => S.session?.name?.trim() || (ownerOrder() ? "Владелец" : "Гость");
async function refreshDiscount(checkout = false) {
  if (!S.session) return;
  const generation = sessionManager.generation, seq = ++discountRequest;
  try {
    const access = await token();
    if (generation !== sessionManager.generation || seq !== discountRequest) return;
    if (!access) throw new Error();
    const row = await boundedRequest(signal => rpc("my_discount", {}, access, signal));
    if (generation !== sessionManager.generation || seq !== discountRequest) return;
    const discount = row?.owner === true && row.percent === 100 && row.target === "all"
      ? { personal: true, owner: true, percent: 100, target: "all" }
      : Number.isInteger(row?.percent) && row.percent > 0 && row.percent <= 90 && typeof row.target === "string"
      ? { personal: true, percent: row.percent, target: row.target } : null;
    if (S.discount?.percent === discount?.percent && S.discount?.target === discount?.target) return;
    S.discount = discount;
    if (!checkout && S.bundled) render();
  } catch (error) {
    if (checkout && generation === sessionManager.generation) throw Object.assign(new Error(), { code: "auth_unavailable" });
  }
}

const promoOn = (p, l) => p.active && p.days.includes((l.getUTCDay() + 6) % 7 + 1) && minuteOf(l) >= mins(p.start_time)
  && (p.id !== "dad-desserts-evening" || isOpen(l))
  && (p.end_time == null ? isOpen(l) : minuteOf(l) < mins(p.end_time)) && (!p.until_date || l.toISOString().slice(0, 10) <= p.until_date);
const canOrderNow = c => !isDeliveryCheckout(c) && !hasCakePreorder() && isOpen();
const preorderCart = () => S.checkout.later || !canOrderNow(S.checkout);
function promoTargets(p, item, cat, section) {
  return !p.targets.includes("-item:" + item.id) &&
    (p.targets.includes("item:" + item.id) || p.targets.includes(cat) || p.targets.includes(section));
}
function eveningPreorderNotice() {
  const now = local();
  if (now.getUTCHours() !== 20) return false;
  const offer = S.promos.find(p => p.id === "dad-desserts-evening" && promoOn(p, now));
  return !!offer && S.cart.some(line => {
    const item = resolve(line)?.item;
    return item && itemSections.get(item) === "desserts" &&
      promoTargets(offer, item, "cat:" + itemCategory(item.id), "section:desserts");
  });
}
function promoFor(item, inCart = false) {
  const now = local(), cat = "cat:" + itemCategory(item.id), section = "section:" + itemSections.get(item);
  const personal = inCart && personalCheckout() && S.discount && (!S.discount.owner || ownerOrder()) && ["all", cat, section].includes(S.discount.target) ? S.discount : null;
  if (inCart && preorderCart()) return personal;
  const best = S.promos.filter(p => promoOn(p, now) && promoTargets(p, item, cat, section))
    .sort((a, b) => b.percent - a.percent || String(a.created_at).localeCompare(String(b.created_at)) || a.id.localeCompare(b.id))[0];
  return !best || personal?.percent >= best.percent ? personal : best;
}
const promoTitle = p => p.personal ? t("Ваша скидка", "Your discount", "专属折扣")
  : S.lang === "zh" && p.id === "dad-desserts-evening" ? "晚间甜点优惠" : S.lang !== "ru" && p.title_en ? p.title_en : p.title;
function discountScope(target) {
  if (target === "all") return t("На всё меню", "Entire menu", "全部菜单");
  const [kind, id] = target.split(":");
  const sections = S.structure?.sections || S.bundled?.sections || [];
  const group = (kind === "section" ? sections : sections.flatMap(s => s.categories)).find(g => g.id === id);
  return L(group?.title) || t("Выбранные позиции", "Selected items", "指定商品");
}
function promoHours(p) {
  const from = shortTime(p.start_time.slice(0, 5)), to = p.end_time && shortTime(p.end_time.slice(0, 5));
  return p.start_time.startsWith("00:00") ? (to ? t("до ", "until ", "至 ") + to : t("весь день", "all day", "全天"))
    : to ? `${from}–${to}` : t("с ", "from ", "从 ") + from + t(" до закрытия", " until closing", " 至打烊");
}
function loyaltyCard(inCart = false) {
  const p = S.discount;
  if (!p || !personalCheckout() || (p.owner && !ownerOrder())) return "";
  const note = p.owner ? t("На все позиции, добавки и предзаказы. Оплата не требуется.",
    "All items, add-ons and pre-orders are covered. No payment needed.", "所有商品、加料和预订均免费，无需付款。")
    : t("Действует и на предзаказы. Для каждой позиции выберем самую выгодную скидку. Доплаты за молоко и добавки считаются отдельно.",
      "Valid for pre-orders too. We apply the best discount per item. Milk surcharges and add-ons are excluded.", "预订也可享受专属折扣。购物车会为每件商品选择最优惠的折扣，换奶和加料不参与折扣。");
  return `<section class="loyalty"><strong>${promoTitle(p)} ${p.percent}%</strong>
    <span>${esc(discountScope(p.target))}</span>
    ${inCart && !p.owner ? "" : `<small>${note}</small>`}</section>`;
}
function cartSavings() {
  const savings = new Map();
  for (const l of S.cart) {
    const r = resolve(l), offer = r && promoFor(r.item, true);
    if (!offer) continue;
    const base = basePrice(r.item, r.v, l.flavor);
    if (base == null) continue;
    const original = fullSortPrice(r.item, r.v, l.flavor) + addonsOf(l).reduce((sum, a) => sum + a.price, 0);
    const amount = (original - unitPrice(l, r)) * l.quantity;
    const label = promoTitle(offer) + " · " + offer.percent + "%";
    if (amount) savings.set(label, (savings.get(label) || 0) + amount);
  }
  return [...savings].map(([label, amount]) => `<div class="saving"><span>${esc(label)}</span><b>−${price(amount)}</b></div>`).join("");
}

// ── What is left on the counter: pieces, or 1/24 of a whole for desserts by the slice (1/8 = 3, 1/4 = 6) ──
const stockOf = (id, flavor, variant) => isCakePreorder(variant) ? null
  : (flavor && S.stock[id + ":" + flavor]) || S.stock[id] || null;
const stockUnits = (row, amount) => row.cut ? Math.ceil(24 / Math.max(amount, 1)) : 1;
/** This many more of a portion are left, counting what is in the cart already. */
function fits(item, variant, flavor, qty) {
  const row = stockOf(item.id, flavor, variant); if (!row) return true;
  const used = S.cart.filter(l => l.id === item.id && stockOf(l.id, l.flavor, resolve(l)?.v) === row)
    .reduce((s, l) => s + stockUnits(row, l.amount) * l.quantity, 0);
  return used + stockUnits(row, variant.amount) * qty <= row.left_units;
}
/** Cart lines that ask for more than is left. */
function overStock() {
  const used = {};
  return new Set(S.cart.filter(l => { const row = stockOf(l.id, l.flavor, resolve(l)?.v); if (!row) return false;
    used[row.item_id] = (used[row.item_id] || 0) + stockUnits(row, l.amount) * l.quantity; return used[row.item_id] > row.left_units; }).map(lineKey));
}

// A sort with its own price (tea: prices row «loose-tea:assam»), else the item's price; sortPrice with the promotion.
// Plant or lactose-free milk costs extra (settings 'milk_extra', set by the owner); a promotion does not touch it.
// By size ({"400": {"coconut": 110}}); the first version had one sum per milk ({"coconut": 70}).
const milkExtraOf = (amount, milk) => !milk || milk === "regular" ? 0
  : +(S.milkExtra?.[amount]?.[milk] ?? (typeof S.milkExtra?.[milk] === "number" ? S.milkExtra[milk] : 0));
// The drink's own price on another milk, per size (prices «cappuccino:alt»), typed by the owner; else the general extra.
const altPrice = (item, v) => v.milk && v.milk !== "regular" ? S.prices[item.id + ":alt"]?.[v.amount] ?? null : null;
const milkExtra = (v, item) => item && altPrice(item, v) != null ? 0 : milkExtraOf(v.amount, v.milk);
const basePrice = (item, v, flavor) => isCakePreorder(v) ? cakePreorderPrice(item.id, v, flavor)
  : altPrice(item, v) ?? (flavor && S.prices[item.id + ":" + flavor]?.[v.amount]) ?? itemPrice(item, v);
const fullSortPrice = (item, v, flavor) => { const p = basePrice(item, v, flavor); return p == null ? null : p + milkExtra(v, item); };
const sortPrice = (item, v, flavor, inCart = false) => { const p = basePrice(item, v, flavor), pr = p != null && (inCart || !isCakePreorder(v)) && promoFor(item, inCart); return p == null ? null : (pr ? Math.round(p * (100 - pr.percent) / 100) : p) + milkExtra(v, item); };
/** How much more this milk costs than the regular one for the size shown («+60 ₽» on the chip). */
function milkDiff(item, amount, milk) {
  if (!milk || milk === "regular") return 0;
  const v = item.variants.find(x => x.amount === amount && x.milk === milk), reg = item.variants.find(x => x.amount === amount && (x.milk || "regular") === "regular");
  const a = v && sortPrice(item, v, null), b = reg && sortPrice(item, reg, null);
  return a != null && b != null ? a - b : 0;
}
function unitPrice(l, r = resolve(l)) { const p = r && sortPrice(r.item, r.v, l.flavor, true); return p == null ? null : ownerOrder() ? 0 : p + addonsOf(l).reduce((s, a) => s + a.price, 0); }
const cartTotal = () => { const ls = orderLines(); return ls.length && !S.cart.some(l => (S.structure || requiresFlavor(l.id) || l.id.startsWith("copy-")) && !resolve(l)) && ls.every(l => l.price != null) ? ls.reduce((a, l) => a + l.price * l.quantity, 0) : null; };
/** The cart before promotions, when there is a discount in it. */
function cartFullTotal(total = cartTotal()) {
  let sum = 0;
  for (const l of S.cart) { const r = resolve(l), p = r && fullSortPrice(r.item, r.v, l.flavor); if (p == null) return null; sum += (p + addonsOf(l).reduce((s, a) => s + a.price, 0)) * l.quantity; }
  return total != null && sum > total ? sum : null;
}

// ── SBP link with the exact sum (same as AppConfig.paymentLink) ─────────────
function paymentLink(rubles) {
  const at = PAYMENT_LINK.indexOf("&crc=");
  if (!rubles || at < 0) return PAYMENT_LINK;
  const head = PAYMENT_LINK.slice(0, at).replace(/&(sum|cur)=[^&]*/g, "") + `&sum=${rubles * 100}&cur=RUB`;
  let crc = 0xFFFF;
  for (const b of new TextEncoder().encode(head)) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF;
  }
  return head + "&crc=" + crc.toString(16).toUpperCase().padStart(4, "0");
}

// ── Orders ──────────────────────────────────────────────────────────────────
function setRef(ref) {
  if (S.myRef?.id !== ref?.id) { S.myOrder = null; S.pay = null; }
  S.myRef = ref; store.set("myRef", ref);
}
let orderHistoryFlight, orderStatusFlight;
function refreshMyOrders() {
  const id = S.session?.id, generation = sessionManager.generation;
  if (!id) return Promise.resolve();
  if (orderHistoryFlight?.generation === generation) return orderHistoryFlight.promise;
  const load = async () => {
    const tk = await token();
    if (!tk || generation !== sessionManager.generation) return;
    const rows = await boundedRequest(signal => api(`/rest/v1/orders?select=*&user_id=eq.${encodeURIComponent(id)}&order=created_at.desc&limit=30`,
      { token: tk, signal }));
    if (!Array.isArray(rows) || generation !== sessionManager.generation) return;
    S.history = rows;
    // The current order: a delivery waiting for payment first, then the newest open one (also from another device).
    if (!S.myRef || (S.myOrder && !isCurrent(S.myOrder))) {
      const next = S.history.find(deliveryDue) || S.history.find(o => !FINISHED.includes(o.status) && isCurrent(o));
      if (next) { setRef({ id: next.id, token: next.token }); S.myOrder = next; } else if (S.myRef) { setRef(null); S.myOrder = null; }
    }
  };
  const promise = load().catch(() => {}).finally(() => {
    if (orderHistoryFlight?.promise === promise) orderHistoryFlight = null;
  });
  orderHistoryFlight = { generation, promise };
  return promise;
}
async function loadOlderOrders() {
  if (!personalCheckout() || S.olderBusy || S.olderEnd) return;
  const generation = sessionManager.generation;
  const last = S.olderOrders.at(-1) || S.history.at(-1);
  if (!last) return;
  S.olderBusy = true;
  render();
  try {
    const tk = await token();
    if (!tk || generation !== sessionManager.generation) return;
    const rows = await boundedRequest(signal => api(`/rest/v1/orders?select=*&user_id=eq.${encodeURIComponent(S.session.id)}&created_at=lt.${encodeURIComponent(last.created_at)}&order=created_at.desc&limit=30`,
      { token: tk, signal }));
    if (generation !== sessionManager.generation) return;
    S.olderOrders.push(...rows);
    S.olderEnd = rows.length < 30;
  } catch {
    if (generation === sessionManager.generation) toast(t("Не удалось загрузить заказы", "Could not load orders", "未能加载订单"));
  } finally {
    if (generation === sessionManager.generation) { S.olderBusy = false; render(); }
  }
}
async function refreshMyOrder() {
  if (!S.myRef) await refreshMyOrders();
  const ref = S.myRef, generation = sessionManager.generation;
  if (!ref) return;
  if (orderStatusFlight?.ref === ref && orderStatusFlight.generation === generation) return orderStatusFlight.promise;
  const load = async () => {
    const rows = await boundedRequest(signal => rpc("order_status", { p_id: ref.id, p_token: ref.token }, undefined, signal));
    if (!Array.isArray(rows) || S.myRef !== ref || generation !== sessionManager.generation) return;
    if (rows[0] && isCurrent(rows[0])) S.myOrder = rows[0];
    else { setRef(null); S.myOrder = null; await refreshMyOrders(); }
  };
  const promise = load().catch(() => {}).finally(() => {
    if (orderStatusFlight?.promise === promise) orderStatusFlight = null;
  });
  orderStatusFlight = { ref, generation, promise };
  return promise;
}
const deliveryDue = (o) => !!o?.delivery_address && o.delivery_fee > 0 && !o.delivery_paid && !o.delivery_paid_claimed
  && !["unpaid", "cancelled", "rejected", "no_show"].includes(o.status);
/** Still worth showing: an open order of today or later, or one finished in the last 30 minutes (not yesterday's forgotten one). */
function isCurrent(o) {
  const stale = Date.now() - 30 * 6e4;
  if (FINISHED.includes(o.status)) return Date.parse(o.updated_at || o.created_at) > stale;
  if (o.status === "unpaid") return Date.parse(o.created_at) > stale;
  const day = (d) => { const l = local(d); l.setUTCHours(0, 0, 0, 0); return l.getTime(); };
  return day(new Date(o.pickup_at || o.created_at)) >= day(new Date());
}
const awaitsPrepay = (o) => o.status === "accepted" && o.prepay && !o.paid;
const kitchenAt = (o) => o.pickup_at ? Date.parse(o.pickup_at) - KITCHEN_LEAD_MINUTES * 6e4 : null;
const scheduled = (o) => o.status === "accepted" && !awaitsPrepay(o) && kitchenAt(o) > Date.now();
const waitingForStaff = (o) => o.pilot_checkout && o.status === "new";
const isEarlySbp = (o) => o?.pilot_checkout && o.payment === "sbp";
const canPayEarly = (o) => isEarlySbp(o) && o.status === "unpaid" && o.total > 0 && isCurrent(o);
const canCancel = (o) => o.status === "unpaid" || (waitingForStaff(o) && !isEarlySbp(o));
// Kitchen, bar and dessert preparation run in parallel. Only a status update can mark the order ready.
function preparationSeconds(items) {
  let kitchen = 0, drinks = 0, desserts = 0;
  for (const line of items) {
    const section = itemSections.get(findItem(line.item_id));
    if (section === "desserts" || line.unit === "cut") desserts += line.quantity;
    else if (section === "bar" || (!section && line.unit === "ml")) drinks += line.quantity;
    else kitchen = Math.max(kitchen, ["soups", "pasta", "mains"].includes(itemCategory(line.item_id)) ? 900 : 480);
  }
  return Math.max(kitchen, drinks * 60, desserts === 1 ? 30 : desserts * 15);
}
function orderEstimate(o) {
  if (!o || !["new", "accepted"].includes(o.status) || awaitsPrepay(o)) return "";
  const start = Date.parse(o.created_at);
  const end = o.pickup_at ? Date.parse(o.pickup_at) : start + preparationSeconds(o.items) * 1000;
  if (!(end > start)) return "";
  const now = Date.now(), left = Math.ceil((end - now) / 1000);
  const progress = Math.min(95, Math.max(0, Math.floor(100 * (now - start) / (end - start))));
  const duration = left >= 60 ? Math.ceil(left / 60) + t(" мин", " min", " 分钟") : left + t(" сек", " sec", " 秒");
  const text = left > 0 ? t("Ориентировочно ещё ", "Estimated time left · ", "预计还需 ") + duration
    : t("Завершаем приготовление", "Finishing up", "正在完成制作");
  return `<strong>${text}</strong>
    <progress value="${progress}" max="100" aria-label="${t("Примерный ход приготовления", "Estimated preparation progress", "预计制作进度")}"></progress>
    <span>${t("Готовность подтвердит бариста", "The barista will confirm when it’s ready", "咖啡师将确认订单已备好")}</span>`;
}
function statusText(o) {
  if (o.delivery_address && o.status === "ready") return t("Заказ готов к доставке", "Ready for delivery");
  if (o.delivery_address && o.status === "done") return t("Заказ передан курьеру", "Handed to the courier");
  return waitingForStaff(o) && !isEarlySbp(o) ? t("Ждёт подтверждения бариста", "Awaiting confirmation by the barista")
    : t(...STATUS[o.status]);
}
async function guestAction(action, items) {
  const ref = S.myRef;
  if (!ref) return;
  const generation = sessionManager.generation;
  const authenticated = S.myOrder?.pilot_checkout;
  const auth = authenticated ? await token() : undefined;
  if (generation !== sessionManager.generation) return;
  if (authenticated && !auth) throw Object.assign(new Error(), { code: S.session ? "auth_unavailable" : "login_required" });
  await rpc("guest_update", { p_id: ref.id, p_token: ref.token, p_action: action, ...(items ? { p_items: items } : {}) }, auth);
  await refreshMyOrder();
}

// ── Rendering ───────────────────────────────────────────────────────────────
const $app = document.getElementById("app");
let pageScrollBeforeSheet = null;
function syncPageScroll(overlay, currentScroll) {
  if (overlay && pageScrollBeforeSheet == null) {
    pageScrollBeforeSheet = currentScroll;
    Object.assign(document.body.style, { position: "fixed", top: `-${currentScroll}px`, left: "0", right: "0", overflow: "hidden" });
  } else if (!overlay && pageScrollBeforeSheet != null) {
    const returnTo = pageScrollBeforeSheet;
    pageScrollBeforeSheet = null;
    Object.assign(document.body.style, { position: "", top: "", left: "", right: "", overflow: "" });
    window.scrollTo(0, returnTo);
  } else if (!overlay && !window.morphdom) window.scrollTo(0, currentScroll);
}

let detailTrigger = null;
function openItemDetail(id, trigger = null, record = true, line = null) {
  const item = findItem(id);
  if (!item || item.hidden) return;
  detailTrigger = trigger;
  // A cart row is a recipe to preview. Changing the preview must not edit the order.
  S.item = line ? {
    id, size: line.amount, milk: line.milk, flavor: line.flavor, qty: 1,
    addons: [...(line.addons || [])], decided: true, omissions: omissionIds(line),
    noSauce: line.noSauce, temperature: line.temperature, diluteIce: line.diluteIce,
    noSyrup: line.noSyrup, syrupId: line.replacementSyrup?.id,
  } : { id };
  if (record && window.history.state?.dadItem !== id) {
    window.history.pushState({ ...window.history.state, dadItem: id, dadLine: line ? lineKey(line) : null }, "");
  }
  render();
  document.getElementById("sheet")?.scrollTo(0, 0);
  document.querySelector('#sheet [data-act="close"]')?.focus({ preventScroll: true });
}

function dismissItemDetail() {
  const id = S.item?.id;
  const added = S.item?.added;
  finishItemPinch();
  S.item = null;
  S.extras = null;
  if (added) {
    if (S.tab !== "menu") {
      pageScrollBeforeSheet = S.navigation.find(entry => entry.tab === "menu")?.y ?? 0;
    }
    S.navigation = [];
    S.tab = "menu";
    S.checkout.error = null;
  }
  const menuY = pageScrollBeforeSheet;
  render();
  if (added) {
    detailTrigger = null;
    // Browser history may restore the previous cart's offset after popstate.
    requestAnimationFrame(() => {
      if (S.tab !== "menu" || S.item) return;
      window.scrollTo(0, menuY ?? 0);
      syncCategory(true);
      $app.querySelector(".cart-open")?.focus({ preventScroll: true });
      if (added.flight) {
        $app.querySelector(".catalog")?.animate([
          { opacity: .55, transform: "translateY(10px)" },
          { opacity: 1, transform: "translateY(0)" }
        ], { duration: 230, easing: "ease-out" });
        flyToCart(added.flight);
      }
    });
    return;
  }
  const trigger = detailTrigger?.isConnected ? detailTrigger
    : id && [...$app.querySelectorAll("[data-item]")].find(button => button.dataset.item === id);
  trigger?.focus?.({ preventScroll: true });
  detailTrigger = null;
}

function closeItemDetail() {
  if (S.item && window.history.state?.dadItem === S.item.id) window.history.back();
  else dismissItemDetail();
}

let itemPinch = null;
function fingerPair(touches, rect) {
  const a = touches[0], b = touches[1];
  return { distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
    x: (a.clientX + b.clientX - rect.width) / 2 - rect.left,
    y: (a.clientY + b.clientY - rect.height) / 2 - rect.top };
}

$app.addEventListener("touchstart", event => {
  if (event.touches.length !== 2) { finishItemPinch(); return; }
  const wrapper = event.target.closest("#item-photo");
  if (!wrapper || !Array.from(event.touches).every(touch => wrapper.contains(touch.target))) return;
  const image = wrapper.querySelector("img");
  if (!image?.naturalWidth) return;
  const start = fingerPair(event.touches, wrapper.getBoundingClientRect());
  if (start.distance < 1) return;
  itemPinch = { wrapper, image, source: image.src, start };
  image.style.transition = "none";
  if (event.cancelable) event.preventDefault();
}, { passive: false });
$app.addEventListener("touchmove", event => {
  if (!itemPinch || event.touches.length !== 2) return;
  const { wrapper, image, source, start } = itemPinch;
  if (!wrapper.isConnected || !image.isConnected || image.src !== source) { finishItemPinch(); return; }
  if (event.cancelable) event.preventDefault();
  const rect = wrapper.getBoundingClientRect();
  const point = fingerPair(event.touches, rect);
  const scale = Math.min(4, Math.max(1, point.distance / start.distance));
  const xLimit = rect.width * (scale - 1) / 2, yLimit = rect.height * (scale - 1) / 2;
  const x = Math.min(xLimit, Math.max(-xLimit, point.x - start.x * scale));
  const y = Math.min(yLimit, Math.max(-yLimit, point.y - start.y * scale));
  image.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
}, { passive: false });
$app.addEventListener("touchend", finishItemPinch);
$app.addEventListener("touchcancel", finishItemPinch);

function finishItemPinch() {
  if (!itemPinch) return;
  const { image } = itemPinch;
  itemPinch = null;
  image.style.removeProperty("transition");
  image.style.removeProperty("transform");
}

window.addEventListener("popstate", event => {
  if (S.account.openIn && !event.state?.dadAuth) {
    closeAccountScreen();
    return;
  }
  const id = event.state?.dadItem;
  if (id && S.item?.id !== id) {
    const line = event.state.dadLine && S.cart.find(l => l.id === id && lineKey(l) === event.state.dadLine);
    openItemDetail(id, null, false, line);
  }
  else if (!id && S.item) dismissItemDetail();
});

const ICONS = {
  favorites: '<path d="M12 21 3.7 12.9C-1.9 7.2 5.7-.9 12 5.3 18.3-.9 25.9 7.2 20.3 12.9Z"/>',
  account: '<circle cx="12" cy="6.5" r="5"/><path d="M2 22a10.2 9.2 0 0 1 20 0"/>',
};
function menuShortcuts() {
  const shortcut = (id, label) => S.tab === id ? "" :
    `<button class="shortcut" data-tab="${id}" aria-label="${esc(label)}" title="${esc(label)}"><svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[id]}</svg></button>`;
  const heart = shortcut("favorites", favoritesTitle()), profile = shortcut("account", t("Профиль", "Profile", "个人资料"));
  if (S.tab === "menu") {
    const language = `<label class="menu-language"><span aria-hidden="true">${LANGUAGE_LABELS[S.lang]}</span>
      <select id="menu-language" aria-label="${t("Язык", "Language", "语言")}">
      ${LANGUAGES.map(lang => `<option lang="${lang}" value="${lang}" ${lang === S.lang ? "selected" : ""}>${LANGUAGE_LABELS[lang]}</option>`).join("")}
    </select></label>`;
    return `${language}<div class="shortcuts">${heart}${profile}</div>`;
  }
  return `<div class="shortcuts">${heart}${profile}</div>`;
}
function quantityControls(line, quantity) {
  const index = S.cart.indexOf(line);
  const name = esc(L(findItem(line.id)?.name || line.name || {}) || "");
  return `<div class="menu-stepper">
    <button data-dec="${index}" aria-label="${t("Уменьшить количество", "Decrease quantity", "减少数量")} · ${name}">−</button>
    <span>${quantity}</span>
    <button data-inc="${index}" aria-label="${t("Добавить ещё", "Add one more", "再加一份")} · ${name}" ${line.quantity >= 20 ? "disabled" : ""}>+</button>
  </div>`;
}
function floatingCart() {
  const n = cartCount();
  if (!n || S.tab === "order" || S.item || S.promoPostId) return "";
  const total = S.menu ? cartTotal() : null;
  const full = total == null ? null : cartFullTotal(total);
  return `<div class="floating-cart" id="floating-cart">
    <button class="cart-open" data-tab="order" aria-live="polite">
      <span>${t("Ваш заказ", "Your order", "您的订单")}</span>
      <span class="cart-prices"><b>${total == null ? cartUnits(n) : price(total)}</b>${full == null ? "" : `<s>${price(full)}</s>`}</span>
    </button>${quantityControls(lastCartLine(), n)}
  </div>`;
}

// Capture before the tap replaces the plus button or closes the add-ons sheet.
function flightSource(button) {
  if (!Element.prototype.animate || matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
  const card = button.closest(".dish-row") || document.getElementById("sheet");
  const photo = card?.querySelector(".thumb img[data-loaded], .hero img[data-loaded], img.hero[data-loaded]");
  const rect = photo?.getBoundingClientRect();
  const visible = rect && rect.bottom > 0 && rect.top < innerHeight;
  return { src: photo?.src, origin: visible ? rect : button.getBoundingClientRect(), fromDetail: card?.id === "sheet" };
}
function flyToCart(source) {
  const target = document.querySelector(".cart-open");
  if (!source || !target) return;
  const { src, origin } = source;
  const dest = target.getBoundingClientRect();
  const x = origin.left + origin.width / 2, y = origin.top + origin.height / 2;
  const dx = dest.left + Math.min(dest.width / 2, 60) - x;
  // The new bar itself can still be sliding up from below the screen.
  const dy = Math.min(dest.top + dest.height / 2, innerHeight - 50) - y;
  const dot = document.createElement(src ? "img" : "span");
  dot.className = "order-flight";
  dot.setAttribute("aria-hidden", "true");
  if (src) dot.src = src; else dot.textContent = "+";
  Object.assign(dot.style, { left: `${x - 26}px`, top: `${y - 26}px` });
  document.body.appendChild(dot);
  const flight = dot.animate([
    { transform: "translate(0,0) scale(1)", opacity: 1 },
    { transform: `translate(${dx * .52 + 32}px,${Math.min(source.fromDetail ? -64 : -34, dy * .36)}px) scale(.9)`, offset: .35 },
    { transform: `translate(${dx}px,${dy}px) scale(.2)`, opacity: 0 }
  ], { duration: 520, easing: "cubic-bezier(.22,.66,.46,1)", fill: "forwards" });
  flight.oncancel = flight.onfinish = () => dot.remove();
}
function activeOrderShortcut() {
  if (S.tab === "order") return "";
  const o = openOrders().find(row => deliveryDue(row) || (!FINISHED.includes(row.status) && isCurrent(row)));
  if (!o) return "";
  const title = deliveryDue(o) || o.status === "unpaid" || awaitsPrepay(o) ? t("К оплате", "Pay", "付款")
    : scheduled(o) ? t("Предзаказ", "Preorder", "预订") : statusText(o);
  return `<button class="active-order" data-open="${esc(o.id)}"><strong>${t("Заказ", "Order", "订单")} №${o.number}</strong>
    <span>${esc(title)}</span><b aria-hidden="true">›</b></button>`;
}
function dishPhoto(cls, paths, size, alt = "", id = "") {
  return `<div class="${cls} photo-frame"${id ? ` id="${id}"` : ""}>${photoImage(paths, size, alt)}<span aria-hidden="true">DAD</span></div>`;
}
function thumb(id, card = false) {
  return dishPhoto("thumb", [S.photos[id]], card ? "card" : "small");
}
function newsThumb(id) {
  return dishPhoto("news-photo", [S.photos[id + ":news"], S.photos[id]], "full");
}
function menuPrice(item, v, ok) {
  // Sorts with their own price: always «от» the cheapest, «от 450 ₽».
  const sortPrices = (item.flavors || []).map(f => sortPrice(item, v, f.id)).filter(x => x != null);
  const from = sortPrices.length > 0 && (item.flavors || []).some(f => S.prices[item.id + ":" + f.id]?.[v.amount] != null);
  // Several sizes at different prices (Американо 0,2 / 0,3): «от» the cheapest. Cakes keep «1/4 … целиком …».
  const sizePrices = isCut(item) ? [] : [...new Set(item.variants.filter(x => (x.milk || "regular") === "regular").map(x => x.amount))]
    .map(a => sortPrice(item, item.variants.find(x => x.amount === a && (x.milk || "regular") === "regular"), null)).filter(x => x != null);
  const bySize = !from && new Set(sizePrices).size > 1;
  const p = from ? Math.min(...sortPrices) : bySize ? Math.min(...sizePrices) : sortPrice(item, v, null);
  const promo = ok && p != null ? promoFor(item) : null;
  const fullP = !promo ? null : from ? Math.min(...item.flavors.map(f => fullSortPrice(item, v, f.id)).filter(x => x != null))
    : bySize ? Math.min(...item.variants.filter(x => (x.milk || "regular") === "regular").map(x => fullSortPrice(item, x, null)).filter(x => x != null))
    : fullSortPrice(item, v, null);
  return { p, promo, fullP, from: from || bySize };
}

function priceLabel(amount, from) {
  return `<span class="price-amount">${esc((from ? t("от ", "from ") : "") + price(amount))}</span>`;
}

function shortItemDescription(item) {
  const description = L(item.description) || "";
  return (description.match(/^.*?[.!?。](\s|$)/)?.[0] ?? description).trim();
}

const newLabel = () => t("НОВИНКА", "NEW", "新品");
const dealLabel = () => t("АКЦИЯ", "OFFER", "优惠");
const promoCopy = (post, field) => {
  const value = S.lang !== "ru" && post.translations?.[S.lang]?.[field];
  return typeof value === "string" && value.trim() ? value : post[field];
};
const dealTag = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 2.5h5.25l5.75 5.75-5.25 5.25L2.5 7.75z"/><circle cx="5.5" cy="5.5" r=".8"/></svg>';

function newsCard({ target, image, title, summary, cost, offer = false }) {
  return `<button class="news-card${offer ? " without-promo-photo" : ""}" ${target}>
    <div class="news-image" aria-hidden="true">${image}</div>
    <span class="news-caption"><span class="news-kicker"><span class="news-kind">${offer ? dealTag + dealLabel() : newLabel()}</span>
      ${cost ? `<span class="news-price">${cost}</span>` : ""}</span><span class="news-title">${productText(title)}</span>
      ${summary ? `<span class="news-summary">${productText(summary)}</span>` : ""}</span></button>`;
}

function renderNewsRail() {
  const fresh = S.freshItems.filter(matchesAllergens);
  if (!fresh.length && !S.promoPosts.length) return "";
  const deals = S.promoPosts.map(post => {
    return newsCard({ target: `data-promo-post="${esc(post.id)}"`,
      image: promoPhoto(post.image_path, "news-photo"),
      offer: true, title: promoCopy(post, "title"), summary: promoCopy(post, "summary") });
  });
  const arrivals = fresh.map(item => {
    const { p, from } = menuPrice(item, defVariant(item), itemAvailable(item));
    const cost = p == null ? t("Цена на кассе", "Price at the counter") : priceLabel(p, from);
    return newsCard({ target: `data-item="${esc(item.id)}"`, image: newsThumb(item.id),
      title: L(item.name), summary: shortItemDescription(item), cost });
  });
  return `<section class="news-rail" id="news-rail" aria-label="${t("Акции и новинки", "Offers and new items", "优惠和新品")}">${deals.join("")}${arrivals.join("")}</section>`;
}

function renderPromoPost(id) {
  const post = S.promoPosts.find(value => value.id === id);
  if (!post) return "";
  return `<section class="sheet promo-sheet without-promo-photo" id="promo-sheet" role="dialog" aria-modal="true" aria-labelledby="promo-post-title">
    <button class="close" data-act="close-promo-post" aria-label="${t("Назад", "Back")}">←</button>
    ${promoPhoto(post.image_path, "hero")}
    <article class="body stack">
      <div><div class="news-kind">${dealTag}${dealLabel()}</div><h3 id="promo-post-title" class="item-copy item-title" tabindex="-1">${productText(promoCopy(post, "title"))}</h3></div>
      <p class="item-copy promo-description">${productText(promoCopy(post, "description"))}</p>
    </article></section>`;
}

function closePromoPost() {
  const id = S.promoPostId;
  S.promoPostId = null;
  render();
  Array.from(document.querySelectorAll("[data-promo-post]")).find(el => el.dataset.promoPost === id)?.focus({ preventScroll: true });
}

function itemRow(item) {
  const v = defVariant(item), ok = itemAvailable(item);
  const source = nutritionSource(item, v, null, true);
  const facts = hasNutrition(source?.nutrition)
    ? (source.average || source.nutritionEstimated ? "≈ " : "") + kbju(source.nutrition) : missingNutrition(item);
  const { p, promo, fullP, from } = menuPrice(item, v, ok);
  const sizes = isCut(item) ? offeredVariants(item).filter(v => v.unit === "cut").map(v => portionLabel(v, v)).join(" · ")
    : [...new Set(item.variants.map(v => v.unit === "g" ? servingGrams(v, v) : v.amount))].join(" / ") + " " + unit(v.unit);
  const whole = isCut(item) ? item.variants.find(v => v.amount === 1) : null, wp = whole ? sortPrice(item, whole, null) : null;
  const meta = v.unit === "pc" ? (source?.nutritionWeightGrams ? portionLabel(v, source) : "") : sizes + (item.variants.some(v => v.milk) ? t(" · есть альт. молоко", " · plant milk available") : "");
  const favorite = S.tab === "favorites";
  const standard = !favorite && (isCut(item) || v.unit === "ml" || item.flavors?.length);
  const serving = standard && quickServing(item);
  const key = serving && lineKey(serving.line);
  const line = !favorite && (!standard || key) && lastCartLine(item.id, key);
  const count = line && S.cart.reduce((sum, l) => sum + (l.id === item.id && (!key || lineKey(l) === key) ? l.quantity : 0), 0);
  const action = favorite ? favoriteToggle(item) : line ? quantityControls(line, count) : !ok ? "" :
    `<button class="quick-add" data-quick-add="${esc(item.id)}" aria-label="${t("Добавить в корзину", "Add to cart", "加入购物车")} · ${esc(L(item.name))}">+</button>`;
  const fresh = S.freshItems.includes(item);
  const wholePrice = wp == null ? "" : `<small>${t("целиком", "whole", "整份")} ${price(wp)}</small>`;
  const cost = p == null ? "" : promo
    ? `<span class="price promo"><span class="offer-prices"><s>${price(fullP)}</s>${priceLabel(p, from)}</span>
        <span class="offer-note"><span class="pct">−${promo.percent}%</span>${wholePrice}</span></span>`
    : `<span class="price">${priceLabel(p, from)}${wholePrice}</span>`;
  return `<div class="dish-row${line ? " counted" : ""}"><button class="row ${ok ? "" : "off"}" data-item="${esc(item.id)}">${thumb(item.id, true)}
    <div class="row-content"><div class="info">${fresh ? `<span class="badge">${newLabel()}</span>` : ""}<span class="name word-label">${productText(L(item.name))}</span>
      ${meta ? `<span class="meta word-label">${productText(meta)}</span>` : ""}
      ${ok ? (favorite ? `<span class="kbju">${facts}</span>` : "") : `<span class="out">${t("Нет в наличии", "Out of stock", "已售罄")}</span>`}</div>
      ${cost}</div></button>${action}</div>`;
}
function topBar(right = "") {
  const home = S.tab === "menu";
  const previous = S.navigation.at(-1)?.tab || "menu";
  if (["account", "order", "history", "details", "favorites"].includes(S.tab)) {
    return `<header class="top page-nav"><button class="back" aria-label="${t("Назад", "Back", "返回")}" data-tab="${previous}" data-back="true">
      <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M20 12H4m7-7-7 7 7 7"/></svg></button>
      <span>Dreams and Dreamers</span>${right || (S.tab === "account" ? menuShortcuts() : "")}</header>
      ${["order", "favorites"].includes(S.tab) ? activeOrderShortcut() : ""}`;
  }
  const back = home ? "" : `<button class="back" data-tab="${previous}" data-back="true">← ${t("Назад", "Back", "返回")}</button>`;
  return `<div class="top${home ? " home shortcuts" : ""}">${back}${right || menuShortcuts()}</div>${S.tab === "account" ? "" : activeOrderShortcut()}`;
}

const favoritesTitle = () => t("Избранное", "Favorites", "收藏");
const favoriteItems = () => [...S.favorites].reverse().map(findItem).filter(Boolean);
const goToMenu = () => `<button class="btn line" data-tab="menu">${t("Перейти в меню", "Browse menu", "浏览菜单")}</button>`;
function favoriteToggle(item) {
  const saved = S.favorites.has(item.id);
  const label = saved ? t("Убрать из избранного", "Remove from favorites", "取消收藏") : t("Добавить в избранное", "Add to favorites", "添加到收藏");
  return `<button class="favorite-toggle" data-favorite="${esc(item.id)}" aria-label="${label} · ${esc(L(item.name))}" aria-pressed="${saved}" title="${label}">
    <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="${saved ? "currentColor" : "none"}">${ICONS.favorites}</svg>
  </button>`;
}
function renderFavorites() {
  const items = favoriteItems();
  const heart = `<svg class="favorite-hint-icon" viewBox="0 0 24 24" role="img" aria-label="${t("сердечко", "heart", "爱心")}">${ICONS.favorites}</svg>`;
  return `<div class="page wide">${topBar()}<h1 class="favorites-title">${favoritesTitle()}</h1>
    ${items.length ? `<div class="items">${items.map(itemRow).join("")}</div>` : `<div class="empty stack">
      <b>${t("Здесь пока пусто", "No favorites yet", "还没有收藏")}</b>
      <p>${t(`Нажмите ${heart} у блюда или напитка, чтобы сохранить его.`, `Tap ${heart} on a dish or drink to save it.`, `点按餐品或饮料上的 ${heart} 即可收藏。`)}</p>
      ${goToMenu()}</div>`}</div>`;
}

// Flatten the public list only. The section map is still used for preparation, prices and staff tools.
function guestCategories() {
  const rank = id => ({ kitchen: 0, bar: 1, desserts: 3 })[id] ?? 2;
  return [...S.menu.sections].sort((a, b) => rank(a.id) - rank(b.id)).flatMap(section => {
    const categories = section.categories.filter(c => c.id !== "new").map(c => ({ ...c, items: [...c.items] }));
    const fresh = section.categories.find(c => c.id === "new");
    if (fresh) {
      const other = [];
      for (const item of fresh.items) {
        const home = categories.find(c => c.id === itemCategory(item.id));
        (home?.items || other).push(item);
      }
      if (other.length) categories.push({ ...fresh, id: "new-" + section.id, items: other });
    }
    return categories.map(c => ({ ...c, items: c.items.filter(matchesAllergens) })).filter(c => c.items.length);
  });
}

function renderMenu() {
  const header = `<header class="brand"><div>DAD</div><small>Dreams and Dreamers</small></header>
    <div class="menu-tools">
      <div class="top home">${menuShortcuts()}</div>
      <label class="search">
        <input id="q" type="search" enterkeyhint="search" aria-label="${t("Поиск по меню", "Search the menu","搜索菜单")}" placeholder="${t("Поиск по меню", "Search the menu","搜索菜单")}" value="${esc(S.query)}">
        ${S.query ? `<button class="icon-btn" data-act="clear" aria-label="${t("Очистить", "Clear", "清除")}">✕</button>` : ""}
      </label>
    </div>`;
  const q = S.query.trim().toLowerCase();
  const categories = S.menu ? guestCategories() : [];
  let body = "";
  if (q && S.menu) {
    const seen = new Set();
    const found = categories.flatMap(c => c.items).filter(i => !seen.has(i.id) && seen.add(i.id) &&
      [i.name.ru, i.name.en, i.name.zh].some(n => n && n.toLowerCase().includes(q)));
    body = `<p class="note">${t("Найдено:", "Found:", "找到")} ${found.length}</p><div class="items">${found.map(itemRow).join("")}</div>` +
      (found.length ? "" : `<div class="empty"><b>${t("Ничего не найдено", "Nothing found", "未找到结果")}</b></div>`);
  } else if (S.menu) {
    body = `${renderNewsRail()}
      <nav class="chips" aria-label="${t("Категории", "Categories", "分类")}">${categories.map(c => `<button class="chip" data-cat="${esc(c.id)}">${esc(L(c.title))}</button>`).join("")}</nav>
      ${categories.map(c => `<section class="items" id="cat-${esc(c.id)}" aria-labelledby="category-${esc(c.id)}">
        <h2 class="category-title" id="category-${esc(c.id)}">${esc(L(c.title))}</h2>
        ${c.items.map(itemRow).join("")}</section>`).join("")}
      ${!categories.length && S.excludedAllergens.size ? `<p class="note">${t("С выбранными ограничениями здесь нет позиций. Фильтр можно изменить в профиле.", "No matches here. You can change the filter in Profile.", "没有匹配项。您可以在个人资料中更改筛选条件。")}</p>` : ""}
      ${installHint()}`;
  }
  return `<div class="page wide catalog">${header}${activeOrderShortcut()}${body}</div>`;
}

let categoryJump = null;
let alignTimer;
function releaseCategory() {
  clearTimeout(alignTimer);
  categoryJump = null;
}
for (const event of ["touchstart", "wheel", "pointerdown", "keydown"]) {
  window.addEventListener(event, releaseCategory, { passive: true });
}

// Recheck once the scroll settles. Fonts and offers can move the heading mid-jump.
function alignCategory() {
  if (!categoryJump) return;
  clearTimeout(alignTimer);
  alignTimer = setTimeout(() => {
    const target = document.getElementById(categoryJump.id);
    if (!target || pageScrollBeforeSheet != null) return releaseCategory();
    const offset = target.getBoundingClientRect().top - parseFloat(getComputedStyle(target).scrollMarginTop);
    if (Math.abs(offset) > 1) target.scrollIntoView({ block: "start", behavior: "instant" });
    categoryJump.at = window.scrollY;
    syncCategory();
  }, 120);
}
function syncMenuTools() {
  const brand = $app.querySelector(".catalog .brand");
  if (!brand) return;
  const { bottom, height } = brand.getBoundingClientRect();
  const progress = Math.min(1, Math.max(0, 1 - bottom / height));
  const scale = 1 + .58 * progress * progress * (3 - 2 * progress);
  const toolbar = brand.nextElementSibling;
  if (toolbar.style.getPropertyValue("--tool-scale") !== scale.toFixed(3)) {
    toolbar.style.setProperty("--tool-scale", scale.toFixed(3));
  }
}
function syncCategory(reveal = false) {
  if (pageScrollBeforeSheet != null) return;
  syncMenuTools();
  const rail = $app.querySelector(".page.wide > .chips");
  if (!rail?.childElementCount) return releaseCategory();
  const headings = rail.parentElement.querySelectorAll(".items[id^='cat-']");
  const edge = parseFloat(getComputedStyle(headings[0]).scrollMarginTop);
  const remaining = document.documentElement.scrollHeight - document.documentElement.clientHeight - window.scrollY;
  const bottom = window.scrollY > 0 && remaining <= 1;
  let index = 0;
  while (index + 1 < headings.length && headings[index + 1].getBoundingClientRect().top <= edge + 1) index++;

  if (categoryJump) {
    const target = Array.from(headings).findIndex(h => h.id === categoryJump.id);
    if (target < 0) releaseCategory();
    else index = target;
  }
  if (bottom && !categoryJump) index = headings.length - 1;

  const chip = rail.children[index], previous = rail.querySelector(".on");
  if (previous === chip && !reveal) return;
  previous?.classList.remove("on");
  previous?.removeAttribute("aria-current");
  chip.classList.add("on");
  chip.setAttribute("aria-current", "true");
  const bounds = rail.getBoundingClientRect(), rect = chip.getBoundingClientRect();
  if (rect.left < bounds.left || rect.right > bounds.right) {
    rail.scrollLeft += (rect.left + rect.right - bounds.left - bounds.right) / 2;
  }
}
window.addEventListener("scroll", () => {
  if (categoryJump?.at != null && Math.abs(window.scrollY - categoryJump.at) > 1) releaseCategory();
  if (categoryJump && categoryJump.at == null) alignCategory();
  syncCategory();
}, { passive: true });
function packFlavors() {
  for (const group of document.querySelectorAll(".wrap.flavors")) {
    const gap = parseFloat(getComputedStyle(group).columnGap) || 0;
    const width = group.getBoundingClientRect().width;
    const chips = Array.from(group.children, node => ({ node, width: node.getBoundingClientRect().width }));
    if (!width || chips.length < 2) continue;
    function pack(list) {
      const rows = [];
      for (const chip of list) {
        const row = rows.find(r => r.free >= chip.width);
        if (!row) rows.push({ free: width - chip.width - gap, chips: [chip] });
        else { row.chips.push(chip); row.free -= chip.width + gap; }
      }
      return rows;
    }
    const stable = pack(chips);
    const dense = pack([...chips].sort((a,b) => b.width - a.width));
    const rows = dense.length < stable.length ? dense : stable;
    rows.flatMap(row => row.chips).forEach(({node}, i) => { node.style.order = i; });
  }
}
window.addEventListener("resize", () => { syncCategory(true); packFlavors(); });
document.fonts?.addEventListener("loadingdone", () => { alignCategory(); syncCategory(); packFlavors(); });
function installHint() {
  const standalone = window.navigator.standalone || matchMedia("(display-mode: standalone)").matches;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  if (standalone || !ios || store.get("hintClosed", false)) return "";
  return `<div class="install"><b>${t("Установите DAD на iPhone", "Install DAD on your iPhone")}</b>
    ${t("Нажмите «Поделиться» ⬆︎ внизу Safari, затем «На экран „Домой“». Приложение появится рядом с остальными.",
      "Tap Share ⬆︎ at the bottom of Safari, then “Add to Home Screen”. DAD appears next to your other apps.")}
    <div><button class="link" data-act="hint">${t("Понятно", "Got it")}</button></div></div>`;
}

function renderCustomization(variant, selection) {
  const selected = omissionIds(selection);
  const sauce = variant.removableSauce;
  const ingredients = eligibleIngredients(variant);
  const options = [
    sauce ? `<button class="chip ${selection.noSauce === true ? "on" : ""}" data-item-sauce="true"
      aria-pressed="${selection.noSauce === true}">${productText(withoutSauce(sauce.name))}</button>` : "",
    ...ingredients.map(ingredient => {
      const on = selected.includes(ingredient.id);
      return `<button class="chip ${on ? "on" : ""}" data-omit="${esc(ingredient.id)}" aria-pressed="${on}">
        ${productText(L(ingredient.name))}</button>`;
    }),
  ].join("");
  if (!options) return "";
  const optionsLabel = t("Убрать из порции", "Remove from this serving");
  return `<div class="customization">
    <span class="order-item-note">${optionsLabel}</span><div class="wrap" role="group" aria-label="${optionsLabel}">${options}</div>
  </div>`;
}

function renderCakeChoices(item, variants, st) {
  const regular = variants.filter(v => v.unit === "cut");
  const preorders = variants.filter(isCakePreorder);
  const standardDiameter = item.variants.some(isCakePreorder);
  const chip = (variant, label) => {
    const selected = variant.amount === st.size;
    const fitsFlavor = flavor => available(item.id, flavor, variant) && fits(item, variant, flavor, 1);
    const enabled = !st.flavor && item.flavors?.length ? item.flavors.some(f => fitsFlavor(f.id)) : fitsFlavor(st.flavor);
    return `<button class="chip ${selected ? "on" : ""}" data-size="${variant.amount}" aria-pressed="${selected}" ${enabled ? "" : "disabled"}>${label}</button>`;
  };
  return `<div class="cake-choice"><div class="label">${t("Порция", "Portion")}</div>
    <div class="wrap">${regular.map(v => {
      const label = cutText(v.amount);
      const diameter = standardDiameter && v.amount === 1 ? ` · ${diameterText(14)}` : "";
      return chip(v, label[0].toUpperCase() + label.slice(1) + diameter);
    }).join("")}</div>
  </div>${preorders.length ? `<div class="cake-preorder" role="group" aria-label="${t("Диаметры по предзаказу", "Pre-order diameters")}">
    <h4>${t("Другие диаметры по предзаказу", "More sizes for pre-order")}</h4>
    <p class="note">${t("Забрать можно не раньше чем через 2 дня. Выберите дату и время при оформлении.", "Pickup is available in 2 days at the earliest. Choose a date and time at checkout.")}</p>
    <div class="wrap">${preorders.map(v => chip(v, diameterText(v.amount))).join("")}</div>
  </div>` : ""}`;
}

function renderDrinkChoices(id, selection, temperature, askIce) {
  const chip = (data, value, label, active) => `<button class="chip ${active ? "on" : ""}"
    data-${data}="${value}" aria-pressed="${active}">${label}</button>`;
  const included = BUMBLE_SYRUPS.get(catalogId(id));
  const replacement = included && selection.syrupId && replacementSyrups().find(syrup => syrup.id === selection.syrupId);
  const syrupText = included && t(`Сироп включён в стоимость · ${L(included)}`, `Syrup included in the price · ${L(included)}`, `价格已含糖浆 · ${L(included)}`);
  const chosenSyrup = selection.noSyrup ? L(NO_SYRUP_NAME)
    : replacement ? addonName(replacement) + t(" · бесплатно", " · free", " · 免费") : t("Изменить сироп", "Change syrup", "更换糖浆");
  return `${temperature ? `<div class="drink-choice" role="group" aria-labelledby="drink-temp-label">
    <div class="label" id="drink-temp-label">${t("Температура", "Temperature", "温度")}</div><div class="wrap">
    ${["hot", "cold"].map(value => chip("drink-temp", value, L(DRINK_TEMPERATURE_NAMES[value]), temperature === value)).join("")}</div></div>` : ""}
    ${askIce ? `<div class="drink-choice" role="group" aria-labelledby="drink-ice-label">
      <div class="label" id="drink-ice-label">${t("Разбавить льдом?", "Dilute with ice?", "要加冰稀释吗？")}</div><div class="wrap">
      ${chip("drink-ice", "yes", t("Да", "Yes", "是"), selection.diluteIce === true)}
      ${chip("drink-ice", "no", t("Нет", "No", "否"), selection.diluteIce === false)}</div></div>` : ""}
    ${included ? `<div class="drink-choice"><div class="label" id="drink-syrup-label">${syrupText}</div>
      <button class="btn line word-btn word-label" id="drink-syrup" data-act="syrup-open" aria-haspopup="dialog"
        aria-labelledby="drink-syrup-label drink-syrup">${productText(chosenSyrup)}</button></div>` : ""}`;
}

function renderItem() {
  const item = S.item && findItem(S.item.id);
  if (!item) return "";
  const st = S.item;
  const variants = offeredVariants(item), sizes = [...new Set(variants.map(v => v.amount))];
  const milks = [...new Set(item.variants.map(v => v.milk).filter(Boolean))];
  st.size ??= defVariant(item).amount; st.milk ??= defVariant(item).milk || null; st.qty ??= 1;
  if (!sizes.includes(st.size)) st.size = defVariant(item).amount;
  // No flavor at first: the photo of all of them shows until the guest picks one.
  st.flavor ??= null;
  if (requiresFlavor(item.id) && !validFlavor(item, st.flavor)) st.flavor = null;
  const v = draftVariant(item, st);
  const inCart = variantCartCount(item, v, st.flavor);
  const excluded = excludedComponents(v, st);
  const source = nutritionSource(item, v, st.flavor, true);
  const nutrition = portionNutrition(source, excluded);
  const per100 = perHundred(v, source, nutrition, excluded);
  const portion = portionLabel(v, source, excluded);
  const factsTitle = source?.average
    ? (source.partial ? t("Среднее по вкусам с данными", "Average of flavors with data", "有营养数据的口味平均值") : t("Среднее по вкусам", "Flavor average", "各口味平均值"))
    : source?.nutritionEstimated ? t("Примерная пищевая ценность", "Estimated nutrition", "估算营养成分")
    : t("Пищевая ценность", "Nutrition", "营养成分");
  const offered = addonsFor(item);
  const inlineExtras = offered.some(kitchenExtra);
  const chosenExtra = offered.filter(a => (st.addons || []).includes(a.id)).reduce((s, a) => s + a.price, 0);
  const enough = fits(item, v, st.flavor, st.qty), promo = itemAvailable(item) && !isCakePreorder(v) ? promoFor(item) : null;
  const isAvailable = available(item.id, st.flavor, v) && (!requiresFlavor(item.id) || itemAvailable(item));
  const p = sortPrice(item, v, st.flavor) == null ? null : sortPrice(item, v, st.flavor) + chosenExtra;
  const temperature = drinkTemperature(item.id, st);
  const askIce = needsIceAnswer(item.id, temperature);
  const waitingOnIce = askIce && typeof st.diluteIce !== "boolean";
  const ok = isAvailable && enough && (!item.flavors?.length || st.flavor) && !waitingOnIce;
  const allSortPrices = (item.flavors || []).map(f => sortPrice(item, v, f.id)), showSortPrices = new Set(allSortPrices.filter(x => x != null)).size > 1;
  const groups = [...new Set((item.flavors || []).map(f => JSON.stringify(f.group || null)))].map(g => JSON.parse(g));
  const al = list => list.map(key => esc(allergenName(key).toLowerCase())).join(", ");
  const warnings = conflicts(v);
  // Each flavor can have its own photo (photo id "<item>:<flavor>"); the item's photo until it is uploaded.
  const flavorPhoto = st.flavor && item.id + ":" + st.flavor;
  const photoSources = [flavorPhoto && S.photos[flavorPhoto], S.photos[item.id]];
  return `<div class="sheet${inCart ? " has-cart-summary" : ""}${warnings.length ? " variant-warning" : ""}" id="sheet"><button class="close" data-act="close" aria-label="${t("Назад", "Back")}">←</button>
    ${favoriteToggle(item)}
    ${dishPhoto("item-photo hero", photoSources, "full", L(item.name), "item-photo")}
    <div class="body stack">
      <div><h3 class="item-copy item-title">${productText(L(item.name).replace(/(^|\s)([авиксоу]) +(?=[\p{L}\p{N}])/giu, "$1$2\u00A0"))}</h3>${S.lang === "ru" ? `<div class="muted item-copy item-subtitle">${productText(item.name.en)}</div>` : ""}
        ${itemAvailable(item) ? "" : `<div class="warn" style="font-weight:800;margin-top:6px">⏱ ${t("Сейчас нет в наличии", "Out of stock right now")}</div>`}
        ${promo ? `<div class="warn" style="font-weight:800;margin-top:8px"><span class="pct">−${promo.percent}%</span> ${esc(promoTitle(promo))} · ${promoHours(promo)}</div>` : ""}
        ${item.description ? `<p class="item-copy item-description">${productText(L(item.description))}</p>` : ""}
        ${!inlineExtras && offered.length && !st.decided ? `<p style="margin:8px 0 0;font-size:13px;font-weight:600">${t("Можно добавить: ", "You can add: ", "可选加料：")}${esc(addonGroupTitles(offered).map(title => title.toLowerCase()).join(addonSeparator()))}${t(" — предложим при заказе", " — offered when you add it", "，加入购物车时可选择。")}</p>` : ""}
        ${item.ingredients ? `<p class="note" style="margin:6px 0 0">${t("Состав: ", "Ingredients: ")}${esc(L(item.ingredients))}</p>` : ""}</div>
      ${bottledDrinks.has(catalogId(item.id)) && v.unit === "ml" && sizes.length === 1 ? `<div class="label">${t("Объём", "Size", "容量")} · ${v.amount} ${unit(v.unit)}</div>` : ""}
      ${!nutrition && servingGrams(v, source, excluded) ? `<div class="label">${t("Выход", "Serving size", "份量")} · ${portion}</div>` : ""}
      ${isCut(item) ? renderCakeChoices(item, variants, st)
        : sizes.length > 1 ? `<div class="label">${t("Объём", "Size")}</div><div class="wrap">${sizes.map(s => `<button class="chip ${s === st.size ? "on" : ""}" data-size="${s}">${s} ${unit(item.variants[0].unit)}</button>`).join("")}</div>` : ""}
      ${renderDrinkChoices(item.id, st, temperature, askIce)}
      ${!inlineExtras && offered.length ? `<div class="label">${t("Добавки", "Add-ons", "加料")}</div>
        ${(st.addons || []).length ? `<div class="wrap">${offered.filter(a => st.addons.includes(a.id)).map(a =>
          `<button class="chip on" data-unextra="${esc(a.id)}">${esc(addonName(a))}${a.price ? " +" + price(a.price) : ""} ✕</button>`).join("")}</div>` : ""}
        <button class="btn line" data-act="extras-open">${(st.addons || []).length ? t("Изменить добавки", "Change add-ons", "修改加料") : t("Выбрать добавки", "Choose add-ons", "选择加料")}</button>` : ""}
      ${milks.length > 1 ? `<div class="label">${t("Молоко", "Milk")}</div><div class="wrap">${milks.map(m => `<button class="chip ${m === st.milk ? "on" : ""}" data-milk="${m}">${MILKS[m][S.lang === "ru" ? 0 : 1]}${milkDiff(item, st.size, m) > 0 ? " +" + price(milkDiff(item, st.size, m)) : ""}</button>`).join("")}</div>` : ""}
      ${warnings.length ? `<p role="alert" class="allergen-warning">${t("В выбранном варианте возможны отмеченные вами аллергены", "The selected option may contain allergens you marked", "所选规格可能含有您标记的过敏原")} · ${al(warnings)}</p>` : ""}
      ${item.flavors?.length ? `<div class="label">${item.choice ? esc(L(item.choice)) : groups.some(Boolean) ? t("Сорт", "Tea") : t("Вкус", "Flavor")}</div>${groups.map(g =>
        (g ? `<div class="muted small" style="font-weight:700">${esc(L(g))}</div>` : "") + `<div class="wrap flavors">${item.flavors.filter(f => JSON.stringify(f.group || null) === JSON.stringify(g)).map(f => {
          const sp = showSortPrices ? sortPrice(item, v, f.id) : null;
          return `<button class="chip word-chip word-label ${f.id === st.flavor ? "on" : ""}" data-flavor="${esc(f.id)}" ${available(item.id, f.id, v) ? "" : "disabled"}>${productText(L(f.name))}${sp != null ? " · " + price(sp) : ""}</button>`; }).join("")}</div>`).join("")}` : ""}
      ${renderCustomization(v, st)}
      ${nutrition ? `<div class="label">${factsTitle}</div><div class="table facts">
        <div><span>${t("На порцию", "Per serving", "每份")}${portion ? ` (${portion})` : ""}</span><b>${excluded.length || source.average || source.nutritionEstimated ? "≈ " : ""}${kbju({ ...nutrition, kcal: Math.round(nutrition.kcal) })}</b></div>
        ${hasNutrition(per100) ? `<div><span>${v.unit === "ml" ? t("На 100 мл", "Per 100 ml", "每100毫升") : t("На 100 г", "Per 100 g", "每100克")}</span><b>${excluded.length || source.average || source.nutritionEstimated ? "≈ " : ""}${kbju(per100)}</b></div>` : ""}</div>
        <div class="note">${t("Ккал / Б / Ж / У", "Kcal / P / F / C", "千卡 / 蛋白 / 脂肪 / 碳水")}</div>`
        : `<p class="note">${excluded.length ? t("КБЖУ для этого состава пока нет. ", "Nutrition for these options is unavailable. ", "暂无此组合的营养信息。") : ""}${missingNutrition(item)}</p>`}
      ${inlineExtras ? renderKitchenExtras(item, offered, st) : ""}
      <div class="label">${t("Аллергены", "Allergens", "过敏原")}</div>
      <div style="font-size:14px">${v.allergens?.length ? `<b>${t("Содержит:", "Contains:", "含有：")}</b> ${al(v.allergens)}` : ""}
        ${v.mayContain?.length ? `<div><b>${t("Может содержать:", "May contain:", "可能含有：")}</b> ${al(v.mayContain)}</div>` : ""}
        ${!v.allergens?.length && !v.mayContain?.length ? t("Основные аллергены по техкарте не указаны", "No major allergens are listed on the recipe card", "配方表未注明主要过敏原") : ""}</div>
      <p class="note">${t("При аллергии уточните состав и риск контакта у бариста.", "If you have an allergy, ask the barista about ingredients and the risk of cross-contact.")}</p>
    </div>
    <div class="bar"><div class="item-cart-summary"><span id="item-cart-count" role="status" aria-atomic="true">${inCart
      ? `${t("В корзине", "In cart")} · ${cartUnits(inCart)}` : ""}</span>${inCart
      ? `<button data-tab="order">${t("К корзине", "Go to cart")}</button>` : ""}</div>
      <div class="in"><div class="qty"><button data-act="minus">−</button><span>${st.qty}</span><button data-act="plus">+</button></div>
      <button class="btn" id="item-add" data-act="add" ${ok ? "" : "disabled"}>${requiresFlavor(item.id) && !isAvailable ? t("Нет в наличии", "Out of stock") : item.flavors && !st.flavor ? (item.choice ? t("Выберите ", "Choose a ") + esc(L(item.choice).toLowerCase()) : groups.some(Boolean) ? t("Выберите сорт", "Choose a tea") : t("Выберите вкус", "Choose a flavor"))
        : !isAvailable ? t("Нет в наличии", "Out of stock") : !enough ? t("Уменьшите количество", "Reduce quantity")
          : waitingOnIce ? t("Выберите, нужен ли лёд", "Choose whether to add ice", "请选择是否加冰")
          : (isCakePreorder(v) ? t("В предзаказ", "Add to pre-order") : inCart ? t("Добавить ещё", "Add more") : t("В заказ", "Add to order")) + (p != null ? " · " + price(p * st.qty) : "")}</button></div></div>
  </div>`;
}

/**
 * Sign-in for everybody (phone or login), registration by phone, and a new password when it is forgotten.
 * Registration and password recovery use the phone confirmed by the Telegram bot.
 */
function accountEntry() {
  return `<section class="account-welcome">
    <h2>${t("Ваши любимые десерты под рукой", "Your favorite desserts at your fingertips", "随时享用喜爱的甜点")}</h2>
    <p>${t("Войдите, чтобы видеть историю заказов и быстрее оформлять новые.", "Sign in to see your order history and check out faster.", "登录即可查看订单记录，更快完成新订单。")}</p>
    <div class="welcome-actions">
      <button class="btn" data-act="signin-mode">${t("Войти", "Sign in", "登录")}</button>
      <button class="btn" data-act="register-mode">${t("Регистрация", "Register", "注册")}</button>
    </div>
  </section>`;
}
function accountScreen() {
  return `<div class="page account-entry">
    <button class="back" data-act="auth-close" ${S.account.busy ? "disabled" : ""}>‹ ${t("Назад", "Back", "返回")}</button>
    <h1>${S.account.mode === "signin" ? t("Вход", "Sign in", "登录") : S.account.mode === "register"
      ? t("Регистрация", "Register", "注册") : t("Новый пароль", "New password", "新密码")}</h1>
    ${accountForm()}
  </div>`;
}
function closeAccountScreen() {
  const y = S.account.returnY || 0;
  setAccountMode("signin");
  S.account.openIn = null;
  render();
  window.scrollTo(0, y);
}
function accountForm() {
  const a = S.account, signingIn = a.mode === "signin";
  const checked = a.attempt?.phone;
  const fields = signingIn || Boolean(S.bot && checked);
  const ok = signingIn || (fields && (document.getElementById("a-pass")?.value.length ?? 0) >= 6 && (a.mode !== "register" || a.name.trim()));
  return `<div class="stack">
    ${signingIn ? `<input class="field" id="a-phone" autocapitalize="off" autocomplete="username" placeholder="${t("Телефон или логин", "Phone or login", "电话或用户名")}" value="${esc(a.phone)}">`
      : !S.bot ? `<p class="note warn">${t("Подтверждение номера через Telegram сейчас недоступно. Попробуйте чуть позже.", "Phone verification through Telegram is unavailable. Please try again later.")}</p>`
      : !checked ? `<div style="font-weight:600;font-size:14px">${a.mode === "reset" ? t("Чтобы задать новый пароль, подтвердите номер в Telegram: бот DAD попросит поделиться номером.", "To set a new password, confirm your phone in Telegram: the DAD bot asks you to share it.")
          : t("Подтвердите номер в Telegram: бот DAD попросит поделиться номером — это одно нажатие.", "Confirm your phone in Telegram: the DAD bot asks you to share it — one tap.")}</div>
        <button class="btn" data-act="telegram">${a.attempt ? t("Открыть Telegram ещё раз", "Open Telegram again") : t("Подтвердить в Telegram", "Confirm in Telegram", "在 Telegram 中验证")}</button>
        ${a.attempt ? `<div class="note">${t("Ждём подтверждения… Нажмите в боте «Поделиться номером» и вернитесь сюда.", "Waiting… Tap “Share phone number” in the bot and come back here.")}</div>` : ""}`
      : `<div style="font-weight:700">✓ ${t("Номер подтверждён:", "Phone confirmed:")} ${esc(phoneText(checked))}</div>`}
    ${a.mode === "register" && fields ? `<input class="field" id="a-name" autocomplete="given-name" placeholder="${t("Имя", "Name")}" value="${esc(a.name)}">` : ""}
    ${fields ? `<input class="field" id="a-pass" type="password" autocomplete="${a.mode === "signin" ? "current-password" : "new-password"}" placeholder="${a.mode === "reset" ? t("Новый пароль (от 6 символов)", "New password (6+ characters)") : t("Пароль (от 6 символов)", "Password (6+ characters)", "密码（至少 6 位）")}" data-mode="${a.mode}">` : ""}
    ${a.error ? `<div class="warn small" style="font-weight:600">${esc(a.error)}</div>` : ""}
    ${fields ? `<button class="btn" data-act="auth" ${ok && !a.busy ? "" : "disabled"}>${a.busy ? "…" : a.mode === "signin" ? t("Войти", "Sign in", "登录") : a.mode === "register" ? t("Создать аккаунт", "Create account", "创建账户") : t("Сохранить пароль и войти", "Save password and sign in")}</button>` : ""}
    ${a.mode === "signin" && S.bot ? `<a class="btn line" href="https://t.me/${esc(S.bot)}?start=reset" target="_blank" rel="noopener">${t("Забыли пароль?", "Forgot the password?")}</a>
      <div class="note">${t("Откроется Telegram: бот DAD попросит поделиться номером и написать новый пароль. Потом войдите здесь с новым паролем.",
        "Telegram opens: the DAD bot asks you to share your phone and type the new password. Then sign in here with it.")}</div>` : ""}
    ${signingIn ? `<button class="link" data-act="register-mode">${t("Создать аккаунт", "Create account", "创建账户")}</button>`
      : `<button class="link" data-act="signin-mode">${t("Уже есть аккаунт? Войти", "Already registered? Sign in", "已有账户？登录")}</button>`}
    ${privacyLink()}
  </div>`;
}

const allergenName = key => Object.hasOwn(ALLERGENS, key) ? t(...ALLERGENS[key]) : key;
const conflicts = variant => [...(variant.allergens || []), ...(variant.mayContain || [])].filter(key => S.excludedAllergens.has(key));
const matchesAllergens = item => !S.excludedAllergens.size || item.variants.some(v => !conflicts(v).length);
function menuPreferences() {
  const count = S.excludedAllergens.size;
  const label = t("Язык", "Language", "语言");
  return `<section class="theme-settings">
    <h2 class="label">${t("Меню под вас", "Your menu", "个性化菜单")}</h2>
    <div class="preference"><span>${label}</span>
      <div class="languages" role="group" aria-label="${label}">${LANGUAGES.map(lang =>
        `<button lang="${lang}" data-language="${lang}" aria-pressed="${S.lang === lang}">${LANGUAGE_LABELS[lang]}</button>`).join("")}</div>
    </div>
    <button class="preference" data-act="allergens" aria-expanded="${S.allergenPanel}" aria-controls="allergen-options">
      <span>${t("Аллергены", "Allergens", "过敏原")}${count ? " · " + count : ""}</span>
      <span class="configure">${t("Настроить", "Edit", "设置")} <b aria-hidden="true">›</b></span>
    </button>
    <div id="allergen-options" ${S.allergenPanel ? "" : "hidden"}>
      <p>${t("Отметьте, чего избегать. Блюдо останется в меню, если хотя бы в одном варианте по техкарте не указаны эти аллергены или их следы. Перед заказом уточните состав и риск контакта у бариста.",
        "Choose what to avoid. A dish stays on the menu if at least one option lists none of those allergens or traces. Check ingredients and cross-contact with the barista.",
        "请选择要避开的过敏原。只要有一种规格未标注这些过敏原或痕量成分，菜品仍会显示。请向咖啡师确认成分和交叉接触风险。")}</p>
      <div class="wrap">${Object.keys(ALLERGENS).map(key => `<button class="chip ${S.excludedAllergens.has(key) ? "on" : ""}"
        aria-pressed="${S.excludedAllergens.has(key)}" data-allergen="${key}">${esc(allergenName(key))}</button>`).join("")}</div>
      <div class="preference"><button class="link" data-act="clear-allergens">${t("Сбросить", "Clear", "清除")}</button>
        <button class="link" data-act="allergens">${t("Готово", "Done", "完成")}</button></div>
    </div>
    <button type="button" class="theme-toggle" id="theme-switch" role="switch" aria-checked="${document.documentElement.dataset.theme === "dark"}">
      ${t("Тёмная тема", "Dark theme", "深色模式")}
      <span class="theme-track" aria-hidden="true"><span class="theme-thumb"></span></span>
    </button>
  </section>`;
}
function notificationSettings() {
  return `<section class="notification-settings">
    <button class="preference" data-act="settings" aria-expanded="${S.settingsOpen}" aria-controls="notification-options">
      <span>${t("Настройки", "Settings", "设置")}</span><b aria-hidden="true">›</b></button>
    <div id="notification-options" ${S.settingsOpen ? "" : "hidden"}>${renderDessertPush() ||
      `<p class="note">${t("Уведомления недоступны в этом браузере.", "Notifications are unavailable in this browser.", "此浏览器不支持通知。")}</p>`}</div>
  </section>`;
}
// The optional contact email never replaces the address used by Auth.
let profileFlight = null;
const profileFields = ["email", "gender", "birth_date"];
const profileFieldLocked = key => ["gender", "birth_date"].includes(key) && !!S.profileDetails?.[key];
const profileLockMessage = () => t("Пол и дату рождения можно указать только один раз. Пустые поля можно заполнить позже.",
  "Gender and date of birth can each be set only once. You can fill in blank fields later.", "性别和出生日期只能各填写一次，留空的项目可稍后补充。");
function loadProfileDetails() {
  if (!S.session) return;
  if (profileFlight) return profileFlight;
  const flight = (async () => {
    const access = await token();
    if (!access || profileFlight !== flight) return;
    const info = await boundedRequest(signal => rpc("my_profile_details", {}, access, signal));
    if (profileFlight !== flight || !info || typeof info !== "object" || Array.isArray(info)) return;
    S.profileDetails = info;
    const edit = S.profileEdit;
    if (edit?.field === "personal") {
      for (const key of profileFields) {
        if (edit.dirty.has(key)) {
          if (!profileFieldLocked(key)) continue;
          if (edit[key] !== info[key]) edit.error = profileLockMessage();
          edit.dirty.delete(key);
        }
        edit[key] = info[key] || "";
      }
    }
    if (S.tab === "details" || (S.tab === "order" && !S.checkout.busy)) render();
  })().catch(() => {
    // Keep any known values; retry on next visit or before saving a new profile.
  }).finally(() => { if (profileFlight === flight) profileFlight = null; });
  return profileFlight = flight;
}

function optionalProfileFields() {
  const info = S.profileDetails || {}, edit = S.profileEdit;
  if (edit && edit.field !== "personal") return "";
  const email = t("Почта", "Email", "电子邮箱"), gender = t("Пол", "Gender", "性别"), birth = t("Дата рождения", "Date of birth", "出生日期");
  const options = [["",t("Не указан", "Not specified", "未指定")], ["male", t("Мужской", "Male", "男")], ["female", t("Женский", "Female", "女")]];
  if (!edit) {
    const date = info.birth_date && new Date(info.birth_date + "T00:00:00").toLocaleDateString(S.lang);
    return [[email, info.email, "email"], [gender, options.find(([v]) => v && v === info.gender)?.[1], "gender"], [birth, date, "birth_date"]]
      .map(([label, value, field]) => profileFieldLocked(field)
        ? `<div class="row account-edit">${label}<b>${esc(value)}</b></div>`
        : `<button type="button" class="row account-edit" data-act="edit-personal" data-field="${field}">
        ${label}<b class="${value ? "" : "muted"}">${esc(value || t("Указать", "Add", "添加"))}</b></button>`).join("");
  }
  const disabled = edit.busy ? "disabled" : "";
  return `<form class="profile-editor stack" id="personal-fields">
    <label>${email}<input class="field" type="email" name="email" id="contact-email" autocomplete="email" maxlength="254" value="${esc(edit.email)}" ${disabled}></label>
    <label>${gender}<select class="field" name="gender" id="contact-gender" ${profileFieldLocked("gender") ? "disabled" : disabled}>
      ${options.map(([value, text]) => `<option value="${value}" ${edit.gender === value ? "selected" : ""}>${text}</option>`).join("")}</select></label>
    <label>${birth}<input class="field" type="date" name="birth_date" id="contact-birth_date" autocomplete="bday"
      min="1900-01-01" max="${local().toISOString().slice(0,10)}" value="${esc(edit.birth_date)}" ${profileFieldLocked("birth_date") ? "disabled" : disabled}></label>
    ${!edit.error && (!info.gender || !info.birth_date) ? `<div class="small">${profileLockMessage()}</div>` : ""}
    ${profileActions(edit, t("Сохранить", "Save", "保存"))}</form>`;
}

function profileActions(edit, label) {
  const disabled = edit.busy ? "disabled" : "";
  return `${edit.error ? `<p class="warn" role="alert">${esc(edit.error)}</p>` : ""}
    <button class="btn" type="submit" ${disabled}>${edit.busy ? "…" : label}</button>
    <button class="link" type="button" data-act="profile-cancel" ${disabled}>${t("Отмена", "Cancel", "取消")}</button>`;
}

function deleteAccountForm() {
  if (S.role || !guestPhone()) return "";
  const edit = S.profileEdit, label = t("Удалить аккаунт", "Delete account", "删除账户");
  if (!edit) return `<button class="link warn delete-account" data-act="edit-delete">${label}</button>`;
  if (edit.field !== "delete") return "";
  return `<form class="profile-editor stack" id="delete-account">
    <strong>${t("Удалить аккаунт навсегда?", "Permanently delete account?", "永久删除账户？")}</strong>
    <p class="note">${t("Профиль, скидка и корзина будут удалены. Доступ к истории заказов восстановить не получится.",
       "Your profile, discount and cart will be removed. You cannot recover access to your order history.", "个人资料、折扣和购物车将被删除，无法恢复订单历史。")}</p>
    <label>${t("Текущий пароль", "Current password", "当前密码")}
      <input class="field" type="password" id="delete-password" autocomplete="current-password" required ${edit.busy ? "disabled" : ""}></label>
    <label class="delete-consent"><input type="checkbox" id="delete-confirm" required ${edit.confirmed ? "checked" : ""} ${edit.busy ? "disabled" : ""}>
      ${t("Понимаю, что отменить удаление нельзя", "I understand this cannot be undone", "我了解此操作无法撤销")}</label>
    ${profileActions(edit, label)}</form>`;
}

async function submitAccountForm(form) {
  const edit = S.profileEdit, account = S.session;
  if (!edit || edit.busy || !account || S.tab !== "details") return;
  const deleting = form.id === "delete-account";
  if (edit.field !== (deleting ? "delete" : "personal")) return;
  const current = () => S.profileEdit === edit && S.session?.id === account.id;
  const body = deleting
    ? { p_password: form.querySelector("#delete-password").value, p_confirm: form.querySelector("#delete-confirm").checked }
    : {};
  if (deleting && (!body.p_password || !body.p_confirm)) return;
  if (deleting) form.querySelector("#delete-password").value = "";
  edit.busy = true; edit.error = ""; render();
  try {
    const access = await token();
    if (!access || !current()) throw new Error();
    if (!deleting) {
      // This RPC replaces all three fields. Never erase fields the guest has not edited.
      if (profileFlight || !S.profileDetails) await loadProfileDetails();
      if (!current() || !S.profileDetails || S.checkout.busy) throw new Error();
      if (edit.error) { edit.busy = false; render(); return; }
      Object.assign(body, { p_email: edit.email.trim() || null, p_gender: edit.gender || null, p_birth_date: edit.birth_date || null });
    }
    const result = await boundedRequest(signal => rpc(deleting ? "delete_my_account" : "save_profile_details", body, access, signal));
    if (!current()) return;
    if (deleting) {
      if (result !== true) throw new Error();
      saveSession(null);
      store.set(cartKey(account), null);
      S.account.name = S.account.phone = "";
      S.navigation = []; S.tab = "menu";
      window.scrollTo(0, 0);
    } else {
      if (!result || Array.isArray(result)) throw new Error();
      profileFlight = null;
      S.profileDetails = result;
      if (edit.dirty.has("email")) S.checkout.receiptEmail = null;
    }
    S.profileEdit = null;
    render();
    toast(deleting ? t("Аккаунт удалён", "Account deleted", "账户已删除") : t("Данные сохранены", "Details saved", "资料已保存"));
  } catch (error) {
    if (!current()) return;
    const message = error.text || "";
    if (/profile_field_locked/.test(message)) void loadProfileDetails();
    edit.error = /incorrect_password/.test(message) ? t("Неверный пароль", "Incorrect password", "密码错误")
      : /active_orders/.test(message) ? t("Дождитесь завершения всех заказов.", "Wait until all orders are complete.", "请等待所有订单完成。")
      : /staff_account/.test(message) ? t("Для удаления рабочего аккаунта обратитесь к владельцу.", "Ask the owner about closing a staff account.", "请联系店主注销员工账户。")
      : /profile_field_locked/.test(message) ? profileLockMessage()
      : /invalid_email/.test(message) ? t("Проверьте адрес почты.", "Check your email address.", "请检查邮箱地址。")
      : /invalid_birth_date/.test(message) ? t("Проверьте дату рождения.", "Check your date of birth.", "请检查出生日期。")
      : t("Не удалось выполнить запрос. Попробуйте ещё раз.", "Request failed. Please try again.", "操作失败，请重试。");
    edit.busy = false; edit.confirmed = false; render();
  }
}

function profileEditor() {
  const edit = S.profileEdit;
  if (edit && !["name", "password"].includes(edit.field)) return "";
  if (!edit) return `<button class="row account-edit" data-act="edit-name" aria-label="${t("Изменить имя", "Edit name", "修改姓名")}">
    ${t("Имя", "Name", "姓名")}<b>${esc(S.session.name || t("Изменить имя", "Edit name", "修改姓名"))}</b></button>
    <button class="row account-edit" data-act="edit-password">${t("Изменить пароль", "Change password", "修改密码")}</button>`;
  const disabled = edit.busy ? "disabled" : "";
  return `<form id="profile-editor" class="profile-editor stack">
    ${edit.field === "name" ? `<label>${t("Имя", "Name", "姓名")}
      <input class="field" id="profile-name" autocomplete="given-name" value="${esc(edit.name)}" required ${disabled}></label>` :
      `<label>${t("Текущий пароль", "Current password", "当前密码")}
        <input class="field" id="profile-current" type="password" autocomplete="current-password" required ${disabled}></label>
      <label>${t("Новый пароль (от 6 символов)", "New password (6+ characters)", "新密码（至少 6 位）")}
        <input class="field" id="profile-new" type="password" autocomplete="new-password" minlength="6" required ${disabled}></label>
      <label>${t("Повторите новый пароль", "Confirm new password", "确认新密码")}
        <input class="field" id="profile-confirm" type="password" autocomplete="new-password" required ${disabled}></label>`}
    ${edit.error ? `<span class="warn" role="alert">${esc(edit.error)}</span>` : ""}
    <button class="btn" type="submit" data-act="profile-save" ${disabled}>${edit.busy ? "…" : t("Сохранить", "Save", "保存")}</button>
    <button class="link" type="button" data-act="profile-cancel" ${disabled}>${t("Отмена", "Cancel", "取消")}</button>
  </form>`;
}

// Verify the current password in an isolated session. Only the original session can change this account.
async function verifyProfilePassword(id, email, password) {
  const proof = await boundedRequest(signal => api("/auth/v1/token?grant_type=password",
    { method: "POST", body: { email, password }, signal }));
  const access = proof?.access_token;
  if (access && access !== S.session?.access) {
    void boundedRequest(signal => api("/auth/v1/logout?scope=local", { method: "POST", token: access, signal })).catch(() => {});
  }
  return !!access && proof?.user?.id === id;
}

async function saveProfileEdit() {
  const edit = S.profileEdit;
  if (!edit || edit.busy || !S.session || S.tab !== "details") return;
  const { id, email } = S.session, generation = sessionManager.generation;
  const current = () => S.profileEdit === edit && S.session?.id === id && generation === sessionManager.generation;
  const changingPassword = edit.field === "password";
  const name = edit.name.trim();
  let body;
  if (changingPassword) {
    const old = document.getElementById("profile-current"), next = document.getElementById("profile-new");
    const repeat = document.getElementById("profile-confirm");
    if (!old.value || next.value.length < 6) edit.error = t("Введите текущий пароль и новый пароль от 6 символов.", "Enter the current password and at least 6 characters for the new password.", "请输入当前密码和至少 6 位的新密码。");
    else if (next.value.length > 64) edit.error = t("Новый пароль должен содержать не более 64 символов.", "Use up to 64 characters for the new password.", "新密码不能超过 64 个字符。");
    else if (next.value !== repeat.value) edit.error = t("Новые пароли не совпадают.", "New passwords do not match.", "两次输入的新密码不一致。");
    else if (next.value === old.value) edit.error = t("Новый пароль совпадает с текущим.", "Choose a different password.", "新密码不能与当前密码相同。");
    else body = { current_password: old.value, password: next.value };
    old.value = next.value = repeat.value = "";
  } else if (!name) edit.error = t("Введите имя.", "Enter a name.", "请输入姓名。");
  else if (name.length > 40) edit.error = t("Укажите имя до 40 символов.", "Use up to 40 characters for your name.", "姓名不能超过 40 个字符。");
  else body = { data: { name } };
  if (!body) return render();
  edit.error = ""; edit.busy = true; render();
  let verifying = changingPassword;
  const wrongPassword = t("Неверный текущий пароль.", "Incorrect current password.", "当前密码不正确。");
  try {
    if (changingPassword && !await verifyProfilePassword(id, email, body.current_password)) {
      edit.error = wrongPassword;
      return;
    }
    if (!current()) return;
    verifying = false;
    const access = await token();
    if (!current()) return;
    if (!access) throw new Error("offline");
    const user = await boundedRequest(signal => api("/auth/v1/user", { method: "PUT", token: access, body, signal }));
    if (!current()) return;
    if (user?.id !== id) throw new Error("account_changed");
    if (!changingPassword) {
      const updated = user.user_metadata?.name || name;
      saveSession({ ...S.session, name: updated }, { rotated: true });
    }
    S.profileEdit = null;
    render();
    toast(changingPassword ? t("Пароль изменён", "Password changed", "密码已修改") : t("Имя изменено", "Name updated", "姓名已更新"));
  } catch (error) {
    if (!current()) return;
    edit.error = verifying && [400, 401].includes(error.status) ? wrongPassword
      : error.status === 429 ? t("Слишком много попыток. Повторите позже.", "Too many attempts. Try again later.", "尝试次数过多，请稍后重试。")
      : t("Не удалось сохранить изменения. Повторите попытку.", "Could not save changes. Try again.", "无法保存更改，请重试。");
  } finally {
    if (current()) { edit.busy = false; render(); }
  }
}

document.addEventListener("submit", event => {
  if (["personal-fields", "delete-account"].includes(event.target.id)) {
    event.preventDefault();
    void submitAccountForm(event.target);
    return;
  }
  if (event.target.id !== "profile-editor") return;
  event.preventDefault();
  void saveProfileEdit();
});

function renderAccount() {
  const header = `<div class="page">${topBar()}<h1>${t("Профиль", "Profile", "个人资料")}</h1>`;
  const version = WEB_VERSION ? `<small class="profile-version muted">${t("Версия", "Version", "版本")} ${esc(WEB_VERSION)}</small>` : "";
  const documents = `${privacyLink()}<a class="note" style="display:block;margin:12px 0;color:inherit" href="../terms.html" target="_blank" rel="noopener">${t("Условия заказа и контакты", "Ordering terms and contacts", "订购条款和联系方式")}</a>`;
  const preferences = activeOrderShortcut() + menuPreferences() + notificationSettings() + `<section class="cafe-contact">
    <h2 class="label">${t("Контакты кофейни", "Café contacts", "咖啡馆联系方式")}</h2>
    <p id="menu-hours" class="status ${isOpen() ? "" : "closed"}">${hoursStatus()}</p>
    <p class="status">${cafeLinks()}</p></section>`;
  if (!S.session) return `${header}${accountEntry()}${preferences}${documents}${version}</div>`;
  const history = personalCheckout() ? `<button class="row history-link" data-tab="history">${t("Мои заказы", "My orders", "我的订单")}<span aria-hidden="true">›</span></button>` : "";
  const mode = S.role ? `<button class="btn line" data-act="switch-mode">${t("Сменить режим", "Switch mode", "切换模式")}</button>` : "";
  return `${header}${guestPhone() && avatar?.row() || ""}
    ${loyaltyCard()}<button class="row history-link" data-tab="details">${esc(S.session.name?.trim() || t("Мой аккаунт", "My account", "我的账户"))}<span aria-hidden="true">›</span></button>
    ${history}${mode}${preferences}
    ${documents}<button class="link warn" data-act="signout">${t("Выйти", "Sign out", "退出登录")}</button>${version}</div>`;
}

function renderDetails() {
  if (!S.session) return renderAccount();
  const phone = guestPhone();
  return `<div class="page">${topBar()}<h1>${t("Аккаунт", "Account", "账户")}</h1>
    <div class="table" style="margin-top:16px">
      <div><span>${phone ? t("Телефон", "Phone", "电话") : t("Логин", "Login", "用户名")}</span>
        <b>${esc(phone ? phoneText(phone) : S.session.email?.split("@")[0])}</b></div>
    </div>
    ${profileEditor()}${optionalProfileFields()}${deleteAccountForm()}</div>`;
}

function renderHistory() {
  const recentIds = new Set(S.history.map(o => o.id));
  const orders = S.showHistory ? [...S.history, ...S.olderOrders.filter(o => !recentIds.has(o.id))] : S.history.slice(0, 3);
  return `<div class="page">${topBar()}<h1>${t("Мои заказы", "My orders", "我的订单")}</h1>
    ${orders.length ? orders.map(o => {
      const when = local(new Date(o.pickup_at || o.created_at));
      const bad = FINISHED.includes(o.status) && o.status !== "done";
      return `<div class="row"><div class="info"><span class="name">№${o.number} · ${dayName(when)}, ${hhmm(when)}</span>
        <span class="meta">${esc(o.items.map(l => l.quantity + "× " + l.title).join(", "))}</span>
        <span class="small ${bad ? "warn" : ""}" style="font-weight:600">${statusText(o)}</span></div>
        ${o.total != null ? `<span class="price">${price(o.total)}</span>` : ""}</div>`;
    }).join("") : `<p class="note">${t("Здесь появятся ваши заказы со всех устройств", "Your orders from every device show up here")}</p>${goToMenu()}`}
    ${S.history.length > 3 ? `<div class="stack" style="margin-top:12px">
      ${S.showHistory && S.history.length >= 30 && !S.olderEnd ? `<button class="btn line" data-act="older-orders" ${S.olderBusy ? "disabled" : ""}>${t("Показать ещё", "Load more", "加载更多")}</button>` : ""}
      <button class="btn line" data-act="toggle-history">${S.showHistory ? t("Свернуть", "Show less", "收起") : t("Посмотреть все", "View all", "查看全部")}</button>
    </div>` : ""}
  </div>`;
}

function dessertPushNeedsHomeScreen() {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent || "")
    || (/Mac/.test(navigator.platform || "") && navigator.maxTouchPoints > 1);
  return ios && !navigator.standalone && !matchMedia("(display-mode: standalone)").matches;
}
function supportsDessertPush() {
  return window.isSecureContext && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window
    && !dessertPushNeedsHomeScreen();
}
function renderDessertPush() {
  const heading = t("Уведомления о новинках", "New dessert notifications");
  if (dessertPushNeedsHomeScreen()) {
    const tip = t("Добавьте DAD на экран «Домой». Затем откройте DAD с экрана «Домой» и включите уведомления в аккаунте.",
      "Add DAD to your Home Screen. Then open it from the Home Screen and turn on notifications in Account.");
    return `<section class="dessert-push stack"><div class="heading"><h2>${heading}</h2></div><p class="note">${tip}</p></section>`;
  }
  if (!supportsDessertPush()) return "";
  const p = S.dessertPush;
  const denied = Notification.permission === "denied" && !p.subscription;
  const ready = p.registration && (p.key || p.subscription);
  const action = p.subscription ? t("Отключить уведомления", "Turn off notifications")
    : ready ? t("Включить уведомления", "Turn on notifications") : p.issue ? t("Повторить", "Try again") : "…";
  const message = denied ? t("Разрешите уведомления DAD в настройках устройства.", "Allow notifications from DAD in your device settings.")
    : {
        unavailable: t("Уведомления пока недоступны.", "Notifications are temporarily unavailable."),
        subscribe: t("Не удалось включить уведомления. Попробуйте ещё раз.", "Could not turn on notifications. Try again."),
        unsubscribe: t("Не удалось отключить уведомления. Попробуйте ещё раз.", "Could not turn off notifications. Try again."),
        localOnly: t("Уведомления на этом устройстве отключены.", "Notifications are off on this device."),
      }[p.issue];
  return `<section class="dessert-push stack"><div class="heading"><h2>${heading}</h2></div>
    ${!p.subscription && ready && !denied ? `<p class="note">${t("Нажимая «Включить уведомления», я соглашаюсь получать рекламу новых десертов DAD. Отключить её можно здесь.", "By turning on notifications, I agree to receive ads for new DAD desserts. I can turn them off here.", "开启通知即表示我同意接收 DAD 新甜品广告。我可以随时在此关闭。")}</p>` : ""}
    ${message ? `<p class="note" role="status">${message}</p>` : ""}
    <button class="btn line" data-act="dessert-push" ${p.busy || denied || (!ready && !p.issue) ? "disabled" : ""}>${p.busy ? "…" : action}</button></section>`;
}
function updateDessertPush() {
  const section = document.querySelector(".dessert-push");
  if (section) section.outerHTML = renderDessertPush();
}
function vapidKey(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{87}$/.test(value)) return null;
  const bytes = Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/") + "="), char => char.charCodeAt(0));
  return bytes.length === 65 && bytes[0] === 4 ? bytes : null;
}
async function prepareDessertPush() {
  const p = S.dessertPush;
  if (!supportsDessertPush() || p.busy || (S.session && !guestPhone())) return;
  p.busy = true; p.issue = null; updateDessertPush();
  try {
    const [registration, key] = await Promise.all([
      navigator.serviceWorker.register("dessert-sw.js", { scope: "./" }),
      rpc("dessert_web_push_key", {}).catch(() => null),
    ]);
    const ready = registration.active ? registration : await navigator.serviceWorker.ready;
    if (registration.scope !== ready.scope) throw new Error("Invalid push scope");
    p.registration = ready;
    p.subscription = await ready.pushManager.getSubscription();
    p.key = vapidKey(key);
    if (!p.key && !p.subscription) p.issue = "unavailable";
  } catch {
    p.issue = "unavailable";
  }
  p.busy = false; updateDessertPush();
}
async function toggleDessertPush() {
  const p = S.dessertPush;
  if (!supportsDessertPush() || p.busy) return;
  if (!p.registration || (!p.key && !p.subscription)) return prepareDessertPush();
  const active = p.subscription;
  p.busy = true; p.issue = null; updateDessertPush();
  try {
    if (active) {
      const { endpoint, keys } = active.toJSON();
      const removed = await rpc("unregister_dessert_web_push", { p_endpoint: endpoint, p_auth: keys?.auth }).catch(() => false);
      if (!await active.unsubscribe() && await p.registration.pushManager.getSubscription()) throw new Error("Unsubscribe failed");
      p.subscription = null;
      if (removed !== true) p.issue = "localOnly";
    } else {
      // The browser prompt must be started by this click, especially on iOS.
      const subscription = await p.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: p.key });
      try {
        const { endpoint, keys } = subscription.toJSON();
        if (!endpoint || !keys?.p256dh || !keys.auth) throw new Error("Missing subscription fields");
        const registered = await rpc("register_dessert_web_push", { p_endpoint: endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth });
        if (registered !== true) throw new Error("Registration failed");
        p.subscription = subscription;
      } catch (error) {
        await subscription.unsubscribe().catch(() => false);
        throw error;
      }
    }
  } catch {
    p.issue = active ? "unsubscribe" : "subscribe";
  }
  p.busy = false; updateDessertPush();
}
async function openDessertFromPush(id) {
  if (!S.bundled) { S.dessertPush.pendingItem = id; return; }
  if (safeItemId(id) && !findItem(id)) { await loadServer(); merge(); }
  const item = safeItemId(id) && findItem(id);
  S.promoPostId = null;
  S.extras = null;
  if (item && !item.hidden) openItemDetail(id);
  else { S.tab = "menu"; S.navigation = []; S.pay = null; dismissItemDetail(); }
}

/** The guest's open orders (today and later), the current one included. */
function openOrders() {
  const list = S.history.filter(o => !FINISHED.includes(o.status) && isCurrent(o) && o.token);
  return S.myOrder && !list.some(o => o.id === S.myOrder.id) ? [S.myOrder, ...list] : list;
}
function renderFulfillment() {
  const c = S.checkout;
  const fulfillment = [
    ["dinein", t("В зале", "Dine in")], ["pickup", t("Самовывоз", "Pickup")],
    ...(OFFER_DELIVERY ? [["delivery", t("Доставка", "Delivery")]] : []),
  ];
  return `<div style="margin:12px 0"><div class="label">${t("Как получить заказ", "How to get your order")}</div>
    <div class="wrap" role="group" aria-label="${t("Получение заказа", "Fulfillment method")}">${fulfillment.map(([mode, label]) =>
      `<button class="chip ${c.fulfillment === mode ? "on" : ""}" data-act="${mode}-mode" aria-pressed="${c.fulfillment === mode}" ${c.busy ? "disabled" : ""}>${label}</button>`
    ).join("")}</div></div>`;
}
function renderCart() {
  // A placed order never blocks the next one: with something in the cart the cart comes first, the open orders are
  // cards above it; with an empty cart the current order is shown, with «Дозаказать».
  if (S.myRef && (!S.cart.length || S.viewing)) {
    const open = openOrders();
    return `<div class="page">${topBar()}
      ${open.length > 1 ? `<div class="wrap" style="margin-top:8px">${open.map(o => `<button class="chip ${o.id === S.myOrder?.id ? "on" : ""}" data-open="${o.id}">№${o.number}</button>`).join("")}</div>` : ""}
      ${renderStatus()}
      ${!S.myOrder || FINISHED.includes(S.myOrder.status) ? "" : `<div class="stack" style="margin-top:20px">${S.cart.length ? `<button class="btn" data-act="tocart">${t("Вернуться к корзине", "Back to the cart")}</button>`
        : `<button class="btn line" data-tab="menu">${t("Дозаказать", "Order more")}</button>`}</div>`}</div>`;
  }
  const cards = openOrders().map(o => `<button class="ordercard" data-open="${o.id}"><span><b>${t("Заказ", "Order")} №${o.number}</b>
    <small class="${o.status === "unpaid" || deliveryDue(o) ? "warn" : "muted"}">${[o.status === "unpaid" ? t("Ждёт оплаты", "Awaiting payment") : scheduled(o) ? t("Предзаказ принят", "Pre-order accepted") : statusText(o),
      o.pickup_at ? pickupText(o.pickup_at) : null].filter(Boolean).join(" · ")}</small></span><span>›</span></button>`).join("");
  if (!S.cart.length) return `<div class="page">${topBar()}<h1>${t("Мой заказ", "My order")}</h1>
    <div class="empty stack"><b>${t("Заказ пуст", "Your order is empty", "订单为空")}</b>
      ${goToMenu()}
      ${favoriteItems().length ? `<button class="btn" data-tab="favorites">${t("Выбрать из избранного", "Choose from favorites", "从收藏中选择")}</button>` : ""}</div></div>`;
  const pre = preorderCart(), total = cartTotal(), full = cartFullTotal(total);
  const savings = cartSavings();
  const showEveningNote = pre && eveningPreorderNotice();
  const preNote = showEveningNote ? `<p class="preorder-note" role="status">${savings
    ? t("Вечерняя скидка на десерты не действует на предзаказы. Персональная скидка учтена.",
        "The evening dessert discount doesn’t apply to pre-orders. Your personal discount has been applied.", "预订订单不享受晚间甜点优惠。已应用专属折扣。")
    : t("Вечерняя скидка на десерты не действует на предзаказы.", "The evening dessert discount doesn’t apply to pre-orders.", "预订订单不享受晚间甜点优惠。")}</p>` : "";
  const over = overStock();
  const lines = S.cart.map((l, i) => {
    const r = resolve(l);
    if (!r && (S.structure || l.id.startsWith("copy-")) && !findItem(l.id)) {
      const original = S.custom.find(row => row.id === l.id)?.item || allItems(S.bundled).find(item => item.id === l.id);
      return `<div class="row"><div class="info"><span class="name word-label">${productText(L(original?.name) || t("Позиция", "Item", "商品"))}</span>
        <span class="out">${t("Нет в наличии", "Out of stock", "已售罄")}</span></div>
        <button class="link" data-act="remove-unavailable-flavor" data-index="${i}">${t("Убрать", "Remove")}</button></div>`;
    }
    if (!r && requiresFlavor(l.id)) return `<div class="row"><div class="info"><span class="name word-label">${productText(L(findItem(l.id)?.name) || (isMochi(l.id) ? t("Моти", "Mochi", "麻糬") : t("Сок Rich","Rich Juice","Rich 果汁")))}</span>
      <span class="out">${t("Вкус недоступен", "Flavor unavailable", "此口味已售罄")}</span></div>
      <button class="link" data-act="remove-unavailable-flavor" data-index="${i}">${t("Убрать", "Remove")}</button></div>`;
    if (!r) return l.unit === "diameter" ? `<div class="row"><div class="info"><span class="name word-label">${productText(L(l.name) || t("Торт", "Cake"))}</span>
      <span class="out">${diameterText(l.amount)} · ${t("Размер недоступен", "Size unavailable")}</span></div>
      <button class="link" data-remove-diameter="${i}">${t("Убрать", "Remove")}</button></div>` : "";
    const f = r.item.flavors?.find(f => f.id === l.flavor);
    const p = unitPrice(l, r), extras = addonsOf(l), discount = promoFor(r.item, true);
    const regular = fullSortPrice(r.item, r.v, l.flavor);
    const before = regular == null ? null : regular + extras.reduce((sum, a) => sum + a.price, 0);
    const reduced = discount && p != null && before > p;
    const preparation = drinkSummary(l);
    const portion = portionLabel(r.v, f ?? r.v, excludedComponents(r.v, l));
    const details = [isCakePreorder(r.v) ? portion + t(" · предзаказ", " · pre-order") : r.v.unit === "pc" && !servingGrams(r.v, f) ? null : portion, r.v.milk && r.v.milk !== "regular" ? MILKS[r.v.milk][S.lang === "ru" ? 0 : 1] : null, f ? L(f.name) : null].filter(Boolean).join(" · ");
    const ok = available(l.id, l.flavor, r.v);
    const removed = excludedComponents(r.v, l).map(component => L(component.name)).filter(Boolean);
    return `<div class="row cart-line"><button type="button" class="cart-product" data-cart-line="${i}" ${S.checkout.busy ? "disabled" : ""}>
      ${thumb(l.id)}<span class="info"><span class="name word-label">${productText(L(r.item.name))}</span><span class="meta word-label">${productText(details)}</span>
      ${preparation ? `<span class="drink-notes">${productText(preparation)}</span>` : ""}
      ${extras.length ? `<span class="meta word-label" style="color:var(--blue);font-weight:600">+ ${productText(extras.map(a => addonName(a).toLowerCase()).join(addonSeparator()))}</span>` : ""}
      ${renderRemovedIngredients(removed)}
      ${missingKitchenAddon(l) ? `<span class="out">${t("Добавка недоступна. Удалите блюдо и выберите добавки заново.", "An extra is unavailable. Remove this dish and choose again.", "配菜已售罄，请移除此菜品并重新选择。")}</span>` : ""}
      ${cartPreparationChanged(l, r.v) ? `<span class="out">${t("Состав изменился. Добавьте позицию заново.", "The recipe has changed. Add the item again.")}</span>` : ""}
      ${ok ? (over.has(lineKey(l)) ? `<span class="out">${t("Уменьшите количество", "Reduce quantity")}</span>` : "") : `<span class="out">${t("Нет в наличии", "Out of stock")}</span>`}
      <span class="line-cost">${reduced ? `<span class="pct">−${discount.percent}%</span>` : ""}${p != null && l.quantity > 1 ? `<span>${price(p)} × ${l.quantity}</span>` : ""}
        <b class="price">${p == null ? "—" : price(p * l.quantity)}</b>
        ${reduced ? `<s class="muted">${price(before * l.quantity)}</s>` : ""}</span></span></button>
      <div class="qty"><button data-dec="${i}" aria-label="${t("Уменьшить", "Decrease", "减少")} · ${esc(L(r.item.name))}">−</button><span>${l.quantity}</span><button data-inc="${i}" aria-label="${t("Увеличить", "Increase", "增加")} · ${esc(L(r.item.name))}">+</button></div></div>`;
  }).join("");
  const nutrition = cartNutrition();
  const hasKitchenExtras = S.cart.some(l => addonsOf(l).some(kitchenExtra));
  const nutritionText = nutrition ? `<p class="note">${hasKitchenExtras ? t("КБЖУ без добавок", "Nutrition excluding extras", "不含配菜的营养成分") : t("КБЖУ заказа", "Order nutrition")}${nutrition.incomplete ? t(" (частично)", " (partial)") : ""} · ${nutrition.estimate ? "≈ " : ""}${esc(kbju(nutrition.total))}</p>` : "";
  return `<div class="page">${topBar(`<button class="link" data-act="empty">${t("Очистить", "Clear")}</button>`)}<h1>${t("Мой заказ", "My order")}</h1>
    ${renderFulfillment()}${cards}${loyaltyCard(true)}${lines}${nutritionText}${savings}${preNote}<div class="total" data-cart-total="${total}"><span>${t("К оплате", "To pay")}</span><b><span>${total != null ? price(total) : "—"}</span>${full != null ? `<s class="muted" style="font-size:.7em">${price(full)}</s>` : ""}</b></div>${renderCheckout(showEveningNote)}</div>`;
}

function checkoutSchedule(c) {
  const delivery = isDeliveryCheckout(c);
  const cakePreorder = hasCakePreorder();
  const asap = canOrderNow(c);
  const pre = c.later || !asap;
  const days = cakePreorder ? CAKE_PREORDER_DAYS : delivery ? DELIVERY_DAYS : PREORDER_DAYS;
  const all = pre ? slots(days, cakePreorder ? CAKE_PREORDER_LEAD_MINUTES : PREORDER_LEAD_MINUTES) : [];
  const day = Math.max(0, Math.min(c.day, all.length - 1));
  const slot = all[day]?.find(time => time.getTime() === c.slot);
  return { asap, pre, all, day, slot, cakePreorder };
}

function renderDeliveryAddress(address) {
  const picker = S.streetPicker;
  const suggestions = picker.open ? matchingDeliveryStreets() : [];
  return `<div class="label">${t("Адрес доставки", "Delivery address")}</div>
    <div class="note">${t("Город", "City")} · ${t(DELIVERY_CITY, "Vladivostok")}</div>
    <div class="delivery-field" id="street-picker">
      <label for="c-street">${t("Улица", "Street")}</label>
      <input class="field" id="c-street" role="combobox" aria-autocomplete="list" aria-controls="delivery-streets"
        aria-expanded="${suggestions.length > 0}" autocomplete="off" autocorrect="off" spellcheck="false" maxlength="120" required
        value="${esc(address.street)}">
      <div id="delivery-streets" class="street-options" role="listbox" aria-label="${t("Подсказки улиц", "Street suggestions")}"
        ${suggestions.length ? "" : "hidden"}>${suggestions.map((name, i) => `<button type="button" role="option" tabindex="-1" id="delivery-street-${i}"
          aria-selected="${i === picker.index}" data-delivery-street="${esc(name)}">${esc(name)}</button>`).join("")}</div>
    </div>
    <div class="delivery-parts">
      <div class="delivery-field"><label for="c-house">${t("Дом", "Building")}</label>
        <input class="field" id="c-house" autocomplete="off" maxlength="40" required value="${esc(address.house)}"></div>
      <div class="delivery-field"><label for="c-apartment">${t("Квартира (необязательно)", "Flat (optional)")}</label>
        <input class="field" id="c-apartment" autocomplete="off" maxlength="30" value="${esc(address.apartment)}"></div>
    </div>
    <div class="delivery-field"><label for="c-details">${t("Подъезд, этаж и другие детали (необязательно)", "Entrance, floor and other details (optional)")}</label>
      <textarea class="field" id="c-details" rows="2" maxlength="${DELIVERY_ADDRESS_MAX}">${esc(address.details)}</textarea></div>`;
}

const checkoutPayment = c => ownerOrder() ? "card" : usesQrPayment(c) ? "sbp_early" : c.payment;
const offersReceiptEmail = (payment, total) => payment === "card" && total > 0 && guestPhone() && !S.role;
const receiptEmail = () => (S.checkout.receiptEmail ?? S.profileDetails?.email ?? "").trim();

function renderCheckout(showEveningNote) {
  const c = S.checkout;
  const heading = `<div class="heading"><h2>${t("Оформление", "Checkout")}</h2></div>`;
  const delivery = isDeliveryCheckout(c);
  const paused = S.paused ? `<p class="note warn">${delivery
    ? t("Доставка временно недоступна. Приём заказов на паузе.", "Delivery is temporarily unavailable while orders are paused.")
    : t("Приём заказов временно приостановлен.", "Orders are temporarily paused.")}</p>` : "";
  if (S.session && !personalCheckout()) return heading + paused + `<p>${t("Для заказа нужен аккаунт с номером телефона.", "Use an account with a phone number to order.", "请使用绑定电话号码的账户下单。")}</p>
    <button class="btn line" data-act="signout">${t("Выйти", "Sign out", "退出登录")}</button>`;
  if (!personalCheckout()) return heading + paused + `${delivery && !S.paused
    ? `<p class="note">${t("После входа укажите адрес и время. Когда заказ будет готов, бариста согласует стоимость доставки.", "Sign in to enter the address and time. Once the order is ready, a barista will confirm the delivery fee.")}</p>`
    : ""}
    ${accountEntry()}`;
  if (S.paused) return heading + paused;
  const { asap, pre, all, day, slot, cakePreorder } = checkoutSchedule(c);
  const byQr = !ownerOrder() && usesQrPayment(c);
  const address = delivery ? deliveryAddressText(c.address) : "";
  const preparationChanged = S.cart.some(l => cartPreparationChanged(l, resolve(l)?.v));
  const blocked = S.cart.some(l => !cartLineAvailable(l)) || overStock().size > 0;
  const total = cartTotal();
  const reason = preparationChanged ? t("Состав изменился. Добавьте позицию заново.", "The recipe has changed. Add the item again.")
    : blocked ? t("Уберите позиции, которых нет в наличии, или уменьшите количество.", "Remove the items that are out of stock or reduce them.")
    : total == null ? t("У некоторых позиций пока нет цены — такой заказ можно сделать на кассе.", "Some items have no price yet — please order them at the counter.")
    : byQr && total <= 0 ? (delivery ? t("Для доставки нужна корзина с положительной суммой.", "Delivery requires a positive order total.")
      : t("Для заказа с нулевой суммой выберите оплату на кассе.", "Choose payment at the counter for an order with a zero total."))
    : pre && !all.length ? t("Нет свободного времени для предзаказа.", "No pre-order times available.")
    : deliveryAddressTooLong(address) ? t("Сократите адрес и детали доставки до 200 символов.", "Shorten the address and delivery details to 200 characters.") : null;
  const ok = !reason && (!pre || slot) && (!delivery || address);
  return `${heading}<div class="stack" style="margin-top:12px">
    <textarea class="field" id="c-comment" rows="2" placeholder="${t("Комментарий (необязательно)", "Comment (optional)")}">${esc(c.comment)}</textarea>
    ${asap || delivery || cakePreorder ? "" : `<div class="warn small" style="font-weight:600">${t("Сейчас мы закрыты — можно оформить предзаказ ко времени.", "We are closed now — you can pre-order for a later time.")} ${hoursStatus()}</div>`}
    ${delivery ? `${renderDeliveryAddress(c.address)}
      <div class="label">${t("К какому времени приготовить", "When to have it ready")}</div>`
      : cakePreorder ? "" : `<div class="wrap">${asap ? `<button class="chip ${pre ? "" : "on"}" data-act="asap">${t("Как можно скорее", "As soon as possible")}</button>` : ""}<button class="chip ${pre ? "on" : ""}" data-act="later">${t("Ко времени", "For a time")}</button></div>`}
    ${cakePreorder ? `<div class="note">${t("Торты диаметром 18 и 25 см готовим не менее 2 дней. Выберите дату и время предзаказа для всего заказа.", "Cakes with a diameter of 18 or 25 cm need at least 2 days. Choose a pre-order date and time for the whole order.")}</div>` : ""}
    ${all.length ? `<div class="wrap">${all.map((list, i) => `<button class="chip ${i === day ? "on" : ""}" data-day="${i}">${dayName(list[0])}</button>`).join("")}</div>
      <div class="chips" style="position:static;padding-top:0">${all[day].map(s => `<button class="chip ${slot === s ? "on" : ""}" data-slot="${s.getTime()}">${hhmm(s)}</button>`).join("")}</div>` : ""}
    ${ownerOrder() ? "" : delivery ? `<div class="note">${t("Доставка Яндекс Go. Сначала оплатите заказ по QR. Когда заказ будет готов, бариста позвонит и согласует стоимость доставки. Доставка оплачивается отдельно после согласования.",
      "Yandex Go delivery. First pay for the order by QR. Once the order is ready, the barista calls to agree on the delivery fee. You pay for delivery separately after confirmation.")}</div>`
      : c.prepayRequired ? `<div class="note">${t("Для этого номера нужна предоплата по СБП. Оплатите заказ по QR или обратитесь к бариста.", "This number requires prepayment. Pay by QR or contact the barista.", "此号码需要预付，请扫码付款或联系咖啡师。")}</div>`
      : `<div class="label">${t("Оплата на кассе", "Pay at the counter")}</div>
    <div class="wrap">${["card", "cash"].map(p => {
      const selected = !byQr && c.payment === p;
      return `<button class="chip ${selected ? "on" : ""}" data-pay="${p}" aria-pressed="${selected}">${PAYMENTS[p][S.lang === "ru" ? 0 : 1]}</button>`;
    }).join("")}</div>
    ${SHOW_OPTIONAL_SBP ? `<div class="wrap"><button class="chip ${c.sbpEarlyAccess ? "on" : ""}" data-pay="sbp" aria-pressed="${c.sbpEarlyAccess}">${t("СБП по QR · ранний доступ", "SBP by QR · early access")}</button></div>` : ""}`}
    ${offersReceiptEmail(checkoutPayment(c), total) ? `<div class="delivery-field">
      <label for="c-receipt-email">${t("Электронная почта для чека", "Email for receipt", "收据电子邮箱")}</label>
      <input class="field" id="c-receipt-email" type="email" autocomplete="email" autocapitalize="none" maxlength="254"
        placeholder="${t("Необязательно", "Optional", "选填")}" value="${esc(receiptEmail())}" ${c.busy ? "disabled" : ""}>
    </div>` : ""}
    ${c.error ? `<div class="warn small" role="alert" style="font-weight:600">${esc(c.error)}</div>` : ""}
    <button class="btn${showEveningNote ? " preorder-no-offer" : ""}" data-act="place" ${ok && !c.busy ? "" : "disabled"}>${c.busy ? "…" : byQr ? t("Перейти к оплате по QR", "Continue to QR payment") : pre ? t("Оформить предзаказ", "Place pre-order") : t("Отправить заказ", "Place order")}</button>
    <div class="note ${reason ? "warn" : ""}">${reason || (delivery && !address ? t("Укажите улицу и дом.", "Enter the street and building.")
      : pre && !slot ? t("Выберите время, к которому приготовить заказ.", "Choose when to have the order ready.")
      : ownerOrder() ? ""
      : byQr ? t("После оплаты нажмите «Я оплатил». Бариста проверит поступление перед принятием заказа.", "Once you have paid, tap “I have paid”. The barista checks the payment before accepting the order.")
      : t("Оплатите заказ на кассе при получении.", "Pay at the counter when you pick up."))}</div>
  </div>`;
}

function renderRemovedIngredients(names) {
  if (!names.length) return "";
  return `<span class="order-item-note removed-ingredients">${t("Убрано:", "Removed:")} ${names.map(name => `<s>${productText(name)}</s>`).join(", ")}</span>`;
}

function orderItemNotes(line) {
  const removed = Array.isArray(line.omission_names) ? line.omission_names.map(L).filter(Boolean) : [];
  if (line.no_sauce === true) removed.unshift(L(line.sauce_name) || t("Соус", "Sauce"));
  const legacyNote = typeof line.item_comment === "string" ? line.item_comment.trim() : "";
  return renderRemovedIngredients(removed) + (legacyNote ? `<span class="order-item-note">${esc(legacyNote)}</span>` : "");
}

function renderStatus() {
  const o = S.myOrder;
  if (!o) return `<div class="empty"><div class="logo big">DAD</div><p>…</p></div>`;
  const title = awaitsPrepay(o) ? t("Оплатите заказ — готовить начнём после оплаты", "Please pay — we start cooking once it is paid")
    : scheduled(o) ? t("Предзаказ принят", "Pre-order accepted") : statusText(o);
  const alarming = ["waiting", "rejected", "cancelled", "no_show"].includes(o.status) || awaitsPrepay(o);
  const estimate = orderEstimate(o);
  const reached = o.status === "unpaid" ? null : scheduled(o) || awaitsPrepay(o) ? 0 : { new: 0, waiting: 0, accepted: 1, ready: 2, done: 2 }[o.status];
  const steps = reached == null ? "" : `<div class="steps">${[t("Отправлен", "Sent"), t("Готовится", "Preparing"), t("Готов", "Ready")].map((s, i) => `<div class="${i <= reached ? "on" : ""}"><i></i>${s}</div>`).join("")}</div>`;
  let actions = "";
  if (o.status === "waiting") actions = renderResolve(o);
  else if (o.status === "unpaid") {
    // Pay first: the order reaches the barista only after «Я оплатил».
    actions = isEarlySbp(o) && !canPayEarly(o)
      ? `<div class="note warn">${t("Оплата недоступна. Если деньги уже отправлены, обратитесь к бариста.", "Payment is unavailable. If you already paid, contact the barista.")}</div>`
      : `<button class="btn" data-act="pay">${t("Оплатить по QR", "Pay by QR")}${o.total != null ? " · " + price(o.total) : ""}</button>
      <button class="btn line" data-act="paid">${t("Я оплатил", "I have paid")}</button>
      <button class="btn line" data-act="cancel">${t("Отменить заказ", "Cancel order")}</button>
      <div class="note center">${t("Неоплаченный заказ отменится сам через 30 минут.", "An unpaid order is cancelled by itself after 30 minutes.")}</div>`;
  } else if (["new", "accepted", "ready"].includes(o.status)) {
    actions = o.paid && o.total === 0 ? `<div class="center">${t("Оплата не требуется", "No payment needed", "无需付款")}</div>`
      : o.paid ? `<div class="center" style="font-weight:700">✓ ${t("Оплачено", "Paid")}</div>`
      : ["card", "cash"].includes(o.payment) ? `<div class="center" style="font-weight:700">${t("Оплата на кассе при получении", "Pay at the counter when you pick up")}</div>`
      : o.paid_claimed ? `<div class="center" style="font-weight:700">${t("Вы отметили оплату. Бариста проверит поступление.", "You marked the order as paid. The barista will check the payment.")}</div>`
      : o.status !== "new" ? `<button class="btn" data-act="pay">${t("Оплатить по QR", "Pay by QR")}</button><button class="btn line" data-act="paid">${t("Я оплатил", "I have paid")}</button>` : "";
    if (canCancel(o)) actions += `<button class="btn line" data-act="cancel">${t("Отменить заказ", "Cancel order")}</button>`;
  } else actions = `<button class="btn line" data-act="close-order">${t("Закрыть", "Close", "关闭")}</button>`;
  return `<div class="stack order-status"><div class="order-status-header">
    <div class="label muted">${t("Заказ", "Order")}</div>
    <div class="num">№${o.number}</div>
    <div class="order-status-title ${alarming ? "warn" : ""}" role="status">${title}</div>
    ${o.pilot_checkout && !o.delivery_address && typeof o.takeaway === "boolean"
      ? `<div class="order-status-time">${o.takeaway ? t("Самовывоз", "Pickup") : t("В зале", "Dine in")}</div>` : ""}
    ${o.pickup_at ? `<div class="order-status-time">${t("Ко времени", "Ready by")} · ${pickupText(o.pickup_at)}</div>` : ""}
    </div>
    ${steps}
    ${estimate ? `<div id="order-estimate">${estimate}</div>` : ""}
    ${o.status === "waiting" ? "" : `<div class="order-items">${o.items.map(l => `<div class="order-item">
      <span class="order-item-name word-label"><span class="whole-word">${l.quantity} ×</span> ${productText(l.title)}${l.unit === "cut" ? " · " + esc(cutText(l.amount)) : l.unit === "diameter" ? " · " + esc(diameterText(l.amount)) : ""}${l.flavor ? " · " + productText(l.flavor) : ""}${l.addons?.length ? " + " + productText(l.addons.map(a => S.lang === "zh" ? addonName(a) : a.name.toLowerCase()).join(addonSeparator())) : ""}
        ${orderItemNotes(l)}</span>
      ${l.price != null ? `<span class="order-item-price">${price(l.price * l.quantity)}</span>` : ""}</div>`).join("")}
      <div class="order-item order-item-total"><span class="order-item-name muted">${o.paid && o.total === 0 ? t("Итого", "Total", "总计") : PAYMENTS[o.payment || "sbp"][S.lang === "ru" ? 0 : 1]}</span><b class="order-item-price">${o.total != null ? price(o.total) : ""}</b></div></div>`}
    ${o.delivery_address ? renderDelivery(o) : ""}
    ${actions}</div>${S.pay ? renderPay() : ""}`;
}

/** Delivery: the address, then the price the barista set after the call and «Оплатить доставку». */
function renderDelivery(o) {
  const fee = o.delivery_fee;
  const state = fee == null ? (FINISHED.includes(o.status) ? "" : `<div class="note">${t("Когда заказ будет готов, бариста позвонит и согласует стоимость доставки.", "Once the order is ready, the barista will call to agree on the delivery fee.")}</div>`)
    : o.delivery_paid ? `<div style="font-weight:700">✓ ${t("Доставка оплачена", "Delivery paid")} · ${price(fee)}</div>`
    : o.delivery_paid_claimed ? `<div style="font-weight:700">✓ ${t("Вы оплатили доставку — бариста проверит", "You paid for delivery — the barista checks it")}</div>`
    : deliveryDue(o) ? `<button class="btn" data-act="paydelivery">${t("Оплатить доставку", "Pay for delivery")} · ${price(fee)}</button>
       <button class="btn line" data-act="deliverypaid">${t("Я оплатил доставку", "I have paid for delivery")}</button>` : "";
  return `<div class="stack" style="border:1.5px solid var(--blue);border-radius:14px;padding:12px">
    <div style="font-weight:700">🚚 ${t("Доставка Яндекс Go", "Yandex Go delivery")}</div><div class="word-label">${productText(o.delivery_address)}</div>${state}</div>`;
}

/** The only question the guest is ever asked: a replacement for what ran out, or go on without it. */
function renderResolve(o) {
  S.choice ||= {};
  const earlySbp = isEarlySbp(o);
  const refundOnly = earlySbp && o.items.every(line => line.missing) && !Object.values(S.choice).some(Boolean);
  const alts = (line) => {
    const cat = S.menu.sections.flatMap(s => s.categories).find(c => c.id !== "new" && c.items.some(i => i.id === line.item_id));
    return (cat?.items || []).filter(i => i.id !== line.item_id && !i.flavors && itemAvailable(i)).slice(0, 8);
  };
  const lineText = l => `<span class="whole-word">${l.quantity} ×</span> ${productText(l.title)}${l.unit === "diameter" ? " · " + esc(diameterText(l.amount)) : ""}`;
  return `<div class="stack">${o.items.map((l, i) => l.missing ? `<div class="card"><b class="warn word-label" style="text-decoration:line-through">${lineText(l)}</b>${orderItemNotes(l)}
      <div class="small">${t("Закончилось. Заменить на:", "Ran out. Replace with:")}</div>
      <div class="wrap"><button class="chip ${S.choice[i] ? "" : "on"}" data-choice="${i}|">${t("Без замены", "No replacement")}</button>
      ${alts(l).map(a => `<button class="chip word-chip word-label ${S.choice[i] === a.id ? "on" : ""}" data-choice="${i}|${a.id}">${productText(L(a.name))}</button>`).join("")}</div></div>`
    : `<div class="word-label">${lineText(l)} ✓${orderItemNotes(l)}</div>`).join("")}
    ${refundOnly
      ? `<div class="note">${t("Выберите замену или свяжитесь с кофейней для возврата.", "Choose a replacement or contact the café for a refund.")} ${cafeLinks()}</div>`
      : `<button class="btn" data-act="resolve">${t("Готово — на кухню", "Done — send to the kitchen")}</button>
         <div class="note">${t("Если замена дешевле или без замены, разницу вернут при выдаче.", "If the replacement costs less, or you skip it, the difference is refunded at pickup.")}</div>`}
    ${earlySbp && !refundOnly ? `<div class="note">${t("Для отмены оплаченного заказа обратитесь к бариста.", "Contact the barista to cancel an order after paying.")}</div>` : ""}
    ${earlySbp ? "" : `<button class="btn line" data-act="cancel">${t("Отменить заказ", "Cancel order")}</button>`}</div>`;
}

function renderPay() {
  // S.pay is the sum to pay: the order, or the delivery the barista priced after the call.
  const total = typeof S.pay === "number" ? S.pay : S.myOrder?.total;
  const link = paymentLink(total);
  return `<div class="sheet"><button class="close" data-act="closepay">←</button><div class="body stack" style="padding-top:72px">
    <h3 class="center">${t("Оплата по QR", "Pay by QR")}</h3>
    ${total != null ? `<div class="num" style="font-size:44px">${price(total)}</div>` : ""}
    <div id="qr" class="qr" data-link="${esc(link)}"></div>
    <a class="btn" href="${esc(link)}">${t("Открыть в приложении банка", "Open in the bank app")}</a>
    ${total != null ? `<button class="btn line" data-act="copysum">${t("Скопировать сумму", "Copy the amount")} ${total}</button>
      <div class="note">${t("Сумма передаётся в банк вместе с QR. Если банк попросит ввести её сам — вставьте скопированную.", "The amount is passed to the bank with the QR. If your bank asks for it, paste the copied amount.")}</div>` : ""}
    ${typeof S.pay === "number"
      ? `<button class="btn line" data-act="deliverypaid">${t("Я оплатил доставку", "I have paid for delivery")}</button>`
      : S.pay === true && isEarlySbp(S.myOrder)
      ? `<button class="btn line" data-act="paid">${t("Я оплатил", "I have paid")}</button>
        <div class="note">${t("Бариста проверит поступление. Оплатите заказ один раз.", "The barista will check the payment. Pay for the order once.")}</div>`
      : `<div class="note">${t("После оплаты вернитесь к заказу и нажмите «Я оплатил».", "After paying, come back and tap “I have paid”.")}</div>`}</div></div>`;
}

function render() {
  if (S.role && !S.guestMode) {
    syncPageScroll(false, 0);
    if (!$app.querySelector(".mode-choice")) {
      $app.innerHTML = window.DADWeb.modeChoice(S.session, S.role, false);
      window.scrollTo(0, 0);
    }
    return;
  }
  if (S.pay === true && isEarlySbp(S.myOrder) && !canPayEarly(S.myOrder)) S.pay = null;
  if (typeof S.pay === "number" && (!deliveryDue(S.myOrder) || S.myOrder.delivery_fee !== S.pay)) S.pay = null;
  const keepScroll = window.scrollY;
  const sheetScroll = document.getElementById("sheet")?.scrollTop;
  const promoScroll = document.getElementById("promo-sheet")?.scrollTop;
  const newsScroll = document.getElementById("news-rail")?.scrollLeft;
  const categoryScroll = document.querySelector(".page > .chips")?.scrollLeft;
  const focus = document.activeElement?.id, caret = document.activeElement?.selectionStart;
  const auth = !S.session && S.account.openIn === S.tab;
  let html = auth ? accountScreen() : S.tab === "order" ? renderCart() : S.tab === "account" ? renderAccount() : S.tab === "details" ? renderDetails() : S.tab === "history" ? renderHistory() : S.tab === "favorites" ? renderFavorites() : renderMenu();
  if (!auth) html += floatingCart() + (S.item ? renderItem() : "") + (S.item && S.extras ? renderExtras() : "") + (S.promoPostId ? renderPromoPost(S.promoPostId) : "");
  if (window.morphdom) {
    // Only what changed is touched: the field being typed in keeps its keyboard (digits stay digits on iPhone),
    // photos are not loaded again and the QR stays drawn.
    const next = document.createElement("div"); next.id = "app"; next.innerHTML = html;
    morphdom($app, next, { onBeforeElUpdated: (from, to) =>
      !(from === document.activeElement && ["INPUT", "TEXTAREA"].includes(from.tagName)
        && from.id !== "c-receipt-email" && !from.id.startsWith("contact-")) &&
      !(from.dataset.dishPhoto && from.dataset.dishPhoto === to.dataset.dishPhoto
        && from.alt === to.alt && from.className === to.className) &&
      !(from.id === "qr" && from.dataset.link === to.dataset.link) && !from.isEqualNode(to) });
  } else {
    const previous = document.getElementById("a-pass");
    $app.innerHTML = html;
    const field = document.getElementById("a-pass");
    if (field && previous?.dataset.mode === field.dataset.mode) field.value = previous.value;
    if (focus) { const el = document.getElementById(focus); if (el) { el.focus({ preventScroll: true }); try { el.setSelectionRange(caret, caret); } catch {} } }
    const sheet = document.getElementById("sheet");
    if (sheet && sheetScroll != null) sheet.scrollTop = sheetScroll;
    const promoSheet = document.getElementById("promo-sheet");
    if (promoSheet && promoScroll != null) promoSheet.scrollTop = promoScroll;
    const newsRail = document.getElementById("news-rail");
    if (newsRail && newsScroll != null) newsRail.scrollLeft = newsScroll;
    const categories = document.querySelector(".page > .chips");
    if (categories && categoryScroll != null) categories.scrollLeft = categoryScroll;
  }
  syncPhotos($app);
  document.documentElement.lang = S.lang;
  const promoSheet = document.getElementById("promo-sheet");
  const itemSheet = document.getElementById("sheet");
  if (itemSheet) packFlavors();
  const modal = promoSheet || $app.querySelector(".extras") || itemSheet;
  for (const child of $app.children) child.inert = Boolean(modal && child !== modal);
  syncPageScroll(itemSheet || S.pay || promoSheet, keepScroll);
  alignCategory();
  syncCategory();
  const street = document.getElementById("c-street");
  if (street) {
    const expanded = !document.getElementById("delivery-streets").hidden;
    street.setAttribute("aria-expanded", expanded);
    const option = expanded && document.getElementById("delivery-street-" + S.streetPicker.index);
    if (option) street.setAttribute("aria-activedescendant", option.id);
    else street.removeAttribute("aria-activedescendant");
  }
  const qr = document.getElementById("qr");
  if (qr && !qr.firstChild && window.QRCode) new QRCode(qr, { text: qr.dataset.link, width: 212, height: 212, colorDark: "#000000", colorLight: "#FFFFFF" });
}
function toast(text) {
  const el = document.createElement("div"); el.className = "toast"; el.textContent = text;
  document.body.appendChild(el); setTimeout(() => el.remove(), 1600);
}
const errorText = (e) => ({
  closed: t("Кофейня сейчас закрыта", "The café is closed now"), paused: t("Приём заказов временно приостановлен", "Orders are paused for now"),
  bad_time: t("Это время уже недоступно — выберите другое", "That time is no longer available — pick another"),
  cake_preorder_required: t("Выберите дату и время предзаказа.", "Choose a pre-order date and time."),
  cake_preorder_too_soon: t("Выберите время не раньше чем через 2 дня.", "Choose a time at least 2 days from now."),
  insufficient_stock: t("Такое количество недоступно. Уменьшите количество и попробуйте снова.", "That quantity is unavailable. Reduce it and try again."),
  delivery_paused: t("Доставка временно недоступна. Выберите самовывоз или заказ в зале.", "Delivery is paused. Choose pickup or dine in.", "配送暂时不可用。请选择自取或堂食。"),
  delivery_preorder_only: t("Выберите время для предзаказа с доставкой.", "Choose a time for your delivery pre-order."),
  omission_unavailable: t("Состав блюда изменился. Обновите меню и проверьте позицию в заказе.", "The recipe has changed. Refresh the menu and check the item in your order."),
  diameter_unavailable: t("Этот размер торта больше недоступен. Обновите меню и проверьте корзину.", "This cake size is no longer available. Refresh the menu and check your cart."),
  login_required: t("Войдите в аккаунт ещё раз", "Please sign in again"),
  auth_unavailable: t("Связь с сервером временно недоступна. Попробуйте ещё раз.", "The server is temporarily unavailable. Try again.", "服务器暂不可用，请重试。"),
  invalid_email: t("Проверьте адрес электронной почты для чека.", "Check your receipt email address.", "请检查收据电子邮箱地址。"),
  no_price: t("У одной из позиций пока нет цены — обновите меню", "An item has no price yet — refresh the menu"),
  too_many: t("У вас уже три активных заказа. Дождитесь выдачи или отмените один из них.", "You already have three active orders. Pick up or cancel an order first."),
  costs_more: t("Замена дороже оплаченного — выберите другую позицию или доплатите на кассе", "The replacement costs more than you paid — pick another or pay the difference at the counter"),
  unavailable: t("Пока вы выбирали, некоторые позиции закончились — они отмечены выше.", "Some items ran out while you were choosing — they are marked above."),
  prepay_required: t("Для этого номера нужна предоплата. Обратитесь к бариста.", "This number requires prepayment. Contact the barista.", "此号码需要预付，请联系咖啡师。"),
  pilot_pickup_only: t("Сейчас доступен самовывоз.", "Pickup is available at the moment."),
  pilot_counter_only: t("Выберите оплату на кассе.", "Choose payment at the counter."),
  payment_expired: t("Время оплаты истекло. Если вы уже отправили деньги, обратитесь к бариста.", "The payment window expired. If you already paid, contact the barista."),
  order_changed: t("Заказ уже изменился. Проверьте его статус.", "The order has changed. Check its status."),
  mochi_removed: t("Выбранный вкус моти недоступен. Уберите его из корзины и выберите другой.", "This mochi flavor is unavailable. Remove it and pick another.", "此麻糬口味已售罄，请从购物车中移除并选择其他口味。"),
  flavor_removed: t("Выбранный вкус сока закончился. Уберите его из корзины и выберите другой.", "This juice flavor is unavailable. Remove it and pick another.", "此果汁口味已售罄，请从购物车中移除并选择其他口味。"),
  sbp_unavailable: t("Для этого заказа выберите оплату на кассе.", "Choose payment at the counter for this order."),
  sbp_cancel_contact: t("Для отмены после отметки об оплате обратитесь к бариста.", "Contact the barista to cancel after marking the order as paid."),
}[e.code] || t("Не получилось, попробуйте ещё раз", "Something went wrong, please try again"));

function setAccountMode(mode) {
  const input = document.getElementById("a-pass");
  if (input) input.value = "";
  S.account = { ...S.account, mode, attempt: null, busy: false, error: null };
}

function retryPhoneCheck(account) {
  account.attempt = null;
  account.error = t("Подтвердите номер в Telegram ещё раз", "Please confirm the phone in Telegram again", "请在 Telegram 中重新验证手机号");
}

async function waitForPhone(account, attempt) {
  if (attempt.polling) return;
  attempt.polling = true;
  const isActive = () => S.account === account && account.attempt === attempt && !attempt.phone;
  try {
    while (isActive()) {
      if (Date.now() >= attempt.expiresAt) {
        retryPhoneCheck(account);
        render();
        return;
      }
      const phone = await boundedRequest(signal => rpc("checked_phone", { p_code: attempt.code }, undefined, signal)).catch(() => null);
      if (!isActive()) return;
      if (Date.now() >= attempt.expiresAt) continue;
      if (typeof phone === "string" && /^\d{10,15}$/.test(phone)) {
        attempt.phone = phone;
        render();
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
  } finally {
    attempt.polling = false;
  }
}

/** «Добавить что-нибудь?» over the item: «Нет, спасибо» adds it as it is, «Да» lists the add-ons with a search. */
function renderSyrupPicker(item, selection) {
  const included = BUMBLE_SYRUPS.get(catalogId(item.id));
  const { found, similar } = searchAddons(replacementSyrups(), S.extras.q);
  const option = (action, label, selected, note = "") => `<button class="row" ${action} aria-pressed="${selected}">
    <span aria-hidden="true" style="font-size:20px">${selected ? "✓" : "○"}</span><span class="info">
    <span class="name word-label">${productText(label)}</span>${note ? `<span class="meta word-label">${productText(note)}</span>` : ""}</span></button>`;
  const defaultOption = option('data-act="syrup-keep"', L(included), !selection.noSyrup && !selection.syrupId,
    t("Оставить исходный сироп", "Keep the included syrup", "保留原配糖浆"));
  const noSyrupOption = option('data-act="syrup-none"', L(NO_SYRUP_NAME), selection.noSyrup === true);
  return `<div class="extras" id="syrup-picker" role="dialog" aria-modal="true" aria-labelledby="syrup-title">
    <div class="panel tall"><h3 id="syrup-title" tabindex="-1">${t("Выбрать сироп", "Choose a syrup", "选择糖浆")}</h3>
    <input class="field" id="x-q" value="${esc(S.extras.q)}" aria-label="${t("Найти сироп", "Find a syrup", "搜索糖浆")}"
      placeholder="${t("Найти сироп", "Find a syrup", "搜索糖浆")}" autocomplete="off">
    <div class="list">${defaultOption}${noSyrupOption}
      ${found.length ? `<div class="label">${t("Бесплатная замена", "Free replacement", "免费替换")}</div>` : ""}
      ${S.extras.q.trim() && !found.length ? `<p class="note">${t("Сиропы не найдены", "No syrups found", "未找到糖浆")}</p>`
        : similar ? `<p class="note">${t("Похожие сиропы", "Similar syrups", "相似糖浆")}</p>` : ""}
      ${found.map(syrup => option(`data-replace-syrup="${esc(syrup.id)}"`, addonName(syrup), selection.syrupId === syrup.id)).join("")}</div>
    <button class="btn line" data-act="syrup-close">${t("Назад", "Back", "返回")}</button></div></div>`;
}

function closeSyrupPicker() {
  S.extras = null;
  render();
  document.getElementById("drink-syrup")?.focus({ preventScroll: true });
}

function renderExtras() {
  const item = findItem(S.item.id), x = S.extras, offered = addonsFor(item), st = S.item;
  if (x.step === "syrup") return renderSyrupPicker(item, st);
  const v = item.variants.find(v => v.amount === st.size && (v.milk || null) === st.milk) || item.variants[0], base = sortPrice(item, v, st.flavor);
  if (x.step === "ask") return `<div class="extras"><div class="panel stack">
    <h3>${t("Добавить что-нибудь?", "Anything to add?", "需要加料吗？")}</h3>
    <div class="muted">${esc(addonGroupTitles(offered).join(" · "))} — ${esc(L(item.name))}</div>
    <button class="btn" data-act="extras-none">${t("Нет, спасибо", "No, thanks", "不用，谢谢")}</button>
    <button class="btn line" data-act="extras-pick">${t("Да, выбрать добавки", "Yes, choose add-ons", "选择加料")}</button>
    <button class="link" data-act="extras-close">${t("Отмена", "Cancel", "取消")}</button></div></div>`;
  const { found, similar } = searchAddons(offered, x.q);
  const extra = offered.filter(a => x.chosen.includes(a.id)).reduce((s, a) => s + a.price, 0);
  const free = found.filter(freeKitchenAddon), regular = found.filter(a => !freeKitchenAddon(a));
  const groups = [
    ...(free.length ? [[t("Бесплатные добавки", "Free add-ons", "免费加料"), free]] : []),
    ...[...new Set(regular.map(a => addonGroup(a.kind)))].map(group =>
      [addonGroupTitle(group), regular.filter(a => addonGroup(a.kind) === group)]),
  ];
  return `<div class="extras"><div class="panel tall">
    <h3>${t("Добавки", "Add-ons", "加料")}</h3>
    <input class="field" id="x-q" aria-label="${t("Найти добавку", "Search add-ons", "搜索加料")}" placeholder="${t("Найти: карамель, ваниль…", "Search: caramel, vanilla…", "搜索：焦糖、香草…")}" value="${esc(x.q)}" autocomplete="off">
    ${x.q.trim() && !found.length ? `<div class="warn small" style="font-weight:600">${t("Такого нет. Попробуйте другое слово.", "Nothing like that. Try another word.", "未找到匹配的加料，请换个关键词。")}</div>`
      : similar ? `<div class="muted small" style="font-weight:600">${t("Точно такого нет — вот похожее:", "Not exactly — here is what is close:", "未找到完全匹配的加料，以下是相似选项：")}</div>` : ""}
    <div class="list">${groups.map(([title, entries]) => `<div class="label">${title}</div>` + entries.map(a =>
      `<button class="row" data-extra="${esc(a.id)}" aria-pressed="${x.chosen.includes(a.id)}"><span aria-hidden="true" style="font-size:20px">${x.chosen.includes(a.id) ? "✓" : "○"}</span>
        <span class="info"><span class="name word-label">${productText(addonName(a))}</span></span><span class="price" style="${a.price ? "" : "color:var(--muted)"}">${addonPrice(a)}</span></button>`).join("")).join("")}</div>
    ${x.chosen.length ? `<div class="small" style="font-weight:600">${S.lang === "zh" ? "已选：" : ""}${esc(offered.filter(a => x.chosen.includes(a.id)).map(addonName).join(addonSeparator()))}</div>` : ""}
    ${x.page ? `<button class="btn" data-act="extras-done">${t("Готово", "Done", "完成")}${extra ? " · +" + price(extra) : ""}</button>`
      : `<button class="btn" data-act="extras-add">${t("В заказ", "Add to order", "加入购物车")}${base != null ? " · " + price((base + extra) * st.qty) : ""}</button>`}
    <button class="link" data-act="${x.page ? "extras-done-none" : "extras-none"}">${t("Без добавок", "Without add-ons", "不加料")}</button></div></div>`;
}

// ── Events ──────────────────────────────────────────────────────────────────
function typedPhone(event) {
  const field = event.target, raw = field.value;
  if (event.isComposing || event.inputType?.startsWith("delete")) return raw;
  const formatted = phoneText(raw, true);
  if (formatted === raw) return raw;
  // Keep edits in the middle of the number at the same digit after adding spaces or the country code.
  const numberLength = (text) => text.replace(/\D/g, "").length;
  const digitsBefore = numberLength(raw.slice(0, field.selectionStart)) + numberLength(formatted) - numberLength(raw);
  let caret = 0, seen = 0;
  while (caret < formatted.length && seen < digitsBefore) {
    if (/\d/.test(formatted[caret])) seen++;
    caret++;
  }
  field.value = formatted;
  field.setSelectionRange?.(caret, caret);
  return formatted;
}
const DELIVERY_FIELDS = { "c-street": "street", "c-house": "house", "c-apartment": "apartment", "c-details": "details" };
function updateSearch(value) {
  releaseCategory();
  S.query = value;
  render();
  // Keep the field at the same height while searching from the middle of the catalog.
  const brand = document.querySelector(".catalog .brand");
  if (brand && brand.getBoundingClientRect().bottom < 0) window.scrollTo(0, brand.offsetTop + brand.offsetHeight);
}
function setLanguage(lang) {
  if (!LANGUAGES.includes(lang) || lang === S.lang) return;
  S.lang = lang;
  store.set("lang", lang);
  render();
}
// Safari's password autofill may fill the fields without an input event: change counts too.
const onField = (e) => {
  const id = e.target.id, v = e.target.value;
  if (id === "q" && v !== S.query) { updateSearch(v); }
  else if (id === "menu-language" && e.type === "change") setLanguage(v);
  else if (id === "x-q" && S.extras) { S.extras.q = v; render(); }
  else if (id === "a-phone") {
    S.account.phone = e.type === "input" ? typedPhone(e) : phoneText(v);
    if (e.target.value !== S.account.phone) e.target.value = S.account.phone;
  }
  else if (id === "profile-name" && S.profileEdit?.field === "name") S.profileEdit.name = v;
  else if (id === "contact-" + e.target.name && profileFields.includes(e.target.name) && S.profileEdit?.field === "personal") {
    if (profileFieldLocked(e.target.name) || S.profileEdit.busy) return;
    S.profileEdit.dirty.add(e.target.name);
    S.profileEdit[e.target.name] = v;
  }
  else if (id === "delete-confirm" && S.profileEdit?.field === "delete") S.profileEdit.confirmed = e.target.checked;
  else if (id === "a-name") { S.account.name = v; render(); }
  else if (id === "a-pass") render();
  else if (id === "c-comment") { S.checkout.comment = v; }
  else if (id === "c-receipt-email" && !S.checkout.busy) {
    S.checkout.receiptEmail = v;
    if (S.checkout.error === errorText({ code: "invalid_email" })) {
      S.checkout.error = null;
      render();
    }
  }
  else if (DELIVERY_FIELDS[id]) {
    const field = DELIVERY_FIELDS[id];
    if (S.checkout.address[field] === v) return;
    setAddressField(field, v);
    if (field === "street") Object.assign(S.streetPicker, { open: e.type === "input", index: -1 });
    render();
  }
};
document.addEventListener("input", onField);
document.addEventListener("change", onField);

function updateIngredientSelection(d) {
  const selection = S.item, item = selection && findItem(selection.id);
  if (!item) return;
  const variant = draftVariant(item, selection);

  if (d.itemSauce != null) {
    if (!variant.removableSauce) return;
    selection.noSauce = selection.noSauce !== true;
  } else {
    if (!eligibleIngredients(variant).some(ingredient => ingredient.id === d.omit)) return;
    const chosen = new Set(omissionIds(selection));
    if (chosen.has(d.omit)) chosen.delete(d.omit);
    else chosen.add(d.omit);
    selection.omissions = [...chosen].sort();
    if (chosen.has("egg") && selection.addons?.includes("kitchen-egg")) {
      selection.addons = selection.addons.filter(id => id !== "kitchen-egg");
      toast(t("Убрали и дополнительное яйцо", "Extra egg removed too", "已同时取消加蛋"));
    }
  }
  render();
}

document.addEventListener("focusout", (e) => {
  if (e.target.id !== "c-street" || !S.streetPicker.open) return;
  // A tap can move focus before the option receives its click. Leave the list until the tap completes.
  setTimeout(() => {
    if (!S.streetPicker.open || document.activeElement?.closest("#street-picker")) return;
    closeStreetPicker();
    render();
  }, 0);
});
document.addEventListener("mousedown", (e) => {
  if (e.target.closest("[data-delivery-street]")) e.preventDefault();
});
document.addEventListener("keydown", (e) => {
  if (e.target.id === "c-street" && !e.isComposing) {
    const picker = S.streetPicker;
    const options = matchingDeliveryStreets();
    if (e.key === "Escape" && picker.open) {
      e.preventDefault(); closeStreetPicker(); render(); return;
    }
    if (e.key === "Enter" && picker.open && picker.index >= 0 && options[picker.index]) {
      e.preventDefault(); chooseDeliveryStreet(options[picker.index]); return;
    }
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && options.length) {
      e.preventDefault();
      picker.open = true;
      picker.index = e.key === "ArrowDown" ? Math.min(picker.index + 1, options.length - 1)
        : picker.index < 0 ? options.length - 1 : Math.max(picker.index - 1, 0);
      render();
      document.getElementById("delivery-street-" + picker.index)?.scrollIntoView({ block: "nearest" });
      return;
    }
  }
  if (e.key === "Escape" && S.promoPostId) { e.preventDefault(); closePromoPost(); return; }
  if (e.key === "Escape" && S.extras?.step === "syrup") { e.preventDefault(); closeSyrupPicker(); return; }
  if (e.key === "Escape" && S.item) { e.preventDefault(); closeItemDetail(); }
});
document.addEventListener("click", async (e) => {
  if (e.target.id === "promo-sheet" && S.promoPostId) { closePromoPost(); return; }
  if (e.target.id === "syrup-picker" && S.extras?.step === "syrup") { closeSyrupPicker(); return; }
  if (e.target.id === "sheet" && S.item) { closeItemDetail(); return; }
  const b = e.target.closest("button, [data-item]"); if (!b) return;
  const d = b.dataset, c = S.checkout, a = S.account;
  if (S.item?.added) return;
  if (d.cartLine != null) {
    const line = S.cart[Number(d.cartLine)];
    if (!c.busy && line && resolve(line)) openItemDetail(line.id, b, true, line);
    return;
  }
  if (d.deliveryStreet) { chooseDeliveryStreet(d.deliveryStreet); return; }
  if (d.tab) {
    if (S.profileEdit?.busy) return;
    const back = d.back && S.navigation.pop();
    if (!back && d.tab === "menu") S.navigation = [];
    else if (!back && d.tab !== S.tab) S.navigation.push({ tab: S.tab, y: pageScrollBeforeSheet ?? window.scrollY });
    if (d.tab !== "account") S.allergenPanel = S.settingsOpen = false;
    if (d.tab !== "details" && !S.profileEdit?.busy) S.profileEdit = null;
    closeStreetPicker();
    if (S.item && window.history.state?.dadItem) {
      window.history.replaceState({ ...window.history.state, dadItem: null, dadLine: null }, "");
    }
    if (d.tab === "menu" && S.tab === "menu") { S.query = ""; S.item = null; window.scrollTo(0, 0); }
    if (d.tab !== "history") S.showHistory = false;
    if (d.tab === "history") void refreshMyOrders().then(() => { if (S.tab === "history") render(); });
    if (d.tab === "details" || d.tab === "order") void loadProfileDetails();
    if (d.tab === "order") { S.viewing = false; S.pay = null; scheduleCartSync(); }
    S.tab = d.tab; S.item = null; S.extras = null; S.promoPostId = null; render(); window.scrollTo(0, back?.y || 0);
    if (["order","account"].includes(d.tab) && !S.checkout.busy) void refreshDiscount();
    if (d.tab === "account") {
      void avatar?.load();
      if (!S.dessertPush.registration) void prepareDessertPush();
      if (S.session && !S.roleChecked) void checkStaffRole();
      void refreshMyOrders().then(() => { if (S.tab === "account") render(); });
    }
    return;
  }
  if (d.promoPost && S.promoPosts.some(post => post.id === d.promoPost)) {
    S.promoPostId = d.promoPost; render(); document.getElementById("promo-post-title")?.focus({ preventScroll: true }); return;
  }
  if (d.language) { setLanguage(d.language); return; }
  if ((d.allergen && Object.hasOwn(ALLERGENS, d.allergen)) || d.act === "clear-allergens") {
    if (d.act === "clear-allergens") S.excludedAllergens.clear();
    else if (!S.excludedAllergens.delete(d.allergen)) S.excludedAllergens.add(d.allergen);
    store.set("excludedAllergens", [...S.excludedAllergens]);
    render();
    return;
  }
  if (d.favorite && findItem(d.favorite)) {
    if (!S.favorites.delete(d.favorite)) S.favorites.add(d.favorite);
    store.set("favorites", [...S.favorites]);
    render();
    if (S.favorites.has(d.favorite) && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const heart = document.querySelector(`[data-favorite="${CSS.escape(d.favorite)}"][aria-pressed="true"]`);
      heart?.querySelector("svg")?.animate?.([
        {transform:"scale(.78)"}, {transform:"scale(1.32) rotate(-7deg)",offset:.38},
        {transform:"scale(.95) rotate(3deg)",offset:.74}, {transform:"scale(1)"}
      ], {duration:470, easing:"ease-in-out"});
      heart?.animate?.([
        {boxShadow:"0 0 0 0 currentColor", opacity:1},
        {boxShadow:"0 0 0 9px transparent", opacity:1}
      ], {duration:520, easing:"ease-out"});
    }
    return;
  }
  if (d.quickAdd) {
    const item = findItem(d.quickAdd);
    if (!item || item.hidden || !itemAvailable(item)) return;
    const { v, line } = quickServing(item) || {};
    if (!line || !available(item.id, line.flavor, v) || conflicts(v).length
      || ((isCut(item) || line.flavor) && !fits(item, v, line.flavor, 1))) {
      openItemDetail(item.id, b);
      return;
    }
    if (!fits(item, v, line.flavor, 1)) {
      toast(t("Все доступные порции уже в корзине", "All available servings are in your cart", "所有可用份数均已加入购物车"));
      return;
    }
    const flight = flightSource(b);
    if (addServing(line)) {
      c.error = null;
      render();
      flyToCart(flight);
    }
    return;
  }
  if (d.item) { openItemDetail(d.item, b); return; }
  if (d.cat) {
    categoryJump = { id: "cat-" + d.cat };
    alignCategory();
    document.getElementById(categoryJump.id)?.scrollIntoView({ behavior: "smooth" });
    syncCategory(true);
    return;
  }
  if (d.size) { S.item.size = +d.size; render(); return; }
  if (d.milk) { S.item.milk = d.milk; render(); return; }
  if (d.flavor) { S.item.flavor = d.flavor; render(); return; }
  if (d.drinkTemp && S.item) {
    const current = drinkTemperature(S.item.id, S.item);
    if (current && current !== d.drinkTemp && ["hot", "cold"].includes(d.drinkTemp)) {
      S.item.temperature = d.drinkTemp;
      delete S.item.diluteIce;
      render();
    }
    return;
  }
  if (d.drinkIce && S.item && needsIceAnswer(S.item.id, drinkTemperature(S.item.id, S.item))) {
    if (["yes", "no"].includes(d.drinkIce)) { S.item.diluteIce = d.drinkIce === "yes"; render(); }
    return;
  }
  if (d.itemSauce != null || d.omit != null) { updateIngredientSelection(d); return; }
  if (d.removeDiameter != null || d.act === "remove-unavailable-flavor") {
    const i = +(d.removeDiameter ?? d.index);
    if (!c.busy && (S.cart[i]?.unit === "diameter" || requiresFlavor(S.cart[i]?.id) || (S.cart[i] && !resolve(S.cart[i])))) {
      S.cart.splice(i, 1);
      c.error = null;
      if (!S.cart.length) c.sbpEarlyAccess = c.prepayRequired = false;
      saveCart(); render();
    }
    return;
  }
  if (d.inc || d.dec) {
    const i = +(d.inc ?? d.dec), l = S.cart[i];
    if (!l || c.busy) return;
    if (d.inc) {
      const choice = resolve(l);
      if (choice && b.closest(".dish-row") && conflicts(choice.v).length) {
        openItemDetail(l.id, b);
        return;
      }
      if (l.quantity >= 20) return;
      if (!choice || !cartLineAvailable(l) || !fits(choice.item, choice.v, l.flavor, 1)) {
        toast(t("Больше порций сейчас недоступно", "No more servings available", "没有更多可用份数"));
        return;
      }
    }
    const flight = d.inc && b.closest(".dish-row") && flightSource(b);
    if (d.inc) touchedLines.set(l, ++touchOrder);
    l.quantity += d.inc ? 1 : -1;
    if (l.quantity <= 0) S.cart.splice(i, 1); else l.quantity = Math.min(20, l.quantity);
    if (!S.cart.length) c.sbpEarlyAccess = c.prepayRequired = false;
    c.error = null;
    saveCart(); render(); flyToCart(flight); return;
  }
  if (d.open) {
    const o = openOrders().find(x => x.id === d.open);
    if (o) {
      if (S.tab !== "order") S.navigation.push({ tab: S.tab, y: window.scrollY });
      S.tab = "order";
      setRef({ id: o.id, token: o.token }); S.myOrder = o; S.viewing = true; render(); window.scrollTo(0, 0);
    }
    return;
  }
  if (d.day) { if (!c.busy) { c.day = +d.day; c.slot = null; render(); } return; }
  if (d.slot) { if (!c.busy) { c.slot = +d.slot; render(); } return; }
  if (["card", "cash", "sbp"].includes(d.pay)) {
    if (c.busy || isDeliveryCheckout(c) || c.prepayRequired || (d.pay === "sbp" && !SHOW_OPTIONAL_SBP)) return;
    if (d.pay === "sbp") c.sbpEarlyAccess = !c.sbpEarlyAccess;
    else { c.sbpEarlyAccess = false; c.payment = d.pay; store.set("payment", d.pay); }
    c.error = null; render(); return;
  }
  if (d.dishExtra && S.item) {
    const chosen = new Set(S.item.addons);
    if (!chosen.delete(d.dishExtra)) chosen.add(d.dishExtra);
    S.item.addons = [...chosen];
    render(); return;
  }
  if (d.unextra && S.item) { S.item.addons = (S.item.addons || []).filter(x => x !== d.unextra); render(); return; }
  if (d.extra && S.extras) { const c = S.extras.chosen; S.extras.chosen = c.includes(d.extra) ? c.filter(x => x !== d.extra) : [...c, d.extra]; render(); return; }
  if (d.replaceSyrup && S.extras?.step === "syrup" && replacementSyrups().some(a => a.id === d.replaceSyrup)) {
    S.item.syrupId = d.replaceSyrup;
    S.item.decided = true;
    delete S.item.noSyrup;
    closeSyrupPicker();
    return;
  }
  if (d.choice) { const [i, id] = d.choice.split("|"); S.choice[i] = id || null; render(); return; }
  switch (d.act) {
    case "toggle-history": S.showHistory = !S.showHistory; render(); break;
    case "older-orders": return loadOlderOrders();
    case "guest": S.guestMode = true; render(); break;
    case "switch-mode": S.guestMode = false; render(); break;
    case "dessert-push": return toggleDessertPush();
    case "allergens": S.allergenPanel = !S.allergenPanel; render(); break;
    case "settings": S.settingsOpen = !S.settingsOpen; render(); break;
    case "close-promo-post": closePromoPost(); break;
    case "clear": updateSearch(""); break;
    case "hint": store.set("hintClosed", true); render(); break;
    case "close": closeItemDetail(); break;
    case "syrup-open":
      if (!S.item || !BUMBLE_SYRUPS.has(catalogId(S.item.id))) break;
      S.extras = { step: "syrup", q: "" }; render();
      document.getElementById("syrup-title")?.focus({ preventScroll: true });
      break;
    case "syrup-close": if (S.extras?.step === "syrup") closeSyrupPicker(); break;
    case "syrup-keep": case "syrup-none":
      if (S.extras?.step !== "syrup") break;
      delete S.item.syrupId;
      S.item.noSyrup = d.act === "syrup-none";
      S.item.decided = true;
      closeSyrupPicker();
      break;
    case "extras-pick": S.extras.step = "pick"; render(); break;
    // From the item page: the list straight away; «Готово» keeps the choice on the page.
    case "extras-open": S.extras = { step: "pick", chosen: [...(S.item.addons || [])], q: "", page: true }; render(); break;
    case "extras-done": S.item.addons = S.extras.chosen; S.item.decided = true; S.extras = null; render(); break;
    case "extras-done-none": S.item.addons = []; S.item.decided = true; S.extras = null; render(); break;
    case "extras-close": S.extras = null; render(); break;
    case "minus": S.item.qty = Math.max(1, S.item.qty - 1); render(); break;
    case "plus": S.item.qty = Math.min(20, S.item.qty + 1); render(); break;
    case "add": case "extras-none": case "extras-add": {
      const st = S.item, extras = S.extras;
      const item = st && findItem(st.id);
      if (!item || (d.act === "add" ? extras : !extras || extras.page)) break;
      if (needsIceAnswer(item.id, drinkTemperature(item.id, st)) && typeof st.diluteIce !== "boolean") break;
      const v = draftVariant(item, st);
      if (!available(item.id, st.flavor, v) || (item.flavors?.length && !st.flavor) || !fits(item, v, st.flavor, st.qty)) {
        S.extras = null; render(); break;
      }
      // A drink with add-ons asks «Добавить что-нибудь?» first.
      const offered = addonsFor(item);
      if (!extras && !st.decided && !st.addons?.length && offered.length && !offered.some(kitchenExtra)) { S.extras = { step: "ask", chosen: [], q: "" }; render(); break; }
      const addons = d.act === "extras-none" ? [] : extras?.chosen || st.addons || [];
      if (addons.some(id => !offered.some(a => a.id === id))) {
        st.addons = addons.filter(id => offered.some(a => a.id === id));
        S.extras = null; render();
        toast(t("Состав добавок изменился. Проверьте выбор.", "Extras changed. Check your selection.", "配菜已变更，请确认。"));
        break;
      }
      const flight = flightSource(b);
      if (!addToCart(item, v, st.qty, st.flavor, addons, st)) break;
      st.added = { flight };
      closeItemDetail();
      break;
    }
    case "empty": S.cart = []; c.sbpEarlyAccess = c.prepayRequired = false; saveCart(); render(); break;
    case "dinein-mode": case "pickup-mode": case "delivery-mode": {
      const fulfillment = d.act.replace("-mode", "");
      if (!OFFER_DELIVERY && fulfillment === "delivery") break;
      if (!c.busy && c.fulfillment !== fulfillment) Object.assign(c, { fulfillment, day: 0, slot: null, error: null });
      closeStreetPicker();
      render(); break;
    }
    case "asap": if (!c.busy) { c.later = false; c.slot = null; render(); } break;
    case "later": if (!c.busy) { c.later = true; render(); } break;
    case "auth-close":
      if (!a.busy) {
        if (window.history.state?.dadAuth) window.history.back();
        else closeAccountScreen();
      }
      break;
    case "signin-mode": case "register-mode": case "reset-mode":
      if (S.session || a.busy) break;
      if (!a.openIn) {
        a.returnY = window.scrollY;
        window.history.pushState({ ...window.history.state, dadAuth: true }, "");
      }
      setAccountMode(d.act.split("-")[0]); S.account.openIn = S.tab;
      render();
      window.scrollTo(0, 0);
      document.getElementById("a-phone")?.focus({ preventScroll: true });
      break;
    case "telegram": {
      if (!S.bot || a.mode === "signin" || a.busy || S.session) break;
      if (!a.attempt || Date.now() >= a.attempt.expiresAt) {
        const prefix = a.mode === "register" ? "reg-" : "";
        a.attempt = { code: prefix + crypto.randomUUID(), expiresAt: Date.now() + PHONE_CHECK_TIMEOUT, phone: null, polling: false };
      }
      a.error = null;
      window.open(`https://t.me/${S.bot}?start=${a.attempt.code}`, "_blank", "noopener");
      render();
      void waitForPhone(a, a.attempt);
      break;
    }
    case "auth": {
      if (a.busy || S.session) break;
      const { mode, attempt } = a;
      if (mode !== "signin") {
        if (!S.bot || !attempt?.phone) break;
        if (Date.now() >= attempt.expiresAt) { retryPhoneCheck(a); render(); break; }
      }
      // Safari may fill these fields without an input event.
      a.phone = document.getElementById("a-phone")?.value ?? a.phone;
      const password = document.getElementById("a-pass")?.value ?? "";
      const name = (document.getElementById("a-name")?.value ?? a.name).trim();
      if (mode === "signin" && (!a.phone.trim() || !password)) { a.error = t("Введите телефон или логин и пароль", "Enter the phone or login and the password"); render(); break; }
      a.busy = true; a.error = null; render();
      const generation = sessionManager.generation;
      const isCurrent = () => S.account === a && sessionManager.generation === generation;
      const text = a.phone.trim(), phoneLike = /^[\d+()\s-]+$/.test(text), dd = digits(text);
      const email = mode !== "signin" ? attempt.phone + GUEST_DOMAIN
        : text.includes("@") ? text.toLowerCase() : phoneLike && dd.length >= 10 && dd.length <= 15 ? dd + GUEST_DOMAIN : text.toLowerCase() + "@dad.cafe";
      try {
        if (mode === "reset") {
          const res = await boundedRequest(signal => api("/functions/v1/telegram",
            { method: "POST", body: { action: "reset", code: attempt.code, password }, signal }));
          if (!res.phone) throw Object.assign(new Error(), { text: res.error || "" });
        }
        if (!isCurrent()) return;
        const data = await boundedRequest(signal => mode === "register"
          ? api("/auth/v1/signup", { method: "POST", body: { email, password, data: { name, phone_check_code: attempt.code } }, signal })
          : api("/auth/v1/token?grant_type=password", { method: "POST", body: { email, password }, signal }));
        if (!isCurrent()) return;
        const session = parseSession(data);
        if (!session.access || !session.refresh || !session.id) throw Object.assign(new Error(), { text: "signup_disabled" });
        saveSession(session);
        if (window.history.state?.dadAuth) window.history.back();
        if (S.tab === "account") void avatar?.load();
        render();
        void checkStaffRole();
        void refreshMyOrders().then(() => { if (S.tab === "account" || S.tab === "order") render(); });
        return;
      } catch (err) {
        if (!isCurrent()) return;
        const text = err.text || "";
        const needsPhoneCheck = mode !== "signin" && /not_checked|Database error saving/i.test(text);
        if (needsPhoneCheck) retryPhoneCheck(a);
        else a.error = authUnavailable(err) ? t("Сервер пока не отвечает. Попробуйте ещё раз.", "The server is taking too long. Try again.", "服务器暂未响应，请重试。")
          : /no_account/.test(text) ? t("Этот номер ещё не зарегистрирован", "This number is not registered yet")
          : mode === "signin" ? t("Неверный телефон, логин или пароль", "Wrong phone, login or password")
          : /signup_disabled|email_provider_disabled/.test(text) ? t("Регистрация на сервере выключена", "Sign-ups are off on the server")
          : /already/i.test(text) ? t("Этот номер уже зарегистрирован — войдите", "This phone is already registered — sign in")
          : /password/i.test(text) ? t("Пароль — минимум 6 символов", "The password needs at least 6 characters")
          : t("Не получилось, попробуйте ещё раз", "Something went wrong, please try again");
      }
      a.busy = false; render(); break;
    }
    case "edit-personal": case "edit-delete": case "edit-name": case "edit-password":
      if (!S.session || S.profileEdit || S.tab !== "details") break;
      if (d.act === "edit-personal" && profileFieldLocked(d.field)) break;
      S.profileEdit = { field: d.act.slice(5), name: S.session.name || "", busy: false, error: "" };
      if (d.act === "edit-personal") {
        S.profileEdit.dirty = new Set();
        for (const key of profileFields) S.profileEdit[key] = S.profileDetails?.[key] || "";
      }
      render();
      (document.getElementById("contact-" + d.field) || document.querySelector(".profile-editor input"))?.focus();
      break;
    case "profile-cancel":
      if (!S.profileEdit?.busy) { S.profileEdit = null; render(); }
      break;
    case "avatar": avatar?.pick(); break;
    case "signout": sessionManager.signOut(); render(); break;
    case "place": {
      if (c.busy || !personalCheckout() || S.paused) break;
      if (S.cart.some(l => !cartLineAvailable(l)) || overStock().size > 0) { render(); break; }
      const { pre, slot } = checkoutSchedule(c);
      const delivery = isDeliveryCheckout(c), address = delivery ? deliveryAddressText(c.address) : "";
      if ((pre && !slot) || (delivery && (!address || deliveryAddressTooLong(address)))) { render(); break; }
      const displayed = document.querySelector("[data-cart-total]")?.dataset.cartTotal;
      const reviewed = cartSignature(S.cart);
      const payment = checkoutPayment(c);
      const email = offersReceiptEmail(payment, cartTotal()) ? receiptEmail() : "";
      if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
        c.error = errorText({ code: "invalid_email" });
        render(); document.getElementById("c-receipt-email")?.focus(); break;
      }
      c.busy = true; c.error = null; render();
      const generation = sessionManager.generation;
      try {
        await synchronizeCart();
        if (generation !== sessionManager.generation) break;
        if (reviewed !== cartSignature(S.cart)) throw {code:"order_changed"};
        await Promise.all([refreshFlavorsForOrder(), refreshDiscount(true)]);
        if (generation !== sessionManager.generation) break;
        if (!personalCheckout() || pre !== preorderCart() || displayed !== String(cartTotal())) {
          c.error = t("Сумма изменилась. Проверьте заказ и подтвердите ещё раз.",
            "The total changed. Review your order and confirm again.", "金额已更新，请核对订单并再次确认。");
          c.busy = false; render(); break;
        }
        if (generation !== sessionManager.generation) break;
        const tk = await token();
        if (!tk) throw Object.assign(new Error(), { code: S.session ? "auth_unavailable" : "login_required" });
        if (generation !== sessionManager.generation) break;
        if (reviewed !== cartSignature(S.cart) || reviewed !== cartSignature(cartState.base)) throw {code:"order_changed"};
        const submitted = sharedLines();
        const rows = await rpc("place_cart_order", { p_cart_revision: cartState.revision, p_name: checkoutName(), p_comment: c.comment.trim(), p_takeaway: c.fulfillment !== "dinein",
          p_items: orderLines(), p_payment: payment, p_pickup_at: slot ? fromLocal(slot).toISOString() : null, p_phone: "",
          ...(email ? { p_receipt_email: email, p_address: null } : address ? { p_address: address } : {}) }, tk);
        if (generation !== sessionManager.generation) break;
        const { id, token: orderToken } = rows[0];
        if (!id || !orderToken) throw new Error("Missing order receipt");
        if (email) {
          // The order RPC also saved the address. Discard a read started before that write.
          profileFlight = null;
          if (S.profileDetails) S.profileDetails = { ...S.profileDetails, email };
          else void loadProfileDetails();
        }
        c.receiptEmail = null;
        setRef({ id, token: orderToken });
        applyCartReply({lines:[], revision:rows[0].cart_revision, epoch:rows[0].cart_epoch}, submitted);
        if (S.cart.length) void synchronizeCart().catch(() => {});
        c.comment = ""; c.slot = null; c.sbpEarlyAccess = c.prepayRequired = false;
        await refreshMyOrder();
        S.pay = payment === "sbp_early" && S.myOrder?.id === id && canPayEarly(S.myOrder) ? true : null;
      } catch (err) {
        if (generation !== sessionManager.generation) break;
        if (err.code === "unavailable") { err.ids.forEach(id => S.stop.add(id)); }
        if (err.code === "insufficient_stock") await loadServer();
        if (err.code === "paused") { S.paused = true; }
        if (err.code === "bad_time" || err.code === "cake_preorder_too_soon") c.slot = null;
        if (err.code === "login_required") { saveSession(null); c.sbpEarlyAccess = c.prepayRequired = false; }
        if (err.code === "prepay_required" && payment !== "sbp_early" && S.cart.length) c.prepayRequired = true;
        else if (err.code === "order_changed") {
          c.error = t("Корзина изменилась. Проверьте состав и сумму перед отправкой.",
            "Your cart changed. Review the items and total before ordering.", "购物车已更新，请确认商品和总价后再下单。");
          scheduleCartSync();
        } else c.error = errorText(err);
      }
      c.busy = false; render(); break;
    }
    case "cancel": {
      try { await guestAction("cancel"); }
      catch (err) {
        if (err.code === "sbp_cancel_contact") { await refreshMyOrder(); toast(errorText(err)); }
      }
      render(); break;
    }
    case "paid": {
      const early = isEarlySbp(S.myOrder);
      try {
        await guestAction("paid");
        if (early) S.pay = null;
      } catch (err) {
        if (early) {
          if (err.code === "payment_expired" || err.code === "order_changed") { S.pay = null; await refreshMyOrder(); }
          toast(errorText(err));
        }
      }
      render(); break;
    }
    case "resolve": {
      const o = S.myOrder;
      const items = o.items.flatMap((l, i) => {
        if (!l.missing) return [{ ...l, missing: null }];
        const alt = S.choice?.[i] && findItem(S.choice[i]);
        if (!alt) return [];
        const v = defVariant(alt);
        return [{ item_id: alt.id, title: alt.name.ru, amount: v.amount, unit: v.unit, milk: null, flavor_id: null, flavor: null, quantity: l.quantity, price: itemPrice(alt, v) }];
      });
      try { await guestAction(items.length ? "resolve" : "cancel", items.length ? items : undefined); S.choice = {}; }
      catch (err) { if (err.code === "unavailable") { err.ids.forEach(id => S.stop.add(id)); S.choice = {}; toast(t("Эта замена тоже закончилась", "That one ran out too")); } }
      render(); break;
    }
    case "close-order": {
      const closed = S.myOrder;
      if (!closed || !FINISHED.includes(closed.status)) break;
      S.history = [closed, ...S.history.filter(o => o.id !== closed.id)].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
      const next = openOrders().find(o => o.id !== closed.id);
      setRef(next ? { id: next.id, token: next.token } : null);
      if (next) S.myOrder = next;
      S.viewing = false;
      render();
      window.scrollTo(0, 0);
      break;
    }
    case "tocart": S.viewing = false; render(); break;
    case "pay":
      if (!isEarlySbp(S.myOrder) || canPayEarly(S.myOrder)) S.pay = true;
      render(); break;
    case "paydelivery":
      if (deliveryDue(S.myOrder)) S.pay = S.myOrder.delivery_fee;
      render(); break;
    case "deliverypaid":
      if (deliveryDue(S.myOrder)) {
        try { await guestAction("delivery_paid"); S.pay = null; } catch (err) { toast(errorText(err)); }
      }
      render(); break;
    case "closepay": S.pay = null; render(); break;
    case "copysum": try { await navigator.clipboard.writeText(String(typeof S.pay === "number" ? S.pay : S.myOrder.total)); toast(t("Сумма скопирована", "Amount copied")); } catch {} break;
  }
});

// ── Start ───────────────────────────────────────────────────────────────────
(async () => {
  navigator.serviceWorker?.addEventListener("message", ({ data }) => {
    if (data?.type === "dad-dessert-open" && (data.itemId === null || safeItemId(data.itemId))) void openDessertFromPush(data.itemId);
  });
  render();
  window.addEventListener("storage", event => {
    if (event.key === cartKey(S.session) && !S.checkout.busy) {
      loadCart(S.session);
      render();
      return;
    }
    if (event.key === "favorites") {
      const saved = store.get("favorites", []);
      S.favorites = new Set(Array.isArray(saved) ? saved : []);
      if (["menu", "favorites", "order"].includes(S.tab) || S.item) render();
      return;
    }
    if (event.key !== "session") return;
    let session;
    try { session = JSON.parse(event.newValue); } catch { return; }
    const rotated = Boolean(session && session.id === S.session?.id);
    const oldName = S.session?.name;
    saveSession(session, { rotated, persist: false });
    if (rotated) {
      if (session.name !== oldName) {
        if (S.tab !== "menu") render();
      }
      return;
    }
    if (S.tab === "account") void avatar?.load();
    render();
    if (S.session) void checkStaffRole();
    void refreshMyOrder().then(() => { if (S.tab !== "menu" || S.myOrder) render(); });
  });
  if (OFFER_DELIVERY) fetch("delivery-streets.json").then(r => r.ok ? r.json() : []).then(rows => {
    if (!Array.isArray(rows)) return;
    S.streets = [...new Set(rows.filter(name => typeof name === "string" && name.trim()).map(name => name.trim()))]
      .map(name => ({ name, search: streetSearchKey(name) }));
    if (S.streetPicker.open) render();
  }).catch(() => {});
  // Neither the public catalog nor the personal order history holds up photos or the sign-in screen.
  void photoIndex.refresh();
  const server = loadServer();
  void refreshDiscount();
  if (S.session) { void checkStaffRole(); void loadProfileDetails(); }
  void refreshMyOrder().then(() => { if (S.tab !== "menu" || S.myOrder) render(); });
  void loadPromoPosts().then(ok => { if (!ok) setTimeout(() => loadPromoPosts(20000), 2000); });
  let linkedOpened = false;
  const openInitialItem = () => {
    if (linkedOpened) return;
    openLinkedItem(window.history.state?.dadItem || S.dessertPush.pendingItem || new URLSearchParams(location.search).get("item"));
    linkedOpened = Boolean(S.item);
  };
  const menu = fetch("menu.json?v=2.0.35").then(r => r.json()).then(bundled => {
    S.bundled = bundled; merge();
    openInitialItem();
    render();
  }).catch(() => {});
  void Promise.all([server, menu]).then(() => {
    if (!S.bundled) return;
    merge();
    openInitialItem();
    render();
  });
  setInterval(() => { if (!document.hidden && S.session) scheduleCartSync(); }, 8000);
  for (const event of ["online", "pageshow", "focus"]) window.addEventListener(event, () => scheduleCartSync());
  const flushCart = () => {
    if (S.session?.id && !S.checkout.busy && (cartState.pending || cartSignature(S.cart) !== cartSignature(cartState.base)))
      void synchronizeCart().catch(() => {});
  };
  window.addEventListener("pagehide", flushCart);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) flushCart(); else scheduleCartSync();
  });
  // Keep the order status, stop-list and prices fresh while the page is open.
  setInterval(() => {
    const node = document.getElementById("order-estimate");
    if (!document.hidden && node) node.innerHTML = orderEstimate(S.myOrder);
  }, 1000);
  // With an order on the way: every 5 s; otherwise the history once a minute. The page is drawn again only when
  // something changed, not on every poll.
  let rounds = 0;
  const offerStamp = () => isOpen() + ":" + S.promos.filter(p => promoOn(p, local())).map(p => p.id).join(",");
  let previousOffers = offerStamp();
  setInterval(async () => {
    if (document.hidden) return;
    const hours = document.getElementById("menu-hours");
    if (hours) {
      const now = local(), status = hoursStatus(now);
      if (hours.textContent !== status) hours.textContent = status;
      hours.classList.toggle("closed", !isOpen(now));
    }
    const activeOffers = offerStamp();
    if (activeOffers !== previousOffers && S.bundled && !S.checkout.busy) {
      previousOffers = activeOffers;
      render();
    }
    if (rounds % 12 === 11 && !S.checkout.busy) void refreshDiscount();
    const showingEarlyQr = S.pay === true && isEarlySbp(S.myOrder);
    const before = JSON.stringify([S.history.map(o => [o.id, o.status, o.updated_at]), S.myOrder?.status, S.myOrder?.updated_at, S.myRef]);
    if (S.session && (S.myRef || S.tab !== "menu" || rounds % 12 === 0)) await refreshMyOrders();
    if (S.myRef) await refreshMyOrder();
    rounds++;
    if (rounds % 12 === 0) void loadPromoPosts();
    const after = JSON.stringify([S.history.map(o => [o.id, o.status, o.updated_at]), S.myOrder?.status, S.myOrder?.updated_at, S.myRef]);
    const outdatedDeliveryQr = typeof S.pay === "number" && (!deliveryDue(S.myOrder) || S.myOrder.delivery_fee !== S.pay);
    if ((showingEarlyQr && !canPayEarly(S.myOrder)) || outdatedDeliveryQr
      || (before !== after && !S.item && !S.pay && !["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName))) render();
  }, POLL_MS);
  document.addEventListener("visibilitychange", async () => {
    if (document.hidden) return;
    if (!S.checkout.busy) void refreshDiscount();
    void loadPromoPosts();
    void photoIndex.refresh();
    void refreshMyOrder().then(() => { if (S.tab !== "menu" || S.myOrder) render(); });
    await loadServer();
    if (S.bundled) render();
  });
  window.addEventListener("online", () => {
    if (!S.checkout.busy) void refreshDiscount();
    if (S.session && !S.roleChecked) void checkStaffRole();
    void loadPromoPosts();
    void photoIndex.refresh();
    void refreshMyOrder().then(() => { if (S.tab !== "menu" || S.myOrder) render(); });
  });
})();
