// Board 0.1 owns the media, votes and EventSource. Add a second presentation
// inside its existing nonce-backed script, keeping untrusted content as text.
const modes = `
  <div id="modes" role="group" aria-label="Asset view">
    <button aria-pressed="true" id="grid-mode">Grid</button>
    <button aria-pressed="false" id="live-mode">Live</button>
  </div>
  <button class="pillbtn" id="keep-all" title="Keep the latest unmarked take for each asset shown on this page. Existing decisions stay as they are." disabled>Keep all</button>`;

const panel = `
  <div id="feed" hidden>
    <div id="feed-bar">
      <strong id="feed-state">Following latest</strong>
      <span id="take-count"></span>
      <button class="pillbtn" id="follow">Pause</button>
    </div>
    <div id="feed-empty">Waiting for art, sound or gameplay captures.</div>
    <div id="review" hidden>
      <div id="feature"></div>
      <div id="take-meta">
        <div id="take-title"><strong id="take-name"></strong><span id="credit"></span></div>
        <div id="files" role="group" aria-label="Files in this take"></div>
        <button class="btn" id="match" title="Pin this image for a side-by-side comparison with gameplay in F8. Nothing is sent.">Compare in Play</button>
      </div>
      <div id="decide">
        <input id="take-note" type="text" maxlength="2000" aria-label="Note for this take" placeholder="Add a note (optional)">
        <button class="btn k" id="keep">Keep</button>
        <button class="btn r" id="redo">Redo</button>
      </div>
      <div id="feed-notice" role="status" hidden></div>
      <div id="takes" role="group" aria-label="Recent takes"></div>
    </div>
  </div>`;

