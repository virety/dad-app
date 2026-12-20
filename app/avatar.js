"use strict";

function createAvatarEditor({ t, session, userID, render }) {
  const { request, boundedRequest, esc, avatarUrl } = window.DADWeb;
  let path, busy = false, error = "", revision = 0;
  const reset = () => {
    revision++;
    path = null;
    busy = false;
    error = "";
    document.querySelector("dialog.avatar-editor")?.close();
  };
  async function load() {
    const id = userID();
    if (!id || busy) return;
    const start = ++revision;
    try {
      const token = await session.token();
      if (!token || start !== revision) return;
      const rows = await boundedRequest(signal =>
        request("/rest/v1/profiles?select=photo&user_id=eq." + encodeURIComponent(id), { token, signal }));
      if (start !== revision) return;
      const photo = rows?.[0]?.photo;
      path = photo?.startsWith(id + "/") ? photo : null;
      render();
    } catch { /* Keep the last photo while offline. */ }
  }
  function row() {
    const label = busy ? t("Сохраняем…", "Saving…", "正在保存…")
      : path ? t("Сменить фото", "Change photo", "更换头像") : t("Добавить фото", "Add photo", "添加头像");
    return `<button type="button" class="profile-photo link" data-act="avatar" ${busy ? "disabled" : ""}>
      <span>${path ? `<img src="${esc(avatarUrl(path))}" alt="">` : "DAD"}</span>${label}</button>
      <p class="note">${t("Фото доступно всем, у кого есть ссылка. Загружайте только фото, которым готовы поделиться.", "Anyone with the link can view your photo. Only upload a photo you are happy to share.", "拥有链接的人都可以查看头像。请仅上传愿意分享的照片。")}</p>
      ${error ? `<p role="alert" class="warn">${error}</p>` : ""}`;
  }
  function pick() {
    const id = userID();
    if (!id || busy) return;
    const start = ++revision;
    const file = document.createElement("input");
    file.type = "file";
    file.accept = "image/*";
    file.onchange = async () => {
      if (!file.files.length || start !== revision) return;
      const url = URL.createObjectURL(file.files[0]);
      const image = new Image();
      try {
        image.src = url;
        await image.decode();
        if (start !== revision) return;
        const jpeg = await crop(image);
        if (!jpeg || start !== revision) return;
        busy = true;
        error = "";
        render();
        const token = await session.token();
        if (start !== revision) return;
        if (!token) throw new Error("Sign-in required");
        const photo = id + "/" + crypto.randomUUID() + ".jpg";
        await boundedRequest(signal => request("/storage/v1/object/avatars/" + photo,
          { method: "POST", body: jpeg, raw: true, type: "image/jpeg", signal, token }), 30000);
        if (start !== revision) return;
        await boundedRequest(signal => request("/rest/v1/profiles", { method: "POST", token, signal,
          prefer: "resolution=merge-duplicates,return=minimal", body: [{ user_id: id, photo }] }));
        if (start === revision) path = photo;
      } catch {
        if (start === revision) error = t("Не удалось сохранить фото. Попробуйте ещё раз.", "Could not save the photo. Try again.", "无法保存照片，请重试。");
      } finally {
        URL.revokeObjectURL(url);
        if (start === revision) { busy = false; render(); }
      }
    };
    file.click();
  }

  function crop(image) {
    const dialog = document.createElement("dialog");
    dialog.className = "avatar-editor";
    dialog.setAttribute("aria-labelledby", "avatar-title");
    dialog.innerHTML = `<form method="dialog">
      <h2 id="avatar-title">${t("Фото профиля", "Profile photo", "个人头像")}</h2>
      <canvas width="800" height="800" tabindex="0" aria-label="${t("Перемещение фото стрелками", "Use arrows to move photo", "用方向键移动图片")}"></canvas>
      <p>${t("Перемещайте фото и меняйте масштаб. В профиле будет видна область внутри круга.", "Drag or zoom. Only the area inside the circle will be visible.", "拖动或缩放照片。头像只显示圆圈内的区域。")}</p>
      <input type="range" min="1" max="5" step=".01" value="1" aria-label="${t("Масштаб", "Zoom", "缩放")}">
      <div><button class="link" value="cancel">${t("Отмена", "Cancel", "取消")}</button>
      <button class="btn" value="save">${t("Сохранить", "Save", "保存")}</button></div>
    </form>`;
    const canvas = dialog.querySelector("canvas"), zoom = dialog.querySelector("input");
    const context = canvas.getContext("2d", { alpha: false });
    const width = image.naturalWidth, height = image.naturalHeight;
    const base = Math.min(width, height);
    let side = base, x = width / 2, y = height / 2;
    function draw() {
      x = Math.max(side / 2, Math.min(x, width - side / 2));
      y = Math.max(side / 2, Math.min(y, height - side / 2));
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, x - side / 2, y - side / 2, side, side, 0, 0, canvas.width, canvas.height);
    }
    zoom.oninput = () => { side = base / zoom.valueAsNumber; draw(); };
    const pointers = new Map();
    function gesture() {
      const [a, b = a] = pointers.values();
      return { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2,
        distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) };
    }
    canvas.onpointerdown = e => {
      if (pointers.size >= 2) return;
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, e);
    };
    canvas.onlostpointercapture = e => pointers.delete(e.pointerId);
    canvas.onpointermove = e => {
      if (!pointers.has(e.pointerId)) return;
      const prev = gesture();
      pointers.set(e.pointerId, e);
      const next = gesture(), box = canvas.getBoundingClientRect();
      if (prev.distance > 0) zoom.value = base / side * next.distance / prev.distance;
      const size = base / zoom.valueAsNumber;
      x += ((prev.x - box.left) / box.width - .5) * side - ((next.x - box.left) / box.width - .5) * size;
      y += ((prev.y - box.top) / box.height - .5) * side - ((next.y - box.top) / box.height - .5) * size;
      side = size;
      draw();
    };
    canvas.onkeydown = e => {
      const move = { ArrowLeft: [1,0], ArrowRight: [-1,0], ArrowUp: [0,1], ArrowDown: [0,-1] }[e.key];
      if (!move) return;
      e.preventDefault();
      x += move[0] * side / 30;
      y += move[1] * side / 30;
      draw();
    };
    draw();
    document.body.append(dialog);
    return new Promise((resolve, reject) => {
      dialog.onclose = () => {
        dialog.remove();
        if (dialog.returnValue !== "save") return resolve(null);
        canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("JPEG unavailable")), "image/jpeg", .88);
      };
      dialog.showModal();
    });
  }
  return { row, load, pick, reset };
}
