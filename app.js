"use strict";
// 身内向け戦績サイト。data.enc.json をパスワードで復号し（PBKDF2-SHA256 + AES-GCM）、ハッシュルーティングで描画する。

const KEY_STORE = "lolrec.key";
const $ = (sel) => document.querySelector(sel);
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));

async function deriveKey(password, blob) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: b64(blob.salt), iterations: blob.iter, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, true, ["decrypt"]);
}

async function decryptWith(key, blob) {
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(blob.iv) }, key, b64(blob.ct));
  return JSON.parse(new TextDecoder().decode(plain));
}

// 開いたときの鍵と暗号化データの外側（salt・回数）。音声（audio-latest.enc.json）を押したときの復号に使う
let siteKey = null;
let siteBlob = null;

// 音声レポートを取りに行き、同じ鍵で復号して Blob URL にする（押されたときだけ呼ぶ）。
// 音声は data.enc.json と同じ salt・回数で暗号化してあるので、記憶した鍵でもパスワードでも同じ鍵で開ける
const audioUrls = {};
async function loadAudio(ref) {
  const cacheKey = `${ref.file}|${ref.date}`;
  if (audioUrls[cacheKey]) return audioUrls[cacheKey];
  if (!siteKey || !siteBlob) throw new Error("鍵がありません");
  const res = await fetch(ref.file, { cache: "no-cache" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.json();
  if (blob.salt !== siteBlob.salt || blob.iter !== siteBlob.iter) throw new Error("鍵が合いません");
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(blob.iv) }, siteKey, b64(blob.ct));
  audioUrls[cacheKey] = URL.createObjectURL(new Blob([plain], { type: ref.type || "audio/mpeg" }));
  return audioUrls[cacheKey];
}

function loadStoredKey() {
  try { return localStorage.getItem(KEY_STORE); } catch (e) { return null; }
}
function storeKey(value) {
  try { value === null ? localStorage.removeItem(KEY_STORE) : localStorage.setItem(KEY_STORE, value); } catch (e) { /* 保存できなくても動く */ }
}

// 読み込みに失敗したら白画面で止めず、再読み込みボタンを出す
function showLoadError() {
  $("#loading").hidden = true;
  $("#gate").hidden = true;
  $("#app").hidden = true;
  $("#load-error").hidden = false;
}

function openSafely(data) {
  try {
    open(data);
  } catch (e) {
    console.error(e);
    showLoadError();
  }
}

async function start() {
  let blob;
  try {
    const res = await fetch("data.enc.json", { cache: "no-cache" });   // 変わっていなければ 304 で済ませる
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    blob = await res.json();
  } catch (e) {
    return showLoadError();
  }
  const stored = loadStoredKey();
  if (stored) {
    let data = null;
    try {
      const key = await crypto.subtle.importKey("raw", b64(stored), "AES-GCM", true, ["decrypt"]);
      data = await decryptWith(key, blob);
      siteKey = key;
    } catch (e) {
      storeKey(null);                             // パスワードが変わった・壊れた鍵
    }
    if (data) { siteBlob = blob; return openSafely(data); }
  }
  $("#loading").hidden = true;
  $("#gate").hidden = false;
  const button = $("#unlock");
  $("#gate-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (button.disabled) return;
    $("#error").textContent = "";
    button.disabled = true;
    button.textContent = "ひらいています…";
    let data;
    try {
      const key = await deriveKey($("#password").value, blob);
      data = await decryptWith(key, blob);
      siteKey = key;
      siteBlob = blob;
      if ($("#remember").checked) storeKey(toB64(await crypto.subtle.exportKey("raw", key)));
    } catch (e) {
      $("#error").textContent = "パスワードが違います";
      button.disabled = false;
      button.textContent = "ひらく";
      return;
    }
    openSafely(data);
  });
}

function open(data) {
  window.SITE = data;
  $("#loading").hidden = true;
  $("#gate").hidden = true;
  $("#app").hidden = false;
  $("#footer").textContent = `更新: ${data.generated_at.slice(0, 16).replace("T", " ")} ／ ${data.summary.games}試合`;
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";   // 戻ったときの位置はこちらで戻す
  window.addEventListener("hashchange", route);
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", updateNav);
  $("nav").addEventListener("scroll", updateNavFade, { passive: true });
  document.addEventListener("keydown", (e) => {   // 試合ページで ←/→ = 前後の試合
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    if (/INPUT|SELECT|TEXTAREA/.test((document.activeElement || {}).tagName || "")) return;
    const mm = /^#\/matches\/(\d+)$/.exec(location.hash);
    if (!mm || typeof SITE === "undefined" || !SITE.matches) return;
    const i = SITE.matches.findIndex((x) => x.id === Number(mm[1]));
    const to = i >= 0 && SITE.matches[e.key === "ArrowLeft" ? i + 1 : i - 1];
    if (to) location.hash = link("matches", to.id);
  });
  if (!location.hash) location.hash = "#/";
  route();
  updateNav();
}

// ---- ルーティング ----
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const link = (kind, name) => `#/${kind}/${encodeURIComponent(name)}`;

// スクロール位置: ハッシュごとに sessionStorage に残し、戻る・進む（履歴をたどった遷移）のときだけ戻す。
// 履歴をたどったかは history.state で見分ける（描いたページに印を付け、新しく開いたページには印がない）。
// ハッシュのリンクでも popstate は出るため、popstate だけでは「戻る」と区別できない
const SCROLL_STORE = "lolrec.scroll:";
let lastHash = null;            // いま描いているページのハッシュ
let lastPath = null;            // その ? より前（並べ替え・絞り込みだけの違いは同じページとみなす）
let scrollQueued = false;
function saveScroll(hash) {
  if (hash === null) return;
  try { sessionStorage.setItem(SCROLL_STORE + hash, String(Math.round(window.scrollY))); } catch (e) { /* 覚えられなくても動く */ }
}
function savedScroll(hash) {
  try {
    const v = sessionStorage.getItem(SCROLL_STORE + hash);
    return v === null ? null : Number(v);
  } catch (e) { return null; }
}
function onScroll() {
  if (scrollQueued) return;
  scrollQueued = true;
  requestAnimationFrame(() => { scrollQueued = false; saveScroll(lastHash); });
}

// ナビ: 今のページに aria-current、横にはみ出しているときは右端をぼかして続きがあると示す
function updateNavFade() {
  const nav = $("nav");
  if (!nav) return;
  const more = nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 2;
  nav.classList.toggle("more-right", more);
  if (nav.parentElement) nav.parentElement.classList.toggle("more-right", more);
}
function updateNav() {
  const nav = $("nav");
  if (!nav) return;
  document.documentElement.style.setProperty("--nav-h", `${nav.offsetHeight}px`);
  updateNavFade();
}
// ハッシュを変えずにページ内の見出しへ移る（#id のリンクはルーティングとぶつかるため使わない）
function jumpTo(id) {
  const el = document.getElementById(id);
  if (!el) return;
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
}

