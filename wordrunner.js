(function() { const _dp = JSON.parse(localStorage.getItem('draftPunkData') || '{}'); const _ok = _dp.activeProjectId && _dp.projects && _dp.projects[_dp.activeProjectId] && _dp.projects[_dp.activeProjectId].active; if (!_ok) window.location.replace('index.html'); })();
console.log("Wordrunner Script Loading...");

let wrState = JSON.parse(localStorage.getItem('wordRunnerData')) || {
    sprintsWon: 0,
    rescued: []
};
// Migrate old format
if (!Array.isArray(wrState.rescued)) wrState.rescued = [];

let sprint = {
    active: false,
    duration: 0,
    remaining: 0,
    target: 0,
    isCustom: false,
    intervalId: null
};

let selectedTierIdx = null;
let selectedBuddy = null;

function wrSave() { localStorage.setItem('wordRunnerData', JSON.stringify(wrState)); }

function countWords(text) {
    if (window.DPWordCount) return window.DPWordCount.countWordsText(text);
    if (!text.trim()) return 0;
    return text.trim().split(/\s+/).length;
}

function formatTime(s) {
    return `${Math.floor(s / 60).toString().padStart(2, '0')}:${(s % 60).toString().padStart(2, '0')}`;
}


function countRescuedInTier(tier) {
    let count = 0;
    for (let i = tier.buddyRange[0]; i <= tier.buddyRange[1]; i++) {
        if (wrState.rescued.includes(`buddy${i}.png`)) count++;
    }
    return count;
}

function projectInventory() {
    try {
        const dp = JSON.parse(localStorage.getItem('draftPunkData') || '{}');
        const p = dp.projects && dp.projects[dp.activeProjectId];
        return p && Array.isArray(p.inventory) ? p.inventory : [];
    } catch (e) { return []; }
}

function getRandomBuddyForTier(tier) {
    const available = [];
    for (let i = tier.buddyRange[0]; i <= tier.buddyRange[1]; i++) {
        const f = `buddy${i}.png`;
        if (!wrState.rescued.includes(f)) available.push(f);
    }
    if (available.length === 0) return null;
    // Chase a buddy this project doesn't have yet (some are found by words
    // written), so a rescue adds someone new to the binder whenever it can
    const inv = projectInventory();
    const fresh = available.filter(f => !inv.includes(f));
    if (fresh.length) return fresh[Math.floor(Math.random() * fresh.length)];
    return available[Math.floor(Math.random() * available.length)];
}

function updateBuddyProgress(words) {
    const pct = sprint.target > 0 ? Math.min(1, words / sprint.target) : 0;
    document.getElementById('wrCaptivityBar').style.width = Math.max(0, 100 - pct * 100) + '%';
    const grayscale = Math.round((1 - pct) * 100);
    const brightness = 0.4 + pct * 0.6;
    const glow = Math.round(pct * 20);
    const look = `grayscale(${grayscale}%) brightness(${brightness}) drop-shadow(0 0 ${glow}px var(--neon))`;
    document.getElementById('wrBuddySprite').style.filter = look;
    document.getElementById('runBuddy').style.filter = look;
}

function renderTierGrid() {
    const grid = document.getElementById('tierGrid');
    grid.innerHTML = WR_TIERS.map((tier, i) => {
        const rescued = countRescuedInTier(tier);
        const total = tier.buddyRange[1] - tier.buddyRange[0] + 1;
        const complete = rescued === total;
        const selected = selectedTierIdx === i;
        return `<div class="tier-card${selected ? ' selected' : ''}${complete ? ' complete' : ''}" onclick="selectTier(${i})">
            <div class="tier-duration">${tier.duration}<span style="font-size:0.75rem;color:var(--text-dim);"> MIN</span></div>
            <div class="tier-label">${tier.label.toUpperCase()}</div>
            <div class="tier-rescued">${rescued}/${total}</div>
        </div>`;
    }).join('');
}

