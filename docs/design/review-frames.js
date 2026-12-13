/* review-frames.js: a review mode for the storyboard pages (section.frame with .scroll and aside.cap .num/h2).
 *
 * A Review button (bottom right) turns it on. For each frame: Look and Clarity rated ++ + − −−, "Too many words",
 * a comment; a click on the picture pins a numbered note where it was clicked; a double-click on a text lets the
 * reviewer retype it in place. Marks stay in this browser (localStorage) until "Download review" writes
 * review-<reviewer>-<date>.md, which Luiz sends back to be applied.
 * ?frames=31,45-47 in the address shows only those frames.
 */
(() => {
  const KEY = 'review-frames:' + location.pathname;
  const MARKS = ['++', '+', '−', '−−'];
  const RATED = ['Look', 'Clarity'];
  let state = JSON.parse(localStorage.getItem(KEY) || '{"frames":{},"overall":"","reviewer":""}');
  const save = () => localStorage.setItem(KEY, JSON.stringify(state));
  const frameState = n => (state.frames[n] ||= { rate: {}, wordy: false, comment: '', pins: [], edits: [] });
  const textOf = el => (el?.innerText || el?.textContent || '').replace(/\s+/g, ' ').trim();

  const css = document.createElement('style');
  css.textContent = `
  .rf-toggle{position:fixed;right:18px;bottom:18px;z-index:9999;font:600 15px system-ui,sans-serif;padding:10px 16px;border-radius:22px;border:0;background:#ff6b3d;color:#fff;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3)}
  .rf-bar{position:sticky;top:0;z-index:9998;display:none;gap:12px;align-items:center;flex-wrap:wrap;padding:10px 18px;background:#1d1d1b;color:#fff;font:14px system-ui,sans-serif}
  body.rf-on .rf-bar{display:flex}
  .rf-bar b{margin-right:auto;font-size:15px}
  .rf-bar input{font:inherit;padding:4px 8px;width:140px}
  .rf-bar textarea{font:inherit;width:420px;height:34px}
  .rf-bar button,.rf-panel button{font:inherit;cursor:pointer;border:1px solid #999;background:#fff;color:#111;border-radius:6px;padding:3px 9px}
  .rf-bar .go{background:#ff6b3d;color:#fff;border-color:#ff6b3d;font-weight:600}
  .rf-panel{display:none;margin-top:12px;padding:10px 12px;border-radius:8px;background:#fff;color:#111;font:13px system-ui,sans-serif;border:2px solid #ff6b3d}
  body.rf-on .rf-panel{display:block}
  .rf-panel .rate{display:flex;align-items:center;gap:5px;margin:4px 0}
  .rf-panel .rate span{width:58px}
  .rf-panel .rate button{width:38px;padding:2px 0}
  .rf-panel .rate button[data-wordy]{width:auto;padding:2px 9px}
  .rf-panel button.on{background:#1d1d1b;color:#fff;border-color:#1d1d1b}
  .rf-panel button.on.bad{background:#ff6b3d;border-color:#ff6b3d}
  .rf-panel textarea{width:100%;box-sizing:border-box;min-height:60px;margin-top:6px;font:inherit}
  .rf-panel ol,.rf-panel ul{margin:6px 0 0;padding-left:18px}
  .rf-panel li{margin:2px 0}
  .rf-panel .x{border:0;background:none;color:#c33;padding:0 4px;cursor:pointer}
  body.rf-on section.frame .scroll{position:relative;cursor:crosshair}
  .rf-pin{position:absolute;z-index:50;width:24px;height:24px;margin:-12px 0 0 -12px;border-radius:50%;background:#ff6b3d;color:#fff;font:700 13px/24px system-ui,sans-serif;text-align:center;box-shadow:0 0 0 2px #fff;cursor:pointer;display:none}
  body.rf-on .rf-pin{display:block}
  .rf-ask{position:absolute;z-index:60;background:#fff;color:#111;padding:6px;border-radius:6px;box-shadow:0 2px 10px rgba(0,0,0,.4);font:13px system-ui,sans-serif}
  .rf-ask input{width:280px;font:inherit}
  [data-rf-edited]{outline:2px dashed #ff6b3d}
  body.rf-on [contenteditable=true]{outline:2px solid #ff6b3d;background:rgba(255,107,61,.12)}
  `;
  document.head.appendChild(css);

  // ?frames=31,45-47
  const only = new URLSearchParams(location.search).get('frames');
  const wanted = only && new Set(only.split(',').flatMap(r => { const [a, b] = r.split('-').map(Number); return b ? Array.from({ length: b - a + 1 }, (_, i) => String(a + i)) : [String(a)]; }));

  function setup() {
    const frames = [...document.querySelectorAll('section.frame')];
    if (!frames.length) return setTimeout(setup, 200);
    for (const f of frames) {
      const n = textOf(f.querySelector('.cap .num'));
      if (wanted && !wanted.has(n)) { f.style.display = 'none'; continue; }
      decorate(f, n, textOf(f.querySelector('.cap h2')));
    }
    bar();
  }

  function decorate(frame, n, title) {
    const fs = frameState(n);
    const scroll = frame.querySelector('.scroll');
    const panel = document.createElement('div');
    panel.className = 'rf-panel';
    frame.querySelector('.cap').appendChild(panel);
    const draw = () => {
      panel.innerHTML = `<b>Review of frame ${n}</b>` +
        RATED.map(r => `<div class="rate"><span>${r}</span>${MARKS.map(m => `<button data-r="${r}" data-m="${m}" class="${fs.rate[r] === m ? 'on' + (m.startsWith('−') ? ' bad' : '') : ''}">${m}</button>`).join('')}</div>`).join('') +
        `<div class="rate"><span></span><button data-wordy class="${fs.wordy ? 'on bad' : ''}">Too many words</button></div>` +
        `<textarea placeholder="Comment on this frame">${fs.comment.replace(/</g, '&lt;')}</textarea>` +
        (fs.pins.length ? `<div>Pins (click the picture to add one):</div><ol>${fs.pins.map((p, i) => `<li>${p.note.replace(/</g, '&lt;')} <button class="x" data-unpin="${i}">×</button></li>`).join('')}</ol>` : `<div style="margin-top:6px;color:#666">Click the picture to pin a note; double-click a text to retype it.</div>`) +
        (fs.edits.length ? `<div>Retyped:</div><ul>${fs.edits.map((e, i) => `<li>«${e.before.slice(0, 50).replace(/</g, '&lt;')}» → «${e.after.slice(0, 50).replace(/</g, '&lt;')}» <button class="x" data-unedit="${i}">×</button></li>`).join('')}</ul>` : '');
      panel.querySelector('textarea').oninput = e => { fs.comment = e.target.value; save(); };
      drawPins();
    };
    panel.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.r) fs.rate[b.dataset.r] = fs.rate[b.dataset.r] === b.dataset.m ? undefined : b.dataset.m;
      else if ('wordy' in b.dataset) fs.wordy = !fs.wordy;
      else if (b.dataset.unpin) fs.pins.splice(+b.dataset.unpin, 1);
      else if (b.dataset.unedit) fs.edits.splice(+b.dataset.unedit, 1);
      save(); draw();
    });
    const drawPins = () => {
      scroll.querySelectorAll('.rf-pin').forEach(p => p.remove());
      fs.pins.forEach((p, i) => {
        const d = document.createElement('div');
        d.className = 'rf-pin'; d.textContent = i + 1; d.title = p.note;
        d.style.left = p.x + 'px'; d.style.top = p.y + 'px';
        d.onclick = e => { e.stopPropagation(); ask(scroll, p.x, p.y, p.note, note => { if (note === null) fs.pins.splice(i, 1); else p.note = note; save(); draw(); }); };
        scroll.appendChild(d);
      });
    };
    scroll.addEventListener('click', e => {
      if (!document.body.classList.contains('rf-on') || e.target.closest('.rf-ask,.rf-pin,[contenteditable=true]')) return;
      e.preventDefault(); e.stopPropagation();
      const r = scroll.getBoundingClientRect();
      const x = Math.round(e.clientX - r.left + scroll.scrollLeft), y = Math.round(e.clientY - r.top + scroll.scrollTop);
      const on = textOf(e.target).slice(0, 80);
      ask(scroll, x, y, '', note => { if (note) { fs.pins.push({ x, y, on, note }); save(); draw(); } });
    }, true);
    scroll.addEventListener('dblclick', e => {
      if (!document.body.classList.contains('rf-on')) return;
      const el = e.target.closest('*');
      if (!el || el === scroll || el.closest('.rf-ask,.rf-pin')) return;
      e.preventDefault();
      document.querySelectorAll('.rf-ask').forEach(a => a.remove());
      const before = el.dataset.rfBefore ?? textOf(el);
      el.dataset.rfBefore = before;
      el.contentEditable = 'true'; el.focus();
      el.onblur = () => {
        el.contentEditable = 'false';
        const after = textOf(el);
        const i = fs.edits.findIndex(x => x.before === before);
        if (after !== before) { if (i >= 0) fs.edits[i].after = after; else fs.edits.push({ before, after }); el.dataset.rfEdited = ''; }
        else if (i >= 0) fs.edits.splice(i, 1);
        save(); draw();
      };
      el.onkeydown = k => { if (k.key === 'Enter' && !k.shiftKey) { k.preventDefault(); el.blur(); } if (k.key === 'Escape') { el.innerText = before; el.blur(); } };
    }, true);
    // retyped texts shown again after a reload
    for (const ed of fs.edits) {
      const el = [...scroll.querySelectorAll('*')].find(x => textOf(x) === ed.before && ![...x.children].some(c => textOf(c) === ed.before));
      if (el) { el.dataset.rfBefore = ed.before; el.innerText = ed.after; el.dataset.rfEdited = ''; }
    }
    frame.dataset.rfTitle = title;
    draw();
  }

  function ask(scroll, x, y, value, done) {
    document.querySelectorAll('.rf-ask').forEach(a => a.remove());
    const box = document.createElement('div');
    box.className = 'rf-ask'; box.style.left = (x + 14) + 'px'; box.style.top = (y - 10) + 'px';
    box.innerHTML = `<input placeholder="What should change here? Enter to pin" value="${value.replace(/"/g, '&quot;')}"> ${value ? '<button class="x">delete</button>' : ''}`;
    box.addEventListener('click', e => e.stopPropagation());
    const input = box.querySelector('input');
    input.onkeydown = k => { if (k.key === 'Enter') { box.remove(); done(input.value.trim() || (value ? null : '')); } if (k.key === 'Escape') box.remove(); };
    box.querySelector('.x')?.addEventListener('click', () => { box.remove(); done(null); });
    scroll.appendChild(box); input.focus();
  }

  function bar() {
    const b = document.createElement('div');
    b.className = 'rf-bar';
    b.innerHTML = `<b>Review: rate, pin notes on the picture, double-click a text to retype it</b>
      <textarea placeholder="Overall comment">${state.overall.replace(/</g, '&lt;')}</textarea>
      <input placeholder="Your name" value="${state.reviewer.replace(/"/g, '&quot;')}">
      <button class="go">Download review</button><button data-clear>Clear</button>`;
    document.body.prepend(b);
    b.querySelector('textarea').oninput = e => { state.overall = e.target.value; save(); };
    b.querySelector('input').oninput = e => { state.reviewer = e.target.value; save(); };
    b.querySelector('.go').onclick = download;
    b.querySelector('[data-clear]').onclick = () => { if (confirm('Clear every mark of this review?')) { localStorage.removeItem(KEY); location.reload(); } };
    const t = document.createElement('button');
    t.className = 'rf-toggle'; t.textContent = 'Review';
    t.onclick = () => { document.body.classList.toggle('rf-on'); t.textContent = document.body.classList.contains('rf-on') ? 'Done reviewing' : 'Review'; };
    document.body.appendChild(t);
    if (new URLSearchParams(location.search).has('review')) t.click();
  }

  function download() {
    const day = new Date().toISOString().slice(0, 10);
    const who = (state.reviewer || 'reviewer').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const page = location.pathname.split('/').pop();
    const out = [`# Review of ${page}`, '', `Reviewer: ${state.reviewer || '—'} · ${day}${only ? ` · frames ${only}` : ''}`, ''];
    if (state.overall.trim()) out.push('## Overall', '', state.overall.trim(), '');
    for (const f of document.querySelectorAll('section.frame')) {
      if (f.style.display === 'none') continue;
      const n = textOf(f.querySelector('.cap .num'));
      const s = state.frames[n];
      if (!s || (!Object.values(s.rate).some(Boolean) && !s.wordy && !s.comment.trim() && !s.pins.length && !s.edits.length)) continue;
      out.push(`## Frame ${n}: ${f.dataset.rfTitle || ''}`, '');
      const rates = RATED.filter(r => s.rate[r]).map(r => `${r} ${s.rate[r]}`);
      if (s.wordy) rates.push('too many words');
      if (rates.length) out.push(`- Marks: ${rates.join(' · ')}`);
      if (s.comment.trim()) out.push(`- Comment: ${s.comment.trim().replace(/\n+/g, ' / ')}`);
      s.pins.forEach((p, i) => out.push(`- Pin ${i + 1} at (${p.x}, ${p.y}), on «${p.on}»: ${p.note}`));
      s.edits.forEach(e => out.push(`- Retyped: «${e.before}» → «${e.after}»`));
      out.push('');
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([out.join('\n')], { type: 'text/markdown' }));
    a.download = `review-${who}-${day}.md`;
    a.click();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup); else setup();
})();
