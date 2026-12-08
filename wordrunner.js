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

function getRandomBuddyForTier(tier) {
    const available = [];
    for (let i = tier.buddyRange[0]; i <= tier.buddyRange[1]; i++) {
        const f = `buddy${i}.png`;
        if (!wrState.rescued.includes(f)) available.push(f);
    }
    if (available.length === 0) return null;
    return available[Math.floor(Math.random() * available.length)];
}

function updateBuddyProgress(words) {
    const pct = sprint.target > 0 ? Math.min(1, words / sprint.target) : 0;
    document.getElementById('wrCaptivityBar').style.width = Math.max(0, 100 - pct * 100) + '%';
    const grayscale = Math.round((1 - pct) * 100);
    const brightness = 0.4 + pct * 0.6;
    const glow = Math.round(pct * 20);
    document.getElementById('wrBuddySprite').style.filter =
        `grayscale(${grayscale}%) brightness(${brightness}) drop-shadow(0 0 ${glow}px var(--neon))`;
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
// Sprint words live only in the box on this page until they're added to
// WRITE, so the page guards them: starting a new sprint or leaving asks first.
let sprintSaved = false;

function sprintTextEl() { return document.getElementById('sprintText'); }
function sprintWords()  { return countWords(sprintTextEl().value); }
function hasUnsavedSprint() { return !sprintSaved && sprintTextEl().value.trim().length > 0; }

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

    const box = sprintTextEl();
    box.value = '';
    box.readOnly = false;
    resetSprintStats();
    document.getElementById('sprintTargetDisplay').innerText = sprint.target.toLocaleString();
    document.getElementById('sprintWordCount').innerText = '0';
    document.getElementById('sprintBar').style.width = '0%';
    document.getElementById('timerDisplay').innerText = formatTime(sprint.remaining);
    document.getElementById('sprintSavedNote').classList.add('hidden');
    document.getElementById('sprintReachedNote').classList.add('hidden');

    updateBuddyProgress(0);

    document.getElementById('challengeSetup').classList.add('hidden');
    document.getElementById('sprintControls').classList.remove('hidden');
    document.getElementById('textareaSection').classList.remove('hidden');
    const stopBtn = document.getElementById('abandonBtn');
    stopBtn.innerText = 'ABANDON SPRINT';
    stopBtn.className = 'btn-secondary';
    stopBtn.classList.remove('hidden');
    document.getElementById('copyBtn').classList.add('hidden');
    document.getElementById('addBtn').classList.add('hidden');

    sprint.intervalId = setInterval(tick, 1000);
    box.focus();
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

window.onSprintInput = function() {
    if (!sprint.active) return;
    const words = sprintWords();
    document.getElementById('sprintWordCount').innerText = words;
    document.getElementById('sprintBar').style.width = Math.min(100, (words / sprint.target) * 100) + '%';
    updateBuddyProgress(words);

    // Reaching the target no longer ends the sprint mid-sentence: the writer
    // can keep going to the end of the timer or finish now. Once reached,
    // the rescue is safe even if they later cut words.
    if (sprint.target > 0 && words >= sprint.target && !sprint.reached) {
        sprint.reached = true;
        document.getElementById('sprintReachedNote').classList.remove('hidden');
        const stopBtn = document.getElementById('abandonBtn');
        stopBtn.innerText = 'FINISH SPRINT';
        stopBtn.className = 'btn-primary';
        if (window.SFX && SFX.addWords) SFX.addWords();
    }
};

function endSprint(won) {
    const words = sprintWords();

    document.getElementById('sprintControls').classList.add('hidden');
    document.getElementById('challengeSetup').classList.remove('hidden');
    showAfterSprintButtons();

    if (won) {
        wrState.sprintsWon++;

        let rescuedBuddy = null;
        if (!sprint.isCustom && selectedBuddy) {
            rescuedBuddy = selectedBuddy;
            if (!wrState.rescued.includes(rescuedBuddy)) {
                wrState.rescued.push(rescuedBuddy);
            }
            // Add to Draft Punk project inventory
            const dpState = JSON.parse(localStorage.getItem('draftPunkData') || '{}');
            const _projId = dpState.activeProjectId;
            const _proj   = _projId && dpState.projects && dpState.projects[_projId];
            if (_proj && !_proj.inventory.includes(rescuedBuddy)) {
                _proj.inventory.push(rescuedBuddy);
                localStorage.setItem('draftPunkData', JSON.stringify(dpState));
            }
        }

        wrSave();
        updateWRUI();

        document.getElementById('wrWinTitle').innerText = sprint.isCustom ? 'SPRINT COMPLETE!' : 'BUDDY RESCUED!';
        document.getElementById('wrRescuedSprite').src = rescuedBuddy ? `buddies/${rescuedBuddy}` : '';
        document.getElementById('wrRescuedSprite').style.display = rescuedBuddy ? 'block' : 'none';
        document.getElementById('wrWinMessage').innerText = sprint.isCustom
            ? `${words.toLocaleString()} words written!`
            : rescuedBuddy
                ? `${words.toLocaleString()} words written.`
                : `${words.toLocaleString()} words written.\nAll buddies in this tier already rescued!`;
        document.getElementById('wrAddToWriteBtn').style.display = words > 0 ? '' : 'none';
        document.getElementById('wrWinOverlay').style.display = 'flex';
        if (window.SFX) SFX.sprintWon();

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

    // Pick a fresh buddy preview for next sprint
    if (!sprint.isCustom && selectedTierIdx !== null) {
        selectedBuddy = getRandomBuddyForTier(WR_TIERS[selectedTierIdx]);
        renderTierGrid();
    }
}

window.copySprintText = function() {
    const text = sprintTextEl().value;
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
    document.getElementById('sprintControls').classList.add('hidden');
    document.getElementById('challengeSetup').classList.remove('hidden');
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

function sprintHtml(text) {
    return text.split('\n').map(line => {
        const safe = line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        return safe ? `<p>${safe}</p>` : '<p><br></p>';
    }).join('');
}
function sprintTitle() {
    const dateStr = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }).toUpperCase();
    return 'Sprint — ' + dateStr;
}
function sprintStatsFor(text) { return { ...sprintStats, words: countWords(text) }; }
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
    if (sprintSaved) return;
    const text = sprintTextEl().value.trim();
    if (!text) return;
    const dpData = JSON.parse(localStorage.getItem('draftPunkData') || '{}');
    const projId = dpData.activeProjectId;
    if (!projId) { alert('Open a project first, then add your sprint to WRITE.'); return; }

    const chapters = await chaptersForChooser(projId);
    if (!chapters.length) { addSprintAsNewChapter(projId, text); return; }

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
    const text = sprintTextEl().value.trim();
    const projId = (JSON.parse(localStorage.getItem('draftPunkData') || '{}')).activeProjectId;
    if (!text || !projId || sprintSaved) { closePlaceOverlay(); return; }
    const toEnd = document.querySelector('input[name="wrPlace"][value="end"]').checked;
    closePlaceOverlay();
    if (!toEnd) { addSprintAsNewChapter(projId, text); return; }
    const sel = document.getElementById('wrPlaceChapter');
    queueSprintForChapterEnd(projId, sel.value, sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].text : '', text);
};