// Who's been rescued from this tier, and who's still to find (silhouettes)
function renderTierShelf(tier) {
    const shelf = document.getElementById('tierShelf');
    let html = '';
    for (let i = tier.buddyRange[0]; i <= tier.buddyRange[1]; i++) {
        const f = `buddy${i}.png`;
        html += wrState.rescued.includes(f)
            ? `<li><button type="button" onclick="showRescued('${f}')" aria-label="${escHtml(DPBuddyReveal.info(f).name)}"><img src="buddies/${f}" alt=""></button></li>`
            : `<li class="bd-locked" aria-hidden="true"><img src="buddies/${f}" alt=""></li>`;
    }
    shelf.innerHTML = html;
}
window.showRescued = function(f) {
    DPBuddyReveal.show({ file: f, head: 'RESCUED', quiet: true, now: true, owned: projectInventory().includes(f) });
};

window.selectTier = function(idx) {
    if (sprint.active) return;
    selectedTierIdx = idx;
    const tier = WR_TIERS[idx];
    selectedBuddy = getRandomBuddyForTier(tier);

    const rescued = countRescuedInTier(tier);
    const total = tier.buddyRange[1] - tier.buddyRange[0] + 1;
    const allDone = rescued === total;

    document.getElementById('wrMissionName').innerText = tier.label.toUpperCase();
    document.getElementById('challengeDuration').innerText = tier.duration;
    document.getElementById('challengeTarget').innerText = tier.target.toLocaleString();
    document.getElementById('tierInfo').classList.remove('hidden');
    document.getElementById('tierBuddyStatus').innerText = allDone
        ? `ALL ${total} BUDDIES RESCUED FROM THIS TIER`
        : `${rescued} of ${total} buddies rescued`;
    renderTierShelf(tier);
    document.getElementById('wrRescuedLink').classList.add('hidden');

    if (selectedBuddy) {
        document.getElementById('wrBuddySprite').src = `buddies/${selectedBuddy}`;
    }
    document.getElementById('wrBuddySprite').style.filter = 'grayscale(100%) brightness(0.4)';
    document.getElementById('wrCaptivityBar').style.width = '100%';

    const btn = document.getElementById('startBtn');
    btn.disabled = false;
    btn.innerText = 'START SPRINT';

    renderTierGrid();
};

// ── Unsaved sprint text ───────────────────────────────────────────────────────
// Sprint words live only on this page until they're added to WRITE, so the
// page guards them: starting a new sprint or leaving asks first, and a copy is
// kept on this device as they're typed. If the page closes, reloads or
// crashes, the copy is put back the next time Word Runner opens.
let sprintSaved = false;
let sprintEditor = null;      // sprint-editor.js, set up when the page loads

function sprintWords()  { return sprintEditor.words(); }
function hasUnsavedSprint() { return !sprintSaved && !!sprintEditor && !sprintEditor.isEmpty(); }

