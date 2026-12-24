// ── New buddy card ───────────────────────────────────────────────────────────
// One card for every buddy a writer gets, wherever it happens (Word Runner,
// WRITE, dashboard): who they are, how many are in the binder, and the way
// there. Display only: the buddy has already been saved before this is shown,
// and nothing here reads or writes anything except the binder count.
(function (root) {
    'use strict';
    const TOTAL = 101;
    const queue = [];
    let open = null;

    function info(file) {
        const m = /buddy(\d+)\.png/.exec(file || '');
        const b = m && typeof BUDDY_DATA !== 'undefined' ? BUDDY_DATA[parseInt(m[1], 10) - 1] : null;
        return b || { name: 'Buddy', fact: '' };
    }
    function binderCount() {
        try {
            const dp = JSON.parse(localStorage.getItem('draftPunkData') || '{}');
            const inv = dp.projects[dp.activeProjectId].inventory || [];
            return inv.filter(f => /^buddy\d+\.png$/.test(f)).length;
        } catch (e) { return 0; }
    }
    function otherDialogOpen() {
        return [...document.querySelectorAll('[role="dialog"], [aria-modal="true"], .overlay, #mobSideOverlay.open')]
            .some(el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden');
    }

    // opts.file     buddy file name
    // opts.head     heading (default NEW BUDDY!)
    // opts.line     a line under the fact, e.g. words written
    // opts.action   { label, run } main button; without it CLOSE is the main one
    // opts.owned    false: leave out the binder count and link
    // opts.now      show straight away, without waiting for other pop-ups
    // opts.quiet    no sound and no entrance (looking at one you already have)
    function show(opts) { queue.push(opts); setTimeout(next, 0); }

    let waiting = false;
    function next() {
        if (open || waiting || !queue.length) return;
        if (!queue[0].now && otherDialogOpen()) {
            waiting = true;
            setTimeout(() => { waiting = false; next(); }, 500);
            return;
        }
        draw(queue.shift());
    }

    function draw(o) {
        const b = info(o.file), prev = document.activeElement;
        const el = document.createElement('div');
        el.className = 'overlay buddy-reveal' + (o.quiet ? ' is-quiet' : '');
        el.style.display = 'flex';
        el.innerHTML =
            '<div class="br-card poster-green" role="dialog" aria-modal="true" aria-labelledby="brHead" aria-describedby="brName" tabindex="-1">' +
            '<h2 id="brHead" class="poster-head"></h2>' +
            '<div class="br-stage"><i class="br-rays" aria-hidden="true"></i><img class="br-sprite" alt=""></div>' +
            '<div id="brName" class="br-name"></div><p class="br-fact"></p>' +
            '<p class="br-line"></p><p class="br-count"></p>' +
            '<div class="br-actions"></div></div>';
        const $ = s => el.querySelector(s);
        $('.poster-head').textContent = o.head || 'NEW BUDDY!';
        $('.br-sprite').src = 'buddies/' + o.file;
        $('.br-name').textContent = b.name.toUpperCase();
        $('.br-fact').textContent = b.fact;
        if (o.line) $('.br-line').textContent = o.line; else $('.br-line').remove();

        if (o.owned === false) $('.br-count').remove();
        else {
            $('.br-count').textContent = `${binderCount()} of ${TOTAL} in your binder. `;
            const a = document.createElement('a');
            a.href = 'index.html?dashboard#buddies';
            a.textContent = 'SEE BINDER';
            a.addEventListener('click', e => {
                // Already on the dashboard: go to the binder without reloading
                if (root.dpShowBinder) { e.preventDefault(); close(); root.dpShowBinder(); }
            });
            $('.br-count').appendChild(a);
        }

        const acts = $('.br-actions');
        const button = (label, cls, run) => {
            const x = document.createElement('button');
            x.type = 'button'; x.textContent = label; x.className = cls;
            x.addEventListener('click', () => { close(); if (run) run(); });
            acts.appendChild(x);
        };
        if (o.action) button(o.action.label, 'br-main', o.action.run);
        button(queue.length ? 'NEXT BUDDY' : 'CLOSE', o.action ? 'btn-secondary' : 'br-main');

        function close() {
            if (open !== el) return;
            document.removeEventListener('keydown', onKey, true);
            clearTimeout(focusTimer);
            el.remove(); open = null;
            if (prev && prev.isConnected && prev !== document.body && !queue.length) { try { prev.focus({ preventScroll: true }); } catch (e) {} }
            next();
        }
        function onKey(e) {
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
            if (e.key !== 'Tab') return;
            const f = [...el.querySelectorAll('a, button')], i = f.indexOf(document.activeElement);
            e.preventDefault();
            f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
        }
        document.addEventListener('keydown', onKey, true);
        el.addEventListener('click', e => { if (e.target === el) close(); });
        document.body.appendChild(el);
        open = el;
        // The card can arrive mid-sentence. Focus goes to the card itself, not a
        // button, and not at once, so a stray space or Return never presses
        // anything and the last few letters still land in the writer's text.
        const focusTimer = setTimeout(() => $('.br-card').focus({ preventScroll: true }), o.quiet ? 0 : 1200);
        if (!o.quiet && root.SFX) root.SFX.buddyRescued();
    }

    root.DPBuddyReveal = { show, info, binderCount, TOTAL };
})(window);