function route() {
  saveScroll(lastHash);                           // 離れるページの位置
  const hash = location.hash;
  const [path, query] = hash.slice(2).split("?");
  const [tab, param] = path.split("/");
  const params = new URLSearchParams(query || "");
  const view = $("#view");
  const name = param !== undefined ? decodeURIComponent(param) : undefined;
  const pages = {
    players: () => (name === undefined ? renderPlayers(params.get("sort"), params.get("order")) : renderPlayer(name)),
    matches: () => (name === undefined ? renderMatches(params) : renderMatch(Number(name))),
    champions: () => (name === undefined ? renderChampions(params.get("sort") || "picks") : renderChampion(name)),
    records: () => renderRecords(),
    tier: () => renderTier(params.get("role") || "TOP"),
    months: () => renderMonths(params.get("m"), params.get("sort"), params.get("order")),
    compare: () => renderCompare(params.get("a"), params.get("b")),
  };
  const isCover = !pages[tab];                    // #/ や不明なページは表紙（cover.js）
  document.querySelectorAll("nav a").forEach((a) => {
    const on = a.dataset.tab ? a.dataset.tab === tab : isCover;
    a.classList.toggle("active", Boolean(a.dataset.tab) && on);
    if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  });
  const traversal = Boolean(history.state && history.state.lolrec);   // 戻る・進む・再読み込み
  const target = traversal ? savedScroll(hash) : null;
  document.body.classList.toggle("on-cover", isCover);
  const entered = path !== lastPath;              // 別のページを開いた（並べ替え・絞り込み・トグルの描き直しは false）
  view.innerHTML = isCover ? renderCover() : pages[tab]();
  if (isCover) startCover(view);
  else if (entered && !traversal) playEnter(view);   // 戻る・進むで位置を復元したときは入場演出をしない
  if (traversal) window.scrollTo(0, target || 0);
  else if (path !== lastPath) window.scrollTo(0, 0);   // 別のページへ進んだときは先頭から
  if (!traversal) { try { history.replaceState({ lolrec: 1 }, ""); } catch (e) { /* 印を付けられなくても動く */ } }
  lastHash = hash;
  lastPath = path;
  saveScroll(hash);
}

// ---- ページを開いたときだけの動き ----
// route() が別のページを描いたときに一度だけ呼ぶ。動きを減らす設定なら何もしない（最初から最終の表示）。
// 動かすのは opacity・transform・stroke-dashoffset と数字の文字だけで、レイアウトは変えない
const reduceMotion = () => Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
function playEnter(root) {
  if (reduceMotion()) return;
  root.querySelectorAll("path.trend-line").forEach((p) => p.classList.add("draw"));
  staggerRows([...root.querySelectorAll("table.players tbody tr, details.day[open] .match-row")]);
}

// 一覧の行を少しずつずらしてフェードイン。ずらすのは先頭の ROW_FADE_CAP 行までで、以降は同時（行が多くても長引かない）
const ROW_FADE_CAP = 14;
function staggerRows(rows) {
  rows.forEach((row, i) => {
    row.style.setProperty("--fade-i", String(Math.min(i, ROW_FADE_CAP)));
    row.classList.add("row-enter");
    const done = (ev) => {
      if (ev.target !== row) return;
      row.classList.remove("row-enter");             // 終わったら外す（たたんだ日を開き直しても再生しない）
      row.style.removeProperty("--fade-i");
      row.removeEventListener("animationend", done);
      row.removeEventListener("animationcancel", done);
    };
    row.addEventListener("animationend", done);
    row.addEventListener("animationcancel", done);
  });
}


// ---- 表示の部品 ----
const SCORE_COLORS = [[100, "#F5A623"], [75, "#F0883E"], [50, "#4CAF8C"], [25, "#E5686A"], [-Infinity, "#8A93A6"]];
// 背景色に対して読みやすい文字色（白と暗い色のうちコントラスト比が高い方。WCAG の相対輝度で比べる）
const INK_DARK = "#10151c";
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function inkOn(bg) {
  const l = luminance(bg);
  const onWhite = 1.05 / (l + 0.05), onDark = (l + 0.05) / (luminance(INK_DARK) + 0.05);
  return onDark > onWhite ? INK_DARK : "#fff";
}
function scoreBadge(score, digits = null) {   // digits: 平均は 1（59 → 59.0）、1試合のスコアは整数のまま
  if (score === null || score === undefined) return `<span class="score none">-</span>`;
  const color = SCORE_COLORS.find(([min]) => score >= min)[1];
  const text = digits !== null ? score.toFixed(digits) : Number.isInteger(score) ? score : score.toFixed(1);
  return `<span class="score" style="background:${color};color:${inkOn(color)}">${text}</span>`;
}
const avgBadge = (score) => scoreBadge(score, 1);
const pct = (r) => `${Math.round(r * 100)}%`;
// 勝率の色: 60%以上 / 50〜59% / 40〜49% / 40%未満
const wrClass = (r) => {                        // 表示している % と色がずれないよう、丸めた値で判定
  const v = Math.round(r * 100);
  return v >= 60 ? "wr-best" : v >= 50 ? "wr-good" : v >= 40 ? "wr-warn" : "wr-bad";
};
const wrText = (r) => `<span class="wr ${wrClass(r)}">${pct(r)}</span>`;
const num = (v) => (v === null || v === undefined ? "-" : Number(v).toLocaleString("ja-JP"));
const player = (name) => SITE.players.find((p) => p.name === name);
const match = (id) => SITE.matches.find((m) => m.id === id);
const champion = (name) => SITE.champions.find((c) => c.name === name);
const notFound = (what) => `<h2>${esc(what)}</h2><p class="muted">見つかりませんでした。</p>`;

// グラフの幅は描く時点の表示幅に合わせ、縦横を同じ比率で拡大縮小する（文字や点が歪まない）
function chartWidth() {
  const view = document.getElementById("view");
  const w = view && view.clientWidth ? view.clientWidth - 32 : 600;
  return Math.round(Math.min(Math.max(w, 280), 928));
}
function trendSvg(points) {
  const pts = points.filter((p) => p.avg !== null);
  if (pts.length === 0) return `<p class="muted">AIスコアのデータがありません</p>`;
  const w = chartWidth(), h = 150, left = 30, right = 44, top = 16, bottom = 26;
  const x = (i) => (pts.length === 1 ? (left + w - right) / 2 : left + (i * (w - left - right)) / (pts.length - 1));
  const y = (v) => top + (1 - (Math.min(Math.max(v, 20), 80) - 20) / 60) * (h - top - bottom);
  const path = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.avg).toFixed(1)}`).join(" ");
  const dots = pts.map((p, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(p.avg).toFixed(1)}" r="3" fill="#F0883E"><title>${esc(p.month)}: ${p.avg}（${p.games}試合）</title></circle>`).join("");
  const labels = pts.map((p, i) => (i === 0 || i === pts.length - 1 ? `<text x="${x(i).toFixed(1)}" y="${h - 6}" fill="#8a93a6" font-size="11" text-anchor="middle">${esc(p.month)}</text>` : "")).join("");
  const last = pts[pts.length - 1], lx = x(pts.length - 1), ly = y(last.avg);
  return `<svg class="trend" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="AIスコアの月ごとの推移。最新 ${esc(last.month)} は ${last.avg}">
    <line x1="${left}" x2="${w - right}" y1="${y(50)}" y2="${y(50)}" stroke="#2a3240" stroke-dasharray="4"/>
    <text class="base-label" x="${left - 6}" y="${(y(50) + 4).toFixed(1)}" fill="#8a93a6" font-size="11" text-anchor="end">50</text>
    <path class="trend-line" d="${path}" pathLength="1" fill="none" stroke="#F0883E" stroke-width="2"/>${dots}${labels}
    <text class="last-value" x="${(lx + 7).toFixed(1)}" y="${(ly + 4).toFixed(1)}" fill="#F0883E" font-size="12" font-weight="bold">${last.avg.toFixed(1)}</text></svg>`;
}

// ---- ポイント（100pt = 1ディビジョン。2800 = マスター0LP） ----
// 画面には出していない（表示は外した）。定義と export.py のデータは残してある
const RANK_TIERS_SHORT = "IBSGPED";
function pointsLabel(points) {
  const v = points / 100;
  if (v >= 27.5) {
    const lp = Math.round((v - 28) * 2) * 50;
    return lp >= 1000 ? "GM" : `マスター${Math.max(lp, 0)}LP`;
  }
  const r = Math.max(0, Math.round(v));
  return `${RANK_TIERS_SHORT[Math.floor(r / 4)]}${4 - (r % 4)}`;
}
function pointsTrendSvg(start, history) {
  if (!history || history.length === 0) return `<p class="muted">ポイントのデータがありません</p>`;
  const vals = [start, ...history.map((h) => h.points)];
  const w = chartWidth(), h = 140, pad = 24;
  const lo = Math.min(...vals), hi = Math.max(...vals), span = Math.max(hi - lo, 40);
  const x = (i) => pad + (i * (w - pad * 2)) / (vals.length - 1);
  const y = (v) => h - pad - ((v - lo) / span) * (h - pad * 2);
  const path = vals.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const label = (i, anchor) => `<text x="${x(i)}" y="${y(vals[i]) - 8}" fill="#8a93a6" font-size="11" text-anchor="${anchor}">${num(vals[i])}</text>`;
  return `<svg class="points-trend" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
    <line x1="${pad}" x2="${w - pad}" y1="${y(start)}" y2="${y(start)}" stroke="#2a3240" stroke-dasharray="4"/>
    <path class="trend-line" d="${path}" pathLength="1" fill="none" stroke="#4CAF8C" stroke-width="2"/>${label(0, "start")}${label(vals.length - 1, "end")}</svg>`;
}