// One kept copy per account on this device, so one writer's words are never
// shown to another. Words written before signing in stay with 'guest' until a
// signed-in writer on this device opens Word Runner.
const DRAFT_KEY = 'dpSprintDraft_';
let draftId = '';
let draftTimer = null;
function draftKeyNow() { return DRAFT_KEY + (localStorage.getItem('dpUserId') || 'guest'); }
function readDraft(key) {
    try { const d = JSON.parse(localStorage.getItem(key) || 'null'); return d && d.html ? d : null; } catch (e) { return null; }
}
function keepDraftSoon() { if (!draftTimer) draftTimer = setTimeout(keepDraft, 600); }
function keepDraft() {
    clearTimeout(draftTimer); draftTimer = null;
    if (sprintSaved || !sprintEditor || sprintEditor.isEmpty()) return;
    const note = document.getElementById('sprintKept');
    try {
        localStorage.setItem(draftKeyNow(), JSON.stringify({
            id: draftId, html: sprintEditor.html(), stats: sprintEditor.stats(), at: Date.now(),
            // A target already reached is honoured if the page closes before the end
            won: sprint.active && sprint.reached ? { custom: sprint.isCustom, target: sprint.target, buddy: sprint.isCustom ? null : selectedBuddy } : null
        }));
        note.textContent = 'KEPT ON THIS DEVICE';
    } catch (e) {
        note.textContent = 'NOT KEPT: DEVICE FULL';
    }
}
// Only ever removes the copy of the sprint in hand
function dropDraft() {
    clearTimeout(draftTimer); draftTimer = null;
    [draftKeyNow(), DRAFT_KEY + 'guest'].forEach(k => { const d = readDraft(k); if (d && d.id === draftId) localStorage.removeItem(k); });
}
function bringBackDraft() {
    let key = draftKeyNow(), d = readDraft(key);
    if (!d) { key = DRAFT_KEY + 'guest'; d = readDraft(key); }
    if (!d) return;
    draftId = d.id;
    sprintEditor.load(d.html, d.stats);
    setStage('after');
    showAfterSprintButtons();
    const note = document.getElementById('sprintSavedNote');
    const n = sprintWords();
    note.innerText = `Your last sprint (${n.toLocaleString()} word${n === 1 ? '' : 's'}) is still here. Add it to WRITE when you're ready.`;
    note.classList.remove('hidden');
    if (d.won) {
        sprint.isCustom = !!d.won.custom; sprint.target = d.won.target; sprint.reached = true;
        if (d.won.buddy) selectedBuddy = d.won.buddy;
        endSprint(true);
        keepDraft();                       // clears the win, so it's only given once
    }
}
window.addEventListener('pagehide', keepDraft);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') keepDraft(); });

// 'setup' (choose a sprint), 'running' (the editor fills the screen) or
// 'after' (the words, with ADD TO WRITE, above the sprint chooser)
function setStage(stage) {
    document.body.classList.toggle('wr-running', stage === 'running');
    document.body.classList.toggle('wr-after', stage === 'after');
    if (stage !== 'running') setFocus(false);
    document.getElementById('challengeSetup').classList.toggle('hidden', stage === 'running');
    document.getElementById('sprintControls').classList.toggle('hidden', stage !== 'running');
    document.getElementById('textareaSection').classList.toggle('hidden', stage === 'setup');
    if (stage !== 'running') window.scrollTo(0, 0);
}
function setFocus(on) {
    document.body.classList.toggle('wr-focus', on);
    const b = document.getElementById('runFocusBtn');
    b.textContent = on ? '✕ EXIT FOCUS' : '⛶ FOCUS';
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
}
window.toggleSprintFocus = function() { setFocus(!document.body.classList.contains('wr-focus')); sprintEditor.focus(); };

window.addEventListener('beforeunload', function(e) {
    if (sprint.active || hasUnsavedSprint()) { e.preventDefault(); e.returnValue = ''; }
});

// Buttons under the box: FINISH/ABANDON while a sprint runs; ADD TO WRITE and
// COPY TEXT once it has ended (whether won, missed or stopped).
function showAfterSprintButtons() {
    document.getElementById('abandonBtn').classList.add('hidden');
    document.getElementById('copyBtn').classList.remove('hidden');
    document.getElementById('addBtn').classList.toggle('hidden', sprintSaved || sprintWords() === 0);
}

