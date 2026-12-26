(() => {
  const key = "dad.theme";
  const root = document.documentElement;
  const meta = document.querySelector('meta[name="theme-color"]');
  const lightColor = meta.content;

  function apply(dark) {
    root.dataset.theme = dark ? "dark" : "light";
    meta.content = dark ? "#000000" : lightColor;
    document.getElementById("theme-switch")?.setAttribute("aria-checked", String(dark));
  }

  try { apply(localStorage.getItem(key) === "dark"); } catch { apply(false); }
  window.addEventListener("storage", e => {
    if (e.key === key || e.key === null) apply(e.newValue === "dark");
  });

  let changing = false;
  document.addEventListener("click", async event => {
    const button = event.target.closest("#theme-switch");
    if (!button || changing) return;
    const dark = root.dataset.theme !== "dark";
    const update = () => {
      apply(dark);
      try { localStorage.setItem(key, root.dataset.theme); } catch {}
    };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return update();

    const { left, top, width, height } = button.querySelector(".theme-track").getBoundingClientRect();
    const x = left + width / 2, y = top + height / 2;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    root.style.setProperty("--origin", `${x}px ${y}px`);
    root.style.setProperty("--radius", Math.ceil(radius) + "px");

    changing = true;
    try {
      if (document.startViewTransition && CSS.supports("view-transition-name", "dad-track")) {
        await document.startViewTransition(update).finished;
      } else {
        const cover = document.createElement("div");
        cover.className = "theme-cover";
        cover.style.background = getComputedStyle(root).getPropertyValue("--bg");
        root.classList.add("theme-changing");
        document.body.append(cover);
        update();
        try { await Promise.all(cover.getAnimations().map(a => a.finished)); }
        finally { cover.remove(); root.classList.remove("theme-changing"); }
      }
    } catch {
      update();
    } finally {
      changing = false;
    }
  });
})();
