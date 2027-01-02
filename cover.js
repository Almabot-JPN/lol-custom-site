// 表紙（#/）。app.js の SITE・esc・pct・link・champImg・avatar・champion・meName・lineWin・jumpTo・loadAudio を使う
// 座り込んだちびパンダ（お団子つき）
const PANDA_SVG = `<svg class="panda" viewBox="0 0 600 600" aria-hidden="true">
  <ellipse cx="320" cy="578" rx="230" ry="18" fill="#000" opacity=".22"/>
  <g stroke="#6b5a3e" stroke-width="7" stroke-linecap="round"><line x1="428" y1="586" x2="596" y2="530"/></g>
  <g stroke="#3b8f5a" stroke-width="4">
    <circle cx="474" cy="570" r="25" fill="#b8efc4"/><circle cx="518" cy="556" r="25" fill="#d6f7dc"/>
    <circle cx="562" cy="541" r="25" fill="#b8efc4"/>
  </g>
  <circle cx="140" cy="520" r="30" fill="#fbfaf7"/>
  <ellipse cx="310" cy="440" rx="176" ry="142" fill="#fbfaf7"/>
  <g fill="#343a66">
    <circle cx="146" cy="104" r="58"/><circle cx="454" cy="104" r="58"/>
  </g>
  <g fill="#5d5f8c"><circle cx="146" cy="106" r="28"/><circle cx="454" cy="106" r="28"/></g>
  <ellipse cx="300" cy="238" rx="200" ry="168" fill="#fbfaf7"/>
  <g fill="#9a97b8" opacity=".75">
    <ellipse cx="208" cy="262" rx="60" ry="36" transform="rotate(-6 208 262)"/>
    <ellipse cx="392" cy="262" rx="60" ry="36" transform="rotate(6 392 262)"/>
  </g>
  <g fill="none" stroke="#343a66" stroke-width="8" stroke-linecap="round">
    <path d="M178 266 Q206 284 236 264"/><path d="M364 264 Q394 284 422 266"/>
  </g>
  <g fill="#ffb1c3" opacity=".8"><ellipse cx="176" cy="318" rx="38" ry="22"/><ellipse cx="424" cy="318" rx="38" ry="22"/></g>
  <path d="M286 296 Q300 288 314 296 Q310 310 300 312 Q290 310 286 296 Z" fill="#343a66"/>
  <path d="M300 312 Q292 326 280 320 M300 312 Q308 326 320 320" fill="none" stroke="#343a66" stroke-width="5" stroke-linecap="round"/>
  <g fill="#343a66">
    <ellipse cx="236" cy="420" rx="64" ry="50" transform="rotate(24 236 420)"/>
    <ellipse cx="370" cy="420" rx="64" ry="50" transform="rotate(-24 370 420)"/>
    <ellipse cx="226" cy="534" rx="56" ry="44"/><ellipse cx="378" cy="534" rx="56" ry="44"/>
  </g>
  <g fill="#9a97b8">
    <ellipse cx="226" cy="544" rx="22" ry="16"/><circle cx="200" cy="514" r="8"/><circle cx="226" cy="506" r="8"/><circle cx="252" cy="514" r="8"/>
    <ellipse cx="378" cy="544" rx="22" ry="16"/><circle cx="352" cy="514" r="8"/><circle cx="378" cy="506" r="8"/><circle cx="404" cy="514" r="8"/>
  </g>
</svg>`;

function coverFacts() {
  const ms = SITE.matches;                                     // 新しい順
  const kills = ms.reduce((s, m) => s + m.players.reduce((t, x) => t + x.k, 0), 0);
  const dates = ms.map((m) => m.date).sort();
  const fmt = (d) => (d ? d.replaceAll("-", "/") : "-");
  return { games: SITE.summary.games, players: SITE.summary.players, kills,
           from: fmt(dates[0]), to: fmt(dates[dates.length - 1]) };
}