window.startSprint = function() {
    if (hasUnsavedSprint()) {
        const n = sprintWords();
        if (!confirm(`Your last sprint (${n.toLocaleString()} word${n === 1 ? '' : 's'}) hasn't been added to WRITE.\n\nStart a new sprint and clear it?`)) return;
    }
    sprint.isCustom = document.getElementById('customToggle').checked;

    if (sprint.isCustom) {
        sprint.duration = parseInt(document.getElementById('durationSelect').value) * 60;
        sprint.target = parseInt(document.getElementById('customTarget').value) || 0;
        if (sprint.target <= 0) { alert('Please set a word target.'); return; }
    } else {
        if (selectedTierIdx === null) { alert('Please select a mission tier.'); return; }
        const tier = WR_TIERS[selectedTierIdx];
        sprint.duration = tier.duration * 60;
        sprint.target = tier.target;
    }

    sprint.remaining = sprint.duration;
    sprint.reached = false;
    sprint.active = true;
    sprintSaved = false;

    dropDraft();
    draftId = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    sprintEditor.setReadOnly(false);
    sprintEditor.load('');
    document.getElementById('sprintKept').textContent = '';
    const chasing = !sprint.isCustom && selectedBuddy;
    document.getElementById('runBuddy').classList.toggle('hidden', !chasing);
    if (chasing) document.getElementById('runBuddy').src = document.getElementById('wrBuddySprite').src = `buddies/${selectedBuddy}`;
    document.getElementById('sprintTargetDisplay').innerText = sprint.target.toLocaleString();
    document.getElementById('sprintWordCount').innerText = '0';
    document.getElementById('sprintBar').style.width = '0%';
    document.getElementById('timerDisplay').innerText = formatTime(sprint.remaining);
    document.getElementById('sprintSavedNote').classList.add('hidden');
    document.getElementById('sprintReachedNote').classList.add('hidden');

    updateBuddyProgress(0);

    setStage('running');
    const stopBtn = document.getElementById('abandonBtn');
    stopBtn.innerText = 'ABANDON';
    stopBtn.className = 'btn-secondary';
    stopBtn.classList.remove('hidden');
    document.getElementById('copyBtn').classList.add('hidden');
    document.getElementById('addBtn').classList.add('hidden');

    sprint.intervalId = setInterval(tick, 1000);
    sprintEditor.focus();
};

function tick() {
    sprint.remaining--;
    document.getElementById('timerDisplay').innerText = formatTime(sprint.remaining);

    if (sprint.remaining <= 0) {
        clearInterval(sprint.intervalId);
        sprint.active = false;
        endSprint(sprint.reached || sprintWords() >= sprint.target);
    } else if (sprint.remaining <= 5) {
        if (window.SFX) SFX.tick();
    }
}

function onSprintInput() {
    document.getElementById('sprintText').classList.toggle('is-empty', sprintEditor.isEmpty());
    keepDraftSoon();
    if (!sprint.active) { if (!sprintSaved) showAfterSprintButtons(); return; }
    const words = sprintWords();
    document.getElementById('sprintWordCount').innerText = words;
    document.getElementById('sprintBar').style.width = Math.min(100, (words / sprint.target) * 100) + '%';
    updateBuddyProgress(words);

    // Reaching the target no longer ends the sprint mid-sentence: the writer
    // can keep going to the end of the timer or finish now. Once reached,
    // the rescue is safe even if they later cut words.
    if (sprint.target > 0 && words >= sprint.target && !sprint.reached) {
        sprint.reached = true;
        const chasing = !sprint.isCustom && selectedBuddy;
        const note = document.getElementById('sprintReachedNote');
        note.innerText = (chasing ? 'BUDDY RESCUED. ' : 'TARGET HIT. ') + "KEEP GOING, OR FINISH WHEN YOU'RE READY.";
        note.classList.remove('hidden');
        const stopBtn = document.getElementById('abandonBtn');
        stopBtn.innerText = 'FINISH';
        stopBtn.className = 'btn-primary';
        if (chasing) {
            const b = document.getElementById('runBuddy');
            b.classList.remove('buddy-hop'); void b.offsetWidth; b.classList.add('buddy-hop');
        }
        keepDraft();
        if (window.SFX && SFX.addWords) SFX.addWords();
    }
}