// ---- 画像（チャンピオン・参加者アイコン） ----
const initial = (name) => esc(String(name || "?").slice(0, 1));
// 画像が読めないときは頭文字の四角／丸に差し替える（文字は textContent で入れる）
function imgFallback(img) {
  const span = document.createElement("span");
  span.className = img.dataset.fallback;
  span.style.width = span.style.height = `${img.width}px`;
  span.textContent = img.dataset.initial;
  img.replaceWith(span);
}
function champUrl(name) {
  const id = SITE.champion_ids && SITE.champion_ids[name];
  return id && SITE.ddragon_version ? `https://ddragon.leagueoflegends.com/cdn/${SITE.ddragon_version}/img/champion/${id}.png` : null;
}
function champImg(name, size = 28) {
  const url = champUrl(name);
  const fallback = `<span class="champ-fallback" style="width:${size}px;height:${size}px">${initial(name)}</span>`;
  if (!url) return fallback;
  return `<img class="champ" src="${url}" alt="${esc(name)}" width="${size}" height="${size}" loading="lazy" data-fallback="champ-fallback" data-initial="${initial(name)}" onerror="imgFallback(this)">`;
}
function avatar(name, size = 28) {
  const p = player(name);
  const own = SITE.icons && SITE.icons[name];
  const champ = p && p.champions.length ? champUrl(p.champions[0].champion) : null;
  const src = own || champ;
  const fallback = `<span class="avatar-fallback" style="width:${size}px;height:${size}px">${initial(name)}</span>`;
  if (!src) return fallback;
  return `<img class="avatar" src="${src}" alt="" width="${size}" height="${size}" loading="lazy" data-fallback="avatar-fallback" data-initial="${initial(name)}" onerror="imgFallback(this)">`;
}
const withAvatar = (name, size) => `<span class="who">${avatar(name, size)}<span class="nm">${esc(name)}</span></span>`;
const withChamp = (name, size) => `<span class="who">${champImg(name, size)}<span class="nm">${esc(name)}</span></span>`;

// ---- ランクのマーク（Riot 公式素材を Community Dragon から） ----
const CREST_URL = "https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/";
const RANK_TIERS = [   // 前から順に一致を見る（GM・HM を G・M より先に）
  [/^(GM|グランドマスター)/, "grandmaster"], [/^(HM|M|マスター)/, "master"], [/^C/, "challenger"],
  [/^I/, "iron"], [/^B/, "bronze"], [/^S/, "silver"], [/^G/, "gold"], [/^P/, "platinum"], [/^E/, "emerald"], [/^D/, "diamond"],
];
function rankImg(rank, size = 20) {
  const hit = rank && RANK_TIERS.find(([re]) => re.test(String(rank)));
  if (!hit) return "";
  return `<img class="rank" src="${CREST_URL}${hit[1]}.svg" alt="" width="${size}" height="${size}" loading="lazy" onerror="this.remove()">`;
}

// ---- tier ----
const TIER_ROLES = ["TOP", "JG", "MID", "BOT", "SUP"];
function renderTier(role) {
  const r = TIER_ROLES.includes(role) ? role : "TOP";
  const roles = TIER_ROLES.map((x) => `<a href="#/tier?role=${x}" class="${x === r ? "active" : ""}">${x}</a>`).join("");
  const rows = (SITE.tiers && SITE.tiers[r]) || [];
  const head = `<h2>チャンピオン tier</h2>
    <p class="muted">このカスタム内の成績から。補正勝率50%・平均AIスコア30%・人気（ピック＋Ban）20%で点数をつけ、S〜Dに分けています。アイコンを押すとチャンピオンの詳細が見られます。</p>
    <p class="sort roles">ロール：${roles}</p>`;
  if (!rows.length) return `${head}<p class="muted">このロールで3回以上ピックされたチャンピオンがまだいないため、データがありません。</p>`;
  const bands = ["S", "A", "B", "C", "D"].map((t) => {
    const tiles = rows.filter((x) => x.tier === t).map((x) =>
      `<a class="tier-tile" href="${link("champions", x.champion)}" title="${esc(x.champion)}: ${x.picks}戦 ${pct(x.win_rate)} / Ban ${x.bans} / 平均AI ${x.ai_avg == null ? "-" : x.ai_avg.toFixed(1)}">${champImg(x.champion, 44)}<span class="tt-name">${esc(x.champion)}</span><span class="tt-stats">${x.picks}戦 ${pct(x.win_rate)}</span></a>`).join("");
    return `<div class="tier-band"><span class="tier-band-label tier-${t}">${t}</span><div class="tier-band-items">${tiles || `<span class="tt-empty">—</span>`}</div></div>`;
  }).join("");
  return `${head}<div class="tier-board">${bands}</div>`;
}

// ---- プレイヤー ----
const FEW_STORE = "lolrec.showFew";
const PLAYER_COLS = [   // [キー, 見出し, 値の取り出し, 表示]
  ["rank", "ランク", null, (p) => `<span class="who">${esc(p.rank || "-")}${rankImg(p.rank)}</span>`],
  ["games", "ゲーム数", (p) => p.games, (p) => p.games],
  ["participation", "参加率", (p) => p.participation, (p) => pct(p.participation)],
  ["wins", "勝利数", (p) => p.wins, (p) => p.wins],
  ["losses", "敗北数", (p) => p.losses, (p) => p.losses],
  ["ai_avg", "AIスコア", (p) => p.ai_avg, (p) => avgBadge(p.ai_avg)],
  ["win_rate", "勝率", (p) => p.win_rate, (p) => pct(p.win_rate)],
  ["k", "キル平均", (p) => p.kda[0], (p) => p.kda[0]],
  ["d", "デス平均", (p) => p.kda[1], (p) => p.kda[1]],
  ["a", "アシスト平均", (p) => p.kda[2], (p) => p.kda[2]],
  ["kda_ratio", "KDA", (p) => p.kda_ratio, (p) => p.kda_ratio],
  ["damage_avg", "Damage平均", (p) => p.damage_avg, (p) => num(p.damage_avg)],
  ["dpm", "Damage/min", (p) => p.dpm, (p) => num(p.dpm)],
  ["kp", "KP", (p) => p.kp, (p) => pct(p.kp)],
];
let fewOn = (() => { try { return localStorage.getItem(FEW_STORE) === "1"; } catch (e) { return false; } })();
const showFew = () => fewOn;
function setShowFew(on) {
  fewOn = on;                                              // 画面の状態はこの変数が正。保存は覚えられたら
  try { on ? localStorage.setItem(FEW_STORE, "1") : localStorage.removeItem(FEW_STORE); } catch (e) { /* 覚えられなくても動く */ }
  route();
}
// スマホ幅（720px以下）で最初に見せる列。ほかの列は「詳しい列を表示」で出す
const PLAYER_CORE_COLS = ["games", "ai_avg", "win_rate"];
let allColsOn = false;
function setAllCols(on) {
  allColsOn = on;
  route();
}