function splashUrl(name) {
  const id = SITE.champion_ids && SITE.champion_ids[name];
  return id ? `https://ddragon.leagueoflegends.com/cdn/img/champion/splash/${id}_0.jpg` : null;
}

function coverCard(kind, title, body, href, splash) {
  const bg = splash ? ` style="background-image:linear-gradient(180deg,rgba(20,14,48,.15),rgba(20,14,48,.92) 70%),url('${splash}')"` : "";
  return `<a class="cover-card ${kind}" href="${href}"${bg}><span class="kind">${title}</span>${body}</a>`;
}

// 一番新しい開催日のまとめ（自動の数字と、あれば Claude が書いた振り返り）
function renderSession(s) {
  if (!s) return "";
  const who = (name) => `<a href="${link("players", name)}">${esc(name)}</a>`;
  const items = [
    s.mvp.length ? ["MVP", s.mvp.map((m) => `${who(m.name)}${m.count > 1 ? ` ×${m.count}` : ""}`).join("・")] : null,
    s.top_ai ? ["平均AI 1位", `${who(s.top_ai.name)} ${s.top_ai.avg.toFixed(1)}（${s.top_ai.games}試合）`] : null,
    ["最多キル", `${who(s.top_kills.name)} ${s.top_kills.k}キル（${esc(s.top_kills.champion)}）`],
    s.newcomers.length ? ["初参加", s.newcomers.map(who).join("・")] : null,
  ].filter(Boolean);
  const note = s.note ? s.note.split(/\n\s*\n/).map((t) => `<p class="session-note">${esc(t.trim())}</p>`).join("") : "";
  const audio = sessionAudio(s.audio);
  return `<section class="cover-session" id="cover-session">
    <div class="session-head"><span class="label">最新の開催</span>
      <strong>${esc(s.date.replaceAll("-", "/"))}</strong>
      <span class="games">${s.games}試合（Blue ${s.blue_wins}勝・Red ${s.red_wins}勝）</span></div>
    ${note}
    ${audio}
    <dl class="session-items">${items.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
    ${sessionChamps(s)}
    ${sessionMine(s)}
    <div class="session-copy"><button type="button" id="session-copy" onclick="copySession()">まとめをコピー</button>
      <span class="muted">Discord などに貼れる文章です</span></div>
    <textarea id="session-copy-text" hidden readonly rows="12"></textarea>
  </section>`;
}

// 音声レポート。新しい形式は参照（{file, date, type}）だけが入っていて、再生ボタンを押したときに
// 別ファイル（audio-latest.enc.json）を取りに行って復号する。古い形式（data URI の文字列）はそのまま再生する
function sessionChamps(s) {   // その日に使われたチャンピオンを静かに並べる（動きは足さない）
  const used = new Map();
  SITE.matches.filter((x) => x.date === s.date).forEach((x) => x.players.forEach((p) => used.set(p.champion, (used.get(p.champion) || 0) + 1)));
  const champs = [...used.entries()].sort((a, b) => b[1] - a[1]);
  if (!champs.length) return "";
  const MAXC = 14;
  return `<div class="session-champs"><span class="sc-label">使用チャンピオン</span>${champs.slice(0, MAXC).map(([c, n]) => `<span class="sc-item" title="${esc(c)}">${champImg(c, 28)}${n > 1 ? `<small>×${n}</small>` : ""}</span>`).join("")}${champs.length > MAXC ? `<span class="sc-more">+${champs.length - MAXC}</span>` : ""}</div>`;
}

function sessionAudio(ref) {
  if (!ref) return "";
  const label = `<span class="audio-label">MuseのAI音声レポート</span>`;
  if (typeof ref === "string") {
    return `<div class="session-audio">${label}<audio controls preload="none" src="${esc(ref)}"></audio></div>`;
  }
  return `<div class="session-audio">${label}<button type="button" class="audio-play" onclick="playSessionAudio(this)">▶ 再生する</button>
    <span class="audio-status muted" role="status"></span></div>`;
}