function endSprint(won) {
    const words = sprintWords();

    setStage('after');
    showAfterSprintButtons();
    let rescuedNow = null;

    if (won) {
        wrState.sprintsWon++;

        let rescuedBuddy = null;
        if (!sprint.isCustom && selectedBuddy) {
            rescuedBuddy = rescuedNow = selectedBuddy;
            if (!wrState.rescued.includes(rescuedBuddy)) {
                wrState.rescued.push(rescuedBuddy);
            }
            // Add to Draft Punk project inventory
            const dpState = JSON.parse(localStorage.getItem('draftPunkData') || '{}');
            const _projId = dpState.activeProjectId;
            const _proj   = _projId && dpState.projects && dpState.projects[_projId];
            if (_proj && !Array.isArray(_proj.inventory)) _proj.inventory = [];
            if (_proj && !_proj.inventory.includes(rescuedBuddy)) {
                _proj.inventory.push(rescuedBuddy);
                localStorage.setItem('draftPunkData', JSON.stringify(dpState));
            }
        }

        wrSave();
        updateWRUI();

        document.getElementById('wrWinTitle').innerText = 'SPRINT COMPLETE!';
        document.getElementById('wrWinMessage').innerText = sprint.isCustom
            ? `${words.toLocaleString()} words written!`
            : `${words.toLocaleString()} words written.\nAll buddies in this tier already rescued!`;
        document.getElementById('wrAddToWriteBtn').style.display = words > 0 ? '' : 'none';
        if (rescuedBuddy) {
            // Who was rescued, and where to find them (buddy-reveal.js)
            DPBuddyReveal.show({
                file: rescuedBuddy, head: 'BUDDY RESCUED!', now: true,
                line: `${words.toLocaleString()} word${words === 1 ? '' : 's'} written.`,
                owned: projectInventory().includes(rescuedBuddy),
                action: words > 0 && !sprintSaved ? { label: '+ ADD TO WRITE', run: () => addSprintToWrite() } : null
            });
        } else {
            document.getElementById('wrWinOverlay').style.display = 'flex';
            if (window.SFX) SFX.sprintWon();
        }

        const app = document.querySelector('.app');
        app.classList.remove('app-shake');
        void app.offsetWidth;
        app.classList.add('app-shake');
    } else {
        // Missed the target: lead with what was written, and keep the way
        // into WRITE open so those words still count.
        const short = Math.max(0, sprint.target - words);
        const close = sprint.target > 0 && words >= sprint.target * 0.8;
        document.getElementById('wrFailTitle').innerText = close ? 'SO CLOSE' : "TIME'S UP";
        document.getElementById('wrFailWords').innerText = words.toLocaleString();
        document.getElementById('wrFailWordsLabel').innerText = words === 1 ? 'word' : 'words';
        document.getElementById('wrFailMessage').innerText = sprint.isCustom
            ? `${short.toLocaleString()} short of your target.`
            : `${short.toLocaleString()} short of the rescue. Your buddy will wait for you.`;
        document.getElementById('wrFailAddBtn').style.display = words > 0 ? '' : 'none';
        document.getElementById('wrFailOverlay').style.display = 'flex';
        if (window.SFX) SFX.sprintFailed();
        updateWRUI();
    }

    // Someone new to chase next time. After a miss, the same buddy waits.
    if (!sprint.isCustom && selectedTierIdx !== null) {
        if (won) selectedBuddy = getRandomBuddyForTier(WR_TIERS[selectedTierIdx]);
        renderTierGrid();
        renderTierShelf(WR_TIERS[selectedTierIdx]);
        const t = WR_TIERS[selectedTierIdx], got = countRescuedInTier(t), all = t.buddyRange[1] - t.buddyRange[0] + 1;
        document.getElementById('tierBuddyStatus').innerText = got === all
            ? `ALL ${all} BUDDIES RESCUED FROM THIS TIER` : `${got} of ${all} buddies rescued`;
    }
    // The buddy just rescued stays at the top of the page, in full colour
    if (rescuedNow) {
        const img = document.getElementById('wrBuddySprite');
        img.src = `buddies/${rescuedNow}`;
        img.style.filter = 'none';
        document.getElementById('wrCaptivityBar').style.width = '0%';
        document.getElementById('wrMissionName').innerText = 'RESCUED: ' + DPBuddyReveal.info(rescuedNow).name.toUpperCase();
        document.getElementById('wrRescuedLink').classList.remove('hidden');
    }
}