// 「自分」: このブラウザだけに名前を覚え、一覧・試合・記録で自分の行を目立たせる（lolrec.showFew と同じ流儀）
const ME_STORE = "lolrec.me";
let meName = (() => { try { return localStorage.getItem(ME_STORE); } catch (e) { return null; } })();
const isMe = (name) => meName !== null && name === meName;
const meCls = (name) => (isMe(name) ? " me" : "");
function setMe(name) {
  meName = name;
  try { name === null ? localStorage.removeItem(ME_STORE) : localStorage.setItem(ME_STORE, name); } catch (e) { /* 覚えられなくても動く */ }
  route();
}
function renderPlayers(sortKey, order) {
  const col = PLAYER_COLS.find((c) => c[0] === sortKey && c[2]) || PLAYER_COLS.find((c) => c[0] === "ai_avg");
  const asc = order === "asc" && col[0] === sortKey;   // 無くなった並び替えキーの order は効かせない
  const few = showFew();
  const list = SITE.players.filter((p) => few || p.games >= 10).sort((x, y) => {
    const a = col[2](x), b = col[2](y);
    if (a === null || a === undefined) return 1;           // 値のない人はいつも最後
    if (b === null || b === undefined) return -1;
    return asc ? a - b : b - a;
  });
  const opt = (key) => (PLAYER_CORE_COLS.includes(key) ? "" : " opt");
  const head = PLAYER_COLS.map(([key, label, get]) => {
    if (!get) return `<th class="${opt(key).trim()}">${label}</th>`;
    const next = key === col[0] && !asc ? "asc" : "desc";
    return `<th class="num${key === col[0] ? " active" : ""}${opt(key)}"><a href="#/players?sort=${key}&order=${next}">${label}${key === col[0] ? (asc ? " ▲" : " ▼") : ""}</a></th>`;
  }).join("");
  const rows = list.map((p) => `<tr class="${meCls(p.name).trim()}"><td><a href="${link("players", p.name)}">${withAvatar(p.name, 24)}</a>${p.games < 10 ? ' <span class="muted">（参考）</span>' : ""}${prevDiff(p, "prev-diff", true)}</td>
    ${PLAYER_COLS.map(([key, , get, show]) => `<td class="${get ? "num" : ""}${opt(key)}">${show(p)}</td>`).join("")}</tr>`).join("");
  return `<h2>プレイヤー</h2>
    <p class="muted">見出しを押すと並べ替えます（もう一度押すと逆順）。Damage は SUP の試合を除いた値です。${SITE.previous ? `前回比は ${esc(shortDate(SITE.previous.excluded))} の開催の前と比べた、既定の並び（AIスコア順・10試合以上）での順位と AIスコアの差です。` : ""}</p>
    <label class="toggle"><input type="checkbox" id="show-few" ${few ? "checked" : ""} onchange="setShowFew(this.checked)"> 10試合未満も表示</label>
    <label class="toggle cols-toggle"><input type="checkbox" id="all-cols" ${allColsOn ? "checked" : ""} onchange="setAllCols(this.checked)"> 詳しい列を表示</label>
    <div class="table-wrap"><table class="players${allColsOn ? " all-cols" : ""}"><thead><tr><th>参加者</th>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

// ---- 前回開催比（最新の開催日を除いた集計と比べる。export.py の prev・list_rank） ----
const shortDate = (d) => String(d || "").slice(5).replace("-", "/");
// 順位の差（上がったら正）と AI の差。前回のデータが足りない項目は null
function prevChange(p) {
  const prev = p.prev;
  if (!SITE.previous || !prev || !prev.games) return null;
  const rank = prev.list_rank && p.list_rank ? prev.list_rank - p.list_rank : null;
  // 最新の開催に出ていない人の AI は変わらないので出さない
  const ai = p.games > prev.games && prev.ai_avg !== null && p.ai_avg !== null ? Math.round((p.ai_avg - prev.ai_avg) * 10) / 10 : null;
  return rank === null && ai === null ? null : { rank, ai };
}
// quiet: 一覧用。変わっていない項目（順位そのまま・AI ±0.0）は出さない
function prevDiff(p, cls = "prev-diff", quiet = false) {
  const c = prevChange(p);
  if (!c) return "";
  if (quiet) {
    if (c.rank === 0) c.rank = null;
    if (c.ai === 0) c.ai = null;
    if (c.rank === null && c.ai === null) return "";
  }
  const parts = [];
  if (c.rank !== null) {
    parts.push(c.rank > 0 ? `<span class="up">▲${c.rank}位</span>` : c.rank < 0 ? `<span class="down">▼${-c.rank}位</span>` : `<span class="same">順位そのまま</span>`);
  }
  if (c.ai !== null) parts.push(`<span class="${c.ai > 0 ? "up" : c.ai < 0 ? "down" : "same"}">AI ${c.ai > 0 ? "+" : c.ai < 0 ? "−" : "±"}${Math.abs(c.ai).toFixed(1)}</span>`);
  return `<span class="${cls}" title="${esc(shortDate(SITE.previous.excluded))} の開催の前と比べて">前回比 ${parts.join(" / ")}</span>`;
}

// Claude が書いた分析文。空行で段落を分け、文字はそのまま（HTML として解釈しない）表示する
function analysisBox(name) {
  const a = SITE.analysis && SITE.analysis.players && SITE.analysis.players[name];
  if (!a || !a.text) return "";
  const when = `${esc(String(SITE.analysis.written || "").replaceAll("-", "/"))}・${a.games}試合時点`;
  const body = a.text.split(/\n\s*\n/).map((t) => `<p class="body">${esc(t.trim())}</p>`).join("");
  // 正直評価は空白だけなら出さない。ボタンは通常の分析の直後に置き、文章は下に開く
  const honest = typeof a.honest === "string" && a.honest.trim()
    ? `<button type="button" class="more" data-label="忖度なし正直評価" onclick="toggleHonest(this)">忖度なし正直評価</button>
      <div class="honest" hidden>${a.honest.split(/\n\s*\n/).map((t) => `<p>${esc(t.trim())}</p>`).join("")}</div>`
    : "";
  return `<section class="analysis"><h3>AI分析 <span class="muted">${when}</span></h3>${body}${honest}</section>`;
}

function toggleHonest(button) {
  const box = button.nextElementSibling;
  box.hidden = !box.hidden;
  button.textContent = box.hidden ? button.dataset.label : "閉じる";
}

// 個人ページのチャンピオン欄。9体目以降はボタンで開く
function championList(list) {
  const row = (c) => `<a class="row" href="${link("champions", c.champion)}">${withChamp(c.champion, 28)}<span class="muted">${c.wins}勝${c.games - c.wins}敗</span>${avgBadge(c.ai_avg)}</a>`;
  const rest = list.slice(8);
  const more = rest.length
    ? `<div class="list champ-rest" hidden>${rest.map(row).join("")}</div>
      <button type="button" class="more" data-label="すべて見る（全${list.length}体）" onclick="toggleChampions(this)">すべて見る（全${list.length}体）</button>`
    : "";
  return `<div class="player-champs"><div class="list">${list.slice(0, 8).map(row).join("")}</div>${more}</div>`;
}

function toggleChampions(button) {
  const rest = button.previousElementSibling;
  rest.hidden = !rest.hidden;
  button.textContent = rest.hidden ? button.dataset.label : "閉じる";
}

// レーン戦（15分時点）と集団戦。順位は対象5試合以上の人の中だけで、low=true の項目は小さいほど上
const DETAIL_MIN_MATCHES = 5;
function detailRank(p, group, key, low) {
  const v = p[group] && p[group][key];
  if (!p[group] || p[group].matches < DETAIL_MIN_MATCHES || v === null || v === undefined) return null;
  const others = SITE.players.filter((q) => q[group] && q[group].matches >= DETAIL_MIN_MATCHES && q[group][key] !== null && q[group][key] !== undefined);
  return 1 + others.filter((q) => (low ? q[group][key] < v : q[group][key] > v)).length;
}
const signed = (v) => (v === null || v === undefined ? "-" : `${v > 0 ? "+" : ""}${v.toFixed(1)}`);
const fixed1 = (v) => (v === null || v === undefined ? "-" : v.toFixed(1));
const pctOrDash = (v) => (v === null || v === undefined ? "-" : pct(v));
function detailBlock(p, group, title, note, items) {
  const d = p[group];
  if (!d || !d.matches) return "";
  const few = d.matches < DETAIL_MIN_MATCHES ? '<span class="muted">（試合数が少ないため参考値）</span>' : "";
  const cells = items.map(([label, key, fmt, low]) =>
    `<div class="stat"><b>${fmt(d[key])}</b>${label}${statRankMark(detailRank(p, group, key, low))}</div>`).join("");
  return `<div class="detail-block"><h3>${title} <span class="muted">${note(d)}</span>${few}</h3><div class="dstats">${cells}</div></div>`;
}
// レーン戦はロール別。順位は同じロールで5試合以上の人の中だけ
function laneRoleRank(role, r, key, low) {
  const v = r[key];
  if (r.matches < DETAIL_MIN_MATCHES || v === null || v === undefined) return null;
  const others = SITE.players.flatMap((q) => ((q.lane && q.lane.roles) || []).filter((x) => x.role === role && x.matches >= DETAIL_MIN_MATCHES && x[key] !== null && x[key] !== undefined));
  return 1 + others.filter((x) => (low ? x[key] < v : x[key] > v)).length;
}
function laneTable(p) {
  const lane = p.lane;
  if (!lane || !lane.roles || !lane.roles.length) return "";
  const cell = (r, key, fmt, cls, low) => `<span class="${cls}">${fmt(r[key])}</span>${statRankMark(laneRoleRank(r.role, r, key, low))}`;
  const rows = lane.roles.map((r) => `<tr class="lane-role-row"><td>${esc(r.role)}</td><td class="num">${r.matches}試合</td>
      <td class="num">${cell(r, "cs_diff", signed, "cs-diff")}</td><td class="num">${cell(r, "level_diff", signed, "")}</td>
      <td class="num">${cell(r, "solo_k", fixed1, "")}</td><td class="num">${cell(r, "solo_d", fixed1, "", true)}</td>
      <td class="num">${cell(r, "ahead_rate", pctOrDash, "")}</td></tr>`).join("");
  return `<div class="detail-block"><h3>レーン戦（15分時点） <span class="muted">対象 ${lane.matches}試合・順位は同じロール${DETAIL_MIN_MATCHES}試合以上の人の中</span></h3>
    <div class="table-wrap"><table class="lane-table"><thead><tr><th>ロール</th><th class="num">試合</th><th class="num">CS差</th><th class="num">レベル差</th><th class="num">ソロキル</th><th class="num">ソロデス</th><th class="num">レーン有利</th></tr></thead>
    <tbody>${rows}</tbody></table></div></div>`;
}
function detailStats(p) {
  return laneTable(p) +
    detailBlock(p, "fights", "集団戦", (d) => `対象 ${d.matches}試合・集団戦 ${d.total}回`, [
    ["参加率", "join_rate", pctOrDash], ["勝率", "win_rate", pctOrDash], ["1回あたりキル+アシスト", "ka_per_fight", fixed1],
    ["最初に倒れた", "first_death_rate", pctOrDash, true]]);
}

// 同じロールで3回以上向かい合った相手（多い順に8人）。勝敗はその試合のチームの勝敗、AI差は自分 − 相手
function laneOpponents(list, me) {
  const rows = (list || []).filter((o) => o.games >= 3).slice(0, 8);
  const body = rows.length
    ? rows.map((o) => {
        const diff = o.ai_diff === null ? "-" : `${o.ai_diff >= 0 ? "+" : ""}${o.ai_diff.toFixed(1)}`;
        return `<details class="lane-opp"><summary class="row">${withAvatar(o.name, 24)}
          <span class="lane-rec"><span class="muted">${o.games}回 ${esc(o.roles.join("・"))}</span><span>${o.wins}勝${o.games - o.wins}敗 ${wrText(o.wins / o.games)}</span></span>
          <span class="ai-diff ${o.ai_diff === null ? "" : o.ai_diff >= 0 ? "up" : "down"}">AI差 ${diff}</span></summary>
          ${laneGames(me, o.name)}</details>`;
      }).join("")
    : '<p class="muted">3回以上向かい合った相手はまだいません</p>';
  return `<h3 id="pp-opps">よく当たる対面 <span class="muted">（押すと試合の一覧）</span></h3><div class="list lane-opponents">${body}</div>`;
}

// me と opp が同じロールで向かい合った試合（新しい順）。自分と相手のチャンピオン・K/D/A・勝敗・自分の AIスコア
function laneGames(me, opp) {
  const rows = SITE.matches.flatMap((m) => {
    const a = m.players.find((x) => x.name === me);
    const b = a && m.players.find((x) => x.name === opp && x.side !== a.side && x.role === a.role);
    if (!b) return [];
    const win = (a.side === "Blue") === m.blue_win;
    return [`<a class="row lane-game" href="${link("matches", m.id)}">
      <span class="muted">${m.date.slice(5).replace("-", "/")} 第${m.id}試合</span>
      <span class="${win ? "win" : "loss"}">${win ? "勝ち" : "負け"}</span>
      <span class="vs">${champImg(a.champion, 24)}<small>vs</small>${champImg(b.champion, 24)}<span class="kda">${a.k}/${a.d}/${a.a} <small class="muted">vs ${b.k}/${b.d}/${b.a}</small></span></span>
      ${scoreBadge(a.score)}</a>`];
  });
  return `<div class="list lane-games">${rows.join("")}</div>
    <a class="to-player" href="${link("players", opp)}">${esc(opp)} のページへ</a>`;
}

// 10試合以上の人の中での順位（同じ値は同じ順位）。10試合未満と値なしは順位なし
function statRank(p, get, people) {
  const v = get(p);
  if (p.games < 10 || v === null || v === undefined) return null;
  return 1 + people.filter((q) => q.games >= 10 && get(q) > v).length;
}

const CROWN_COLORS = { 1: "gold", 2: "silver", 3: "bronze" };
const crownSvg = (color) => `<svg class="crown ${color}" viewBox="0 0 24 18" width="14" height="11" aria-hidden="true"><path d="M2 16 0 4l6.5 4L12 0l5.5 8L24 4l-2 12z"/></svg>`;
function statRankMark(rank) {
  if (rank === null) return "";
  const color = CROWN_COLORS[rank];
  return `<small class="stat-rank">${color ? crownSvg(color) : ""}${rank}位</small>`;
}

function renderPlayer(name) {
  const p = player(name);
  if (!p) return notFound(name);
  const rankOf = (get) => statRankMark(statRank(p, get, SITE.players));
  const mates = (list) => (list.length ? list.map((m) => `<span class="chip">${avatar(m.name, 20)} ${esc(m.name)} ${pct(m.win_rate)}（${m.games}）</span>`).join("") : '<span class="muted">10試合以上一緒の人がいません</span>');
  const recent = p.recent.map((id) => {
    const m = match(id), me = m.players.find((x) => x.name === p.name);
    const win = (me.side === "Blue") === m.blue_win;
    return `<a class="row match" href="${link("matches", id)}"><span>${m.date.slice(5).replace("-", "/")} 第${id}試合</span>
      <span class="${win ? "win" : "loss"}">${win ? "勝ち" : "負け"}</span><span>${withChamp(me.champion, 24)} ${me.k}/${me.d}/${me.a}</span>${scoreBadge(me.score)}</a>`;
  }).join("");
  const total = SITE.matches.filter((m) => m.players.some((x) => x.name === p.name)).length;
  const meButton = isMe(p.name)
    ? `<button type="button" class="me-btn on" onclick="setMe(null)" aria-pressed="true">自分に設定中（解除）</button>`
    : `<button type="button" class="me-btn" data-name="${esc(p.name)}" onclick="setMe(this.dataset.name)" aria-pressed="false">これは自分</button>`;
  const jumps = [["pp-top", "概要"], ["pp-champs", "チャンピオン"], ["pp-opps", "対面"], ["pp-games", "試合"]]
    .map(([id, label]) => `<button type="button" onclick="jumpTo('${id}')">${label}</button>`).join("");
  return `<div class="head" id="pp-top">${avatar(p.name, 56)}<h2>${esc(p.name)}</h2>${meButton}</div>
    <p class="muted rank-line">登録ランク ${esc(p.rank || "-")}${rankImg(p.rank)} ／ 推定（平均を D3 と置いた値） ${esc(p.est_rank || "-（10試合以上で表示）")}${rankImg(p.est_rank)}</p>
    ${prevDiff(p, "prev-diff prev-line")}
    ${comparePicker(p.name)}
    <div class="page-chips" role="navigation" aria-label="このページの中">${jumps}</div>
    <div class="stats count-up">
      <div class="stat"><b>${avgBadge(p.ai_avg)}</b>AIスコア${rankOf((x) => x.ai_avg)}</div>
      <div class="stat"><b>${p.games}</b>試合${rankOf((x) => x.games)}</div>
      <div class="stat"><b>${pct(p.win_rate)}</b>勝率${rankOf((x) => x.win_rate)}</div>
      <div class="stat"><b>${p.mvp}</b>MVP${rankOf((x) => x.mvp)}</div>
      <div class="stat"><b>${p.kda.join("/")}</b>平均K/D/A</div>
      <div class="stat"><b>${p.kda_ratio}</b>KDA${rankOf((x) => x.kda_ratio)}</div>
      <div class="stat"><b>${pct(p.kp)}</b>KP${rankOf((x) => x.kp)}</div>
      <div class="stat"><b>${num(p.dpm)}</b>Damage/min${rankOf((x) => x.dpm)}</div>
      <div class="stat"><b>${pct(p.participation)}</b>参加率${rankOf((x) => x.participation)}</div>
    </div>
    ${analysisBox(p.name)}
    <h3>AIスコアの推移（月ごと）</h3>${trendSvg(p.monthly_ai)}
    <h3>ロール別</h3><div class="list">${p.roles.map((r) => `<div class="row"><span>${r.role}</span><span><span class="muted">${r.games}試合</span> ${wrText(r.win_rate)}</span>${avgBadge(r.ai_avg)}</div>`).join("")}</div>
    <h3 id="pp-champs">チャンピオン</h3>${championList(p.champions)}
    <h3>相性の良い味方</h3><div class="chips">${mates(p.best_mates)}</div>
    <h3>相性の悪い味方</h3><div class="chips">${mates(p.worst_mates)}</div>
    ${detailStats(p)}
    ${laneOpponents(p.lane_opponents, p.name)}
    <h3 id="pp-games">最近の試合</h3><div class="list">${recent}</div>
    <a class="all-games" href="${matchesHash({ p: p.name })}">全試合を見る（${total}試合）</a>`;
}

// ---- 2人比較（#/compare?a=名前&b=名前）。個人ページの「比べる」から来る ----
const compareHash = (a, b) => `#/compare?${new URLSearchParams({ a, b }).toString()}`;
function goCompare(a, b) {
  if (a && b) location.hash = compareHash(a, b);
}
// 比べる相手の選択（よく一緒に出ている人から）
function comparePicker(name, label = "この人と比べる") {
  const together = new Map();
  SITE.matches.forEach((m) => {
    if (!m.players.some((x) => x.name === name)) return;
    m.players.forEach((x) => { if (x.name !== name) together.set(x.name, (together.get(x.name) || 0) + 1); });
  });
  const names = [...together].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0], "ja"));
  if (!names.length) return "";
  const opts = names.map(([n, c]) => `<option value="${esc(n)}">${esc(n)}（同じ試合 ${c}）</option>`).join("");
  return `<form class="compare-pick" onsubmit="return false"><label><span>${esc(label)}</span>
    <select id="compare-with" data-name="${esc(name)}" onchange="goCompare(this.dataset.name, this.value)"><option value="">相手を選ぶ</option>${opts}</select></label></form>`;
}
// 2人が出た試合から: 味方のとき・敵のとき・同じロールで向かい合ったとき（a から見た勝ち数）
function pairStats(a, b) {
  const out = { ally: { games: 0, wins: 0 }, enemy: { games: 0, wins: 0 }, lane: { games: 0, wins: 0, diffs: [] } };
  SITE.matches.forEach((m) => {
    const x = m.players.find((p) => p.name === a), y = m.players.find((p) => p.name === b);
    if (!x || !y) return;
    const win = lineWin(m, x);
    const kind = x.side === y.side ? out.ally : out.enemy;
    kind.games += 1;
    kind.wins += win;
    if (x.side !== y.side && x.role === y.role) {
      out.lane.games += 1;
      out.lane.wins += win;
      if (x.score !== null && x.score !== undefined && y.score !== null && y.score !== undefined) out.lane.diffs.push(x.score - y.score);
    }
  });
  return out;
}
const COMPARE_ROWS = [   // [見出し, 表示, 比べる値, 良い向き]。試合数・参加率・MVP回数は多い少ないの良し悪しではないので強調しない
  ["試合", (p) => p.games],
  ["参加率", (p) => pct(p.participation)],
  ["勝率", (p) => pct(p.win_rate), (p) => p.win_rate, "high"],
  ["AIスコア", (p) => avgBadge(p.ai_avg), (p) => p.ai_avg, "high"],
  ["MVP", (p) => p.mvp],
  ["平均K/D/A", (p) => p.kda.join("/")],
  ["KDA", (p) => p.kda_ratio, (p) => p.kda_ratio, "high"],
  ["KP", (p) => pct(p.kp), (p) => p.kp, "high"],
  ["Damage/min", (p) => num(p.dpm), (p) => p.dpm, "high"],
];
function renderCompare(a, b) {
  const pa = a && player(a), pb = b && player(b);
  if (!pa) return `<h2>2人を比べる</h2><p class="muted">比べる人が見つかりませんでした。プレイヤーの個人ページから相手を選んでください。</p><p><a href="#/players">プレイヤー一覧へ</a></p>`;
  if (!pb || pa.name === pb.name) {
    return `<h2>2人を比べる</h2><p class="muted">${esc(pa.name)} と比べる相手を選んでください。</p>${comparePicker(pa.name, "比べる相手")}`;
  }
  const better = (get, side) => {
    if (!get) return "";
    const x = get(pa), y = get(pb);
    if (x === null || x === undefined || y === null || y === undefined || x === y) return "";
    return (side === "a") === (x > y) ? " better" : "";
  };
  const rows = COMPARE_ROWS.map(([label, show, get]) => `<tr><td class="num cmp-a${better(get, "a")}">${show(pa)}</td>
      <th scope="row">${label}</th><td class="num cmp-b${better(get, "b")}">${show(pb)}</td></tr>`).join("");
  const s = pairStats(pa.name, pb.name);
  const rec = (x) => (x.games ? `${x.wins}勝${x.games - x.wins}敗 ${wrText(x.wins / x.games)}` : '<span class="muted">なし</span>');
  const diffs = s.lane.diffs;
  const laneDiff = diffs.length ? diffs.reduce((t, v) => t + v, 0) / diffs.length : null;
  const nameA = esc(pa.name), nameB = esc(pb.name);
  const lane = s.lane.games
    ? `<p class="cmp-lane-sum">${s.lane.games}回 ／ ${nameA} から見て ${rec(s.lane)}${laneDiff === null ? "" : ` ／ AI差 ${signed(laneDiff)}`}</p>${laneGames(pa.name, pb.name)}`
    : '<p class="muted">同じロールで向かい合った試合はまだありません</p>';
  const head = (p) => `<a class="cmp-who" href="${link("players", p.name)}">${avatar(p.name, 48)}<span class="nm">${esc(p.name)}</span></a>`;
  return `<h2>2人を比べる</h2>
    <div class="cmp-head">${head(pa)}<a class="cmp-swap" href="${compareHash(pb.name, pa.name)}" title="左右を入れ替える">⇄</a>${head(pb)}</div>
    <div class="table-wrap"><table class="compare"><thead><tr><th class="num">${nameA}</th><th></th><th class="num">${nameB}</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="muted">太字は勝率・AIスコア・KDA・KP・Damage/min で値が大きい方。</p>
    <h3>一緒の試合</h3>
    <div class="list cmp-pair">
      <div class="row"><span>味方のとき</span><span class="muted">${s.ally.games}試合</span><span>${rec(s.ally)}</span></div>
      <div class="row"><span>敵のとき <small class="muted">${nameA} から見て</small></span><span class="muted">${s.enemy.games}試合</span><span>${rec(s.enemy)}</span></div>
    </div>
    <h3>同じロールでの対面 <small class="muted">${nameA} から見て</small></h3>${lane}
    ${comparePicker(pa.name, `${pa.name} と比べる相手を変える`)}`;
}