const css = `
  #modes { display:flex; flex:none; padding:3px; gap:2px; border:1px solid #364c73; border-radius:12px; background:var(--navy-2) }
  #modes button { min-height:30px; padding:2px 14px; border:none; border-radius:8px; color:#c5d0e4; background:none; font-size:14px; font-weight:650; cursor:pointer }
  #modes button:hover { color:white }
  #keep-all { flex:none; border-color:var(--mint); color:var(--mint); min-height:36px; font-weight:650 }
  #keep-all:hover:enabled { background:var(--mint); color:var(--navy-2) }
  #keep-all:disabled { opacity:.55; cursor:default }
  #keep-all:focus-visible { outline:2px solid white; outline-offset:2px }
  #waiting:not(.live,.bad) { display:none }
  #modes button[aria-pressed=true] { color:var(--navy-2); background:var(--mint) }
  #modes button:focus-visible, #feed button:focus-visible { outline:2px solid white; outline-offset:2px }
  #root .verdict .match-btn, body:has(#fit-board:checked) #root .verdict .match-btn { flex:1 1 132px; min-width:min(100%,132px); font-size:14px; color:#086747; background:#e3f5ee; border-color:#bbe8d5 }
  body[data-live] { background:#0b1325; color:#edf3ff; color-scheme:dark }
  body[data-live] header { border-bottom:1px solid #253352 }
  body[data-live] header :is(#waiting,#count,.fit-board,nav), body[data-live] main > :not(#feed) { display:none }
  body[data-live] main { max-width:1180px; padding-block:12px }
  #feed-bar, #take-meta, #files, #decide { display:flex; align-items:center; flex-wrap:wrap; gap:8px }
  #feed-bar { margin-bottom:12px; color:#abbdd9; font-size:14px }
  #feed-state { color:var(--mint); display:flex; align-items:center; gap:7px }
  #feed-state::before { content:''; width:8px; height:8px; border-radius:100%; background:currentColor }
  #feed[data-held] #feed-state { color:#ffd36b }
  #feed #follow { margin-left:auto; min-height:36px; font-weight:600 }
  #feed[data-held] #follow { background:var(--mint); color:var(--navy-2); border-color:var(--mint) }
  #feature, #feed-empty { display:grid; place-items:center; height:clamp(186px,56dvh,670px); border-radius:14px; overflow:hidden; border:1px solid #283958; background:#060c1a; text-align:center; color:#bccbe0 }
  #feature .stage { border:0; padding:0; width:100%; height:100%; cursor:zoom-in; position:relative }
  #feature .stage img { position:absolute; inset:0; width:100%; height:100%; object-fit:contain; max-height:none; image-rendering:auto }
  #feature .stage span { position:absolute; bottom:9px; right:10px; padding:4px 10px; border-radius:8px; background:rgb(5 12 28 / 82%); color:white; font-size:13px }
  #feature .clip { display:grid; place-items:center; gap:14px; width:min(90%,540px); min-width:0; overflow-wrap:anywhere }
  #feature audio { width:100%; min-width:0; height:50px }
  #take-meta { margin-block:12px }
  #take-title { flex:1 1 200px; min-width:0; display:grid; overflow-wrap:anywhere }
  #take-name { font-size:clamp(17px,2vw,21px); line-height:1.3; letter-spacing:-.02em }
  #credit { color:#a8b9d6; font-size:14px; margin-top:2px }
  #feed .btn { color:#edf3ff; background:var(--navy); border-color:#364c73; min-height:42px; font-size:15px }
  #feed .btn[aria-pressed=false]:enabled:is(:hover,:focus-visible), #feed #match { color:var(--mint); border-color:var(--mint) }
  #feed #match:enabled:hover { background:var(--mint); color:var(--navy-2) }
  #feed .k[aria-pressed=true], #files [aria-pressed=true] { color:var(--navy-2); background:var(--mint); border-color:var(--mint) }
  #feed .r[aria-pressed=true] { color:var(--navy-2); background:#ff9485; border-color:#ff9485 }
  #files:empty { display:none }
  #files { gap:4px }
  #files .btn { font-size:14px; padding-inline:10px; min-width:38px; max-width:100%; white-space:normal; overflow-wrap:anywhere }
  #decide input { flex:2 1 260px; min-width:0; color:white; min-height:42px; border-color:#364c73; background:var(--navy-2); padding-inline:12px }
  #decide input::placeholder { color:#97aaca }
  #decide button { flex:1 1 92px; max-width:166px }
  #feed-notice { margin-top:10px; color:#ffcd8a }
  #takes { display:flex; overflow-x:auto; gap:8px; scrollbar-width:thin; scrollbar-color:#43587b transparent; padding:5px 3px 9px; margin:9px -3px 0 }
  #takes button { display:grid; place-items:center; flex:none; border:2px solid #364c73; border-radius:9px; padding:0; overflow:hidden; position:relative; background:#111e38; color:#c5d0e4; height:clamp(62px,10dvh,104px); aspect-ratio:1.42; cursor:pointer; font-weight:650 }
  #takes button[aria-pressed=true] { border-color:var(--mint) }
  #takes button:hover { border-color:white }
  #takes img { width:100%; height:100%; min-height:0; object-fit:cover }
  #takes span { position:absolute; bottom:0; left:0; border-top-right-radius:6px; background:rgb(4 10 22 / 86%); color:white; font-size:12px; padding:2px 6px }
  #takes [aria-pressed=true] span { color:var(--navy-2); background:var(--mint) }
  @media (max-width:740px) {
    body[data-live] #stage { display:none }
    #modes button { padding-inline:12px; min-height:34px }
    #feed-bar { font-size:13px; gap:5px }
    #feature, #feed-empty { height:clamp(176px,min(82vw,43dvh),430px) }
    #take-title { flex-basis:175px }
    #decide input { flex-basis:100% }
    #decide button { max-width:none }
    #feed .btn { min-height:44px }
  }
  @media (max-width:420px) {
    .bar .brand { flex-basis:92px }
    .bar .brand .game { display:none }
    #keep-all { font-size:13px; padding-inline:8px }
    #take-count { display:none }
    #take-meta { gap:6px }
    #modes button { padding-inline:9px }
  }
`;
const live = String.raw`
const feed = (() => {
  const numbers = new Map();
  const drafts = new Map();
  let frames = [], current = null, fileIndex = 0, pausedAt = null, stale = false;
  let saving = false, offline = false, refreshing = false, dirty = false;
  const active = () => !$('feed').hidden;
  const held = () => pausedAt !== null;
  const notice = (text) => {
    $('feed-notice').textContent = text;
    $('feed-notice').hidden = !text;
  };
  const markFor = (frame) => {
    const mark = marks[frame.id];
    return mark && mark.take === frame.take.take ? mark : null;
  };
  const label = (value, fallback) =>
    typeof value === 'string' && /^[\p{L}\p{N} _'’()—–,?!-]{1,64}$/u.test(value) &&
    !/(?:token|secret|password|prompt|api[-_ ]?key|[\da-z]{24})/i.test(value)
      ? value.replaceAll('_', ' ') : fallback;
  const matching = (file) => file?.src && !file.audio && /\.(png|jpe?g|webp)$/i.test(file.name);
  const clipName = (file, i) => label(file.name?.replace(/\.(wav|mp3|ogg)$/i, ''), 'Sound ' + (i + 1));
  const fileAt = () => current.take.files[fileIndex];
  function paint() {
    const delta = held() ? numbers.size - pausedAt : 0;
    $('feed').toggleAttribute('data-held', held());
    $('feed-state').textContent = offline ? 'Reconnecting…' : held() ? 'Paused' : 'Following latest';
    $('follow').textContent = !held() ? 'Pause' : delta ? '+' + delta + ' new · Catch up' : 'Follow latest';
    $('follow').disabled = frames.length === 0;
    $('take-count').textContent = frames.length === 1 ? '1 take' : frames.length + ' takes';
    $('review').hidden = !current;
    $('feed-empty').hidden = !!current;
    if (!current) return;
    const mark = markFor(current);
    const unavailable = stale || !current.take.available;
    for (const id of ['keep', 'redo', 'take-note', 'match']) $(id).disabled = saving || unavailable || offline;
    const expand = $('feature').querySelector('button');
    if (expand) expand.disabled = unavailable;
    $('keep').setAttribute('aria-pressed', String(mark?.v === 'keep' || mark?.v === 'pick'));
    $('redo').setAttribute('aria-pressed', String(mark?.v === 'redo'));
    $('match').hidden = !matching(fileAt());
    if (!drafts.has(current.take.key)) $('take-note').value = mark?.note || '';
    notice(unavailable ? 'This take changed on disk. Catch up to review its replacement.' : '');
  }
  function pause() {
    if (!held()) { pausedAt = numbers.size; paint(); }
  }
  function expand(image) {
    picture.src = image.src;
    picture.alt = image.alt;
    preview.showModal();
  }
  function present() {
    const { take, name } = current;
    const file = fileAt();
    const feature = $('feature');
    feature.querySelector('audio')?.pause();
    feature.replaceChildren();
    if (!file?.src) {
      feature.textContent = 'This file is no longer available.';
    } else if (file.audio) {
      const player = el('audio');
      player.controls = true;
      player.preload = 'none';
      player.src = file.src;
      player.addEventListener('play', pause);
      const title = clipName(file, fileIndex);
      player.setAttribute('aria-label', title);
      feature.append(el('div', 'clip', title, player));
    } else {
      const image = el('img');
      image.alt = name;
      image.src = file.src;
      const open = el('button', 'stage', image, el('span', null, 'Expand'));
      open.setAttribute('aria-label','Expand ' + name);
      open.onclick = () => { pause(); expand(image); };
      feature.append(open);
    }
    $('files').replaceChildren();
    if (take.files.length > 1) take.files.forEach((part, i) => {
      const button = el('button','btn', part.audio ? clipName(part, i) : String(i + 1));
      button.setAttribute('aria-label', part.audio ? clipName(part, i) : 'Image ' + (i + 1));
      button.setAttribute('aria-pressed', String(i === fileIndex));
      button.onclick = () => { pause(); fileIndex = i; present(); paint(); };
      $('files').append(button);
    });
  }
  function select(frame) {
    if (current?.take.key !== frame?.take.key) {
      current = frame;
      fileIndex = 0;
      if (current) {
        $('take-name').textContent = frame.name;
        $('credit').textContent = '#' + frame.n + ' · ' + frame.by + (frame.take.title && frame.name !== frame.type ? ' · ' + frame.type : '');
        $('take-note').value = drafts.get(frame.take.key) ?? markFor(frame)?.note ?? '';
        present();
      }
    }
    stale = current && !frames.some(({ take }) => take.key === current.take.key);
    for (const button of $('takes').children)
      button.setAttribute('aria-pressed', String(button.dataset.key === current?.take.key));
    if (!held()) $('takes').scrollLeft = 0;
    paint();
  }
  function update() {
    const next = [];
    for (const section of DATA.sections) {
      for (const item of section.items) {
        for (const take of item.takes) {
          if (!take.available) continue;
          const type = section.kind === 'captures' ? 'Gameplay frame' : take.files[0]?.audio ? 'Sound' : 'Artwork';
          const by = take.by === 'project' ? 'Project' : label(take.by, 'Crew');
          const name = take.files[0]?.audio ? clipName(take.files[0], 0) : type;
          next.push({ id:item.id, take, name:label(take.title, name), by, type });
        }
      }
    }
    next.sort((a,b) => a.take.arrived - b.take.arrived);
    for (const frame of next) {
      if (!numbers.has(frame.take.key)) numbers.set(frame.take.key, numbers.size + 1);
      frame.n = numbers.get(frame.take.key);
    }
    next.sort((a,b) => b.n - a.n);
    if (next.length === frames.length && next.every((f,i) => f.n === frames[i].n)) {
      paint();
      return;
    }
    frames = next;
    const rail = $('takes');
    const anchor = held() ? rail.scrollWidth - rail.scrollLeft : 0;
    const existing = new Map(Array.from(rail.children, node => [node.dataset.key, node]));
    const strip = frames.map(frame => {
      const key = frame.take.key;
      if (existing.has(key)) return existing.get(key);
      const button = el('button');
      button.dataset.key = key;
      const file = frame.take.files.find(file => !file.audio && file.src);
      if (file) {
        const thumb = el('img');
        thumb.alt = '';
        thumb.loading = 'lazy';
        thumb.src = file.src;
        button.append(thumb);
      } else button.append(frame.take.available ? 'Audio' : 'Missing');
      button.append(el('span', null, '#' + frame.n));
      button.title = frame.name + ' · ' + frame.by;
      button.setAttribute('aria-label', 'Hold #' + frame.n + ' ' + frame.name);
      button.onclick = () => { pause(); select(frame); };
      return button;
    });
    rail.replaceChildren(...strip);
    if (anchor) rail.scrollLeft = rail.scrollWidth - anchor;
    select(held() ? current : frames[0] || null);
  }
  function toggle(on) {
    document.body.toggleAttribute('data-live', on);
    $('grid-mode').setAttribute('aria-pressed', String(!on));
    $('live-mode').setAttribute('aria-pressed', String(on));
    $('feed').hidden = !on;
    $('toast').hidden = true;
    if (on) {
      player.pause();
      $('root').querySelectorAll('audio').forEach(a => a.pause());
      if (DATA) update();
      refresh();
    } else {
      $('feature').querySelector('audio')?.pause();
      if (DATA) render();
    }
  }
  async function review(vote) {
    if (!current || stale || saving) return;
    pause();
    const frame = current;
    const mark = markFor(frame);
    const note = $('take-note').value;
    const clear = $(vote).getAttribute('aria-pressed') === 'true' && note === mark?.note;
    saving = true;
    paint();
    try {
      const response = await post('/api/verdict', { item:frame.id, v:clear ? null : vote, take:{ key:frame.take.key }, note });
      if (!response.ok) throw new Error();
      drafts.delete(frame.take.key);
      toast(clear ? 'Mark removed' : vote === 'keep' ? 'Kept #' + frame.n : 'Redo requested for #' + frame.n);
    } catch {
      toast('Vote not saved. Check the selected take.');
      refresh();
    } finally {
      saving = false;
      paint();
    }
  }
  async function match(id, take, index, button) {
    button.disabled = true;
    try {
      const response = await post('/api/match?take=' + take.key + '&file=' + index + '&item=' + encodeURIComponent(id), {});
      if (response.status === 413 || response.status === 415) {
        toast('Choose a PNG, JPEG or WebP up to 12 MB and 48 megapixels.');
        return;
      }
      const key = await response.text();
      if (!response.ok || !/^[a-f0-9]{64}\.(png|jpg|webp)$/.test(key)) throw new Error();
      history.replaceState(null, '', '#match/' + key + '/' + Date.now());
      toast('Shot saved. Open Play game in Build and press F8 to compare.', 5000);
    } catch {
      toast('Could not pin this shot. Check for a newer take.');
      refresh();
    } finally {
      button.disabled = false;
      paint();
    }
  }
  function gridMatch(box, take, id) {
    const index = take.files.findIndex(matching);
    if (index < 0 || !take.available) return;
    const button = el('button', 'btn match-btn', 'Compare in Play');
    button.title = "Pin a reference to compare with gameplay in F8. Nothing is sent.";
    button.onclick = () => {
      if (take.files.length === 1) return match(id, take, index, button);
      toggle(true);
      const frame = frames.find(f => f.take.key === take.key);
      if (frame) { pause(); select(frame); }
    };
    box.querySelector('.verdict').append(button);
  }
  async function refresh() {
    if (refreshing) { dirty = true; return; }
    do {
      dirty = false;
      refreshing = true;
      try { await load(); if (offline) { offline = false; paint(); } }
      catch { disconnected(); }
      finally { refreshing = false; }
    } while (dirty);
  }
  const bulk = $('keep-all');
  let keeping = false;
  function pending(all) {
    const keys = [];
    const items = [];
    for (const item of all) {
      const take = item.takes.at(-1);
      if (take?.available && !marks[item.id]?.v) { keys.push(take.key); items.push(item.id); }
    }
    bulk.disabled = keeping || offline || !keys.length;
    bulk.textContent = keeping ? 'Saving…' : keys.length ? 'Keep all · ' + keys.length : 'Keep all';
    return { keys, items };
  }
  bulk.onclick = async () => {
    if (offline || keeping || !DATA) return;
    const { keys, items } = pending(DATA.sections.flatMap(section => section.items));
    if (!keys.length) return;
    keeping = true;
    count();
    try {
      const response = await post('/api/verdict', { v:'keep', take:{ pending:keys, items } });
      if (!response.ok) throw new Error();
      const { kept } = await response.json();
      toast(kept === 1 ? 'Kept one asset' : 'Kept ' + kept + ' assets');
    } catch {
      toast('Could not keep all assets. Check the latest decisions.');
    } finally {
      await refresh();
      keeping = false;
      count();
    }
  };
  function disconnected() { offline = true; bulk.disabled = true; paint(); }
  function connected() { offline = false; refresh(); }
  // MCP posts arrive over EventSource. Plain file drops have no event.
  setInterval(() => {
    if (active() && !document.hidden && !refreshing) refresh();
  }, 8000);
  $('grid-mode').onclick = () => toggle(false);
  $('live-mode').onclick = () => toggle(true);
  $('follow').onclick = () => {
    if (!held()) return pause();
    pausedAt = null;
    select(frames[0] || null);
    refresh();
  };
  $('take-note').onfocus = pause;
  $('take-note').oninput = () => drafts.set(current.take.key, $('take-note').value);
  $('keep').onclick = () => review('keep');
  $('redo').onclick = () => review('redo');
  $('match').onclick = () => { pause(); match(current.id, current.take, fileIndex, $('match')); };
  $('review').addEventListener('pointerdown', pause, true);
  return { active, update, paint, refresh, connected, disconnected, gridMatch, pending };
})();
`;