window.copySprintText = function() {
    const text = sprintEditor.text();
    navigator.clipboard.writeText(text).then(() => {
        const btn = document.getElementById('copyBtn');
        const original = btn.innerText;
        btn.innerText = 'COPIED!';
        setTimeout(() => { btn.innerText = original; }, 2000);
    });
};

// While running: ABANDON (asks first) or, once the target is reached,
// FINISH (ends as a win straight away). Either way the words stay in the box.
window.stopSprint = function() {
    if (!sprint.active) return;
    if (sprint.reached) {
        clearInterval(sprint.intervalId);
        sprint.active = false;
        endSprint(true);
        return;
    }
    if (!confirm('Stop this sprint?\n\nYour words stay here, and you can still add them to WRITE.')) return;
    clearInterval(sprint.intervalId);
    sprint.active = false;
    setStage(sprintEditor.isEmpty() ? 'setup' : 'after');
    showAfterSprintButtons();
    updateWRUI();
};

window.toggleCustom = function() {
    const isCustom = document.getElementById('customToggle').checked;
    document.getElementById('customSprintConfig').classList.toggle('hidden', !isCustom);
    document.getElementById('tierGridWrapper').classList.toggle('hidden', isCustom);
    document.getElementById('tierInfo').classList.toggle('hidden', isCustom || selectedTierIdx === null);

    const btn = document.getElementById('startBtn');
    if (isCustom) {
        btn.disabled = false;
        btn.innerText = 'START SPRINT';
        document.getElementById('wrMissionName').innerText = 'CUSTOM SPRINT';
        document.getElementById('wrBuddySprite').style.filter = 'grayscale(100%) brightness(0.4)';
    } else {
        if (selectedTierIdx === null) {
            btn.disabled = true;
            btn.innerText = 'SELECT A MISSION TO START';
        }
    }
};

window.closeWinOverlay  = function() { document.getElementById('wrWinOverlay').style.display  = 'none'; };
window.closeFailOverlay = function() { document.getElementById('wrFailOverlay').style.display = 'none'; };

// ── Add the sprint to WRITE ───────────────────────────────────────────────────
// The writer chooses: a new chapter at the end of the project (the default),
// or the end of an existing chapter, after its last line. Nothing already
// written is changed either way. The words then wait in WRITE like any new
// writing and reach the tracker (XP, streak, leaderboard) at the next
// SYNC AND SAVE.
const SPRINT_INBOX_KEY = 'dpSprintInbox';