// ---- 試合 ----
// 勝ったサイド。サイドの色（青・赤）と勝敗の色は分けて、「Red勝ち」が負けの色に見えないようにする
const sideTag = (side) => `<span class="side side-${side.toLowerCase()}">${side}</span>`;
const sideWin = (m) => `<span class="side-win">${sideTag(m.blue_win ? "Blue" : "Red")}勝ち</span>`;
const lineWin = (m, x) => (x.side === "Blue") === m.blue_win;

// 試合一覧の絞り込み（#/matches?p=名前&c=チャンピオン&role=MID&res=win）。URL に入れるので共有できる。
// ロールと勝敗は、プレイヤーかチャンピオンを選んだとき、その人（そのチャンピオン）から見た条件
const MATCH_ROLES = ["TOP", "JG", "MID", "BOT", "SUP"];
const MATCH_FILTER_KEYS = ["p", "c", "role", "res"];
let matchFilterNow = {};
function readMatchFilter(params) {
  const f = {};
  MATCH_FILTER_KEYS.forEach((k) => { const v = params.get(k); if (v) f[k] = v; });
  if (!MATCH_ROLES.includes(f.role)) delete f.role;
  if (f.res !== "win" && f.res !== "loss") delete f.res;
  if (!f.p && !f.c) { delete f.role; delete f.res; }
  return f;
}
function matchesHash(f) {
  const q = new URLSearchParams();
  MATCH_FILTER_KEYS.forEach((k) => { if (f[k]) q.set(k, f[k]); });
  const s = q.toString();
  return `#/matches${s ? `?${s}` : ""}`;
}
function setMatchFilter(key, value) {
  const f = { ...matchFilterNow, [key]: value || null };
  if (!f.p && !f.c) { f.role = null; f.res = null; }
  location.hash = matchesHash(f);
}
// 条件に合う選手の行（p・c・role・res をすべて満たす）があるか
function matchLine(m, f) {
  if (!f.p && !f.c) return null;
  return m.players.find((x) => (!f.p || x.name === f.p) && (!f.c || x.champion === f.c)
    && (!f.role || x.role === f.role) && (!f.res || (f.res === "win") === lineWin(m, x))) || null;
}

