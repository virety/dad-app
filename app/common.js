(() => {
  "use strict";

  const SUPABASE_URL = "https://dmuhzirtkdbklperdzrz.supabase.co";
  const SUPABASE_KEY = "sb_publishable_HV8qr5U5vh4tW8BEiAfjuw_HFjlVtl_";
  const GUEST_DOMAIN = "@guest.dad.cafe";
  const PHOTO_BUCKET = "menu-photos";
  const STAFF_ROLES = new Set(["admin", "manager", "staff", "pastry"]);
  const REQUEST_TIMEOUT = 8000;
  const SESSION_REFRESH_WINDOW = 60000;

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

  async function boundedRequest(send) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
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

    return { get generation() { return generation; }, invalidate: () => ++generation, saveSession, token };
  }

  function ownerPhotoUrl(path, thumbnail = false) {
    return path ? `${SUPABASE_URL}/storage/v1/object/public/${PHOTO_BUCKET}/${thumbnail ? "t/" : ""}${path}` : null;
  }

  window.DADWeb = Object.freeze({
    GUEST_DOMAIN, PHOTO_BUCKET, store, esc, productText, request, boundedRequest, parseSession, authUnavailable,
    createSessionManager, ownerPhotoUrl, isStaffRole: (role) => STAFF_ROLES.has(role),
  });
})();
