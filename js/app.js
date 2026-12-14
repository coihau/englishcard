/* English Card – ứng dụng thẻ từ vựng chạy hoàn toàn trên máy (localStorage). */
(function () {
  "use strict";

  // ---------------------------------------------------------------- Dữ liệu từ
  const TOPICS = window.TOPICS || [];
  const WORDS = [];
  const BY_ID = {};
  TOPICS.forEach(function (t) {
    t.ids = [];
    t.words.forEach(function (w) {
      const word = {
        id: "w" + w[0], n: w[0], en: w[1], pos: w[2], ipa: w[3], vi: w[4],
        ex: w[5] || "", exVi: w[6] || "", topic: t.id
      };
      WORDS.push(word);
      BY_ID[word.id] = word;
      t.ids.push(word.id);
    });
  });
  const TOPIC_BY_ID = {};
  TOPICS.forEach(function (t) { TOPIC_BY_ID[t.id] = t; });

  const APP_VERSION = "v6";   // đổi cùng lúc với VERSION trong sw.js

  // ---------------------------------------------------------------- Lưu trữ
  const KEY = "englishcard.v1";
  const DAY = 86400000;
  // Khoảng ôn lại (ngày) theo hộp Leitner 1..6
  const INTERVALS = [0, 1, 2, 4, 7, 15, 30];
  const MASTER_BOX = 5;

  function defaultState() {
    return {
      version: 1,
      settings: {
        dailyNew: 10,
        autoSpeak: true,
        rate: 0.9,
        accent: "en-US",
        front: "en",          // mặt trước thẻ: "en" hoặc "vi"
        topics: [],           // rỗng = tất cả chủ đề
        quizSize: 10,
        writeNew: true        // học từ mới: gõ lại từ sau mỗi thẻ
      },
      progress: {},           // id -> {box, due, seen, right, wrong, last}
      wrong: {},              // id -> {count, last, fix}
      days: {},               // "YYYY-MM-DD" -> {learned, reviewed, right, wrong}
      updatedAt: Date.now()
    };
  }

  let S = load();

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return defaultState();
      return normalize(JSON.parse(raw));
    } catch (e) {
      console.warn("Không đọc được dữ liệu", e);
      return defaultState();
    }
  }
  function normalize(d) {
    const base = defaultState();
    if (!d || typeof d !== "object") return base;
    return {
      version: 1,
      settings: Object.assign(base.settings, d.settings || {}),
      progress: d.progress && typeof d.progress === "object" ? d.progress : {},
      wrong: d.wrong && typeof d.wrong === "object" ? d.wrong : {},
      days: d.days && typeof d.days === "object" ? d.days : {},
      updatedAt: d.updatedAt || Date.now()
    };
  }
  function save() {
    S.updatedAt = Date.now();
    try {
      localStorage.setItem(KEY, JSON.stringify(S));
    } catch (e) {
      toast("⚠️ Không lưu được tiến độ: " + e.message);
    }
  }
  // Xin trình duyệt giữ dữ liệu lâu dài (Safari có thể xóa dữ liệu web không dùng lâu ngày)
  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(function () {});
  }

  // ---------------------------------------------------------------- Tiện ích
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function todayKey(t) {
    const d = t ? new Date(t) : new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function startOfDay(t) { const d = new Date(t || Date.now()); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const x = a[i]; a[i] = a[j]; a[j] = x;
    }
    return a;
  }
  function day() {
    const k = todayKey();
    if (!S.days[k]) S.days[k] = { learned: 0, reviewed: 0, right: 0, wrong: 0 };
    return S.days[k];
  }
  function streak() {
    let n = 0;
    let t = Date.now();
    // Hôm nay chưa học thì vẫn tính chuỗi đến hôm qua
    if (!activeDay(todayKey(t))) t -= DAY;
    while (activeDay(todayKey(t))) { n++; t -= DAY; }
    return n;
  }
  function activeDay(k) {
    const d = S.days[k];
    return d && (d.learned + d.reviewed + d.right + d.wrong) > 0;
  }
  let toastTimer;
  function toast(msg) {
    const el = $("#toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove("show"); }, 2400);
  }
  function vibrate(ms) { if (navigator.vibrate) navigator.vibrate(ms); }

  // ---------------------------------------------------------------- Phát âm
  // Lưu ý iPhone/iPad (Safari):
  // - Giọng đọc được nạp chậm, phải đợi sự kiện voiceschanged.
  // - Âm thanh đầu tiên phải được phát trong một lần chạm của người dùng ("mở khóa").
  // - Gọi cancel() rồi speak() ngay lập tức có thể làm mất câu nói, nên chỉ cancel khi đang đọc.
  // - Có nhiều giọng "vui" (Albert, Bells, Zarvox...) nghe rất lạ hoặc gần như im lặng: loại bỏ.
  const HAS_TTS = "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;
  const NOVELTY = /albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|fred|junior|kathy|ralph|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley/i;
  let voices = [];
  let ttsUnlocked = false;
  const keepAlive = [];   // giữ tham chiếu để Safari không thu hồi câu đang đọc
  function loadVoices() {
    if (!HAS_TTS) return;
    voices = speechSynthesis.getVoices().filter(function (v) { return /^en[-_]/i.test(v.lang); });
  }
  if (HAS_TTS) {
    loadVoices();
    if (speechSynthesis.addEventListener) speechSynthesis.addEventListener("voiceschanged", loadVoices);
    else speechSynthesis.onvoiceschanged = loadVoices;
    // Mở khóa âm thanh ở lần chạm đầu tiên
    const unlock = function () {
      if (ttsUnlocked) return;
      ttsUnlocked = true;
      try {
        const u = new SpeechSynthesisUtterance(" ");
        u.volume = 0;
        speechSynthesis.speak(u);
      } catch (e) { /* bỏ qua */ }
      document.removeEventListener("touchend", unlock, true);
      document.removeEventListener("click", unlock, true);
    };
    document.addEventListener("touchend", unlock, true);
    document.addEventListener("click", unlock, true);
    // Quay lại app sau khi khóa màn hình: Safari có thể kẹt ở trạng thái tạm dừng
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) { try { speechSynthesis.cancel(); } catch (e) { /* bỏ qua */ } }
    });
  }
  function pickVoice() {
    if (!voices.length) loadVoices();
    const want = S.settings.accent.toLowerCase();
    const good = voices.filter(function (v) { return !NOVELTY.test(v.name); });
    const same = good.filter(function (v) { return v.lang.replace("_", "-").toLowerCase() === want; });
    const pool = same.length ? same : good;
    return pool.find(function (v) { return /premium|enhanced/i.test(v.name); }) ||
      pool.find(function (v) { return /samantha|daniel|karen|moira|serena|arthur|martha|nicky|aaron/i.test(v.name); }) ||
      pool.find(function (v) { return v.default; }) ||
      pool.find(function (v) { return v.localService; }) || pool[0] || null;
  }
  function speak(text) {
    if (!HAS_TTS || !text) return;
    const clean = String(text).replace(/\.\.\./g, " ").replace(/\s*\/\s*/g, ", ").replace(/[()]/g, " ");
    const u = new SpeechSynthesisUtterance(clean);
    const v = pickVoice();
    if (v) u.voice = v;
    u.lang = v ? v.lang : S.settings.accent;
    u.rate = Number(S.settings.rate) || 0.9;
    u.volume = 1;
    keepAlive.push(u);
    if (keepAlive.length > 5) keepAlive.shift();
    try {
      speechSynthesis.resume();
      if (speechSynthesis.speaking || speechSynthesis.pending) {
        speechSynthesis.cancel();
        // Safari bỏ qua câu nói được gọi ngay sau cancel(), nên đợi một chút
        setTimeout(function () { speechSynthesis.speak(u); }, 80);
      } else {
        speechSynthesis.speak(u);
      }
    } catch (e) { /* bỏ qua */ }
  }

  // ---------------------------------------------------------------- Lặp lại ngắt quãng
  function prog(id) { return S.progress[id]; }
  function status(id) {
    const p = prog(id);
    if (S.wrong[id]) return "wrong";
    if (!p || !p.box) return "new";
    if (p.box >= MASTER_BOX) return "known";
    return "learning";
  }
  function isDue(id, now) {
    const p = prog(id);
    return p && p.box > 0 && p.due <= (now || Date.now());
  }
  function selectedTopicIds() {
    const sel = S.settings.topics.filter(function (t) { return TOPIC_BY_ID[t]; });
    return sel.length ? sel : TOPICS.map(function (t) { return t.id; });
  }
  function poolIds() {
    const ids = [];
    selectedTopicIds().forEach(function (t) { ids.push.apply(ids, TOPIC_BY_ID[t].ids); });
    return ids;
  }
  function dueIds() {
    // Ôn tập lấy từ mọi chủ đề đã học, không chỉ chủ đề đang chọn
    const now = endOfToday();
    return Object.keys(S.progress).filter(function (id) { return BY_ID[id] && isDue(id, now); })
      .sort(function (a, b) { return S.progress[a].due - S.progress[b].due; });
  }
  function endOfToday() { return startOfDay() + DAY - 1; }
  function newLeftToday() {
    return Math.max(0, S.settings.dailyNew - day().learned);
  }
  function newIds(limit) {
    return poolIds().filter(function (id) { return !prog(id) || !prog(id).box; }).slice(0, limit);
  }
  function readyIds(ids) {
    return (ids || wrongIds()).filter(function (id) { return S.wrong[id] && (S.wrong[id].fix || 0) >= 2; });
  }
  // Hỏi trước khi xóa các từ đã trả lời đúng 2 lần liên tiếp khỏi sổ từ sai
  function confirmRemoveReady(ids, after) {
    const ready = readyIds(ids);
    if (!ready.length) { toast("Chưa có từ nào đúng 2 lần liên tiếp"); return; }
    modal("<h3>Xóa " + ready.length + " từ khỏi sổ từ sai?</h3><p class='muted small'>Các từ này đã được trả lời đúng 2 lần liên tiếp:</p><p>" +
      ready.map(function (id) { return "<b>" + esc(BY_ID[id].en) + "</b> – " + esc(BY_ID[id].vi); }).join("<br>") + "</p>", [
      { label: "Đồng ý xóa " + ready.length + " từ", cls: "good", fn: function () {
        ready.forEach(function (id) { delete S.wrong[id]; });
        save(); render(); toast("Đã xóa " + ready.length + " từ khỏi sổ từ sai");
        if (after) after();
      } },
      { label: "Giữ lại trong sổ", cls: "plain" }
    ]);
  }
  function wrongIds() {
    return Object.keys(S.wrong).filter(function (id) { return BY_ID[id]; })
      .sort(function (a, b) { return S.wrong[b].last - S.wrong[a].last; });
  }

  // Ghi nhận kết quả. ok = nhớ / trả lời đúng.
  function grade(id, ok, mode) {
    const now = Date.now();
    let p = S.progress[id];
    const isNew = !p || !p.box;
    if (!p) p = S.progress[id] = { box: 0, due: now, seen: 0, right: 0, wrong: 0, last: now };
    p.seen++;
    p.last = now;
    const d = day();
    if (isNew) d.learned++; else d.reviewed++;
    if (ok) {
      p.right++;
      d.right++;
      // Trong luyện tập (trắc nghiệm/gõ) từ chưa đến hạn thì không nâng hộp quá nhanh
      if (mode === "card" || isNew || p.due <= endOfToday()) {
        p.box = Math.min(6, (p.box || 0) + 1);
        p.due = startOfDay(now) + INTERVALS[p.box] * DAY;
      }
      const w = S.wrong[id];
      if (w) {
        w.fix = (w.fix || 0) + 1;
        // Đúng 2 lần liên tiếp: chỉ gợi ý xóa, người học phải tự đồng ý
      }
    } else {
      p.wrong++;
      d.wrong++;
      p.box = 1;
      p.due = startOfDay(now) + INTERVALS[1] * DAY;
      const w = S.wrong[id] || (S.wrong[id] = { count: 0, last: now, fix: 0 });
      w.count++;
      w.last = now;
      w.fix = 0;
    }
    save();
  }

  // ---------------------------------------------------------------- Điều hướng
  let tab = "home";
  const views = { home: renderHome, words: renderWords, practice: renderPractice, wrong: renderWrong, settings: renderSettings };
  $$(".tabbar button").forEach(function (b) {
    b.addEventListener("click", function () { go(b.dataset.tab); });
  });
  function go(t) {
    tab = t;
    $$(".tabbar button").forEach(function (b) { b.classList.toggle("active", b.dataset.tab === t); });
    render();
    window.scrollTo(0, 0);
  }
  function render() {
    views[tab]();
    const s = streak();
    $("#streak").textContent = s ? "🔥 " + s + " ngày" : "";
    const nw = wrongIds().length;
    const badge = $("#wrongBadge");
    badge.hidden = !nw;
    badge.textContent = nw > 99 ? "99+" : nw;
  }

  // ---------------------------------------------------------------- Trang chủ
  function renderHome() {
    $("#title").textContent = "Hôm nay";
    const due = dueIds().length;
    const left = newLeftToday();
    const avail = newIds(1000).length;
    const nNew = Math.min(left, avail);
    const learned = Object.keys(S.progress).filter(function (id) { return S.progress[id].box > 0; }).length;
    const known = Object.keys(S.progress).filter(function (id) { return S.progress[id].box >= MASTER_BOX; }).length;
    const d = day();
    const wr = wrongIds().length;
    const sel = S.settings.topics.length;

    $("#view").innerHTML =
      '<div class="stats">' +
        '<div class="stat"><b>' + learned + '</b><span>đã học / ' + WORDS.length + '</span></div>' +
        '<div class="stat"><b>' + known + '</b><span>đã thuộc</span></div>' +
        '<div class="stat"><b>' + (d.learned + d.reviewed) + '</b><span>thẻ hôm nay</span></div>' +
      '</div>' +
      '<div class="card-box" style="margin-top:12px">' +
        '<div class="row between small"><span>Tiến độ 1000 từ</span><span class="muted">' + Math.round(learned / WORDS.length * 100) + '%</span></div>' +
        '<div class="progress" style="margin-top:8px"><i style="width:' + (learned / WORDS.length * 100) + '%"></i></div>' +
      '</div>' +
      '<div class="actions">' +
        actionBtn("review", "🔁", "Ôn tập đến hạn", due ? "Các từ cần nhắc lại hôm nay" : "Không có từ đến hạn 🎉", due, !due, true) +
        actionBtn("learn", "✨", "Học từ mới", nNew ? "Hôm nay còn " + left + " từ mới" + (sel ? " · " + sel + " chủ đề" : "") :
          (avail ? "Đã đủ chỉ tiêu hôm nay · bấm để học thêm" : "Đã học hết chủ đề đã chọn"), nNew || "+", !avail, !due) +
        actionBtn("wrong", "❗", "Ôn từ sai", wr ? (readyIds().length ? readyIds().length + " từ đã đúng 2 lần, chờ bạn xác nhận xóa" : "Luyện lại các từ đã trả lời sai") : "Chưa có từ sai", wr, !wr) +
        actionBtn("quiz", "🎯", "Trắc nghiệm nhanh", "10 câu từ các từ đã học", "", learned < 4) +
        actionBtn("match", "🧩", "Trò chơi ghép từ", learned >= 5 ? "Ghép nghĩa – từ, mỗi lượt 5 từ đã học" : "Học ít nhất 5 từ để chơi", "", learned < 5) +
      '</div>' +
      '<h2>Chủ đề đang học</h2>' +
      '<p class="muted small" style="margin:-4px 2px 10px">Chạm để chọn chủ đề cho phần “Học từ mới”. Không chọn = học lần lượt tất cả.</p>' +
      '<div class="topic-list">' + TOPICS.map(topicRow).join("") + '</div>';

    $$(".action", $("#view")).forEach(function (b) {
      b.addEventListener("click", function () {
        const a = b.dataset.act;
        if (a === "review") startCards(dueIds(), "Ôn tập");
        else if (a === "learn") {
          const n = newLeftToday() || 5;   // vượt chỉ tiêu: thêm 5 từ
          startCards(newIds(n), "Học từ mới", { write: S.settings.writeNew !== false });
        } else if (a === "wrong") startQuiz(wrongIds(), "Ôn từ sai", { mixType: true });
        else if (a === "quiz") startQuiz(learnedIds(), "Trắc nghiệm nhanh", { size: S.settings.quizSize });
        else if (a === "match") startMatch(learnedIds(), "Ghép từ", { size: 20 });
      });
    });
    $$(".topic", $("#view")).forEach(function (b) {
      b.addEventListener("click", function () {
        const id = b.dataset.topic;
        const list = S.settings.topics;
        const i = list.indexOf(id);
        if (i >= 0) list.splice(i, 1); else list.push(id);
        save();
        render();
      });
    });
  }
  function actionBtn(act, emo, title, sub, num, disabled, primary) {
    return '<button class="action' + (primary && !disabled ? " primary" : "") + '" data-act="' + act + '"' + (disabled ? " disabled" : "") + '>' +
      '<span class="emo">' + emo + '</span><span class="txt"><b>' + esc(title) + '</b><span>' + esc(sub) + '</span></span>' +
      '<span class="num">' + esc(num) + '</span></button>';
  }
  function topicStats(t) {
    let learned = 0, known = 0;
    t.ids.forEach(function (id) {
      const p = S.progress[id];
      if (p && p.box > 0) learned++;
      if (p && p.box >= MASTER_BOX) known++;
    });
    return { learned: learned, known: known, total: t.ids.length };
  }
  function topicRow(t) {
    const st = topicStats(t);
    const sel = S.settings.topics.indexOf(t.id) >= 0;
    return '<button class="topic' + (sel ? " sel" : "") + '" data-topic="' + t.id + '">' +
      '<span class="ic">' + t.icon + '</span>' +
      '<span class="meta"><b>' + esc(t.name) + '</b><span class="small muted">' + esc(t.en) + ' · ' + st.learned + '/' + st.total + ' từ</span>' +
      '<span class="progress"><i style="width:' + (st.learned / st.total * 100) + '%"></i></span></span>' +
      '<span class="check">' + (sel ? "✓" : "") + '</span></button>';
  }
  function learnedIds() {
    return Object.keys(S.progress).filter(function (id) { return BY_ID[id] && S.progress[id].box > 0; });
  }

  // ---------------------------------------------------------------- Danh sách từ
  const W = { q: "", topic: "", filter: "all", limit: 60 };
  function renderWords() {
    $("#title").textContent = "Từ vựng";
    const filters = [["all", "Tất cả"], ["new", "Chưa học"], ["learning", "Đang học"], ["known", "Đã thuộc"], ["wrong", "Từ sai"]];
    $("#view").innerHTML =
      '<input class="search" id="q" type="search" placeholder="🔍 Tìm từ tiếng Anh hoặc nghĩa…" autocomplete="off" autocapitalize="none" spellcheck="false" value="' + esc(W.q) + '">' +
      '<div class="chips" id="fchips">' + filters.map(function (f) {
        return '<button class="chip' + (W.filter === f[0] ? " on" : "") + '" data-f="' + f[0] + '">' + f[1] + '</button>';
      }).join("") + '</div>' +
      '<div class="chips" id="tchips"><button class="chip' + (!W.topic ? " on" : "") + '" data-t="">Mọi chủ đề</button>' +
        TOPICS.map(function (t) {
          return '<button class="chip' + (W.topic === t.id ? " on" : "") + '" data-t="' + t.id + '">' + t.icon + " " + esc(t.name) + '</button>';
        }).join("") + '</div>' +
      '<div id="wcount" class="muted small" style="margin-top:8px"></div>' +
      '<div class="wlist" id="wlist"></div><div class="more" id="wmore"></div>';

    const q = $("#q");
    let timer;
    q.addEventListener("input", function () {
      clearTimeout(timer);
      timer = setTimeout(function () { W.q = q.value; W.limit = 60; fillWords(); }, 120);
    });
    $$("#fchips .chip").forEach(function (c) {
      c.addEventListener("click", function () { W.filter = c.dataset.f; W.limit = 60; renderWords(); });
    });
    $$("#tchips .chip").forEach(function (c) {
      c.addEventListener("click", function () { W.topic = c.dataset.t; W.limit = 60; renderWords(); });
    });
    const on = $("#tchips .chip.on");
    if (on && on.scrollIntoView) on.scrollIntoView({ inline: "center", block: "nearest" });
    fillWords();
  }
  function fold(s) {
    return String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d");
  }
  function fillWords() {
    const q = fold(W.q.trim());
    const list = WORDS.filter(function (w) {
      if (W.topic && w.topic !== W.topic) return false;
      if (W.filter !== "all" && status(w.id) !== W.filter) return false;
      if (q && fold(w.en).indexOf(q) < 0 && fold(w.vi).indexOf(q) < 0) return false;
      return true;
    });
    $("#wcount").textContent = list.length + " từ";
    $("#wlist").innerHTML = list.slice(0, W.limit).map(function (w) {
      return '<button class="witem" data-id="' + w.id + '"><span class="dot ' + status(w.id) + '"></span>' +
        '<span class="w"><b>' + esc(w.en) + '</b><span class="pos">' + esc(w.pos) + '</span><span class="vi">' + esc(w.vi) + '</span></span>' +
        '<span class="icon-btn" data-say="' + w.id + '" role="button" aria-label="Phát âm">🔊</span></button>';
    }).join("") || '<p class="muted" style="text-align:center">Không có từ nào.</p>';
    $("#wmore").innerHTML = list.length > W.limit ? '<button class="btn ghost" id="moreBtn">Xem thêm ' + Math.min(60, list.length - W.limit) + ' từ</button>' : "";
    const mb = $("#moreBtn");
    if (mb) mb.addEventListener("click", function () { W.limit += 60; fillWords(); });
    $$(".witem", $("#wlist")).forEach(function (b) {
      b.addEventListener("click", function (e) {
        const say = e.target.closest("[data-say]");
        if (say) { speak(BY_ID[say.dataset.say].en); return; }
        showWord(b.dataset.id);
      });
    });
  }
  function showWord(id) {
    const w = BY_ID[id];
    const p = S.progress[id];
    const t = TOPIC_BY_ID[w.topic];
    const st = status(id);
    const stText = { "new": "Chưa học", learning: "Đang học (hộp " + (p && p.box) + "/6)", known: "Đã thuộc", wrong: "Trong sổ từ sai" }[st];
    let html = '<div class="detail"><div class="row between"><div><div class="word">' + esc(w.en) + '</div>' +
      '<div class="ipa">' + esc(w.ipa) + ' <span class="pos">' + esc(w.pos) + '</span></div></div>' +
      '<button class="icon-btn" id="dSay">🔊</button></div>' +
      '<div class="meaning">' + esc(w.vi) + '</div>';
    if (w.ex) html += '<p>' + esc(w.ex) + ' <button class="icon-btn" id="dSayEx" style="width:34px;height:34px;font-size:15px">🔊</button><br><i class="muted">' + esc(w.exVi) + '</i></p>';
    html += '<p class="small muted">' + t.icon + ' ' + esc(t.name) + ' · #' + w.n + ' · ' + stText +
      (p && p.seen ? ' · đúng ' + p.right + '/' + p.seen : '') +
      (p && p.box ? ' · ôn lại ' + dueText(p.due) : '') + '</p></div>';
    const actions = [];
    if (st !== "known") actions.push({ label: "✅ Đánh dấu đã thuộc", cls: "good", fn: function () { markKnown(id); } });
    if (st !== "wrong") actions.push({ label: "❗ Thêm vào sổ từ sai", cls: "ghost", fn: function () { addWrong(id); } });
    else actions.push({ label: "Xóa khỏi sổ từ sai", cls: "ghost", fn: function () { delete S.wrong[id]; save(); render(); toast("Đã xóa khỏi sổ từ sai"); } });
    if (p) actions.push({ label: "↺ Học lại từ đầu", cls: "plain", fn: function () { delete S.progress[id]; save(); render(); } });
    actions.push({ label: "Đóng", cls: "plain" });
    modal(html, actions);
    $("#dSay").addEventListener("click", function () { speak(w.en); });
    const se = $("#dSayEx");
    if (se) se.addEventListener("click", function () { speak(w.ex); });
    if (S.settings.autoSpeak) speak(w.en);
  }
  function dueText(t) {
    const days = Math.round((startOfDay(t) - startOfDay()) / DAY);
    if (days <= 0) return "hôm nay";
    if (days === 1) return "ngày mai";
    return "sau " + days + " ngày";
  }
  function markKnown(id) {
    const now = Date.now();
    const p = S.progress[id] || (S.progress[id] = { box: 0, due: now, seen: 0, right: 0, wrong: 0, last: now });
    if (!p.box) day().learned++;
    p.box = MASTER_BOX;
    p.due = startOfDay(now) + INTERVALS[MASTER_BOX] * DAY;
    p.last = now;
    save(); render(); toast("Đã đánh dấu thuộc từ “" + BY_ID[id].en + "”" + (S.wrong[id] ? " (vẫn giữ trong sổ từ sai)" : ""));
  }
  function addWrong(id) {
    S.wrong[id] = { count: (S.wrong[id] && S.wrong[id].count) || 1, last: Date.now(), fix: 0 };
    save(); render(); toast("Đã thêm vào sổ từ sai");
  }

  // ---------------------------------------------------------------- Luyện tập
  const P = { source: "learned", topic: "", type: "mc-en", size: 10 };
  function renderPractice() {
    $("#title").textContent = "Luyện tập";
    const learnedN = learnedIds().length;
    const sources = [["learned", "Từ đã học (" + learnedN + ")"], ["wrong", "Từ sai (" + wrongIds().length + ")"], ["topic", "Theo chủ đề"], ["all", "Tất cả 1000 từ"]];
    const types = [
      ["mc-en", "🇬🇧 → 🇻🇳", "Nhìn từ tiếng Anh, chọn nghĩa"],
      ["mc-vi", "🇻🇳 → 🇬🇧", "Nhìn nghĩa, chọn từ tiếng Anh"],
      ["listen", "🎧 Nghe", "Nghe phát âm, chọn nghĩa"],
      ["type", "⌨️ Viết", "Nhìn nghĩa, gõ từ tiếng Anh"],
      ["match", "🧩 Ghép", "Trò chơi ghép nghĩa – từ (5 từ/lượt)"],
      ["cards", "🃏 Thẻ", "Lật thẻ tự đánh giá"]
    ];
    $("#view").innerHTML =
      '<div class="card-box"><b>1. Chọn nguồn từ</b><div class="chips" id="psrc">' + sources.map(function (s) {
        return '<button class="chip' + (P.source === s[0] ? " on" : "") + '" data-s="' + s[0] + '">' + s[1] + '</button>';
      }).join("") + '</div>' +
      (P.source === "topic" ? '<div class="chips" id="ptopic">' + TOPICS.map(function (t) {
        return '<button class="chip' + (P.topic === t.id ? " on" : "") + '" data-t="' + t.id + '">' + t.icon + " " + esc(t.name) + '</button>';
      }).join("") + '</div>' : "") + '</div>' +
      '<div class="card-box"><b>2. Kiểu luyện tập</b><div class="stack" style="margin-top:10px">' + types.map(function (t) {
        return '<button class="topic' + (P.type === t[0] ? " sel" : "") + '" data-ty="' + t[0] + '"><span class="ic" style="width:auto;font-size:18px;min-width:84px">' + t[1] + '</span>' +
          '<span class="meta"><b>' + t[2] + '</b></span><span class="check">' + (P.type === t[0] ? "✓" : "") + '</span></button>';
      }).join("") + '</div></div>' +
      '<div class="card-box row between"><b>3. Số câu</b><div class="chips" style="padding:0">' + [10, 20, 30].map(function (n) {
        return '<button class="chip' + (P.size === n ? " on" : "") + '" data-n="' + n + '">' + n + '</button>';
      }).join("") + '</div></div>' +
      '<button class="btn block" id="pgo" style="min-height:56px">Bắt đầu</button>' +
      '<p class="muted small" id="pnote" style="text-align:center"></p>';

    $$("#psrc .chip").forEach(function (c) { c.addEventListener("click", function () { P.source = c.dataset.s; if (P.source === "topic" && !P.topic) P.topic = TOPICS[0].id; renderPractice(); }); });
    $$("#ptopic .chip").forEach(function (c) { c.addEventListener("click", function () { P.topic = c.dataset.t; renderPractice(); }); });
    $$("[data-ty]").forEach(function (c) { c.addEventListener("click", function () { P.type = c.dataset.ty; renderPractice(); }); });
    $$("[data-n]").forEach(function (c) { c.addEventListener("click", function () { P.size = Number(c.dataset.n); renderPractice(); }); });
    const ids = practiceIds();
    const ok = ids.length >= (P.type === "match" ? 2 : 1);
    $("#pgo").disabled = !ok;
    $("#pnote").textContent = ok ? "Có " + ids.length + " từ trong nguồn đã chọn." : "Chưa có từ nào trong nguồn này. Hãy học vài từ mới trước nhé!";
    $("#pgo").addEventListener("click", function () {
      const pool = shuffle(ids.slice()).slice(0, P.size);
      if (P.type === "cards") startCards(pool, "Luyện thẻ", { practice: true });
      else if (P.type === "match") startMatch(ids, "Ghép từ", { size: P.size });
      else if (P.type === "type") startQuiz(pool, "Luyện viết", { kind: "type" });
      else startQuiz(pool, "Trắc nghiệm", { kind: P.type });
    });
  }
  function practiceIds() {
    if (P.source === "learned") return learnedIds();
    if (P.source === "wrong") return wrongIds();
    if (P.source === "topic") return (TOPIC_BY_ID[P.topic] || TOPICS[0]).ids.slice();
    return WORDS.map(function (w) { return w.id; });
  }

  // ---------------------------------------------------------------- Sổ từ sai
  function renderWrong() {
    $("#title").textContent = "Sổ từ sai";
    const ids = wrongIds();
    $("#view").innerHTML = ids.length ?
      '<p class="muted small" style="margin:4px 2px 12px">Từ bạn trả lời sai sẽ nằm ở đây. Từ chỉ được xóa khỏi sổ khi bạn đồng ý. Từ đã trả lời đúng 2 lần liên tiếp được đánh dấu ✅ để bạn xem xét.</p>' +
      (readyIds().length ? '<div class="card-box row between" style="background:var(--good-soft)"><span><b>' + readyIds().length + ' từ</b> đã đúng 2 lần liên tiếp</span>' +
        '<button class="btn good" id="wready" style="min-height:40px">Xem &amp; xóa</button></div>' : '') +
      '<div class="grid2"><button class="btn" id="wq">🎯 Trắc nghiệm</button><button class="btn ghost" id="wc">🃏 Lật thẻ</button></div>' +
      '<div class="wlist">' + ids.map(function (id) {
        const w = BY_ID[id]; const r = S.wrong[id];
        return '<button class="witem" data-id="' + id + '"><span class="dot wrong"></span><span class="w"><b>' + esc(w.en) + '</b><span class="pos">' + esc(w.pos) + '</span>' +
          '<span class="vi">' + esc(w.vi) + '</span></span><span class="muted small">' + ((r.fix || 0) >= 2 ? '✅ ' : '') + 'sai ' + r.count + '×</span></button>';
      }).join("") + '</div>' +
      '<div class="more"><button class="btn plain" id="wclear">Xóa toàn bộ sổ từ sai</button></div>'
      : '<div class="card-box done" style="margin-top:30px"><div class="big">🎉</div><h3>Chưa có từ sai</h3><p class="muted">Khi trả lời sai trong lúc học hoặc luyện tập, từ đó sẽ được ghi lại ở đây để ôn riêng.</p></div>';
    if (!ids.length) return;
    const wr = $("#wready");
    if (wr) wr.addEventListener("click", function () { confirmRemoveReady(); });
    $("#wq").addEventListener("click", function () { startQuiz(wrongIds(), "Ôn từ sai", { mixType: true }); });
    $("#wc").addEventListener("click", function () { startCards(wrongIds(), "Ôn từ sai", { practice: true }); });
    $("#wclear").addEventListener("click", function () {
      modal("<h3>Xóa sổ từ sai?</h3><p class='muted'>Tiến độ học của các từ vẫn được giữ nguyên.</p>", [
        { label: "Xóa", cls: "bad", fn: function () { S.wrong = {}; save(); render(); } },
        { label: "Hủy", cls: "plain" }
      ]);
    });
    $$(".witem", $("#view")).forEach(function (b) { b.addEventListener("click", function () { showWord(b.dataset.id); }); });
  }

  // ---------------------------------------------------------------- Phiên học thẻ
  const sess = $("#session");
  function openSession() {
    sess.hidden = false;
    document.body.style.overflow = "hidden";
  }
  function closeSession() {
    if (reloadPending) { location.reload(); return; }
    sess.hidden = true;
    sess.innerHTML = "";
    document.body.style.overflow = "";
    if (HAS_TTS) speechSynthesis.cancel();
    render();
  }
  function sessionHead(title, done, total) {
    return '<div class="s-head"><button class="close" id="sClose" aria-label="Đóng">✕</button>' +
      '<div class="progress good"><i style="width:' + (total ? done / total * 100 : 0) + '%"></i></div>' +
      '<span class="count">' + done + "/" + total + '</span></div>';
  }
  function bindClose() { $("#sClose").addEventListener("click", closeSession); }

  function startCards(ids, title, opts) {
    opts = opts || {};
    if (!ids.length) { toast("Không có từ nào để học"); return; }
    const queue = ids.slice();
    const total = queue.length;
    let done = 0, right = 0, wrongN = 0;
    const missed = {};
    const written = {};
    openSession();
    next();

    function next() {
      if (!queue.length) return finish();
      const id = queue[0];
      const w = BY_ID[id];
      const t = TOPIC_BY_ID[w.topic];
      const p = S.progress[id];
      const viFront = S.settings.front === "vi";
      const front = viFront ?
        '<div class="meaning">' + esc(w.vi) + '</div><div class="muted" style="margin-top:8px">' + esc(w.pos) + '</div>' :
        '<div class="word">' + esc(w.en) + '</div><div class="ipa">' + esc(w.ipa) + ' <span class="pos">' + esc(w.pos) + '</span></div>' +
        '<button class="icon-btn speak" data-say>🔊</button>';
      const back =
        '<div class="word" style="font-size:clamp(26px,7vw,40px)">' + esc(w.en) + '</div>' +
        '<div class="ipa">' + esc(w.ipa) + ' <span class="pos">' + esc(w.pos) + '</span></div>' +
        '<div class="meaning" style="margin-top:14px">' + esc(w.vi) + '</div>' +
        (w.ex ? '<div class="ex">' + esc(w.ex) + '<i>' + esc(w.exVi) + '</i></div>' : '') +
        '<div class="row" style="justify-content:center;margin-top:14px"><button class="icon-btn" data-say>🔊</button>' +
        (w.ex ? '<button class="btn ghost" data-say-ex style="min-height:44px;padding:0 14px;font-size:14px">🔊 Câu ví dụ</button>' : '') + '</div>';
      sess.innerHTML = sessionHead(title, done, total) +
        '<div class="s-body"><div class="flash-wrap"><div class="flash" id="flash">' +
          '<div class="swipe-label left">CHƯA NHỚ</div><div class="swipe-label right">NHỚ RỒI</div>' +
          '<div class="face front"><span class="topic-tag">' + t.icon + ' ' + esc(t.name) + '</span>' +
            '<span class="box-tag">' + (p && p.box ? "Hộp " + p.box : "Từ mới") + '</span>' + front +
            '<span class="hint">Chạm để lật thẻ</span></div>' +
          '<div class="face back">' + back + '<span class="hint">Vuốt trái: chưa nhớ · Vuốt phải: nhớ rồi</span></div>' +
        '</div></div></div>' +
        '<div class="s-foot"><div class="answer-row">' +
          '<button class="btn bad" id="bNo">😕 Chưa nhớ</button><button class="btn good" id="bYes">😀 Nhớ rồi</button>' +
        '</div></div>';
      bindClose();
      const flash = $("#flash");
      let flipped = false;
      function flip() {
        flipped = !flipped;
        flash.classList.toggle("flipped", flipped);
        if (flipped && viFront && S.settings.autoSpeak) speak(w.en);
      }
      $$("[data-say]", sess).forEach(function (b) {
        b.addEventListener("click", function (e) { e.stopPropagation(); speak(w.en); });
      });
      $$("[data-say-ex]", sess).forEach(function (b) {
        b.addEventListener("click", function (e) { e.stopPropagation(); speak(w.ex); });
      });
      if (!viFront && S.settings.autoSpeak) speak(w.en);
      attachSwipe(flash, flip, function (ok) { answer(ok); });
      $("#bNo").addEventListener("click", function () { answer(false); });
      $("#bYes").addEventListener("click", function () { answer(true); });

      function answer(ok) {
        // Học từ mới: bắt buộc viết lại từ một lần trước khi sang thẻ tiếp theo
        if (opts.write && !written[id]) {
          written[id] = true;
          writeStep(w, title, done, total, function (wOk) { finalize(ok && wOk); });
          return;
        }
        finalize(ok);
      }
      function finalize(ok) {
        queue.shift();
        if (ok) {
          if (!missed[id]) right++;
          done++;
          grade(id, !missed[id], opts.practice ? "practice" : "card");
        } else {
          vibrate(30);
          if (!missed[id]) { wrongN++; grade(id, false, "card"); }
          missed[id] = true;
          // Đưa thẻ trở lại sau vài thẻ để nhắc lại trong cùng phiên
          queue.splice(Math.min(queue.length, 3), 0, id);
        }
        next();
      }
    }
    function finish() {
      sess.innerHTML = sessionHead(title, total, total) +
        '<div class="s-body done"><div class="big">' + (wrongN ? "💪" : "🏆") + '</div><h3>Hoàn thành!</h3>' +
        '<p class="muted">' + total + ' thẻ · nhớ ngay ' + right + ' · cần ôn thêm ' + wrongN + '</p>' +
        (wrongN ? '<p class="small muted">Các từ chưa nhớ đã được thêm vào <b>Sổ từ sai</b> và sẽ quay lại vào ngày mai.</p>' : '') +
        '</div><div class="s-foot stack">' +
        (wrongN ? '<button class="btn" id="fQuiz">🎯 Trắc nghiệm lại từ vừa sai</button>' : '') +
        (readyIds(ids).length ? '<button class="btn good" id="fReady">✅ Xóa ' + readyIds(ids).length + ' từ đã đúng 2 lần khỏi sổ từ sai…</button>' : '') +
        '<button class="btn ghost" id="fDone">Về trang chủ</button></div>';
      bindClose();
      $("#fDone").addEventListener("click", function () { closeSession(); go("home"); });
      const fr = $("#fReady");
      if (fr) fr.addEventListener("click", function () { confirmRemoveReady(ids, function () { fr.remove(); }); });
      const fq = $("#fQuiz");
      if (fq) fq.addEventListener("click", function () { startQuiz(Object.keys(missed), "Ôn từ vừa sai", { mixType: true }); });
    }
  }

  // Bước viết: nhìn nghĩa, nghe, gõ lại từ. Sai thì phải chép lại đúng mới được đi tiếp.
  function writeStep(w, title, done, total, cb) {
    const answers = acceptable(w.en);
    sess.innerHTML = sessionHead(title, done, total) +
      '<div class="s-body"><div class="q-prompt"><div class="sub" style="margin-bottom:8px">✍️ Viết lại từ vừa học</div>' +
      '<div class="meaning">' + esc(w.vi) + '</div>' +
      '<div class="sub">' + esc(w.pos) + ' · ' + esc(w.ipa) + ' · ' + w.en.length + ' ký tự</div>' +
      '<button class="icon-btn" id="wSay" style="margin-top:10px">🔊</button></div>' +
      '<form id="wf" autocomplete="off"><input class="type-input" id="wi" type="text" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="done" placeholder="Gõ từ tiếng Anh…"></form>' +
      '<div class="feedback" id="wfb"></div></div>' +
      '<div class="s-foot grid2"><button class="btn plain" id="wHint">💡 Gợi ý</button><button class="btn" id="wCheck">Kiểm tra</button></div>';
    bindClose();
    const input = $("#wi");
    setTimeout(function () { input.focus(); }, 250);
    $("#wSay").addEventListener("click", function () { speak(w.en); });
    let firstOk = null, usedHint = false, hints = 0, finished = false;
    $("#wHint").addEventListener("click", function () {
      if (finished) return;
      usedHint = true;
      hints = Math.min(w.en.length, hints + 1);
      input.value = w.en.slice(0, hints);
      input.focus();
    });
    function check(e) {
      if (e) e.preventDefault();
      if (finished) { cb(firstOk && !usedHint); return; }
      const val = norm(input.value);
      if (!val) { input.focus(); return; }
      const ok = answers.indexOf(val) >= 0;
      if (firstOk === null) firstOk = ok;
      input.classList.remove("correct", "wrong");
      input.classList.add(ok ? "correct" : "wrong");
      speak(w.en);
      if (ok) {
        finished = true;
        input.readOnly = true;
        $("#wfb").innerHTML = firstOk && !usedHint ? '<b style="color:var(--good)">Chính xác!</b>' :
          '<b style="color:var(--good)">Đúng rồi!</b><div class="muted small">Từ này sẽ được ghi vào sổ từ sai để luyện thêm.</div>';
        $("#wCheck").textContent = "Tiếp tục →";
        $("#wHint").disabled = true;
      } else {
        vibrate(40);
        $("#wfb").innerHTML = '<b style="color:var(--bad)">Chưa đúng. Đáp án: ' + esc(w.en) + '</b><div class="muted small">Hãy gõ lại cho đúng để ghi nhớ.</div>';
        input.value = "";
        setTimeout(function () { input.focus(); }, 50);
      }
    }
    $("#wf").addEventListener("submit", check);
    $("#wCheck").addEventListener("click", check);
  }

  // Vuốt thẻ: chạm = lật, kéo ngang = trả lời
  function attachSwipe(el, onTap, onSwipe) {
    let x0 = 0, y0 = 0, dx = 0, active = false, moved = false;
    const L = $(".swipe-label.left", el), R = $(".swipe-label.right", el);
    el.addEventListener("touchstart", function (e) {
      const t = e.touches[0]; x0 = t.clientX; y0 = t.clientY; dx = 0; active = true; moved = false;
    }, { passive: true });
    el.addEventListener("touchmove", function (e) {
      if (!active) return;
      const t = e.touches[0];
      dx = t.clientX - x0;
      const dy = t.clientY - y0;
      if (!moved && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) moved = true;
      if (moved) {
        el.classList.add("dragging");
        const flip = el.classList.contains("flipped") ? " rotateY(180deg)" : "";
        el.style.transform = "translateX(" + dx + "px) rotate(" + dx / 25 + "deg)" + flip;
        L.style.opacity = Math.max(0, -dx / 100);
        R.style.opacity = Math.max(0, dx / 100);
      }
    }, { passive: true });
    el.addEventListener("touchend", function () {
      if (!active) return;
      active = false;
      el.classList.remove("dragging");
      if (moved && Math.abs(dx) > 90) {
        onSwipe(dx > 0);
        return;
      }
      el.style.transform = "";
      L.style.opacity = R.style.opacity = 0;
    });
    el.addEventListener("click", function () { if (!moved) onTap(); moved = false; });
  }

  // ---------------------------------------------------------------- Trò chơi ghép từ
  // Mỗi lượt 5 từ: cột trái tiếng Việt, cột phải tiếng Anh. Chọn bên trái rồi bên phải.
  // Ghép sai thì phải chọn lại; từ bị ghép sai lần đầu được tính là sai.
  function startMatch(ids, title, opts) {
    opts = opts || {};
    const PER = 5;
    // Bỏ các từ trùng nghĩa hoặc trùng chữ để không gây nhầm lẫn
    const seen = {};
    const pool = shuffle(ids.slice()).filter(function (id) {
      const w = BY_ID[id];
      const k1 = "v:" + norm(w.vi), k2 = "e:" + norm(w.en);
      if (seen[k1] || seen[k2]) return false;
      seen[k1] = seen[k2] = 1;
      return true;
    }).slice(0, opts.size || 20);
    if (pool.length < 2) { toast("Cần ít nhất 2 từ để chơi"); return; }
    const rounds = [];
    for (let i = 0; i < pool.length; i += PER) rounds.push(pool.slice(i, i + PER));
    const total = pool.length;
    let r = 0, matched = 0, mistakes = 0;
    const wrongSet = {};
    const t0 = Date.now();
    openSession();
    playRound();

    function playRound() {
      if (r >= rounds.length) return finish();
      const words = rounds[r];
      const left = shuffle(words.slice());
      let right = shuffle(words.slice());
      // Tránh trường hợp hai cột trùng thứ tự (quá dễ đoán)
      for (let k = 0; k < 5 && words.length > 1 && right.join() === left.join(); k++) right = shuffle(words.slice());
      let pick = null, remaining = words.length, busy = false;
      sess.innerHTML = sessionHead(title, matched, total) +
        '<div class="s-body"><div class="q-prompt" style="margin-bottom:12px"><div class="sub">Lượt ' + (r + 1) + '/' + rounds.length +
        ' · Chọn nghĩa bên trái, rồi chọn từ đúng bên phải</div></div>' +
        '<div class="match">' +
          '<div class="mcol">' + left.map(function (id) {
            return '<button class="mitem vi" data-id="' + id + '">' + esc(BY_ID[id].vi) + '</button>';
          }).join("") + '</div>' +
          '<div class="mcol">' + right.map(function (id) {
            return '<button class="mitem en" data-id="' + id + '">' + esc(BY_ID[id].en) + '</button>';
          }).join("") + '</div>' +
        '</div><div class="feedback" id="mfb"></div></div>';
      bindClose();
      $$(".mitem.vi", sess).forEach(function (b) {
        b.addEventListener("click", function () {
          if (busy || b.disabled) return;
          $$(".mitem.vi", sess).forEach(function (x) { x.classList.toggle("sel", x === b); });
          pick = b.dataset.id;
        });
      });
      $$(".mitem.en", sess).forEach(function (b) {
        b.addEventListener("click", function () {
          if (busy || b.disabled) return;
          if (!pick) {
            $("#mfb").innerHTML = '<span class="muted">Hãy chọn nghĩa tiếng Việt bên trái trước 👈</span>';
            return;
          }
          const lb = $('.mitem.vi[data-id="' + pick + '"]', sess);
          const id = pick;
          if (b.dataset.id === id) {
            speak(BY_ID[id].en);
            lb.classList.toggle("sel", false);
            lb.classList.add("ok"); b.classList.add("ok");
            lb.disabled = true; b.disabled = true;
            if (!wrongSet[id]) grade(id, true, "practice");
            matched++; remaining--; pick = null;
            $(".s-head .progress > i", sess).style.width = (matched / total * 100) + "%";
            $(".s-head .count", sess).textContent = matched + "/" + total;
            $("#mfb").innerHTML = '<b style="color:var(--good)">' + esc(BY_ID[id].en) + '</b> = ' + esc(BY_ID[id].vi);
            if (!remaining) {
              busy = true;
              setTimeout(function () { r++; playRound(); }, 700);
            }
          } else {
            mistakes++;
            vibrate(40);
            if (!wrongSet[id]) { wrongSet[id] = true; grade(id, false, "practice"); }
            lb.classList.add("bad"); b.classList.add("bad");
            busy = true;
            $("#mfb").innerHTML = '<b style="color:var(--bad)">Chưa đúng, chọn lại nhé!</b>';
            setTimeout(function () {
              lb.classList.toggle("bad", false); lb.classList.toggle("sel", false);
              b.classList.toggle("bad", false);
              pick = null; busy = false;
            }, 600);
          }
        });
      });
    }
    function finish() {
      const secs = Math.round((Date.now() - t0) / 1000);
      const wl = Object.keys(wrongSet);
      sess.innerHTML = sessionHead(title, total, total) +
        '<div class="s-body done"><div class="big">' + (mistakes ? "💪" : "🏆") + '</div>' +
        '<h3>Ghép xong ' + total + ' từ</h3><p class="muted">' + rounds.length + ' lượt · sai ' + mistakes + ' lần · ' +
        Math.floor(secs / 60) + ' phút ' + (secs % 60) + ' giây</p>' +
        (wl.length ? '<p class="muted">Từ ghép sai (đã ghi vào sổ từ sai):</p><p>' + wl.map(function (id) {
          return '<b>' + esc(BY_ID[id].en) + '</b> – ' + esc(BY_ID[id].vi);
        }).join("<br>") + '</p>' : '<p class="muted">Không ghép sai lần nào!</p>') +
        '</div><div class="s-foot stack">' +
        '<button class="btn" id="mAgain">🧩 Chơi tiếp lượt mới</button>' +
        (wl.length > 1 ? '<button class="btn ghost" id="mWrong">Ghép lại các từ sai</button>' : '') +
        '<button class="btn ghost" id="fDone">Xong</button></div>';
      bindClose();
      $("#fDone").addEventListener("click", closeSession);
      $("#mAgain").addEventListener("click", function () { startMatch(ids, title, opts); });
      const mw = $("#mWrong");
      if (mw) mw.addEventListener("click", function () { startMatch(wl, title, { size: wl.length }); });
    }
  }

  // ---------------------------------------------------------------- Trắc nghiệm & viết
  function startQuiz(ids, title, opts) {
    opts = opts || {};
    if (!ids.length) { toast("Không có từ nào để luyện"); return; }
    const list = shuffle(ids.slice()).slice(0, opts.size || ids.length);
    const total = list.length;
    let i = 0, right = 0;
    const wrongList = [];
    openSession();
    next();

    function next() {
      if (i >= total) return finish();
      const id = list[i];
      let kind = opts.kind || "mc-en";
      if (opts.mixType) kind = ["mc-en", "mc-vi", "type", "listen"][i % 4];
      if (kind === "listen" && !(HAS_TTS)) kind = "mc-en";
      if (kind === "type") askType(id); else askChoice(id, kind);
    }
    function after(id, ok) {
      grade(id, ok, "practice");
      if (ok) right++; else { wrongList.push(id); vibrate(40); }
    }
    function askChoice(id, kind) {
      const w = BY_ID[id];
      const opts4 = distractors(w, 3).concat([w]);
      shuffle(opts4);
      const toVi = kind !== "mc-vi";
      let prompt;
      if (kind === "mc-en") prompt = '<div class="word">' + esc(w.en) + '</div><div class="sub">' + esc(w.ipa) + ' · ' + esc(w.pos) + '</div>';
      else if (kind === "mc-vi") prompt = '<div class="meaning">' + esc(w.vi) + '</div><div class="sub">' + esc(w.pos) + ' · chọn từ tiếng Anh đúng</div>';
      else prompt = '<button class="icon-btn" id="replay" style="width:96px;height:96px;font-size:44px">🔊</button><div class="sub">Nghe và chọn nghĩa đúng</div>';
      sess.innerHTML = sessionHead(title, i, total) +
        '<div class="s-body"><div class="q-prompt">' + prompt + '</div><div class="options">' +
        opts4.map(function (o) {
          return '<button class="opt" data-id="' + o.id + '">' + esc(toVi ? o.vi : o.en) + '</button>';
        }).join("") + '</div><div class="feedback" id="fb"></div></div>' +
        '<div class="s-foot"><button class="btn block" id="nextBtn" hidden>Tiếp tục →</button></div>';
      bindClose();
      if (kind === "listen") {
        $("#replay").addEventListener("click", function () { speak(w.en); });
        speak(w.en);
      } else if (kind === "mc-en" && S.settings.autoSpeak) speak(w.en);
      let answered = false;
      $$(".opt", sess).forEach(function (b) {
        b.addEventListener("click", function () {
          if (answered) return;
          answered = true;
          const ok = b.dataset.id === id;
          b.classList.add(ok ? "correct" : "wrong");
          if (!ok) $('.opt[data-id="' + id + '"]', sess).classList.add("correct");
          after(id, ok);
          $("#fb").innerHTML = (ok ? '<b style="color:var(--good)">Chính xác!</b>' : '<b style="color:var(--bad)">Chưa đúng</b>') +
            '<div><b>' + esc(w.en) + '</b> ' + esc(w.ipa) + ' – ' + esc(w.vi) + '</div>';
          if (kind !== "mc-en" || !S.settings.autoSpeak) speak(w.en);
          const nb = $("#nextBtn");
          nb.hidden = false;
          nb.addEventListener("click", function () { i++; next(); });
          if (ok) setTimeout(function () { if (!sess.hidden && $("#nextBtn") === nb) { i++; next(); } }, 1100);
        });
      });
    }
    function askType(id) {
      const w = BY_ID[id];
      const answers = acceptable(w.en);
      sess.innerHTML = sessionHead(title, i, total) +
        '<div class="s-body"><div class="q-prompt"><div class="meaning">' + esc(w.vi) + '</div>' +
        '<div class="sub">' + esc(w.pos) + ' · ' + w.en.replace(/\s+/g, " ").length + ' ký tự · bắt đầu bằng “' + esc(w.en.charAt(0)) + '”</div></div>' +
        '<form id="tf" autocomplete="off"><input class="type-input" id="ti" type="text" inputmode="text" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="done" placeholder="Gõ từ tiếng Anh…"></form>' +
        '<div class="feedback" id="fb"></div></div>' +
        '<div class="s-foot grid2"><button class="btn plain" id="hint">💡 Gợi ý</button><button class="btn" id="check">Kiểm tra</button></div>';
      bindClose();
      const input = $("#ti");
      setTimeout(function () { input.focus(); }, 250);
      let hints = 1, answered = false;
      $("#hint").addEventListener("click", function () {
        if (answered) return;
        hints = Math.min(w.en.length, hints + 1);
        input.value = w.en.slice(0, hints);
        input.focus();
      });
      function check(e) {
        if (e) e.preventDefault();
        if (answered) { i++; next(); return; }
        const val = norm(input.value);
        if (!val) { input.focus(); return; }
        answered = true;
        const ok = answers.indexOf(val) >= 0;
        input.classList.add(ok ? "correct" : "wrong");
        input.readOnly = true;
        after(id, ok);
        speak(w.en);
        $("#fb").innerHTML = (ok ? '<b style="color:var(--good)">Chính xác!</b>' : '<b style="color:var(--bad)">Đáp án: ' + esc(w.en) + '</b>') +
          '<div class="muted">' + esc(w.ipa) + '</div>';
        $("#check").textContent = "Tiếp tục →";
        $("#hint").disabled = true;
      }
      $("#tf").addEventListener("submit", check);
      $("#check").addEventListener("click", check);
    }
    function finish() {
      const pct = Math.round(right / total * 100);
      sess.innerHTML = sessionHead(title, total, total) +
        '<div class="s-body done"><div class="big">' + (pct >= 80 ? "🏆" : pct >= 50 ? "👍" : "💪") + '</div>' +
        '<h3>' + right + '/' + total + ' câu đúng (' + pct + '%)</h3>' +
        (wrongList.length ? '<p class="muted">Từ cần ôn lại:</p><p>' + wrongList.map(function (id) {
          return '<b>' + esc(BY_ID[id].en) + '</b> – ' + esc(BY_ID[id].vi);
        }).join("<br>") + '</p>' : '<p class="muted">Tuyệt vời, không sai câu nào!</p>') +
        '</div><div class="s-foot stack">' +
        (wrongList.length ? '<button class="btn" id="again">Luyện lại các câu sai</button>' : '') +
        (readyIds(list).length ? '<button class="btn good" id="fReady">✅ Xóa ' + readyIds(list).length + ' từ đã đúng 2 lần khỏi sổ từ sai…</button>' : '') +
        '<button class="btn ghost" id="fDone">Xong</button></div>';
      bindClose();
      $("#fDone").addEventListener("click", closeSession);
      const fr = $("#fReady");
      if (fr) fr.addEventListener("click", function () { confirmRemoveReady(list, function () { fr.remove(); }); });
      const ag = $("#again");
      if (ag) ag.addEventListener("click", function () { startQuiz(wrongList, title, { kind: opts.kind, mixType: opts.mixType }); });
    }
  }
  function norm(s) {
    return String(s).toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, " ").trim();
  }
  // Chấp nhận cả dạng có/không có phần trong ngoặc, ví dụ "final (exam)"
  function acceptable(en) {
    const a = [norm(en)];
    if (/\(.*\)/.test(en)) {
      a.push(norm(en.replace(/\(([^)]*)\)/g, "$1")));
      a.push(norm(en.replace(/\([^)]*\)/g, "")));
    }
    en.split("/").forEach(function (p) { a.push(norm(p)); });
    return a;
  }
  // Phương án nhiễu: ưu tiên cùng chủ đề và cùng loại từ
  function distractors(w, n) {
    const t = TOPIC_BY_ID[w.topic];
    const used = {}; used[norm(w.vi)] = 1; used[norm(w.en)] = 1;
    const pick = [];
    function tryFrom(list) {
      shuffle(list.slice()).some(function (id) {
        const o = BY_ID[id];
        if (pick.length >= n) return true;
        if (used[norm(o.vi)] || used[norm(o.en)]) return false;
        used[norm(o.vi)] = used[norm(o.en)] = 1;
        pick.push(o);
        return false;
      });
    }
    tryFrom(t.ids.filter(function (id) { return BY_ID[id].pos === w.pos; }));
    if (pick.length < n) tryFrom(t.ids);
    if (pick.length < n) tryFrom(WORDS.map(function (x) { return x.id; }));
    return pick;
  }

  // ---------------------------------------------------------------- Cài đặt, xuất/nhập
  function renderSettings() {
    $("#title").textContent = "Cài đặt";
    const st = S.settings;
    const learned = learnedIds().length;
    const standalone = window.navigator.standalone || (window.matchMedia && matchMedia("(display-mode: standalone)").matches);
    $("#view").innerHTML =
      '<div class="card-box">' +
        '<div class="setting"><label for="sNew">Số từ mới mỗi ngày</label><select id="sNew">' +
          [5, 10, 15, 20, 30, 50].map(function (n) { return '<option' + (st.dailyNew === n ? " selected" : "") + '>' + n + '</option>'; }).join("") + '</select></div>' +
        '<div class="setting"><label for="sFront">Mặt trước thẻ</label><select id="sFront">' +
          '<option value="en"' + (st.front === "en" ? " selected" : "") + '>Tiếng Anh</option>' +
          '<option value="vi"' + (st.front === "vi" ? " selected" : "") + '>Tiếng Việt</option></select></div>' +
        '<div class="setting"><label for="sWrite">Viết lại từ khi học từ mới</label><span class="switch"><input type="checkbox" id="sWrite"' + (st.writeNew !== false ? " checked" : "") + '><span></span></span></div>' +
        '<div class="setting"><label for="sAuto">Tự động phát âm</label><span class="switch"><input type="checkbox" id="sAuto"' + (st.autoSpeak ? " checked" : "") + '><span></span></span></div>' +
        '<div class="setting"><label for="sAccent">Giọng đọc</label><select id="sAccent">' +
          '<option value="en-US"' + (st.accent === "en-US" ? " selected" : "") + '>Anh – Mỹ</option>' +
          '<option value="en-GB"' + (st.accent === "en-GB" ? " selected" : "") + '>Anh – Anh</option></select></div>' +
        '<div class="setting"><label for="sRate">Tốc độ đọc</label><select id="sRate">' +
          [[0.7, "Chậm"], [0.9, "Vừa"], [1, "Bình thường"]].map(function (r) { return '<option value="' + r[0] + '"' + (Number(st.rate) === r[0] ? " selected" : "") + '>' + r[1] + '</option>'; }).join("") + '</select></div>' +
        '<div class="setting"><span>Thử giọng</span><button class="icon-btn" id="sTest">🔊</button></div>' +
      '</div>' +
      '<h2>Sao lưu & chuyển máy</h2>' +
      '<div class="card-box stack">' +
        '<p class="small muted" style="margin:0">Tiến độ chỉ lưu trên trình duyệt của máy này (' + learned + ' từ đã học, ' + wrongIds().length + ' từ sai). ' +
        'Xuất file để chuyển sang iPad/iPhone khác hoặc để sao lưu.</p>' +
        '<button class="btn" id="exp">⬆️ Xuất dữ liệu (.json)</button>' +
        '<button class="btn ghost" id="imp">⬇️ Nhập dữ liệu từ file</button>' +
        '<input type="file" id="impFile" accept=".json,application/json,text/plain" hidden>' +
        '<details><summary class="small muted" style="padding:6px 0">Cách khác: sao chép / dán mã dữ liệu</summary>' +
          '<div class="stack" style="margin-top:8px"><button class="btn plain" id="copyCode">📋 Sao chép mã dữ liệu</button>' +
          '<textarea class="backup" id="pasteCode" placeholder="Dán mã dữ liệu từ máy kia vào đây…"></textarea>' +
          '<button class="btn plain" id="pasteImp">Nhập từ mã đã dán</button></div></details>' +
      '</div>' +
      (standalone ? '' :
        '<h2>Cài lên màn hình chính</h2><div class="card-box small">' +
        '<p style="margin-top:0">Trên Safari, bấm nút <b>Chia sẻ</b> <span style="font-size:18px">⎋</span> rồi chọn <b>Thêm vào MH chính</b>. Ứng dụng sẽ mở toàn màn hình và dùng được khi không có mạng.</p>' +
        '<p class="muted" style="margin-bottom:0">Lưu ý: dữ liệu trong ứng dụng ở màn hình chính tách riêng với Safari. Nếu đã học trong Safari, hãy Xuất dữ liệu rồi Nhập lại trong ứng dụng.</p></div>') +
      '<h2>Khác</h2><div class="card-box stack">' +
        '<button class="btn plain" id="resetBtn" style="color:var(--bad)">Xóa toàn bộ tiến độ</button>' +
        '<p class="small muted" style="margin:0;text-align:center">English Card ' + APP_VERSION + ' · ' + WORDS.length + ' từ · ' + TOPICS.length + ' chủ đề<br>Dữ liệu từ vựng: “Tổng hợp 1000 từ vựng tiếng Anh A1 A2”</p>' +
      '</div>';

    $("#sNew").addEventListener("change", function (e) { st.dailyNew = Number(e.target.value); save(); });
    $("#sFront").addEventListener("change", function (e) { st.front = e.target.value; save(); });
    $("#sWrite").addEventListener("change", function (e) { st.writeNew = e.target.checked; save(); });
    $("#sAuto").addEventListener("change", function (e) { st.autoSpeak = e.target.checked; save(); });
    $("#sAccent").addEventListener("change", function (e) { st.accent = e.target.value; save(); speak("Hello, how are you?"); });
    $("#sRate").addEventListener("change", function (e) { st.rate = Number(e.target.value); save(); speak("Hello, how are you?"); });
    $("#sTest").addEventListener("click", function () { speak("Hello! Let's learn English together."); });
    $("#exp").addEventListener("click", exportData);
    $("#imp").addEventListener("click", function () { $("#impFile").click(); });
    $("#impFile").addEventListener("change", function (e) {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = function () { importText(String(r.result)); e.target.value = ""; };
      r.onerror = function () { toast("Không đọc được file"); };
      r.readAsText(f);
    });
    $("#copyCode").addEventListener("click", function () {
      const text = JSON.stringify(exportPayload());
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { toast("Đã sao chép mã dữ liệu"); }, function () { showCode(text); });
      } else showCode(text);
    });
    $("#pasteImp").addEventListener("click", function () {
      const v = $("#pasteCode").value.trim();
      if (!v) { toast("Hãy dán mã dữ liệu trước"); return; }
      importText(v);
    });
    $("#resetBtn").addEventListener("click", function () {
      modal("<h3>Xóa toàn bộ tiến độ?</h3><p class='muted'>Mọi từ đã học, từ sai và thống kê sẽ bị xóa khỏi máy này. Nên xuất dữ liệu trước khi xóa.</p>", [
        { label: "Xuất dữ liệu trước", cls: "ghost", fn: exportData },
        { label: "Xóa hết", cls: "bad", fn: function () { const keep = S.settings; S = defaultState(); S.settings = keep; save(); render(); toast("Đã xóa tiến độ"); } },
        { label: "Hủy", cls: "plain" }
      ]);
    });
  }
  function showCode(text) {
    modal('<h3>Mã dữ liệu</h3><p class="small muted">Chạm giữ để chọn tất cả rồi sao chép.</p><textarea class="backup" readonly>' + esc(text) + '</textarea>', [{ label: "Đóng", cls: "plain" }]);
  }
  function exportPayload() {
    return { app: "englishcard", format: 1, exportedAt: new Date().toISOString(), data: S };
  }
  function exportData() {
    const text = JSON.stringify(exportPayload(), null, 1);
    const name = "englishcard-" + todayKey() + ".json";
    const blob = new Blob([text], { type: "application/json" });
    // iPhone/iPad: dùng bảng Chia sẻ để lưu vào Tệp, AirDrop, Zalo…
    try {
      const file = new File([blob], name, { type: "application/json" });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: "English Card – dữ liệu học" }).catch(function (e) {
          if (e && e.name !== "AbortError") download(blob, name);
        });
        return;
      }
    } catch (e) { /* trình duyệt không hỗ trợ File */ }
    download(blob, name);
  }
  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    toast("Đã tạo file " + name);
  }
  function importText(text) {
    let obj;
    try { obj = JSON.parse(text); } catch (e) { toast("File không hợp lệ (không phải JSON)"); return; }
    const data = obj && obj.app === "englishcard" ? obj.data : obj;
    if (!data || typeof data !== "object" || !data.progress) { toast("Đây không phải file dữ liệu English Card"); return; }
    const inc = normalize(data);
    const nIn = Object.keys(inc.progress).length;
    modal("<h3>Nhập dữ liệu</h3><p>File có <b>" + nIn + "</b> từ đã học và <b>" + Object.keys(inc.wrong).length + "</b> từ sai" +
      (obj.exportedAt ? " (xuất lúc " + new Date(obj.exportedAt).toLocaleString("vi-VN") + ")" : "") + ".</p>" +
      "<p class='small muted'><b>Gộp</b>: giữ bản mới hơn của từng từ ở cả hai máy.<br><b>Thay thế</b>: xóa dữ liệu hiện tại, dùng dữ liệu trong file.</p>", [
      { label: "Gộp với dữ liệu hiện tại", cls: "", fn: function () { S = merge(S, inc); save(); render(); toast("Đã gộp dữ liệu"); } },
      { label: "Thay thế toàn bộ", cls: "ghost", fn: function () { S = inc; save(); render(); toast("Đã nhập dữ liệu"); } },
      { label: "Hủy", cls: "plain" }
    ]);
  }
  function merge(a, b) {
    const out = normalize(JSON.parse(JSON.stringify(a)));
    Object.keys(b.progress).forEach(function (id) {
      const x = out.progress[id], y = b.progress[id];
      if (!x || (y.last || 0) > (x.last || 0)) out.progress[id] = y;
    });
    Object.keys(b.wrong).forEach(function (id) {
      const x = out.wrong[id], y = b.wrong[id];
      if (!x || (y.last || 0) > (x.last || 0)) out.wrong[id] = y;
    });
    Object.keys(b.days).forEach(function (k) {
      const x = out.days[k] || { learned: 0, reviewed: 0, right: 0, wrong: 0 };
      const y = b.days[k];
      out.days[k] = {
        learned: Math.max(x.learned || 0, y.learned || 0), reviewed: Math.max(x.reviewed || 0, y.reviewed || 0),
        right: Math.max(x.right || 0, y.right || 0), wrong: Math.max(x.wrong || 0, y.wrong || 0)
      };
    });
    return out;
  }

  // ---------------------------------------------------------------- Hộp thoại
  function modal(html, actions) {
    const m = $("#modal");
    $("#modalBody").innerHTML = html;
    const box = $("#modalActions");
    box.innerHTML = "";
    actions.forEach(function (a) {
      const b = document.createElement("button");
      b.className = "btn block " + (a.cls || "");
      b.textContent = a.label;
      b.addEventListener("click", function () { m.hidden = true; if (a.fn) a.fn(); });
      box.appendChild(b);
    });
    m.hidden = false;
  }
  $("#modal").addEventListener("click", function (e) { if (e.target.id === "modal") e.currentTarget.hidden = true; });

  // ---------------------------------------------------------------- Khởi động
  window.addEventListener("storage", function (e) { if (e.key === KEY) { S = load(); render(); } });
  document.addEventListener("visibilitychange", function () { if (!document.hidden && sess.hidden) render(); });
  render();

  // Tự cập nhật: kiểm tra bản mới khi mở app hoặc quay lại app, có bản mới thì tải lại trang
  let reloadPending = false;
  function reloadWhenIdle() {
    if (sess.hidden) location.reload();
    else reloadPending = true;   // đang học thì đợi đóng phiên học rồi mới tải lại
  }
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    const hadController = !!navigator.serviceWorker.controller;
    let refreshed = false;
    navigator.serviceWorker.addEventListener("controllerchange", function () {
      if (!hadController || refreshed) return;
      refreshed = true;
      toast("Đã có bản mới, đang cập nhật…");
      setTimeout(reloadWhenIdle, 600);
    });
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then(function (reg) {
        document.addEventListener("visibilitychange", function () {
          if (!document.hidden) reg.update().catch(function () {});
        });
      }).catch(function (e) { console.warn("SW", e); });
    });
  }

  // Cho phép kiểm thử
  window.EnglishCard = { state: function () { return S; }, words: WORDS, merge: merge };
})();