function matchRow(m, f) {
  const mvp = m.players.find((x) => x.name === m.mvp);
  const focus = matchLine(m, f);
  const icons = (side) => m.players.filter((x) => x.side === side)
    .map((x) => `<span class="ti${meCls(x.name)}${focus === x ? " focus" : ""}" title="${esc(x.role)} ${esc(x.name)}（${esc(x.champion)}）">${champImg(x.champion, 20)}</span>`).join("");
  const mine = meName !== null && m.players.some((x) => x.name === meName);
  const result = focus
    ? `<span class="${lineWin(m, focus) ? "win" : "loss"}">${esc(focus.name)} ${lineWin(m, focus) ? "勝ち" : "負け"}</span>`
    : "";
  return `<a class="row match match-row${mine ? " me" : ""}" href="${link("matches", m.id)}">
      <span class="m-id">第${m.id}試合</span>${sideWin(m)}
      <span class="m-dur"><span class="muted">${esc(m.duration)}</span>${result}</span>
      <span class="m-mvp">MVP ${mvp ? champImg(mvp.champion, 20) : ""}<span class="nm">${esc(m.mvp || "-")}</span>${mvp ? scoreBadge(mvp.score) : ""}</span>
      <span class="m-teams"><span class="tside blue">${icons("Blue")}</span><small>vs</small><span class="tside red">${icons("Red")}</span></span></a>`;
}