async function playSessionAudio(button) {
  const ref = SITE.latest_session && SITE.latest_session.audio;
  if (!ref || typeof ref === "string" || button.disabled) return;
  const box = button.parentElement, status = box.querySelector(".audio-status");
  button.disabled = true;
  button.textContent = "読み込み中…";
  status.textContent = "";
  let url;
  try {
    url = await loadAudio(ref);
  } catch (e) {
    console.error(e);
    button.disabled = false;
    button.textContent = "▶ 再生する";
    status.textContent = "音声を読み込めませんでした";
    return;
  }
  const audio = document.createElement("audio");
  audio.controls = true;
  audio.src = url;
  button.replaceWith(audio);
  audio.play().catch(() => { /* 自動再生できなくても、コントロールから再生できる */ });
}

// その日のまとめをプレーンテキストに（Discord などに貼る用。事実だけを並べる）
function sessionText(s) {
  const day = s.date.replaceAll("-", "/");
  const ms = SITE.matches.filter((m) => m.date === s.date).slice().sort((a, b) => a.id - b.id);
  const lines = [`【${day} のカスタム まとめ】`, `${s.games}試合（Blue ${s.blue_wins}勝・Red ${s.red_wins}勝）`];
  if (s.mvp.length) lines.push(`MVP: ${s.mvp.map((m) => `${m.name}${m.count > 1 ? ` ×${m.count}` : ""}`).join("・")}`);
  if (s.top_ai) lines.push(`平均AI 1位: ${s.top_ai.name} ${s.top_ai.avg.toFixed(1)}（${s.top_ai.games}試合）`);
  lines.push(`最多キル: ${s.top_kills.name} ${s.top_kills.k}キル（${s.top_kills.champion}・第${s.top_kills.match_id}試合）`);
  if (s.newcomers.length) lines.push(`初参加: ${s.newcomers.join("・")}`);
  if (ms.length) {
    lines.push("", "■ 試合結果");
    ms.forEach((m) => {
      const mvp = m.players.find((x) => x.name === m.mvp);
      lines.push(`第${m.id}試合 ${m.blue_win ? "Blue" : "Red"}の勝ち（${m.duration}）${m.mvp ? ` MVP ${m.mvp}${mvp ? `（${mvp.champion}）` : ""}` : ""}`);
    });
  }
  return lines.join("\n");
}

// teams.js の copyTeams と同じ方式: クリップボードに書けなければ、選択した状態のテキスト欄を出す
function copySession() {
  const s = SITE.latest_session;
  if (!s) return;
  const text = sessionText(s);
  const fallback = () => { const box = $("#session-copy-text"); box.hidden = false; box.value = text; box.select(); };
  if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => { $("#session-copy").textContent = "コピーしました"; }, fallback);
  else fallback();
}

// 「自分」を設定している人にだけ、その日の自分の成績を事実だけで出す（未設定・不参加なら何も出さない）
function sessionMine(s) {
  if (meName === null) return "";
  const mine = SITE.matches.filter((m) => m.date === s.date)
    .flatMap((m) => m.players.filter((x) => x.name === meName).map((x) => ({ win: lineWin(m, x), score: x.score })));
  if (!mine.length) return "";
  const wins = mine.filter((x) => x.win).length;
  const scores = mine.map((x) => x.score).filter((v) => v !== null && v !== undefined);
  const avg = scores.length ? (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1) : "-";
  return `<p class="session-me">あなたの今回：${wins}勝${mine.length - wins}敗・平均AI ${avg}</p>`;
}