function sprintAdded(msg) {
    sprintSaved = true;
    sprintTextEl().readOnly = true;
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
function addSprintAsNewChapter(projId, text) {
    const ch = {
        id:        'ch_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        title:     sprintTitle(),
        wordCount: countWords(text),
        content:   sprintHtml(text),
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
        try { window.DPEvidence.recordSprint(ch.id, projId, '', sprintStatsFor(text), true); }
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
function queueSprintForChapterEnd(projId, chapterId, chapterTitle, text) {
    const entry = {
        id: 'sp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        mode: 'append', projectId: projId, chapterId,
        html: sprintHtml(text), fallbackTitle: sprintTitle(),
        stats: sprintStatsFor(text), addedAt: Date.now()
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
    sprintAdded(`${countWords(text).toLocaleString()} words going to the end of "${chapterTitle}".`);
    location.href = 'write.html';
}

function updateWRUI() {
    if (window.updateSidebar) window.updateSidebar();

    if (!sprint.active) {
        document.getElementById('wrCaptivityBar').style.width = '100%';
        if (!selectedTierIdx !== null) {
            document.getElementById('wrBuddySprite').style.filter = 'grayscale(100%) brightness(0.4)';
        }
    }

    renderTierGrid();
}

window.onload = function() { updateWRUI(); };

// ── Writing Record: measure the sprint box as it's written ───────────────────
// Characters typed, pasted and deleted, each paste (time and size, never
// the text), and the minutes with writing in them. Line breaks aren't
// counted, matching how chapters are measured in WRITE.
let sprintStats = null, sprintLastLen = 0, sprintPendingPaste = null;
function boxLen() { return sprintTextEl().value.replace(/\n/g, '').length; }
function resetSprintStats() {
    sprintStats = { typed: 0, pasted: 0, deleted: 0, pastes: [], minutes: [] };
    sprintLastLen = 0;
    sprintPendingPaste = null;
}
resetSprintStats();
document.addEventListener('paste', function(e) {
    if (!e.target || e.target.id !== 'sprintText') return;
    const t = (e.clipboardData || window.clipboardData).getData('text/plain') || '';
    sprintPendingPaste = { c: t.replace(/\n/g, '').length, w: countWords(t) };
}, true);
document.addEventListener('input', function(e) {
    if (!e.target || e.target.id !== 'sprintText' || e.target.readOnly) return;
    const now = Date.now(), len = boxLen(), delta = len - sprintLastLen;
    sprintLastLen = len;
    const p = sprintPendingPaste; sprintPendingPaste = null;
    const inserted = p ? p.c : Math.max(delta, 0);
    const removed  = Math.max(0, inserted - delta);
    if (inserted > 0) {
        if (p) { sprintStats.pasted += inserted; sprintStats.pastes.push({ t: now, c: inserted, w: p.w }); }
        else sprintStats.typed += inserted;
    }
    if (removed > 0) sprintStats.deleted += removed;
    const m = Math.floor(now / 60000);
    if (sprintStats.minutes[sprintStats.minutes.length - 1] !== m) sprintStats.minutes.push(m);
}, true);