function sprintTitle() {
    const dateStr = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }).toUpperCase();
    return 'Sprint — ' + dateStr;
}
function sprintStatsFor() { return { ...sprintEditor.stats(), words: sprintWords() }; }
function escHtml(t) { return String(t || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

// This project's chapters, for the chooser: this device's copy, or (signed
// in, nothing on this device) the cloud's list. Titles only are used here.
async function chaptersForChooser(projId) {
    const here = window.DPChapterStore && window.DPChapterStore.readFor(projId);
    let list = here ? here.chapters : null;
    if ((!list || !list.length) && window.pullWritingFromCloud && localStorage.getItem('dpUserId')) {
        try { list = await window.pullWritingFromCloud(projId); } catch (e) { list = null; }
    }
    return (list || []).filter(c => c && c.id).slice().sort((x, y) => (x.order || 0) - (y.order || 0));
}

window.addSprintToWrite = async function() {
    if (sprintSaved || sprintEditor.isEmpty()) return;
    const dpData = JSON.parse(localStorage.getItem('draftPunkData') || '{}');
    const projId = dpData.activeProjectId;
    if (!projId) { alert('Open a project first, then add your sprint to WRITE.'); return; }

    const chapters = await chaptersForChooser(projId);
    if (!chapters.length) { addSprintAsNewChapter(projId); return; }

    closeWinOverlay(); closeFailOverlay();
    const sel = document.getElementById('wrPlaceChapter');
    sel.innerHTML = chapters.map(c => `<option value="${escHtml(c.id)}">${escHtml(c.title || 'Untitled chapter')}</option>`).join('');
    sel.value = chapters[chapters.length - 1].id;
    document.querySelector('input[name="wrPlace"][value="new"]').checked = true;
    sel.disabled = true;
    document.getElementById('wrPlaceOverlay').style.display = 'flex';
};

window.onPlaceChange = function() {
    document.getElementById('wrPlaceChapter').disabled =
        !document.querySelector('input[name="wrPlace"][value="end"]').checked;
};
window.closePlaceOverlay = function() { document.getElementById('wrPlaceOverlay').style.display = 'none'; };

window.confirmPlace = function() {
    const projId = (JSON.parse(localStorage.getItem('draftPunkData') || '{}')).activeProjectId;
    if (sprintEditor.isEmpty() || !projId || sprintSaved) { closePlaceOverlay(); return; }
    const toEnd = document.querySelector('input[name="wrPlace"][value="end"]').checked;
    closePlaceOverlay();
    if (!toEnd) { addSprintAsNewChapter(projId); return; }
    const sel = document.getElementById('wrPlaceChapter');
    queueSprintForChapterEnd(projId, sel.value, sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].text : '');
};

function sprintAdded(msg) {
    sprintSaved = true;
    sprintEditor.setReadOnly(true);
    dropDraft();                           // the words are in WRITE (or queued for it) now
    document.getElementById('sprintKept').textContent = '';
    document.getElementById('wrWinMessage').innerText = msg;
    document.getElementById('wrFailMessage').innerText = msg;
    document.getElementById('wrAddToWriteBtn').style.display = 'none';
    document.getElementById('wrFailAddBtn').style.display = 'none';
    const note = document.getElementById('sprintSavedNote');
    note.innerText = '✓ ' + msg;
    note.classList.remove('hidden');
    showAfterSprintButtons();
}

// New chapter at the end of the project. If this device's open copy is a
// different project's, chapter-store.js sets that aside first: nothing is
// written over.
function addSprintAsNewChapter(projId) {
    const ch = {
        id:        'ch_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        title:     sprintTitle(),
        wordCount: sprintWords(),
        content:   sprintEditor.html(),
        updatedAt: Date.now()
    };
    const here = window.DPChapterStore.readFor(projId);
    const writingData = here ? { ...here, projectId: projId, chapters: here.chapters.slice() } : { projectId: projId, chapters: [] };
    ch.order = writingData.chapters.length;
    writingData.chapters.push(ch);
    const res = window.DPChapterStore.writeMain(writingData, localStorage,
        () => { if (window.DPEvidence && window.DPEvidence.dropLocal) window.DPEvidence.dropLocal(); });
    if (!res.ok) {
        alert("Draft Punk couldn't save this sprint on this device (storage is full). Your words are still in the box: use COPY TEXT to keep them safe.");
        return;
    }
    if (window.DPEvidence) {
        try { window.DPEvidence.recordSprint(ch.id, projId, '', sprintStatsFor(), true); }
        catch (e) { console.warn('Writing Record:', e); }
    }
    // Push to cloud immediately — writingData is not in DATA_KEYS so the normal
    // schedulePush path won't do it, and sign-out before visiting Write would lose it.
    if (window.pushWritingChapterToCloud) {
        window.pushWritingChapterToCloud({ ...ch, projectId: projId })
            .catch(e => console.warn('Sprint chapter cloud push failed:', e));
    }
    sprintAdded(`${ch.wordCount.toLocaleString()} words added to WRITE as "${ch.title}". Press SYNC AND SAVE there to add them to your tracker.`);
}

// End of an existing chapter: WRITE does the adding (write.js,
// applySprintAppends), where the chapter's newest text is in hand and its
// earlier text goes into version history first. So queue it and go there.
function queueSprintForChapterEnd(projId, chapterId, chapterTitle) {
    const entry = {
        id: 'sp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        mode: 'append', projectId: projId, chapterId,
        html: sprintEditor.html(), fallbackTitle: sprintTitle(),
        stats: sprintStatsFor(), addedAt: Date.now()
    };
    try {
        let inbox = [];
        try { inbox = JSON.parse(localStorage.getItem(SPRINT_INBOX_KEY) || '[]'); } catch (e) { inbox = []; }
        if (!Array.isArray(inbox)) inbox = [];
        inbox.push(entry);
        localStorage.setItem(SPRINT_INBOX_KEY, JSON.stringify(inbox));
    } catch (e) {
        alert("Draft Punk couldn't save this sprint on this device (storage is full). Your words are still in the box: use COPY TEXT to keep them safe.");
        return;
    }
    sprintAdded(`${sprintWords().toLocaleString()} words going to the end of "${chapterTitle}".`);
    location.href = 'write.html';
}

function updateWRUI() {
    if (window.updateSidebar) window.updateSidebar();

    if (!sprint.active) {
        document.getElementById('wrCaptivityBar').style.width = '100%';
        document.getElementById('wrBuddySprite').style.filter = 'grayscale(100%) brightness(0.4)';
    }

    renderTierGrid();
}

// ── The editor ───────────────────────────────────────────────────────────────
// Text size is the same setting as WRITE's
const WR_SIZES = { sm: ['0.82rem', '1.6'], md: ['1.05rem', '1.7'], lg: ['1.5rem', '1.8'] };
window.setSprintFont = function(size) {
    const s = WR_SIZES[size] ? size : 'md', el = document.getElementById('sprintText');
    try { localStorage.setItem('writeFontSize', s); } catch (e) { /* not essential */ }
    el.style.fontSize = WR_SIZES[s][0];
    el.style.lineHeight = WR_SIZES[s][1];
    document.querySelectorAll('#sprintToolbar [data-size]').forEach(b => b.classList.toggle('active', b.dataset.size === s));
};

// The space above an on-screen keyboard, so the editor never sits behind it
function fitScreen() {
    const vv = window.visualViewport;
    document.documentElement.style.setProperty('--wr-h', Math.round(vv ? vv.height : window.innerHeight) + 'px');
}
if (window.visualViewport) window.visualViewport.addEventListener('resize', fitScreen);
window.addEventListener('resize', fitScreen);

document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape' && document.body.classList.contains('wr-focus')) setFocus(false);
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); keepDraft(); }
});

function setUpEditor() {
    const bar = document.getElementById('sprintToolbar'), el = document.getElementById('sprintText');
    sprintEditor = DPSprintEditor.create(el, {
        onChange: onSprintInput,
        onHistory(canUndo, canRedo) {
            bar.querySelector('[data-do="undo"]').disabled = !canUndo;
            bar.querySelector('[data-do="redo"]').disabled = !canRedo;
            el.classList.toggle('is-empty', !(el.textContent || '').trim());
        }
    });
    // Pressing a tool keeps the caret where it is
    bar.addEventListener('pointerdown', e => { if (e.target.closest('button')) e.preventDefault(); });
    bar.addEventListener('mousedown', e => { if (e.target.closest('button')) e.preventDefault(); });
    bar.addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.size) setSprintFont(b.dataset.size);
        else if (b.dataset.do === 'undo') sprintEditor.undo();
        else if (b.dataset.do === 'redo') sprintEditor.redo();
        else if (b.dataset.do) sprintEditor.format(b.dataset.do);
    });
    setSprintFont(localStorage.getItem('writeFontSize') || 'md');
}

window.addEventListener('load', function() {
    fitScreen();
    setUpEditor();
    updateWRUI();
    bringBackDraft();
});
