(() => {
  "use strict";

  const SUPABASE_URL = "https://dmuhzirtkdbklperdzrz.supabase.co";
  const SUPABASE_KEY = "sb_publishable_HV8qr5U5vh4tW8BEiAfjuw_HFjlVtl_";
  const GUEST_DOMAIN = "@guest.dad.cafe";
  const PHOTO_BUCKET = "menu-photos";
  const STAFF_ROLES = new Set(["admin", "manager", "staff", "pastry"]);
  const REQUEST_TIMEOUT = 8000;
  const SESSION_REFRESH_WINDOW = 60000;
  const font = document.querySelector("link[data-menu-font]");
  if (font) font.media = "all";

  const store = {
    get(key, fallback) {
      try {
        const value = localStorage.getItem(key);
        return value == null ? fallback : JSON.parse(value);
      } catch {
        return fallback;
      }
    },
    set(key, value) {
      try {
        if (value == null) localStorage.removeItem(key);
        else localStorage.setItem(key, JSON.stringify(value));
      } catch {}
    },
  };

  const htmlEntities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, char => htmlEntities[char]);
  // Keep hyphenated product names together without overriding line breaks in Chinese.
  const compoundWord = /((?:[\p{Script=Latin}\p{Script=Cyrillic}\p{M}\p{N}]+[-‐‑‒–/])+[\p{Script=Latin}\p{Script=Cyrillic}\p{M}\p{N}]+)/u;
  const productText = (value) => String(value ?? "").split(compoundWord)
    .map((part, i) => i % 2 ? `<span class="whole-word">${esc(part)}</span>` : esc(part)).join("");

  const staffTitle = role => ({ admin: "Владелец", manager: "Управляющий", staff: "Бариста", pastry: "Кондитер" })[role];
  const staffIdentity = (session, role) =>
    `${esc(session.name || session.email?.split("@")[0])} · ${staffTitle(role)}`;
  // Cross-page choices are consumed once. Opening the app again always prompts staff.
  function consumeMode(mode) {
    if (location.hash !== "#" + mode) return false;
    history.replaceState(history.state, "", location.pathname + location.search);
    return true;
  }
  function modeChoice(session, role, inAdmin) {
    return `<main class="mode-choice" lang="ru">
      <div class="logo">DAD</div>
      <h1>Выберите режим</h1>
      <p>${staffIdentity(session, role)}</p>
      ${inAdmin ? '<button class="btn" data-act="employee">Сотрудник</button>' : '<a class="btn" href="admin.html#employee">Сотрудник</a>'}
      ${inAdmin ? '<a class="btn line" href="./#guest">Гость</a>' : '<button class="btn line" data-act="guest">Гость</button>'}
      <button class="link" data-act="signout">Выйти из аккаунта</button>
    </main>`;
  }

  async function request(path, { method = "GET", body, token, prefer, raw, type, extra, signal } = {}) {
    const headers = { apikey: SUPABASE_KEY, Authorization: "Bearer " + (token || SUPABASE_KEY), ...extra };
    if (body !== undefined) headers["Content-Type"] = type || "application/json";
    if (prefer) headers.Prefer = prefer;
    const response = await fetch(SUPABASE_URL + path, {
      method, headers, cache: "no-store", signal,
      body: body === undefined || raw ? body : JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) throw Object.assign(new Error(text), { status: response.status, text });
    return text ? JSON.parse(text) : null;
  }

  async function boundedRequest(send, timeout = REQUEST_TIMEOUT) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      return await send(controller.signal);
    } finally {
      clearTimeout(timer);
    }
  }

  function parseSession(response) {
    return {
      access: response?.access_token,
      refresh: response?.refresh_token,
      expires: Date.now() + response?.expires_in * 1000,
      email: response?.user?.email,
      id: response?.user?.id,
      name: response?.user?.user_metadata?.name || "",
    };
  }

  const authUnavailable = (error) => error.name === "AbortError" || error instanceof TypeError
    || error.status === 408 || error.status === 429 || error.status >= 500;
  const rejectedRefresh = (error) => (error.status === 400 || error.status === 401)
    && /refresh_token_not_found|session_not_found|session_expired|invalid_grant/i.test(error.message);
  const currentlyValid = (session) => session.expires > Date.now();
  const stillFresh = (session) => session.expires > Date.now() + SESSION_REFRESH_WINDOW;

  function createSessionManager(state, { onReplace, onExpire }) {
    let generation = 0;
    let flight = null;

    function saveSession(session, { rotated = false, persist = true } = {}) {
      if (!rotated) {
        ++generation;
        onReplace(session);
      }
      state.session = session;
      if (persist) store.set("session", session);
    }

    function adoptRotatedSession(previous) {
      const saved = store.get("session", null);
      if (!saved || saved.id !== previous.id || saved.refresh === previous.refresh) return null;
      saveSession(saved, { rotated: true, persist: false });
      return saved;
    }

    async function refreshAccess(initialSession, initialGeneration) {
      if (initialGeneration !== generation) return null;
      const saved = adoptRotatedSession(initialSession);
      if (saved && stillFresh(saved)) return saved.access;
      const current = state.session;
      try {
        const response = await boundedRequest(signal => request("/auth/v1/token?grant_type=refresh_token", {
          method: "POST", body: { refresh_token: current.refresh }, signal,
        }));
        if (initialGeneration !== generation) return null;
        const next = parseSession(response);
        if (!next.access || !next.refresh || next.id !== current.id) return null;
        saveSession({ ...next, name: next.name || current.name }, { rotated: true });
        return next.access;
      } catch (error) {
        if (initialGeneration !== generation) return null;
        const latest = adoptRotatedSession(current);
        if (latest) return currentlyValid(latest) ? latest.access : null;
        if (rejectedRefresh(error)) {
          saveSession(null);
          onExpire();
          return null;
        }
        return currentlyValid(current) ? current.access : null;
      }
    }

    async function token() {
      const current = state.session;
      if (!current) return null;
      if (stillFresh(current)) return current.access;
      const startGeneration = generation;
      if (flight?.generation === startGeneration) return flight.promise;

      // Supabase rotates refresh tokens. Serialize renewal across same-origin tabs when supported.
      const refresh = () => refreshAccess(current, startGeneration);
      const locked = navigator.locks?.request("dad-session-refresh", refresh);
      const promise = (locked ? locked.catch(refresh) : refresh()).finally(() => {
        if (flight?.generation === startGeneration) flight = null;
      });
      flight = { generation: startGeneration, promise };
      return promise;
    }

    function signOut() {
      const access = state.session?.access;
      saveSession(null);
      if (access) {
        void boundedRequest(signal => request("/auth/v1/logout?scope=local", {
          method: "POST", token: access, signal,
        })).catch(() => {});
      }
    }

    return { get generation() { return generation; }, invalidate: () => ++generation, saveSession, signOut, token };
  }

  function ownerPhotoUrl(path, thumbnail = false) {
    return path ? `${SUPABASE_URL}/storage/v1/object/public/${PHOTO_BUCKET}/${thumbnail ? "t/" : ""}${path}` : null;
  }

  function createPhotoIndex(onChange) {
    let pending, retry, failures = 0, revision = 0;
    let hasServerIndex = store.get("photos", null) !== null;
    previewIndex.then(catalog => {
      // Even an empty server response supersedes the bundled snapshot.
      if (catalog && !revision && !hasServerIndex) onChange({ ...catalog });
    });
    function refresh() {
      if (pending) return pending;
      clearTimeout(retry);
      const start = revision;
      pending = boundedRequest(signal => request("/rest/v1/photos?select=item_id,path", { signal }))
        .then(rows => {
          if (!Array.isArray(rows)) throw new Error("Invalid photo list");
          failures = 0;
          if (start !== revision) return;
          hasServerIndex = true;
          const paths = Object.fromEntries(rows.map(row => [row.item_id, row.path])
            .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
          store.set("photos", paths);
          onChange(paths);
        }).catch(() => {
          const delay = [1200, 4000, 15000, 60000][Math.min(failures++, 3)];
          retry = setTimeout(() => { if (!document.hidden && navigator.onLine) refresh(); }, delay);
        }).finally(() => { pending = null; });
      return pending;
    }
    return { refresh, edited() { revision++; } };
  }

  // The key changes whenever the owner uploads a replacement.
  const previewNames = new Set();
  const previewIndex = boundedRequest(async signal => {
    const response = await fetch("./previews/catalog.json?v=2.0.21", { signal });
    if (!response.ok) return;
    const catalog = await response.json();
    if (!catalog || Array.isArray(catalog) || typeof catalog !== "object") return;
    for (const [id, path] of Object.entries(catalog)) {
      if (!id.endsWith(":news") && typeof path === "string" && /^[a-z0-9_-]+\.jpg$/i.test(path)) previewNames.add(path);
      else delete catalog[id];
    }
    return catalog;
  }, 4000).catch(() => {});
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

  function localPreview(path) {
    // Keep a slow catalog in the race even after the storage request starts.
    const resolve = () => previewNames.has(path) ? "./previews/" + path : null;
    return previewNames.size ? resolve() : previewIndex.then(resolve);
  }

  function photoImage(paths, size = "small", alt = "", cls = "") {
    const files = [...new Set(paths.filter(path => typeof path === "string" && path))];
    if (!files.length) return "";
    return `<img data-dish-photo="${esc(JSON.stringify([size, ...files]))}" class="${cls}" alt="${esc(alt)}" decoding="async">`;
  }

  // A stalled thumbnail shouldn't prevent the other source from loading.
  function readImage(urls, timeout, priority = "auto") {
    return new Promise(resolve => {
      const active = new Set();
      const timer = setTimeout(() => finish(null), timeout);
      let next = 0, fallback;
      function finish(result) {
        clearTimeout(timer);
        clearTimeout(fallback);
        for (const image of active) {
          image.onload = image.onerror = null;
          if (image !== result) image.removeAttribute("src");
        }
        active.clear();
        resolve(result);
      }
      function start() {
        clearTimeout(fallback);
        if (next === urls.length) {
          if (!active.size) finish(null);
          return;
        }
        const img = new Image();
        active.add(img);
        img.decoding = "async";
        img.fetchPriority = priority;
        img.onerror = () => { if (active.delete(img) && !active.size) start(); };
        img.onload = () => img.naturalWidth ? finish(img) : img.onerror();
        const source = urls[next++];
        if (next < urls.length) fallback = setTimeout(start, typeof source === "string" ? 1400 : 300);
        Promise.resolve(source).then(url => {
          if (!active.has(img)) return;
          if (url) img.src = url;
          else img.onerror();
        });
      }
      start();
    });
  }

  const jobs = new WeakMap();
  async function loadImage(element) {
    const key = element.dataset.dishPhoto;
    if (jobs.get(element)?.key === key) return;
    const job = { key };
    jobs.set(element, job);
    const [size, ...paths] = JSON.parse(key);
    const promo = size === "promo";
    const full = size === "full" || (size === "card" && matchMedia("(min-width: 700px)").matches
      && devicePixelRatio > 1 && !navigator.connection?.saveData);
    const detailOpen = !!element.closest(".sheet, .panel");
    const current = () => element.isConnected && element.dataset.dishPhoto === key && jobs.get(element) === job;
    function show(image) {
      if (!current()) return;
      // Move the decoded image into the page without a second request for no-cache originals.
      for (const attr of element.attributes) if (attr.name !== "src") image.setAttribute(attr.name, attr.value);
      image.setAttribute("data-loaded", "");
      element.replaceWith(image);
      element = image;
      jobs.set(element, job);
      if (promo) image.closest(".news-card, .promo-sheet")?.classList.remove("without-promo-photo");
    }

    for (const delay of [0, 1000, 4000]) {
      if (delay) await pause(delay);
      if (!current()) return;
      if (document.hidden || (delay && !navigator.onLine)) break;
      for (const path of paths) {
        const original = ownerPhotoUrl(path);
        const sources = promo ? [original] : [localPreview(path), ownerPhotoUrl(path, true), original].filter(Boolean);
        const image = await readImage(sources, delay ? 12000 : 8000, detailOpen ? "high" : "auto");
        if (!current()) return;
        if (image) {
          show(image);
          if (full && image.src !== original && navigator.onLine) {
            let detail = await readImage([original], 12000, detailOpen ? "high" : "low");
            if (!detail && current() && size === "full") {
              await pause(2000);
              if (current() && !document.hidden) detail = await readImage([original], 12000);
            }
            if (detail && !element.style.transform) show(detail);
          }
          return;
        }
      }
    }
    if (current()) jobs.delete(element);
  }

  const nearby = typeof IntersectionObserver === "function" && new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting || !entry.target.isConnected || !entry.target.dataset.dishPhoto) continue;
      nearby.unobserve(entry.target);
      void loadImage(entry.target);
    }
  }, { rootMargin: "420px" });

  function syncPhotos(root = document) {
    if (nearby) nearby.disconnect();
    for (const img of root.querySelectorAll("img[data-dish-photo]")) {
      const promo = img.closest("[data-promo-post], .promo-sheet");
      if (promo) promo.classList.toggle("without-promo-photo", !img.hasAttribute("data-loaded"));
      if (img.hasAttribute("data-loaded")) continue;
      if (!nearby || promo || img.closest(".sheet, .panel")) void loadImage(img);
      else nearby.observe(img);
    }
  }

  window.addEventListener("online", () => syncPhotos());
  document.addEventListener("visibilitychange", () => { if (!document.hidden) syncPhotos(); });

  window.DADWeb = Object.freeze({
    avatarUrl: path => SUPABASE_URL + "/storage/v1/object/public/avatars/" + path.split("/").map(encodeURIComponent).join("/"),
    createPhotoIndex, photoImage, syncPhotos,
    GUEST_DOMAIN, PHOTO_BUCKET, store, esc, productText, request, boundedRequest, parseSession, authUnavailable,
    createSessionManager, ownerPhotoUrl, isStaffRole: (role) => STAFF_ROLES.has(role),
    staffTitle, staffIdentity, modeChoice, consumeMode,
  });
})();