// 一番新しい月の総評（Claude が書いた文章）。空行で段落を分ける
function renderMonthly(m) {
  if (!m || !m.text) return "";
  const [y, mo] = m.month.split("-");
  const body = m.text.split(/\n\s*\n/).map((t) => `<p>${esc(t.trim())}</p>`).join("");
  return `<section class="cover-month"><h2><span>${Number(y)}年${Number(mo)}月の総評</span></h2>${body}</section>`;
}

function renderCover() {
  const f = coverFacts();
  const duo = SITE.records.duos.best[0];
  const pick = [...SITE.champions].sort((a, b) => b.picks - a.picks)[0];
  const kill = SITE.records.single_game.kills;
  // 最強コンビは2人とも個人ページへ行けるよう、カード全体ではなく顔と名前をそれぞれリンクにする
  const duoCard = duo ? `<div class="cover-card duo"><span class="kind">最強コンビ</span>
      <span class="faces">${duo.names.map((n) => `<a href="${link("players", n)}" aria-label="${esc(n)}">${avatar(n, 56)}</a>`).join("")}</span>
      <strong>${duo.names.map((n) => `<a href="${link("players", n)}">${esc(n)}</a>`).join(" × ")}</strong>
      <span class="sub">${duo.games}試合で勝率 ${pct(duo.win_rate)}</span></div>` : "";
  const cards = [
    duoCard,
    pick ? coverCard("pick", "いちばん選ばれたチャンピオン",
      `<strong>${esc(pick.name)}</strong><span class="sub">${pick.picks}回ピック・勝率 ${pick.picks ? pct(pick.win_rate) : "-"}</span>`,
      link("champions", pick.name), splashUrl(pick.name)) : "",
    kill ? coverCard("kill", "1試合の最多キル",
      `<strong class="big">${kill.value}<small>キル</small></strong><span class="sub">${esc(kill.name)}（${esc(kill.champion)}）</span>`,
      link("matches", kill.match_id), null) : "",
  ].join("");
  const doors = [["players", "プレイヤー"], ["matches", "試合"], ["champions", "チャンピオン"], ["tier", "tier"], ["records", "記録"], ["months", "月別"]]
    .map(([tab, label]) => `<a href="#/${tab}">${label}</a>`).join("");
  const jump = SITE.latest_session
    ? `<button type="button" class="cover-jump" onclick="jumpTo('cover-session')">↓ 最新の開催</button>` : "";
  return `<section class="cover">
    <div class="cover-hero">
      <div class="cover-bg">${PANDA_SVG}</div>
      <h1><span>RUTOHA</span> <span>CUSTOM</span> <span>RESULT</span></h1>
      <p class="tagline">るとはのカスタム戦績</p>
      <dl class="cover-stats">
        <div><dt>試合</dt><dd class="count" data-key="games" data-to="${f.games}">0</dd></div>
        <div><dt>参加者</dt><dd class="count" data-key="players" data-to="${f.players}">0</dd></div>
        <div><dt>総キル</dt><dd class="count" data-key="kills" data-to="${f.kills}">0</dd></div>
        <div><dt>開催期間</dt><dd class="period">${f.from}<br>〜 ${f.to}</dd></div>
      </dl>
      ${jump}
    </div>
    ${renderSession(SITE.latest_session)}
    ${renderMonthly(SITE.monthly_note)}
    <div class="cover-cards">${cards}</div>
    <div class="cover-doors">${doors}</div>
  </section>`;
}

// 開いたときの一度だけの動き: 数字のカウントアップ（動きを減らす設定なら即座に最終値）
function startCover(root) {
  const counts = [...root.querySelectorAll(".count")];
  counts.forEach((el) => { el.textContent = Math.round(Number(el.dataset.to)).toLocaleString("ja-JP"); });
  const panda = root.querySelector(".cover-bg .panda");
  if (panda && "IntersectionObserver" in window) {   // 見えていない間はズームを止める
    new IntersectionObserver(([e]) => { panda.style.animationPlayState = e.isIntersecting ? "" : "paused"; }).observe(panda);
  }
}