function matchFilterForm(f) {
  const opt = (v, label, cur) => `<option value="${esc(v)}"${v === (cur || "") ? " selected" : ""}>${esc(label)}</option>`;
  const byName = (a, b) => a.localeCompare(b, "ja");
  const names = SITE.players.map((p) => p.name).sort(byName);
  if (f.p && !names.includes(f.p)) names.unshift(f.p);
  const champs = SITE.champions.filter((c) => c.picks > 0).map((c) => c.name).sort(byName);
  if (f.c && !champs.includes(f.c)) champs.unshift(f.c);
  const focused = Boolean(f.p || f.c);
  const dis = focused ? "" : " disabled";
  const select = (key, label, options) => `<label><span>${label}</span><select id="mf-${key}" onchange="setMatchFilter('${key}', this.value)"${key === "role" || key === "res" ? dis : ""}>${options}</select></label>`;
  const links = [
    focused || f.role || f.res ? `<a href="#/matches">条件をクリア</a>` : "",
    meName !== null && f.p !== meName ? `<a href="${matchesHash({ p: meName })}">自分の試合</a>` : "",
  ].filter(Boolean).join("");
  return `<form class="match-filter" onsubmit="return false">
      ${select("p", "プレイヤー", opt("", "全員", f.p) + names.map((n) => opt(n, n, f.p)).join(""))}
      ${select("c", "チャンピオン", opt("", "すべて", f.c) + champs.map((n) => opt(n, n, f.c)).join(""))}
      ${select("role", "ロール", opt("", "すべて", f.role) + MATCH_ROLES.map((r) => opt(r, r, f.role)).join(""))}
      ${select("res", "勝敗", opt("", "すべて", f.res) + opt("win", "勝ち", f.res) + opt("loss", "負け", f.res))}
      ${links ? `<span class="mf-links">${links}</span>` : ""}
    </form>${focused ? "" : '<p class="muted mf-note">ロールと勝敗は、プレイヤーかチャンピオンを選ぶと絞り込めます。</p>'}`;
}

function renderMatches(params = new URLSearchParams()) {
  const f = readMatchFilter(params);
  matchFilterNow = f;
  const filtering = Boolean(f.p || f.c);
  const list = filtering ? SITE.matches.filter((m) => matchLine(m, f)) : SITE.matches;
  const byDate = new Map();
  list.forEach((m) => byDate.set(m.date, [...(byDate.get(m.date) || []), m]));
  // 開催日ごとにたたむ。開くのは最新の開催だけ（絞り込み中は該当する日をすべて開く）
  const days = [...byDate].map(([day, ms], i) => `<details class="day"${filtering || i === 0 ? " open" : ""}>
      <summary><span class="day-date">${day.replaceAll("-", "/")}</span><span class="muted">${ms.length}試合</span></summary>
      <div class="list">${ms.map((m) => matchRow(m, f)).join("")}</div></details>`).join("");
  const count = filtering ? `<p class="muted mf-count">${list.length}試合</p>` : "";
  return `<h2>試合</h2>${matchFilterForm(f)}${count}${days || '<p class="muted">条件に合う試合はありません</p>'}`;
}

function matchNav(m) {
  const i = SITE.matches.findIndex((x) => x.id === m.id);
  const btn = (mm, dir) => mm
    ? `<a class="match-nav-btn ${dir}" href="${link("matches", mm.id)}"><span class="mn-main">${dir === "prev" ? "← " : ""}第${mm.id}試合${dir === "next" ? " →" : ""}</span><span class="mn-sub">${mm.date.replaceAll("-", "/")} ・ ${mm.blue_win ? "Blue" : "Red"}の勝ち</span></a>`
    : "<span></span>";
  return `<div class="match-nav">${btn(SITE.matches[i + 1], "prev")}${btn(SITE.matches[i - 1], "next")}</div>`;
}