export function liveBoard(html) {
  // The line before DATA includes the user-named project as serialized text.
  // Apply script edits only to the fixed program after those bytes.
  const index = html.indexOf("\nlet DATA = null, marks = {}, messages = [];");
  if (index < 0) return html;
  const header = html
    .slice(0, index)
    .replace("</style>", () => css + "</style>")
    .replace('<span id="waiting"', modes + '<span id="waiting"')
    .replace('<div id="root">', panel + '<div id="root">');
  return (
    header +
    html
      .slice(index)
      .replace("load().then(listen);", () => live + "\nlisten();")
      .replace("$('count').textContent =", "feed.pending(all); $('count').textContent =")
      .replace(
        "render(); count(); showWaiting",
        "if (feed.active()) feed.update(); else render(); count(); showWaiting",
      )
      .replace("es.onmessage =", "es.onopen = feed.connected; es.onmessage =")
      .replace("es.onerror = () => {", "es.onerror = () => { feed.disconnected();")
      .replace("load().then(() => toast('A new take arrived from an agent.'))", "feed.refresh()")
      .replace("renderMessages(); toast(", "renderMessages(); if (!feed.active()) toast(")
      .replace(
        "painters[m.item](); count();",
        "painters[m.item](); count(); if(feed.active()) feed.paint();",
      )
      .replace("c.note, c.stale);", "c.note, c.stale); feed.gridMatch(box, newest, it.id);")
      .replace(
        "redo.classList.toggle('on', v === 'redo');",
        "redo.classList.toggle('on', v === 'redo' && m.take === latest);",
      )
      .replace(
        "if (compact) note.hidden",
        "if (v === 'redo' && m.take !== latest) { stale.hidden = false; stale.textContent = 'Redo requested for take ' + m.take; } if (compact) note.hidden",
      )
  );
}