function renderMatch(id) {
  const m = match(id);
  if (!m) return notFound(`第${id}試合`);
  const tags = (name) => (name === m.mvp ? '<span class="tag tag-mvp">MVP</span>' : "")
    + (name === m.ace ? '<span class="tag tag-ace">ACE</span>' : "");
  const rows = m.players.map((x) => `<tr class="${x.side.toLowerCase()}${meCls(x.name)}">
      <td>${x.role}</td><td><span class="p-cell"><a href="${link("players", x.name)}">${withAvatar(x.name, 24)}</a>${tags(x.name)}</span></td>
      <td><a href="${link("champions", x.champion)}">${withChamp(x.champion, 24)}</a></td>
      <td class="mid">${scoreBadge(x.score)}</td><td class="num">${x.k}/${x.d}/${x.a}</td><td class="num">${num(x.cs)}</td>
      <td class="num">${num(x.damage)}</td><td class="num taken">${num(x.taken)}</td><td class="num vision">${num(x.vision)}</td>
      <td class="mid">${x.ban ? champImg(x.ban, 24) : "-"}</td></tr>`).join("");
  return `<h2>第${m.id}試合</h2>
    <p class="muted">${m.date.replaceAll("-", "/")} ／ ${esc(m.duration)} ／ <span class="side-win">${sideTag(m.blue_win ? "Blue" : "Red")}の勝ち</span> ／ MVP ${esc(m.mvp || "-")} ／ ACE ${esc(m.ace || "-")}</p>
    <div class="table-wrap"><table class="scoreboard">
      <tr><th>ロール</th><th>参加者</th><th>チャンピオン</th><th class="mid">AI</th><th class="num">K/D/A</th><th class="num">CS</th><th class="num">ダメージ</th><th class="num">被ダメ</th><th class="num">視界</th><th class="mid">Ban</th></tr>
      ${rows}</table></div>
    ${matchNav(m)}`;
}

// ---- チャンピオン ----
const CHAMP_SORTS = [["picks", "ピック"], ["bans", "Ban"], ["win_rate", "勝率"], ["presence", "登場率"]];
function renderChampions(sortKey) {
  const key = CHAMP_SORTS.some(([k]) => k === sortKey) ? sortKey : "picks";
  const list = [...SITE.champions].sort((a, b) => b[key] - a[key] || b.picks - a.picks);
  const sorts = CHAMP_SORTS.map(([k, label]) => `<a href="#/champions?sort=${k}" class="${k === key ? "active" : ""}">${label}</a>`).join("");
  const rows = list.map((c) => `<a class="row" href="${link("champions", c.name)}">${withChamp(c.name, 32)}
      <span class="muted">${c.picks}ピック ／ Ban ${c.bans}</span><span>${c.picks ? pct(c.win_rate) : "-"}</span></a>`).join("");
  return `<h2>チャンピオン</h2><p class="sort">並べ替え：${sorts}</p><div class="list">${rows}</div>`;
}

function renderChampion(name) {
  const c = champion(name);
  if (!c) return notFound(name);
  return `<div class="head">${champImg(c.name, 56)}<h2>${esc(c.name)}</h2></div>
    <div class="stats">
      <div class="stat"><b>${c.picks}</b>ピック</div><div class="stat"><b>${c.picks ? pct(c.win_rate) : "-"}</b>勝率</div>
      <div class="stat"><b>${c.bans}</b>Ban</div><div class="stat"><b>${pct(c.presence)}</b>登場率</div>
      <div class="stat"><b>${avgBadge(c.ai_avg)}</b>平均AI</div>
    </div>
    <p class="muted">ロール：${esc(c.roles.join(" ／ ") || "-")}</p>
    <h3>使い手</h3><div class="list">${c.users.map((u) => `<a class="row" href="${link("players", u.name)}">${withAvatar(u.name, 28)}<span class="muted">${u.games}試合</span><span>${u.wins}勝${u.games - u.wins}敗</span></a>`).join("") || '<p class="muted">ピックなし</p>'}</div>
    <h3>対面</h3><div class="list">${c.matchups.slice(0, 10).map((m) => `<a class="row" href="${link("champions", m.opponent)}"><span>vs ${withChamp(m.opponent, 24)}</span><span class="muted">${m.role}</span><span>${m.wins}勝${m.games - m.wins}敗</span></a>`).join("") || '<p class="muted">対面のデータなし</p>'}</div>`;
}

// ---- 記録 ----
function renderRecords() {
  const r = SITE.records;
  const who = (name) => `<a class="rec-name" href="${link("players", name)}">${esc(name)}</a>`;
  const anyMe = (names) => (names.some(isMe) ? " me" : "");
  const single = [["kills", "最多キル"], ["deaths", "最多デス"], ["assists", "最多アシスト"], ["damage", "最多ダメージ"], ["cs", "最多CS"]]
    .filter(([k]) => r.single_game[k])
    .map(([k, label]) => {
      const x = r.single_game[k];
      return `<div class="row single-row${meCls(x.name)}"><a href="${link("matches", x.match_id)}">${label} <small class="muted">第${x.match_id}試合</small></a><span>${num(x.value)}</span><span class="muted">${who(x.name)}（${esc(x.champion)}）</span></div>`;
    }).join("");
  const duo = (list) => list.map((d) => `<div class="row${anyMe(d.names)}"><span>${d.names.map(who).join(" × ")}</span><span class="muted">${d.games}試合</span><span>${pct(d.win_rate)}</span></div>`).join("") || '<p class="muted">該当なし</p>';
  const rival = r.rivals.map((x) => `<div class="row${anyMe(x.names)}"><span>${who(x.names[0])} vs ${who(x.names[1])}</span><span>${x.wins[0]}-${x.wins[1]}</span></div>`).join("") || '<p class="muted">該当なし</p>';
  const streak = (list) => list.map((x) => `<a class="chip${meCls(x.name)}" href="${link("players", x.name)}">${esc(x.name)} ${x.length}</a>`).join("");
  const rank = (list, fmt) => list.map((x, i) => `<a class="row${meCls(x.name)}" href="${link("players", x.name)}"><span>${i + 1}. ${withAvatar(x.name, 24)}</span><span class="muted">${x.games}試合</span><span>${fmt(x.value)}</span></a>`).join("");
  const monthKey = (m) => { const [y, mo] = String(m).split("/"); return `${y}-${String(mo).padStart(2, "0")}`; };   // "2026/9" → "2026-09"
  const monthly = r.monthly.slice().reverse().map((m) => `<a class="row month-row" href="#/months?m=${encodeURIComponent(monthKey(m.month))}"><span>${esc(m.month)}</span><span class="muted">${m.games}試合 Blue${pct(m.blue_win_rate)}</span><span>${m.top.map((t) => esc(t.name)).join("・") || "-"}</span></a>`).join("");
  return `<section class="records"><h2>記録</h2>
    <h3>1試合の記録</h3><div class="list">${single}</div>
    <h3>最強コンビ（同じチームで10試合以上）</h3><div class="list">${duo(r.duos.best)}</div>
    <h3>最凶コンビ</h3><div class="list">${duo(r.duos.worst)}</div>
    <h3>因縁の対決（敵同士で15試合以上）</h3><div class="list">${rival}</div>
    <h3>最長連勝</h3><div class="chips">${streak(r.streaks.win)}</div>
    <h3>最長連敗</h3><div class="chips">${streak(r.streaks.loss)}</div>
    <h3>AIスコア ランキング（10試合以上）</h3><div class="list">${rank(r.rankings.ai, (v) => avgBadge(v))}</div>
    <h3>勝率 ランキング</h3><div class="list">${rank(r.rankings.win_rate, pct)}</div>
    <h3>MVP回数 ランキング</h3><div class="list">${rank(r.rankings.mvp, (v) => `${v}回`)}</div>
    <h3>月ごとの推移</h3><div class="list">${monthly}</div></section>`;
}

start();
