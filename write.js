(function() {
    const _dp = JSON.parse(localStorage.getItem('draftPunkData') || '{}');
    const _ok = _dp.activeProjectId && _dp.projects && _dp.projects[_dp.activeProjectId] && _dp.projects[_dp.activeProjectId].active;
    if (!_ok) window.location.replace('index.html');
})();

// ── State ─────────────────────────────────────────────────────────────────────
let currentFontSize  = localStorage.getItem('writeFontSize') || 'md';
let writingData      = null;
let activeProjectId  = null;

function init() {
    const dpData = JSON.parse(localStorage.getItem('draftPunkData') || '{}');
    activeProjectId  = dpData.activeProjectId;
    const proj       = dpData.projects && dpData.projects[activeProjectId];
    const title      = (proj && proj.title) || 'PROJECT';

    document.getElementById('writeProjectTitle').textContent = title;

    // This project's chapters on this device: the open copy, or the copy set
    // aside when another project was opened (chapter-store.js). Saving never
    // writes over another project's chapters: they are set aside first.
    const here = window.DPChapterStore.readFor(activeProjectId);
    let promote = false;
    if (here) {
        writingData = { ...here, projectId: activeProjectId };
        let raw = null;
        try { raw = JSON.parse(localStorage.getItem('writingData') || 'null'); } catch (e) { raw = null; }
        promote = !(raw && raw.projectId === activeProjectId);
    } else {
        // Nothing on this device for this project yet. Signed-in writers'
        // chapters arrive from the cloud (dpAuthChanged).
        writingData = { projectId: activeProjectId, chapters: [] };
    }
    if (promote) saveMeta();

    takeSprintInbox();

    recountChapters();
    reconcileSyncLedger();
    renderAll();
    updateFooter();

    // Intercept paste on any write-area — strip all formatting, insert plain text
    const list = document.getElementById('writeChapterList');
    if (list) {
        list.addEventListener('paste', function(e) {
            // The paste lands in a paragraph inside the chapter far more often
            // than on the chapter box itself (Dec 2026 fix: those pastes used
            // to skip this handler and keep their formatting)
            const ed = e.target && e.target.closest && e.target.closest('.write-area');
            if (!ed) return;
            e.preventDefault();
            const text = (e.clipboardData || window.clipboardData).getData('text/plain');
            const id   = ed.id.replace('cheditor_', '');
            const clip = findMoveClip(text);
            if (clip) { pasteMovedText(id, text, clip); return; }
            if (window.DPEvidence) window.DPEvidence.notePaste(id, text);
            document.execCommand('insertText', false, text);
        }, true);
        list.addEventListener('copy', e => noteMoveClip(e, false), true);
        list.addEventListener('cut',  e => noteMoveClip(e, true),  true);
        list.addEventListener('beforeinput', onEditorBeforeInput, true);
    }
}

// ── Word Runner sprints waiting for this project ──────────────────────────────
// When a sprint is added while this device holds a different project's
// chapters, Word Runner leaves those alone and queues the sprint here
// (wordrunner.js). Each queued sprint is added as a new chapter at the end of
// its own project. An entry is only cleared once its chapter is safely in
// this project's chapters, so a sprint can't be dropped on the way.
function takeSprintInbox() {
    let inbox;
    try { inbox = JSON.parse(localStorage.getItem('dpSprintInbox') || '[]'); } catch (e) { return; }
    if (!Array.isArray(inbox) || !inbox.length) return;
    const have = new Set(writingData.chapters.map(c => c.id));
    let added = false;
    inbox.forEach(item => {
        if (!item || item.mode === 'append') return;        // handled by applySprintAppends
        if (item.projectId !== activeProjectId || !item.chapter || !item.chapter.id) return;
        if (have.has(item.chapter.id)) return;
        writingData.chapters.push({ ...item.chapter, order: writingData.chapters.length });
        have.add(item.chapter.id);
        added = true;
    });
    const saved = added ? saveMeta() : true;
    const keep = inbox.filter(item => !(item && item.mode !== 'append' && item.projectId === activeProjectId
                                        && saved && item.chapter && have.has(item.chapter.id)));
    try {
        if (keep.length) localStorage.setItem('dpSprintInbox', JSON.stringify(keep));
        else localStorage.removeItem('dpSprintInbox');
    } catch (e) { /* leave the inbox as it was */ }
}

// ── Word Runner sprints added to the END of an existing chapter ──────────────
// Word Runner queues these (mode 'append') and opens WRITE, which adds them
// here, where the project's chapters are current: for signed-in writers only
// after the cloud copy has been combined with this device's (dpAuthChanged),
// so the sprint goes after the newest text, never onto an old copy.
//
// The sprint only ever goes after the chapter's last line: nothing already
// written is changed. The chapter's text before the sprint is kept in
// version history first. If the chapter has since been deleted, the sprint
// becomes a new chapter instead, so its words are never dropped.
let applyingSprints = false;
async function applySprintAppends() {
    if (applyingSprints) return;
    let inbox;
    try { inbox = JSON.parse(localStorage.getItem('dpSprintInbox') || '[]'); } catch (e) { return; }
    if (!Array.isArray(inbox)) return;
    const mine = inbox.filter(it => it && it.mode === 'append' && it.projectId === activeProjectId && it.html);
    if (!mine.length) return;
    applyingSprints = true;
    const done = [], landed = [];
    try {
        for (const it of mine) {
            const html = sanitizeHtml(it.html);
            let ch = writingData.chapters.find(c => c.id === it.chapterId);
            let isNew = false;
            if (ch && (ch.content || '').endsWith(html)) { done.push(it.id); landed.push(ch); continue; }  // already added
            if (!ch) {
                ch = { id: makeId(), title: it.fallbackTitle || 'Sprint', order: writingData.chapters.length,
                       wordCount: 0, content: '', updatedAt: Date.now() };
                writingData.chapters.push(ch);
                isNew = true;
            }
            const before = ch.content || '';
            if (!isNew && before && window.DPVersions && window.DPVersions.saveBeforeSync) {
                try { await window.DPVersions.saveBeforeSync(ch.id, before, activeProjectId); }
                catch (e) { console.warn('Version before sprint not saved:', e); }
            }
            const prev = { content: ch.content, wordCount: ch.wordCount, updatedAt: ch.updatedAt };
            ch.content   = before + html;
            ch.wordCount = countWords(ch.content);   // new words wait for SYNC AND SAVE (syncedWords unchanged)
            ch.updatedAt = Date.now();
            if (!saveMeta()) {
                // Couldn't save on this device: undo, keep it queued, try again later
                if (isNew) writingData.chapters = writingData.chapters.filter(c => c !== ch);
                else Object.assign(ch, prev);
                break;
            }
            done.push(it.id);
            landed.push(ch);
            if (window.DPEvidence && window.DPEvidence.recordSprint) {
                try {
                    const tmp = document.createElement('div'); tmp.innerHTML = before;
                    window.DPEvidence.recordSprint(ch.id, activeProjectId, tmp.textContent || '', it.stats || {}, isNew);
                } catch (e) { console.warn('Writing Record:', e); }
            }
            if (typeof scheduleCloudSave === 'function') scheduleCloudSave(ch);
        }
    } finally {
        applyingSprints = false;
    }
    if (done.length) {
        try {
            const now = JSON.parse(localStorage.getItem('dpSprintInbox') || '[]');
            const keep = (Array.isArray(now) ? now : []).filter(it => !(it && done.includes(it.id)));
            if (keep.length) localStorage.setItem('dpSprintInbox', JSON.stringify(keep));
            else localStorage.removeItem('dpSprintInbox');
        } catch (e) { /* the content check above stops a second add */ }
    }
    if (landed.length) {
        recountChapters();
        reconcileSyncLedger();
        renderAll();
        updateFooter();
        // Show where the sprint went: open the chapter at its new last line
        const last = landed[landed.length - 1];
        const el = document.getElementById('chap_' + last.id);
        if (el) el.classList.add('open');
        setTimeout(() => {
            const ed = document.getElementById('cheditor_' + last.id);
            if (ed) ed.scrollIntoView({ behavior: 'smooth', block: 'end' });
        }, 80);
        const st = document.getElementById('writeSaveStatus');
        if (st) {
            st.textContent = `SPRINT ADDED TO THE END OF "${(last.title || '').toUpperCase()}"`;
            st.style.color = 'var(--green-ink)';
            setTimeout(() => { if (st.textContent.indexOf('SPRINT ADDED') === 0) st.textContent = ''; }, 6000);
        }
    } else if (mine.length && done.length < mine.length) {
        setSaveStatus('device-full');
    }
}
function sprintAppendsWaiting() {
    try {
        const inbox = JSON.parse(localStorage.getItem('dpSprintInbox') || '[]');
        return Array.isArray(inbox) && inbox.some(it => it && it.mode === 'append' && it.projectId === activeProjectId);
    } catch (e) { return false; }
}

// Returns true if this device's copy was saved.
function saveMeta() {
    // If browser storage is full, free the Writing Record's local copy (backed
    // up to the cloud for signed-in writers) and try again: the chapter text
    // matters most. Either way, carry on so the cloud save still happens.
    const res = window.DPChapterStore.writeMain(writingData, localStorage,
        () => { if (window.DPEvidence) window.DPEvidence.dropLocal(); });
    if (!res.ok) {
        console.error('Local save failed (storage full):', res.reason);
        if (typeof setSaveStatus === 'function') setSaveStatus('device-full');
    }
    return res.ok;
}

function makeId() {
    return 'ch_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
}

function escapeAttr(str) {
    return (str || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ── Chapter management ────────────────────────────────────────────────────────
window.addChapter = function() {
    const num = writingData.chapters.length + 1;
    const ch  = {
        id:        makeId(),
        title:     'Chapter ' + num,
        order:     writingData.chapters.length,
        wordCount: 0,
        content:   '',
        updatedAt: Date.now()
    };
    writingData.chapters.push(ch);
    saveMeta();
    renderAll();
    // Expand and focus the new chapter
    const el = document.getElementById('chap_' + ch.id);
    if (el) el.classList.add('open');
    setTimeout(() => {
        const editor = document.getElementById('cheditor_' + ch.id);
        if (editor) editor.focus();
    }, 50);
};

window.deleteChapter = function(id) {
    const ch = writingData.chapters.find(c => c.id === id);
    if (!ch) return;
    const canRestore = !!window.DPVersions;
    if (!confirm('Delete "' + ch.title + '"?' + (canRestore
        ? '\n\nYou can bring it back from RECENTLY DELETED at the bottom of this page.'
        : ' This cannot be undone.'))) return;
    if (window.DPVersions) window.DPVersions.saveDeleted(id, ch.content || '', activeProjectId, ch.title);
    writingData.chapters = writingData.chapters.filter(c => c.id !== id);
    writingData.chapters.forEach((c, i) => c.order = i);
    saveMeta();
    scheduleOrderSave();
    // Its counted words leave the ledger (the tracker total itself is unchanged)
    if (ch.syncedWords) {
        const dpData = JSON.parse(localStorage.getItem('draftPunkData') || '{}');
        const proj   = dpData.projects && dpData.projects[activeProjectId];
        if (proj && proj.writeWords !== undefined) {
            proj.writeWords = Math.max(0, proj.writeWords - ch.syncedWords);
            localStorage.setItem('draftPunkData', JSON.stringify(dpData));
        }
    }
    if (window.deleteWritingChapterFromCloud) window.deleteWritingChapterFromCloud(id);
    if (window.DPEvidence) {
        // If text was moved out of this chapter, its Writing Record goes with
        // that text (to the chapter that received most of it) rather than
        // disappearing, so where the text first came from stays on record.
        const target = window.DPEvidence.foldTargetFor && window.DPEvidence.foldTargetFor(id, writingData.chapters.map(c => c.id));
        const tch = target && writingData.chapters.find(c => c.id === target);
        if (tch) {
            const tmp = document.createElement('div'); tmp.innerHTML = tch.content || '';
            window.DPEvidence.foldInto(id, target, activeProjectId, tmp.textContent || '');
        } else {
            window.DPEvidence.removeChapter(id);
        }
    }
    renderAll();
    updateFooter();
};

window.moveChapter = function(id, delta) {
    const idx    = writingData.chapters.findIndex(c => c.id === id);
    const newIdx = idx + delta;
    if (idx === -1 || newIdx < 0 || newIdx >= writingData.chapters.length) return;
    [writingData.chapters[idx], writingData.chapters[newIdx]] =
        [writingData.chapters[newIdx], writingData.chapters[idx]];
    chaptersReordered();
};

window.promptMoveChapter = function(id) {
    const total = writingData.chapters.length;
    const ch    = writingData.chapters.find(c => c.id === id);
    if (!ch) return;
    const input = prompt(`Move "${ch.title}" to position (1–${total}):`, ch.order + 1);
    if (input === null) return;
    const newPos = parseInt(input);
    if (isNaN(newPos) || newPos < 1 || newPos > total) return;
    const fromIdx = writingData.chapters.findIndex(c => c.id === id);
    const toIdx   = newPos - 1;
    if (fromIdx === toIdx) return;
    const [removed] = writingData.chapters.splice(fromIdx, 1);
    writingData.chapters.splice(toIdx, 0, removed);
    chaptersReordered();
};

// ── Moving your own text (Dec 2026) ──────────────────────────────────────────
// Text cut or copied from a chapter and pasted into a chapter of the same
// project is the writer's own text moving, not new writing and not a paste:
//   • Writing Record: logged as a move, not as typed or pasted (it was
//     counted once, where it first arrived), and a cut that became a move is
//     not counted as deleted.
//   • Tracker: words already on the tracker stay counted, so moving them
//     never offers them again; words not yet added stay waiting to be added.
// Recognising a move: when text is cut or copied in a chapter, a fingerprint
// of it (never the text) is kept for this browser tab. A paste whose text
// has the same fingerprint is a move. Anything else is a paste, as before.
const MOVE_CLIPS_KEY = 'dpMoveClips';
const MOVE_CLIPS_MAX = 20;
const moveClipSteps  = {};      // clip id -> the cut's undo step (this page only)

function moveFingerprint(text) {
    const t = String(text || '').replace(/\s+/g, '');
    let h = 0x811c9dc5;
    for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return t.length ? t.length + ':' + h.toString(36) : '';
}
function readMoveClips() {
    try { const a = JSON.parse(sessionStorage.getItem(MOVE_CLIPS_KEY) || '[]'); return Array.isArray(a) ? a : []; }
    catch (e) { return []; }
}
function writeMoveClips(list) {
    try { sessionStorage.setItem(MOVE_CLIPS_KEY, JSON.stringify(list.slice(-MOVE_CLIPS_MAX))); } catch (e) { /* not essential */ }
}
function countTextWords(text) {
    return window.DPWordCount ? window.DPWordCount.countWordsText(text) : 0;
}

// Copy or cut inside a chapter: remember what was taken, and from where
function noteMoveClip(e, isCut) {
    try {
        const sel = window.getSelection();
        if (!sel || !sel.rangeCount || sel.isCollapsed) return;
        const ed = e.target && e.target.closest && e.target.closest('.write-area');
        const r  = sel.getRangeAt(0);
        if (!ed || !ed.contains(r.startContainer) || !ed.contains(r.endContainer)) return;
        const text = sel.toString();
        const fp = moveFingerprint(text);
        if (!fp) return;
        const from = ed.id.replace('cheditor_', '');
        const ch = writingData.chapters.find(c => c.id === from);
        if (!ch) return;
        const words = countTextWords(text);
        // Words leaving a chapter that were already on the tracker. By the
        // ledger's rule (a chapter's first syncedWords words are the counted
        // ones) a cut takes its chapter's not-yet-added words first.
        const waiting = Math.max(0, (ch.wordCount || 0) - (ch.syncedWords || 0));
        const counted = isCut ? words - Math.min(words, waiting) : words;
        const clip = { id: 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
                       fp, words, counted, from, pid: activeProjectId, cut: !!isCut,
                       cutChars: isCut ? text.length : 0,
                       cutDay: isCut && window.DPEvidence && window.DPEvidence.dayKey ? window.DPEvidence.dayKey() : '',
                       t: Date.now() };
        writeMoveClips([...readMoveClips().filter(c => c.fp !== fp), clip]);
        if (isCut) {
            // The cut becomes its own undo step once the browser applies it
            setTimeout(() => {
                const h = undoHistories[from];
                if (h) moveClipSteps[clip.id] = { chapter: from, step: h.stack[h.index] };
            }, 0);
        }
    } catch (err) { console.warn('Move tracking:', err); }
}

function findMoveClip(text) {
    const fp = moveFingerprint(text);
    if (!fp) return null;
    const list = readMoveClips();
    for (let i = list.length - 1; i >= 0; i--) {
        if (list[i].fp === fp && list[i].pid === activeProjectId) return list[i];
    }
    return null;
}

function pasteMovedText(id, text, clip) {
    const editor = document.getElementById('cheditor_' + id);
    const h = undoHistories[id];
    if (h) h.pendingBoundary = true;               // the move is its own undo step
    if (window.DPEvidence) window.DPEvidence.notePaste(id, text, 'moved',
        { from: clip.from, cut: clip.cut, cutChars: clip.cutChars, cutDay: clip.cutDay });
    const before = editor ? editor.innerHTML : null;
    const chBefore = writingData.chapters.find(c => c.id === id);
    const wcBefore = chBefore ? (chBefore.wordCount || 0) : 0;
    document.execCommand('insertText', false, text);
    if (!editor || editor.innerHTML === before) return;

    const ch  = writingData.chapters.find(c => c.id === id);
    const src = clip.cut ? writingData.chapters.find(c => c.id === clip.from) : null;
    if (!ch) return;
    // Never more than the words the chapter actually gained (pasting
    // against a word can join two words into one, or replace a selection)
    const counted = Math.min(clip.counted, Math.max(0, (ch.wordCount || 0) - wcBefore));
    clip = { ...clip, counted };
    // Counted words come with the text: the receiving chapter gains them and
    // (for a cut) the chapter they left gives them up, so the total of
    // counted words is unchanged and nothing is offered twice.
    const entry = { a: id, src: src ? src.id : null, counted: clip.counted, lowered: 0, applied: true };
    ch.syncedWords = (ch.syncedWords || 0) + clip.counted;
    if (src) {
        entry.lowered = Math.min(clip.counted, src.syncedWords || 0);
        src.syncedWords = (src.syncedWords || 0) - entry.lowered;
        const cs = moveClipSteps[clip.id];
        if (cs && cs.chapter === src.id && cs.step) cs.step.ledgerCut = entry;
    }
    const hh = undoHistories[id];
    if (hh) hh.stack[hh.index].ledgerPaste = entry;

    // A cut can only be moved once: pasting it again is a copy
    writeMoveClips(readMoveClips().map(c => c.id === clip.id ? { ...c, cut: false, counted: c.words, cutChars: 0 } : c));
    delete moveClipSteps[clip.id];

    saveMeta();
    updateFooter();
    scheduleCloudSave(ch);
    if (src && src !== ch) scheduleCloudSave(src);
}

// Undo/redo across a move keeps the counted words straight: never counted
// twice (an undo can only ever leave a chapter's counted figure higher).
function applyMoveLedgerOnHistory(id, fromIndex, toIndex) {
    const h = undoHistories[id];
    if (!h) return;
    const find = cid => writingData.chapters.find(c => c.id === cid);
    if (toIndex < fromIndex) {                      // undo: leaving stack[fromIndex]
        const step = h.stack[fromIndex];
        const p = step && step.ledgerPaste;
        if (p && p.applied) {
            const a = find(p.a); if (a) a.syncedWords = Math.max(0, (a.syncedWords || 0) - p.counted);
            const sc = p.src && find(p.src); if (sc && p.lowered) sc.syncedWords = (sc.syncedWords || 0) + p.lowered;
            p.lowered = 0; p.applied = false;
            if (sc && sc.id !== id) scheduleCloudSave(sc);
        }
        const c = step && step.ledgerCut;
        if (c && c.lowered) {                       // the moved text comes back here as well
            const sc = find(id); if (sc) sc.syncedWords = (sc.syncedWords || 0) + c.lowered;
            c.lowered = 0;
        }
    } else {                                        // redo: entering stack[toIndex]
        const step = h.stack[toIndex];
        const p = step && step.ledgerPaste;
        if (p && !p.applied) {
            const a = find(p.a); if (a) a.syncedWords = (a.syncedWords || 0) + p.counted;
            p.applied = true;
        }
    }
}

// ── Merge two chapters ───────────────────────────────────────────────────────
// Adds the next chapter's text to the end of this one, as a new paragraph,
// and removes the next chapter. Nothing is retyped and nothing is counted
// twice: the counted words and the Writing Record of both chapters carry
// over. Before anything changes, this chapter's text is saved as a named
// version and the next chapter is kept in RECENTLY DELETED. For signed-in
// writers the merged chapter must reach the cloud before the other chapter
// is removed there; if it can't, nothing is changed.
function joinChapterHtml(a, b) {
    a = a || ''; b = b || '';
    if (!a.trim()) return b;
    if (!b.trim()) return a;
    // Anything at the start of the second chapter that isn't already in its
    // own paragraph goes into one, so the two texts never run together
    const box = document.createElement('div');
    box.innerHTML = b;
    const BLOCK = /^(P|DIV|H2|H3)$/;
    const lead = [];
    for (const n of Array.from(box.childNodes)) {
        if (n.nodeType === 1 && BLOCK.test(n.tagName)) break;
        lead.push(n);
    }
    if (lead.length) {
        const wrap = document.createElement('div');
        box.insertBefore(wrap, lead[0]);
        lead.forEach(n => wrap.appendChild(n));
        if (wrap.lastChild && wrap.lastChild.nodeName === 'BR' && wrap.childNodes.length > 1) wrap.lastChild.remove();
    }
    // Likewise text at the end of the first chapter outside any paragraph
    const abox = document.createElement('div');
    abox.innerHTML = a;
    const last = abox.lastChild;
    if (last && !(last.nodeType === 1 && BLOCK.test(last.tagName))) {
        const tail = [];
        for (let n = abox.lastChild; n && !(n.nodeType === 1 && BLOCK.test(n.tagName)); n = n.previousSibling) tail.unshift(n);
        const wrap = document.createElement('div');
        abox.insertBefore(wrap, tail[0]);
        tail.forEach(n => wrap.appendChild(n));
    }
    return abox.innerHTML + box.innerHTML;
}

window.mergeWithNext = async function(id) {
    const idx = writingData.chapters.findIndex(c => c.id === id);
    const a = writingData.chapters[idx], b = writingData.chapters[idx + 1];
    if (!a || !b) return;
    const signedIn = !!(window.pushWritingChapterToCloud && localStorage.getItem('dpUserId'));
    if (signedIn && !navigator.onLine) {
        alert('Merging chapters needs a connection, so your other devices get the merged chapter too. Nothing has been changed. Try again when you\'re online.');
        return;
    }
    if (!confirm(`Merge "${b.title}" into "${a.title}"?\n\n` +
        `"${b.title}" will be added to the end of "${a.title}" as a new paragraph, and "${b.title}" will be removed.\n\n` +
        `Your words stay counted, nothing is added to your tracker twice, and the Writing Record of both chapters carries over.\n\n` +
        `"${a.title}" as it is now is kept in its HISTORY, and "${b.title}" in RECENTLY DELETED.`)) return;
    if (!window.DPVersions) { alert('Sorry — a copy couldn\'t be kept first, so nothing was changed.'); return; }

    // Keep both as they are now, and make sure they were kept
    let va = null, vb = null;
    try {
        va = await window.DPVersions.saveNamed(a.id, a.content || '', `Before "${b.title}" was merged in`);
        vb = await window.DPVersions.saveDeleted(b.id, b.content || '', activeProjectId, b.title);
    } catch (e) { console.warn('Merge: versions not saved', e); }
    if (!va || !va.stored || !vb || !vb.stored) {
        alert('Sorry — a copy of the chapters couldn\'t be kept first, so nothing was changed.');
        return;
    }
    // The chapters as they are now (the editors save on every change)
    const cur = writingData.chapters.findIndex(c => c.id === id);
    if (cur < 0 || writingData.chapters[cur + 1] !== b) { alert('The chapters changed while merging. Nothing was changed — please try again.'); return; }

    const prevA = { content: a.content, wordCount: a.wordCount, syncedWords: a.syncedWords, updatedAt: a.updatedAt };
    const prevList = writingData.chapters.slice();
    const prevOrders = prevList.map(c => c.order);
    const tmp = document.createElement('div'); tmp.innerHTML = prevA.content || '';
    const textOfA = tmp.textContent || '';

    a.content     = sanitizeHtml(joinChapterHtml(a.content, b.content));
    a.wordCount   = countWords(a.content);
    a.syncedWords = (a.syncedWords || 0) + (b.syncedWords || 0);
    a.updatedAt   = Date.now();
    writingData.chapters = writingData.chapters.filter(c => c !== b);
    writingData.chapters.forEach((c, i) => c.order = i);

    const undo = () => {
        Object.assign(a, prevA);
        writingData.chapters = prevList;
        prevList.forEach((c, i) => c.order = prevOrders[i]);
        saveMeta();
    };
    if (!saveMeta()) { undo(); alert('Sorry — this device is out of space, so nothing was changed.'); return; }
    if (signedIn) {
        try {
            await sendChapter(a);
        } catch (e) {
            undo();
            alert('Sorry — Draft Punk couldn\'t reach the cloud, so nothing was changed. Try again in a moment.');
            return;
        }
        // Later chapters moved up one place
        scheduleOrderSave();
        if (window.deleteWritingChapterFromCloud) window.deleteWritingChapterFromCloud(b.id);
    }
    // Writing Record: b's figures join a's (the record for a is made now,
    // before the page redraws, so b's text is never taken as a's untracked text)
    if (window.DPEvidence && window.DPEvidence.foldInto) {
        window.DPEvidence.foldInto(b.id, a.id, activeProjectId, textOfA, { merged: true });
    }
    renderAll();
    updateFooter();
    if (window.DPVersions && window.DPVersions.resync) {
        const ed = document.getElementById('cheditor_' + a.id);
        if (ed) window.DPVersions.resync(a.id, ed.innerHTML);
    }
    const el = document.getElementById('chap_' + a.id);
    if (el) { el.classList.add('open'); el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    showWriteToast(null, '✓ CHAPTERS MERGED', `"${b.title}" ADDED TO THE END OF "${a.title}"`.toUpperCase());
};

// ── Counted-words ledger ──────────────────────────────────────────────────────
// Each chapter's syncedWords is how many of its words are already on the
// tracker. Both SYNC routes (per chapter, and the footer button for all
// chapters) use it, so the same words can never be counted twice.
// proj.writeWords (synced to the cloud with the project) is the total of those
// figures, and is used to repair chapter figures that arrive stale from another
// device.
function unsyncedWords(ch) {
    return Math.max(0, (ch.wordCount || 0) - (ch.syncedWords || 0));
}

// Bring chapter syncedWords up to the project's recorded total. Only ever
// raises chapter figures (so nothing already counted is offered again) and only
// writes the chapter list locally — it never changes the project or its totals.
function reconcileSyncLedger() {
    if (!writingData || !writingData.chapters.length) return;
    const dpData = JSON.parse(localStorage.getItem('draftPunkData') || '{}');
    const proj   = dpData.projects && dpData.projects[activeProjectId];
    if (!proj) return;

    const synced = writingData.chapters.reduce((s, c) => s + (c.syncedWords || 0), 0);
    let target;
    if (proj.writeWords !== undefined) {
        target = proj.writeWords;
    } else if (synced === 0) {
        // Never synced from Write: the old footer button treated words already
        // on the tracker as covering the Write page, so keep that baseline.
        const written = writingData.chapters.reduce((s, c) => s + (c.wordCount || 0), 0);
        target = Math.min(proj.total || 0, written);
    } else {
        return;
    }
    let remaining = target - synced;
    if (remaining <= 0) return;
    writingData.chapters
        .slice().sort((a, b) => (a.order || 0) - (b.order || 0))
        .forEach(ch => {
            if (remaining <= 0) return;
            const add = Math.min(unsyncedWords(ch), remaining);
            if (add > 0) { ch.syncedWords = (ch.syncedWords || 0) + add; remaining -= add; }
        });
    saveMeta();
}

function syncChaptersToTracker(ids) {
    const chapters = writingData.chapters.filter(c => ids.includes(c.id) && unsyncedWords(c) > 0);
    const delta    = chapters.reduce((s, c) => s + unsyncedWords(c), 0);
    if (delta <= 0) {
        if (ids.length === 1) {
            const ch = writingData.chapters.find(c => c.id === ids[0]);
            showWriteToast(null, 'ALREADY SYNCED', ch ? ch.title.toUpperCase() : '');
        }
        return;
    }
    const label = ids.length === 1 && chapters.length === 1 ? ` from "${chapters[0].title}"` : '';
    if (!confirm(`Add ${delta.toLocaleString()} words${label} to your tracker?`)) return;

    const dpData = JSON.parse(localStorage.getItem('draftPunkData') || '{}');
    if (!dpData.activeProjectId || !dpData.projects) { alert('No active project found.'); return; }
    const proj = dpData.projects[dpData.activeProjectId];
    if (!proj) { alert('No active project found.'); return; }

    // Writer streak + freezes (all projects together). Recorded before the
    // project itself is updated, so a first-time carry-over of an existing
    // streak isn't counted twice.
    const sev = window.DPStreak ? window.DPStreak.recordWords(delta, JSON.parse(JSON.stringify(dpData.projects))) : null;

    const ev = window.DPTracker.awardWords(proj, delta);

    chapters.forEach(ch => { ch.syncedWords = ch.wordCount || 0; });
    proj.writeWords = writingData.chapters.reduce((s, c) => s + (c.syncedWords || 0), 0);
    proj.updatedAt  = Date.now();
    dpData.projects[dpData.activeProjectId] = proj;
    localStorage.setItem('draftPunkData', JSON.stringify(dpData));

    saveMeta();
    chapters.forEach(ch => pushChapter(ch));
    updateFooter();
    renderAll();
    if (window.updateSidebar) window.updateSidebar();
    if (window.dpStreakRefresh) window.dpStreakRefresh();

    // Show what happened, one toast at a time
    queueToast(null, '✓ SYNCED', `${delta.toLocaleString()} WORDS ADDED`);
    if (ev.streak)  queueToast(null, `🔥 ${ev.streak.days}-DAY STREAK`, `+${ev.streak.bonus} BONUS XP`);
    if (sev) streakToasts(sev).forEach(t => queueToast(null, t[0], t[1]));
    if (ev.session) queueToast(null, ev.session.label, `+${ev.session.bonus} BONUS XP`);
    if (ev.beat)    queueToast(window.DPBossSprite ? DPBossSprite.still(ev.beat.idx + 1) : null, 'BEAT DEFEATED', ev.beat.name.toUpperCase());
    // Each new buddy gets its own card. The words and the buddy are already
    // saved by now. The comic pop-ups play first.
    if (ev.buddies.length && window.DPBuddyReveal) {
        const popUps = window.DPFx ? [ev.minion, ev.beat, ev.levelUp].filter(Boolean).length : 0;
        setTimeout(() => ev.buddies.forEach(f => window.DPBuddyReveal.show({ file: f })), 600 + popUps * 1100);
    }
    if (ev.minion)  queueToast(`stagemap/minion${ev.minion.idx + 1}.png`, 'FOE VANQUISHED', ev.minion.name.toUpperCase());
    if (ev.levelUp) queueToast(`shields/${Math.min(5, Math.ceil(ev.levelUp.level / 5))}.png`, `LEVEL ${ev.levelUp.level}!`, ev.levelUp.rank.toUpperCase());
    // Comic pop-ups for the big moments. The writer has just chosen to sync,
    // so this is a pause in the writing rather than an interruption.
    if (window.DPFx) {
        const fx = window.DPFx;
        if (ev.minion) fx.comic(fx.minionWord(ev.minion.idx), { tone: 'green' });
        if (ev.beat)   fx.comic(ev.beat.idx >= BOSS_BEATS.length - 1 ? fx.WORDS.victory : fx.WORDS.boss, { tone: 'red' });
        if (ev.levelUp) fx.comic(fx.WORDS.levelUp, { tone: 'ink' });
    }
    // Offer daily reminders (once; only where they can work)
    if (window.dpOfferNotifications) window.dpOfferNotifications();
}

// Toasts for streak freezes used / earned (see streak.js)
function streakToasts(sev) {
    const out = [];
    if (sev.frozeDays && sev.frozeDays.length) out.push(['\u2744\uFE0F STREAK SAVED', `${sev.frozeDays.length > 1 ? sev.frozeDays.length + ' FREEZES' : 'A FREEZE'} COVERED THE DAY${sev.frozeDays.length > 1 ? 'S' : ''} YOU MISSED`]);
    (sev.earned || []).forEach(e => out.push(e.kept
        ? ['\u2744\uFE0F STREAK FREEZE EARNED', e.reason === 'streak' ? `${e.days} DAYS IN A ROW` : 'OVER 1,500 WORDS TODAY']
        : ['\u2744\uFE0F FREEZES FULL', 'YOU ALREADY HOLD THE MAXIMUM OF 3']));
    return out;
}
window.dpStreakToasts = streakToasts;

let _toastQueue = [], _toastBusy = false;
function queueToast(sprite, title, sub) {
    _toastQueue.push([sprite, title, sub]);
    if (_toastBusy) return;
    _toastBusy = true;
    (function next() {
        const t = _toastQueue.shift();
        if (!t) { _toastBusy = false; return; }
        showWriteToast(t[0], t[1], t[2]);
        setTimeout(next, _toastQueue.length ? 2200 : 0);
    })();
}

function pushChapter(ch) {
    if (!window.pushWritingChapterToCloud) return;
    if (!navigator.onLine && localStorage.getItem('dpUserId')) { failedCloudSaves.add(ch.id); setSaveStatus('offline'); return; }
    sendChapter(ch)
        .then(() => { failedCloudSaves.delete(ch.id); })
        .catch(() => { failedCloudSaves.add(ch.id); setSaveStatus('local-only'); });
}

window.renameChapter = function(id, newTitle) {
    const ch = writingData.chapters.find(c => c.id === id);
    if (!ch || ch.title === newTitle) return;
    ch.title     = newTitle;
    ch.updatedAt = Date.now();
    saveMeta();
    scheduleCloudSave(ch);
};

window.toggleChapter = function(id) {
    const el = document.getElementById('chap_' + id);
    if (el) el.classList.toggle('open');
};

// ── Rendering ─────────────────────────────────────────────────────────────────
function renderAll() {
    const container = document.getElementById('writeChapterList');
    if (!container) return;

    container.innerHTML = writingData.chapters.map(ch => {
        return `
            <div class="write-chapter" id="chap_${ch.id}">
                <div class="write-chapter-header" onclick="toggleChapter('${ch.id}')">
                    <span class="write-ch-arrow">▶</span>
                    <span class="write-ch-pos" onmousedown="event.preventDefault()"
                        onclick="promptMoveChapter('${ch.id}'); event.stopPropagation()"
                        title="Tap to reorder">${ch.order + 1}</span>
                    <input type="text" class="write-ch-title-input" value="${escapeAttr(ch.title)}"
                        onclick="event.stopPropagation()"
                        onchange="renameChapter('${ch.id}', this.value)"
                        onblur="renameChapter('${ch.id}', this.value)"
                        onkeydown="event.stopPropagation()">
                    <span class="write-ch-wc" id="chwc_${ch.id}">${(ch.wordCount || 0).toLocaleString()} WDS</span>
                    <button class="write-ch-btn" onmousedown="event.preventDefault()"
                        onclick="moveChapter('${ch.id}', -1); event.stopPropagation()"
                        ${ch.order === 0 ? 'disabled' : ''}>↑</button>
                    <button class="write-ch-btn" onmousedown="event.preventDefault()"
                        onclick="moveChapter('${ch.id}', 1); event.stopPropagation()"
                        ${ch.order === writingData.chapters.length - 1 ? 'disabled' : ''}>↓</button>
                    <button class="write-ch-btn write-ch-del" onmousedown="event.preventDefault()"
                        onclick="deleteChapter('${ch.id}'); event.stopPropagation()">✕</button>
                    <button class="write-ch-btn write-ch-focus" onmousedown="event.preventDefault()"
                        onclick="focusChapter('${ch.id}'); event.stopPropagation()" title="Focus mode">⛶</button>
                    <button class="write-ch-btn" onmousedown="event.preventDefault()"
                        onclick="shareChapter('${ch.id}'); event.stopPropagation()" title="Share chapter">⤴</button>
                    <button class="write-ch-btn write-ch-more" onmousedown="event.preventDefault()"
                        onclick="openChapterMenu('${ch.id}', this); event.stopPropagation()"
                        title="Chapter options" aria-label="Chapter options" aria-haspopup="menu">⋯</button>
                </div>
                <div class="write-chapter-body">
                    <div class="write-toolbar">
                        <div class="write-tb-row write-tb-row-edit">
                            <div class="write-tb-group">
                                <button class="write-tb-btn write-tb-undo" id="undoBtn_${ch.id}" onpointerdown="event.preventDefault()"
                                    onclick="undoChapter('${ch.id}')" title="Undo" aria-label="Undo" disabled>↶</button>
                                <button class="write-tb-btn write-tb-undo" id="redoBtn_${ch.id}" onpointerdown="event.preventDefault()"
                                    onclick="redoChapter('${ch.id}')" title="Redo" aria-label="Redo" disabled>↷</button>
                            </div>
                            <span class="write-tb-sep"></span>
                            <div class="write-tb-group">
                                <button class="write-tb-btn" onpointerdown="event.preventDefault(); document.execCommand('bold')"      title="Bold"><b>B</b></button>
                                <button class="write-tb-btn" onpointerdown="event.preventDefault(); document.execCommand('italic')"    title="Italic"><em>I</em></button>
                                <button class="write-tb-btn" onpointerdown="event.preventDefault(); document.execCommand('underline')" title="Underline"><u>U</u></button>
                                <button class="write-tb-btn" onpointerdown="event.preventDefault(); applyHeading('${ch.id}')"          title="Scene heading">H2</button>
                                <button class="write-tb-btn write-tb-clear" onpointerdown="event.preventDefault(); document.execCommand('removeFormat')" title="Clear formatting" aria-label="Clear formatting">T<sub>x</sub></button>
                            </div>
                        </div>
                        <div class="write-tb-row write-tb-row-view">
                            <div class="write-tb-group write-tb-sizes">
                                <button class="write-fs-btn${currentFontSize==='sm'?' active':''}" onpointerdown="event.preventDefault()" onclick="setFontSize('sm')" title="Small text">A</button>
                                <button class="write-fs-btn${currentFontSize==='md'?' active':''}" onpointerdown="event.preventDefault()" onclick="setFontSize('md')" title="Medium text" style="font-size:0.9rem;">A</button>
                                <button class="write-fs-btn${currentFontSize==='lg'?' active':''}" onpointerdown="event.preventDefault()" onclick="setFontSize('lg')" title="Large text" style="font-size:1.1rem;">A</button>
                            </div>
                            <button class="write-tb-btn write-tb-history" onpointerdown="event.preventDefault()"
                                onclick="openVersionHistory('${ch.id}')" title="Version history">⟲ HISTORY</button>
                        </div>
                    </div>
                    <div class="write-area"
                         contenteditable="true"
                         id="cheditor_${ch.id}"
                         spellcheck="true"
                         oninput="onEditorInput('${ch.id}', event)"
                         onfocus="onEditorFocus('${ch.id}')"
                         onblur="window.DPVersions && DPVersions.sessionEnd('${ch.id}')"></div>
                </div>
            </div>`;
    }).join('');

    // Set content separately; sanitise to strip any imported inline styles
    writingData.chapters.forEach(ch => {
        const editor = document.getElementById('cheditor_' + ch.id);
        if (!editor) return;
        const raw   = ch.content || '';
        const clean = sanitizeHtml(raw);
        editor.innerHTML = clean;
        if (clean !== ch.content) { ch.content = clean; }
        if (window.DPEvidence) {
            try { window.DPEvidence.attach(ch.id, activeProjectId, editor); } catch (err) { console.warn('Writing Record:', err); }
        }
        if (window.DPVersions) {
            try { window.DPVersions.attach(ch.id, activeProjectId, editor.innerHTML); } catch (err) { console.warn('Versions:', err); }
        }
        syncHistoryAfterRender(ch.id, raw, clean);
    });
    // Drop history for chapters that no longer exist
    Object.keys(undoHistories).forEach(id => {
        if (!writingData.chapters.some(c => c.id === id)) delete undoHistories[id];
    });
}

// ── Undo / redo ───────────────────────────────────────────────────────────────
// Each chapter keeps its own history in memory (never written to storage).
// The browser's built-in undo is unreliable here: phones offer no undo control
// for contenteditable, and renderAll() replaces the editors, which wipes the
// native undo stack. Restoring a state goes through the normal save path.
const UNDO_MAX_STEPS   = 100;   // per chapter
const UNDO_IDLE_MS     = 1000;  // a pause in typing starts a new undo step
const UNDO_MAX_STEP_MS = 4000;  // long uninterrupted bursts are split up
const UNDO_BIG_CHANGE  = 30;    // characters; larger single changes get their own step
const undoHistories    = {};

function newHistory(html) {
    return {
        stack: [{ html: html, caret: null, caretBefore: null, sealed: true }],
        index: 0,
        lastInputAt: 0,
        stepStartedAt: 0,
        lastCategory: null,
        forceNext: false,
        pendingBoundary: false,
        lastSelBefore: null
    };
}

// After renderAll() rebuilds an editor, keep its history if the content is the
// state we already know about; otherwise (e.g. newer content arrived from the
// cloud) start a fresh history so undo can never resurrect stale text.
function syncHistoryAfterRender(id, raw, clean) {
    const h = undoHistories[id];
    if (h && h.stack[h.index].html === raw) {
        h.stack[h.index].html = clean;
        h.forceNext = true;
    } else if (!h || h.stack[h.index].html !== clean) {
        undoHistories[id] = newHistory(clean);
    }
    updateUndoButtons(id);
}

function updateUndoButtons(id) {
    const h = undoHistories[id];
    const u = document.getElementById('undoBtn_' + id);
    const r = document.getElementById('redoBtn_' + id);
    if (u) u.disabled = !h || h.index <= 0;
    if (r) r.disabled = !h || h.index >= h.stack.length - 1;
}

// Caret position as a plain-text character offset within the editor
function getCaretOffset(editor, useStart) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    if (!editor.contains(range.startContainer)) return null;
    const pre = document.createRange();
    pre.selectNodeContents(editor);
    if (useStart) pre.setEnd(range.startContainer, range.startOffset);
    else          pre.setEnd(range.endContainer, range.endOffset);
    return pre.toString().length;
}

function rangeAtOffset(editor, offset) {
    const range  = document.createRange();
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    let remaining = offset, node, last = null;
    while ((node = walker.nextNode())) {
        last = node;
        if (remaining <= node.length) {
            range.setStart(node, remaining);
            range.collapse(true);
            return range;
        }
        remaining -= node.length;
    }
    if (last) range.setStart(last, last.length);
    else      range.setStart(editor, editor.childNodes.length);
    range.collapse(true);
    return range;
}

function placeCaret(editor, offset) {
    if (offset == null) return;
    const range = rangeAtOffset(editor, offset);
    // Only move the selection if the writer is in this editor — on phones,
    // setting a selection elsewhere can pop the keyboard up unexpectedly.
    if (document.activeElement === editor) {
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
    }
    // Bring the restored spot into view so the writer can see what changed
    let rect = range.getBoundingClientRect();
    if (!rect || (rect.top === 0 && rect.bottom === 0)) {
        const el = range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer;
        if (el && el.getBoundingClientRect) rect = el.getBoundingClientRect();
    }
    if (!rect) return;
    const scroller = editor.scrollHeight > editor.clientHeight + 1 ? editor : null;
    if (scroller) {
        const box = scroller.getBoundingClientRect();
        if (rect.top < box.top + 20 || rect.bottom > box.bottom - 20) {
            scroller.scrollTop += rect.top - box.top - box.height / 3;
        }
    } else {
        const vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
        if (rect.top < 80 || rect.bottom > vh - 40) {
            window.scrollBy(0, rect.top - vh / 3);
        }
    }
}

function inputCategory(type) {
    if (!type) return 'other';
    if (type.startsWith('delete')) return 'delete';
    if (type === 'insertText' || type === 'insertCompositionText') return 'type';
    return type;
}

// Called before the browser applies a change (not fired for execCommand)
function onEditorBeforeInput(e) {
    const editor = e.target.closest && e.target.closest('.write-area');
    if (!editor) return;
    const id = editor.id.replace('cheditor_', '');
    const type = e.inputType || '';

    // Route the browser's own undo/redo (Edit menu, iOS shake, keyboard
    // shortcuts that slip past keydown) through our history instead
    if (type === 'historyUndo' || type === 'historyRedo') {
        e.preventDefault();
        if (type === 'historyUndo') undoChapter(id); else redoChapter(id);
        return;
    }

    const h = undoHistories[id];
    if (!h) return;
    const sel = window.getSelection();
    const hasSelection = sel && sel.rangeCount && !sel.getRangeAt(0).collapsed;
    h.lastSelBefore = getCaretOffset(editor, true);
    if (hasSelection ||
        type === 'deleteByCut' || type === 'deleteByDrag' ||
        type === 'insertFromPaste' || type === 'insertFromDrop' ||
        type === 'insertReplacementText' || type.startsWith('format') ||
        type.startsWith('deleteWord') || type.startsWith('deleteSoftLine') ||
        type.startsWith('deleteHardLine') || type === 'deleteEntireSoftLine') {
        h.pendingBoundary = true;
    }

    // A line break the writer didn't ask for (e.g. some phone keyboards send one
    // for Return) becomes a new paragraph so it gets its indent. Shift+Enter on
    // a physical keyboard still gives a deliberate soft line break.
    if (type === 'insertLineBreak' && Date.now() - lastShiftEnterAt > 500) {
        e.preventDefault();
        document.execCommand('insertParagraph');
    }
}

let lastShiftEnterAt = 0;
document.addEventListener('keydown', function(e) {
    if (e.key === 'Enter' && e.shiftKey) lastShiftEnterAt = Date.now();
}, true);

function recordHistory(id, editor, html, inputType) {
    let h = undoHistories[id];
    if (!h) { h = undoHistories[id] = newHistory(html); updateUndoButtons(id); return; }

    const now      = Date.now();
    const cur      = h.stack[h.index];
    if (cur.html === html) return;
    const category = inputCategory(inputType);
    const big      = Math.abs(html.length - cur.html.length) > UNDO_BIG_CHANGE;
    const boundary = h.pendingBoundary || big || (category !== 'type' && category !== 'delete');
    const caret    = getCaretOffset(editor, false);

    const startNew = cur.sealed || h.forceNext || boundary ||
                     category !== h.lastCategory ||
                     now - h.lastInputAt > UNDO_IDLE_MS ||
                     now - h.stepStartedAt > UNDO_MAX_STEP_MS;

    if (startNew) {
        h.stack.length = h.index + 1;            // a new edit discards any redo steps
        h.stack.push({
            html: html,
            caret: caret,
            caretBefore: h.lastSelBefore != null ? h.lastSelBefore : cur.caret,
            sealed: boundary                     // big/structural changes stay a single step
        });
        h.index = h.stack.length - 1;
        h.stepStartedAt = now;
        if (h.stack.length > UNDO_MAX_STEPS) {
            h.stack.shift();
            h.stack[0].sealed = true;
            h.index--;
        }
    } else {
        cur.html  = html;
        cur.caret = caret;
    }

    h.lastInputAt     = now;
    h.lastCategory    = category;
    h.forceNext       = false;
    h.pendingBoundary = false;
    h.lastSelBefore   = null;
    updateUndoButtons(id);
}

function restoreHistoryStep(id, newIndex, caretOffset) {
    const h      = undoHistories[id];
    const editor = document.getElementById('cheditor_' + id);
    if (!h || !editor) return;
    try { applyMoveLedgerOnHistory(id, h.index, newIndex); } catch (e) { console.warn('Move ledger:', e); }
    h.index     = newIndex;
    h.forceNext = true;                          // next keystroke starts a fresh step
    editor.innerHTML = h.stack[newIndex].html;
    if (window.DPEvidence) window.DPEvidence.resync(id, editor);   // restored text isn't new writing
    if (window.DPVersions) window.DPVersions.resync(id, editor.innerHTML);
    commitEditorContent(id);
    placeCaret(editor, caretOffset);
    updateUndoButtons(id);
}

window.undoChapter = function(id) {
    const h = undoHistories[id];
    if (!h || h.index <= 0) return;
    const from = h.stack[h.index];
    restoreHistoryStep(id, h.index - 1,
        from.caretBefore != null ? from.caretBefore : h.stack[h.index - 1].caret);
};

window.redoChapter = function(id) {
    const h = undoHistories[id];
    if (!h || h.index >= h.stack.length - 1) return;
    restoreHistoryStep(id, h.index + 1, h.stack[h.index + 1].caret);
};

// ── Editor events ─────────────────────────────────────────────────────────────
window.onEditorInput = function(id, e) {
    const editor = document.getElementById('cheditor_' + id);
    if (!editor) return;
    recordHistory(id, editor, editor.innerHTML, e && e.inputType);
    if (window.DPEvidence) {
        try { window.DPEvidence.recordInput(id, activeProjectId, editor, e && e.inputType); }
        catch (err) { console.warn('Writing Record:', err); }
    }
    if (window.DPVersions) {
        try { window.DPVersions.onInput(id, editor.innerHTML); }
        catch (err) { console.warn('Versions:', err); }
    }
    commitEditorContent(id);
};

// Save the editor's current content: word counts, local storage, cloud
function commitEditorContent(id) {
    const editor = document.getElementById('cheditor_' + id);
    if (!editor) return;

    const content = editor.innerHTML;
    const wc      = countWords(content);
    const ch      = writingData.chapters.find(c => c.id === id);
    if (ch) { ch.content = content; ch.wordCount = wc; ch.updatedAt = Date.now(); }

    const wcEl = document.getElementById('chwc_' + id);
    if (wcEl) wcEl.textContent = wc.toLocaleString() + ' WDS';

    saveMeta();
    updateFooter();
    setSaveStatus('saving');
    scheduleCloudSave(ch);

    // Keep focus bar word count live
    if (window._focusedChapterId === id) {
        const fcWc = document.getElementById('focusWc');
        if (fcWc) fcWc.textContent = wc.toLocaleString() + ' WDS';
    }
};

window.onEditorFocus = function(id) {
    const el = document.getElementById('chap_' + id);
    if (el && !el.classList.contains('open')) el.classList.add('open');
};

window.applyHeading = function(id) {
    const editor = document.getElementById('cheditor_' + id);
    if (!editor) return;
    const sel  = window.getSelection();
    const node = sel && sel.rangeCount ? sel.anchorNode : null;
    const block = node ? (node.nodeType === 3 ? node.parentElement : node) : null;
    const inH   = block && block.closest('h2, h3');
    document.execCommand('formatBlock', false, inH ? 'p' : 'h2');
};

// ── HTML sanitiser — strips inline styles, non-standard tags, keeps structure ─
const ALLOWED_TAGS = new Set(['b','strong','i','em','u','h2','h3','p','br','div']);

function sanitizeHtml(html) {
    if (!html) return '';
    const root = document.createElement('div');
    root.innerHTML = html;
    let dirty = true;
    while (dirty) {
        dirty = false;
        root.querySelectorAll('*').forEach(el => {
            // Strip all attributes from every element
            Array.from(el.attributes).forEach(a => el.removeAttribute(a.name));
            // Unwrap tags that aren't in the allowed set
            if (!ALLOWED_TAGS.has(el.tagName.toLowerCase())) {
                el.replaceWith(...Array.from(el.childNodes));
                dirty = true;
            }
        });
    }
    return root.innerHTML;
}

// ── Word counting ─────────────────────────────────────────────────────────────
// The rules live in wordcount.js (shared with the rest of the app and the server).
function countWords(html) {
    return window.DPWordCount ? window.DPWordCount.countWordsHtml(html) : 0;
}

// Bring each chapter's word count up to date with the current counting rules
// (Nov 2026 fix: formatting used to split words and stray punctuation counted
// as words). Runs on load and when chapters arrive from another device.
//
// The words waiting to be added to the tracker (wordCount − syncedWords) are
// kept exactly as they were, so a corrected count never swallows new words
// and never offers words again. The tracker total, XP and streaks are not
// touched. Returns true if anything changed.
function recountChapters() {
    if (!writingData || !writingData.chapters.length || !window.DPWordCount) return false;
    let lowered = 0, changed = false;
    writingData.chapters.forEach(ch => {
        const fresh = countWords(ch.content || '');
        const old   = ch.wordCount || 0;
        if (fresh === old) return;
        const waiting = Math.max(0, old - (ch.syncedWords || 0));
        const synced  = Math.max(0, fresh - waiting);
        if (synced < (ch.syncedWords || 0)) lowered += (ch.syncedWords || 0) - synced;
        ch.syncedWords = synced;
        ch.wordCount   = fresh;          // updatedAt left alone: the text hasn't changed
        changed = true;
    });
    if (!changed) return false;
    // proj.writeWords is the ledger total that reconcileSyncLedger() raises
    // chapters up to, so it must come down by the same amount or the lowered
    // figures would be pushed straight back up. It is only ever lowered here:
    // a figure that's too low is corrected on the next sync, one that's too
    // high would hide new words.
    if (lowered > 0) {
        const dpData = JSON.parse(localStorage.getItem('draftPunkData') || '{}');
        const proj   = dpData.projects && dpData.projects[activeProjectId];
        if (proj && proj.writeWords !== undefined) {
            proj.writeWords = Math.max(0, proj.writeWords - lowered);
            localStorage.setItem('draftPunkData', JSON.stringify(dpData));
        }
    }
    saveMeta();
    return true;
}

// ── Footer ────────────────────────────────────────────────────────────────────
function updateFooter() {
    const total   = writingData.chapters.reduce((s, c) => s + (c.wordCount || 0), 0);
    const delta   = writingData.chapters.reduce((s, c) => s + unsyncedWords(c), 0);

    const totalEl = document.getElementById('writeTotalWords');
    if (totalEl) totalEl.textContent = 'TOTAL: ' + total.toLocaleString() + ' WORDS';

    // One button saves to the cloud and adds any new words to the tracker,
    // so it stays available even when there are no new words to add.
    const btn = document.getElementById('syncWordsBtn');
    if (btn) {
        btn.textContent = 'SYNC AND SAVE';
        btn.title       = delta > 0
            ? delta.toLocaleString() + ' new words to add to your tracker'
            : 'All words are on your tracker';
    }
}

// ── Sync to tracker ───────────────────────────────────────────────────────────
window.syncToTracker = function() {
    syncChaptersToTracker(writingData.chapters.map(c => c.id));
};

// Footer button: save every chapter now, then add any new words to the
// tracker (the tracker step still asks first, as before).
window.syncAndSave = function() {
    const saving = saveAllNow();
    const fresh = writingData.chapters.reduce((s, c) => s + unsyncedWords(c), 0);
    if (fresh <= 0) {
        // Only say SAVED once the cloud save has actually finished.
        saving.then(ok => {
            if (ok) showWriteToast(null, '✓ SAVED', 'ALL WORDS ARE ON YOUR TRACKER');
            else    showWriteToast(null, 'SAVED ON THIS DEVICE ONLY', 'CLOUD SYNC FAILED — TRY AGAIN SHORTLY');
        });
        return;
    }
    syncChaptersToTracker(writingData.chapters.map(c => c.id));
};

// ── Chapter options menu ─────────────────────────────────────────────────────
// On narrow screens the header's small buttons fold into this ⋯ menu, so the
// title has room and Delete sits apart from the move controls. On wider
// screens it sits beside them and holds the less frequent options (merge).
window.openChapterMenu = function(id, btn) {
    closeChapterMenu();
    const idx = writingData.chapters.findIndex(c => c.id === id);
    if (idx < 0) return;
    const last = writingData.chapters.length - 1;
    const m = document.createElement('div');
    m.id = 'chMenu';
    m.className = 'ch-menu';
    m.setAttribute('role', 'menu');
    const item = (label, fn, opts) => `<button role="menuitem" class="ch-menu-item${opts && opts.danger ? ' ch-menu-danger' : ''}"` +
        `${opts && opts.disabled ? ' disabled' : ''} onclick="closeChapterMenu(); ${fn}">${label}</button>`;
    m.innerHTML =
        item('⛶ FOCUS MODE', `focusChapter('${id}')`) +
        (document.body.classList.contains('dp-under-min') ? '' : item('⤴ SHARE', `shareChapter('${id}')`)) +
        '<div class="ch-menu-sep"></div>' +
        item('↑ MOVE UP', `moveChapter('${id}', -1)`, { disabled: idx === 0 }) +
        item('↓ MOVE DOWN', `moveChapter('${id}', 1)`, { disabled: idx === last }) +
        item('# MOVE TO POSITION…', `promptMoveChapter('${id}')`, { disabled: last === 0 }) +
        item('⤓ MERGE WITH NEXT CHAPTER', `mergeWithNext('${id}')`, { disabled: idx === last }) +
        '<div class="ch-menu-sep"></div>' +
        item('✕ DELETE CHAPTER', `deleteChapter('${id}')`, { danger: true });
    document.body.appendChild(m);
    const r = btn.getBoundingClientRect();
    const top = Math.min(r.bottom + 4, window.innerHeight - m.offsetHeight - 8);
    m.style.top  = Math.max(8, top) + 'px';
    m.style.left = Math.max(8, Math.min(r.right - m.offsetWidth, window.innerWidth - m.offsetWidth - 8)) + 'px';
    setTimeout(() => {
        document.addEventListener('pointerdown', _chMenuOutside, true);
        window.addEventListener('scroll', closeChapterMenu, { once: true, passive: true });
    }, 0);
};
function _chMenuOutside(e) {
    const m = document.getElementById('chMenu');
    if (m && !m.contains(e.target)) closeChapterMenu();
}
window.closeChapterMenu = function() {
    const m = document.getElementById('chMenu');
    if (m) m.remove();
    document.removeEventListener('pointerdown', _chMenuOutside, true);
};

// ── Recently deleted chapters ────────────────────────────────────────────────
// Deleting a chapter keeps a copy of its text in version history. This lists
// those copies for the current project and puts a chapter back at the end.
// A restored chapter's words count as already on the tracker, so they are
// never added twice.
let _deletedList = [];

window.openRecentlyDeleted = async function() {
    const ov   = document.getElementById('deletedOverlay');
    const list = document.getElementById('deletedList');
    if (!ov || !list) return;
    list.innerHTML = '<p class="deleted-empty">LOOKING…</p>';
    ov.style.display = 'flex';
    _deletedList = window.DPVersions
        ? await window.DPVersions.listDeleted(activeProjectId, writingData.chapters.map(c => c.id))
        : [];
    if (!_deletedList.length) {
        list.innerHTML = '<p class="deleted-empty">NO DELETED CHAPTERS IN THIS PROJECT.</p>';
        return;
    }
    list.innerHTML = _deletedList.map((v, i) => `
        <div class="deleted-row">
            <div class="deleted-info">
                <div class="deleted-title">${escapeHtml(v.title || 'Untitled chapter')}</div>
                <div class="deleted-meta">${(v.words || 0).toLocaleString()} WDS · DELETED ${escapeHtml(deletedWhen(v.t))}</div>
            </div>
            <button class="deleted-restore" onclick="restoreDeletedChapter(${i})">RESTORE</button>
        </div>`).join('');
};

window.closeRecentlyDeleted = function() {
    const ov = document.getElementById('deletedOverlay');
    if (ov) ov.style.display = 'none';
};

function deletedWhen(t) {
    const d = new Date(t);
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }).toUpperCase() + ' ' +
           d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

window.restoreDeletedChapter = function(i) {
    const v = _deletedList[i];
    if (!v || writingData.chapters.some(c => c.id === v.chapterId)) { closeRecentlyDeleted(); return; }
    const content = sanitizeHtml(v.html || '');
    const words   = countWords(content);
    const ch = {
        id:          v.chapterId,              // same id, so its version history comes back too
        title:       v.title || 'Restored chapter',
        order:       writingData.chapters.length,
        wordCount:   words,
        syncedWords: words,                    // already counted before it was deleted
        content:     content,
        updatedAt:   Date.now()
    };
    writingData.chapters.push(ch);
    // A chapter that was merged or folded into another starts a fresh record
    if (window.DPEvidence && window.DPEvidence.unfold) window.DPEvidence.unfold(ch.id, activeProjectId);
    const dpData = JSON.parse(localStorage.getItem('draftPunkData') || '{}');
    const proj   = dpData.projects && dpData.projects[activeProjectId];
    if (proj) {
        proj.writeWords = writingData.chapters.reduce((s, c) => s + (c.syncedWords || 0), 0);
        localStorage.setItem('draftPunkData', JSON.stringify(dpData));
    }
    saveMeta();
    pushChapter(ch);
    renderAll();
    updateFooter();
    closeRecentlyDeleted();
    const el = document.getElementById('chap_' + ch.id);
    if (el) { el.classList.add('open'); el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    showWriteToast(null, '✓ CHAPTER RESTORED', ch.title.toUpperCase());
};

// ── Write screen toast notifications ─────────────────────────────────────────
function showWriteToast(spriteSrc, title, subtitle) {
    const el       = document.createElement('div');
    el.className   = 'write-toast';
    el.innerHTML   = (spriteSrc ? `<img src="${spriteSrc}" class="write-toast-sprite">` : '') +
                     `<div><div class="write-toast-title">${title}</div>` +
                     `<div class="write-toast-sub">${subtitle}</div></div>`;
    document.body.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => {
        el.classList.remove('show');
        setTimeout(() => el.remove(), 350);
    }, 4000);
}

// ── Chapter sharing ────────────────────────────────────────────────────────────
let _sharingChapterId = null;

window.shareChapter = async function(id) {
    const user = window.getCurrentUser && window.getCurrentUser();
    if (!user) { alert('Sign in to share chapters.'); return; }
    if (window.dpAccount && !window.dpAccount.accepted()) { window.dpAccount.open(); return; }
    if (window.dpAccount && window.dpAccount.band() === 'under-min') return;

    const ch = writingData.chapters.find(c => c.id === id);
    if (!ch) return;

    _sharingChapterId = id;
    document.getElementById('shareChapterName').textContent = ch.title.toUpperCase();
    document.getElementById('shareMsg').textContent = '';

    const select = document.getElementById('shareFriendSelect');
    select.innerHTML = '<option value="">LOADING...</option>';
    document.getElementById('shareOverlay').style.display = 'flex';

    const groupSelect = document.getElementById('shareGroupSelect');
    groupSelect.innerHTML = '<option value="">LOADING...</option>';
    const [friends, activeShares, groups] = await Promise.all([
        window.getFriends(),
        window.getMySharesForChapter(id),
        window.getMyGroups ? window.getMyGroups() : []
    ]);
    _shareGroups = Array.isArray(groups) ? groups : [];
    const groupShared = new Set((activeShares || []).filter(s => s.groupId).map(s => s.groupId));
    const groupChoices = _shareGroups.filter(g => !groupShared.has(g.id) && (g.members || []).length > 1);
    groupSelect.innerHTML = !_shareGroups.length
        ? '<option value="">NOT IN ANY GROUPS YET</option>'
        : groupChoices.length
            ? '<option value="">— SELECT GROUP —</option>' + groupChoices.map(g => `<option value="${escapeAttr(g.id)}">${escapeAttr(g.name)} (${(g.members || []).length - 1} ${((g.members || []).length - 1) === 1 ? 'PERSON' : 'PEOPLE'})</option>`).join('')
            : '<option value="">ALREADY SHARED WITH YOUR GROUPS</option>';

    // Show active shares with revoke buttons
    const activeSection = document.getElementById('activeSharesSection');
    const activeList    = document.getElementById('activeSharesList');
    if (activeShares && activeShares.length > 0) {
        activeSection.style.display = 'block';
        activeList.innerHTML = activeShares.map(s => `
            <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
                <span style="flex:1;font-size:0.8rem;letter-spacing:1px;">${s.groupId ? 'GROUP: ' + escapeAttr(s.groupName || '?') + ' (' + (s.sharedWith || []).length + ')' : escapeAttr(s.sharedWithUsernames && s.sharedWithUsernames[0] || '?')}</span>
                <button class="btn-secondary" data-id="${escapeAttr(s.id)}" onclick="revokeShare(this.dataset.id)"
                    style="font-size:0.75rem;padding:4px 8px;letter-spacing:1px;white-space:nowrap;">
                    ✕ REVOKE
                </button>
            </div>`).join('');
    } else {
        activeSection.style.display = 'none';
    }

    // Populate friend picker (exclude already-shared friends)
    const sharedUids = new Set((activeShares || []).filter(s => !s.groupId).map(s => s.sharedWith && s.sharedWith[0]));
    if (!friends || friends.error || friends.length === 0) {
        select.innerHTML = '<option value="">NO FRIENDS YET</option>';
        return;
    }
    const available = friends.filter(f => !sharedUids.has(f.uid));
    if (available.length === 0) {
        select.innerHTML = '<option value="">ALL FRIENDS ALREADY HAVE ACCESS</option>';
    } else {
        select.innerHTML = '<option value="">— SELECT FRIEND —</option>' +
            available.map(f => `<option value="${escapeAttr(f.uid)}">${escapeAttr(f.username)}</option>`).join('');
    }
};

window.revokeShare = async function(shareId) {
    const result = await window.deleteShare(shareId);
    if (result && result.success) {
        // Refresh the overlay with the same chapter
        window.shareChapter(_sharingChapterId);
    } else {
        document.getElementById('shareMsg').style.color = '#ff4500';
        document.getElementById('shareMsg').textContent = 'COULD NOT REVOKE';
    }
};

window.closeShareOverlay = function() {
    document.getElementById('shareOverlay').style.display = 'none';
    _sharingChapterId = null;
};

let _shareGroups = [];
// Choosing a friend clears the group choice, and vice versa
window.shareChoice = function(which) {
    const other = document.getElementById(which === 'friend' ? 'shareGroupSelect' : 'shareFriendSelect');
    if (other) other.value = '';
};

window.confirmShare = async function() {
    const select = document.getElementById('shareFriendSelect');
    const msg    = document.getElementById('shareMsg');
    const uid    = select.value;
    const gid    = document.getElementById('shareGroupSelect').value;
    if (!uid && !gid) { msg.style.color = '#ff4500'; msg.textContent = 'CHOOSE A FRIEND OR A GROUP'; return; }
    if (gid) return confirmGroupShare(gid);

    const ch = writingData.chapters.find(c => c.id === _sharingChapterId);
    if (!ch) return;

    const dpData = JSON.parse(localStorage.getItem('draftPunkData') || '{}');
    const proj   = dpData.projects && dpData.projects[activeProjectId];

    msg.style.color = 'var(--text-dim)';
    msg.textContent = 'SHARING...';

    const result = await window.createShare({
        projectId:           activeProjectId,
        projectTitle:        (proj && proj.title) || 'UNTITLED',
        chapterId:           ch.id,
        chapterTitle:        ch.title,
        chapterOrder:        writingData.chapters.indexOf(ch),
        content:             ch.content,
        wordCount:           ch.wordCount || 0,
        sharedWithUid:       uid,
        sharedWithUsername:  select.options[select.selectedIndex].text
    });

    if (result && result.success) {
        msg.style.color = 'var(--neon)';
        msg.textContent = 'SHARED!';
        setTimeout(window.closeShareOverlay, 1200);
    } else {
        msg.style.color = '#ff4500';
        msg.textContent = (result && result.error) || 'COULD NOT SHARE';
    }
};

async function confirmGroupShare(gid) {
    const msg   = document.getElementById('shareMsg');
    const group = _shareGroups.find(g => g.id === gid);
    const ch    = writingData.chapters.find(c => c.id === _sharingChapterId);
    if (!group || !ch) return;
    const n = (group.members || []).length - 1;
    if (!confirm(`Share "${ch.title}" with all ${n} ${n === 1 ? 'person' : 'people'} in "${group.name}"?\n\nPeople who join the group later won't see it unless you share it again.`)) return;
    const dpData = JSON.parse(localStorage.getItem('draftPunkData') || '{}');
    const proj   = dpData.projects && dpData.projects[activeProjectId];
    msg.style.color = 'var(--text-dim)';
    msg.textContent = 'SHARING...';
    const result = await window.createGroupShare({
        projectId: activeProjectId, projectTitle: (proj && proj.title) || 'UNTITLED',
        chapterId: ch.id, chapterTitle: ch.title, chapterOrder: writingData.chapters.indexOf(ch),
        content: ch.content, wordCount: ch.wordCount || 0, group
    });
    if (result && result.success) {
        msg.style.color = 'var(--neon)';
        msg.textContent = 'SHARED WITH THE GROUP!';
        setTimeout(window.closeShareOverlay, 1200);
    } else {
        msg.style.color = '#ff4500';
        msg.textContent = (result && result.error) || 'COULD NOT SHARE';
    }
}

// ── Focus mode ────────────────────────────────────────────────────────────────
window._focusedChapterId = null;

window.focusChapter = function(id) {
    const ch = writingData.chapters.find(c => c.id === id);
    if (!ch) return;

    const chEl = document.getElementById('chap_' + id);
    if (chEl) {
        chEl.classList.add('open');
        chEl.classList.add('write-focus-target');
    }

    document.body.classList.add('write-focus');
    window._focusedChapterId = id;

    const titleEl = document.getElementById('focusChapterTitle');
    const wcEl    = document.getElementById('focusWc');
    if (titleEl) titleEl.textContent = ch.title.toUpperCase();
    if (wcEl)    wcEl.textContent    = (ch.wordCount || 0).toLocaleString() + ' WDS';

    setTimeout(() => {
        const editor = document.getElementById('cheditor_' + id);
        if (editor) editor.focus();
    }, 50);
};

window.exitFocus = function() {
    document.body.classList.remove('write-focus');
    document.querySelectorAll('.write-focus-target').forEach(el => el.classList.remove('write-focus-target'));
    window._focusedChapterId = null;
};

document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape' && document.body.classList.contains('write-focus')) exitFocus();
    if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        saveAllNow();
    }
    // Undo / redo shortcuts inside a chapter use the app's own history
    const editor = e.target && e.target.closest && e.target.closest('.write-area');
    if (editor && (e.metaKey || e.ctrlKey) && !e.altKey) {
        const key = e.key.toLowerCase();
        const id  = editor.id.replace('cheditor_', '');
        if (key === 'z' && !e.shiftKey) { e.preventDefault(); undoChapter(id); }
        else if ((key === 'z' && e.shiftKey) || key === 'y') { e.preventDefault(); redoChapter(id); }
    }
});

// Resolves true when every chapter reached the cloud (or the writer isn't
// signed in, so there's no cloud to reach), false if any cloud save failed.
function saveAllNow() {
    saveMeta();
    setSaveStatus('saving');
    const promises = writingData.chapters.map(ch => {
        if (window.pushWritingChapterToCloud) return sendChapter(ch);
        return Promise.resolve();
    });
    return Promise.all(promises)
        .then(() => { setSaveStatus('saved'); return true; })
        .catch(() => { setSaveStatus('local-only'); return false; });
}
window.saveAllNow = saveAllNow;

// ── Export story as RTF ───────────────────────────────────────────────────────
// ── Restore a chapter from version history ──────────────────────────────────
// The current text is saved as a version first (and that save must succeed)
// before anything is replaced, so a restore can always be undone. The restore
// is also a single undo step.
window.restoreChapterVersion = async function(id, html) {
    const ch     = writingData.chapters.find(c => c.id === id);
    const editor = document.getElementById('cheditor_' + id);
    if (!ch || !editor) return false;
    let saved = null;
    try { saved = await window.DPVersions.saveBeforeRestore(id, editor.innerHTML); } catch (e) { saved = null; }
    if (!saved || !saved.stored) {
        alert('Sorry — your current text couldn\'t be saved as a version first, so nothing was changed.');
        return false;
    }
    editor.innerHTML = sanitizeHtml(html);
    recordHistory(id, editor, editor.innerHTML, 'restore');
    if (window.DPEvidence) window.DPEvidence.resync(id, editor);
    window.DPVersions.resync(id, editor.innerHTML);
    commitEditorContent(id);
    updateUndoButtons(id);
    showWriteToast(null, 'VERSION RESTORED', 'YOUR PREVIOUS TEXT IS IN HISTORY');
    return true;
};

// Export lives in export.js; it reads chapters through this getter only.
window.getExportChapters = function() {
    return writingData && Array.isArray(writingData.chapters) ? writingData.chapters : [];
};

// ── Save status indicator ─────────────────────────────────────────────────────
let saveStatusTimer = null;
function setSaveStatus(state) {
    const el = document.getElementById('writeSaveStatus');
    if (!el) return;
    clearTimeout(saveStatusTimer);
    // With no connection, say so plainly instead of "SAVING..." that never ends
    if (state !== 'offline' && !navigator.onLine && localStorage.getItem('dpUserId')) state = 'offline';
    if (state === 'saving') {
        el.textContent = 'SAVING...';
        el.style.color = '';
    } else if (state === 'saved') {
        // Guests have no cloud copy, so don't let "SAVED" imply a backup
        el.textContent = localStorage.getItem('dpUserId') ? 'SAVED' : 'SAVED ON THIS DEVICE';
        el.style.color = 'var(--green-ink)';
        saveStatusTimer = setTimeout(() => { el.textContent = ''; }, 2000);
    } else if (state === 'offline') {
        el.textContent = 'OFFLINE — SAVED ON THIS DEVICE';
        el.style.color = 'var(--text-dim)';
        el.title = 'Your writing is saved in this browser and will be backed up to the cloud when you\'re back online.';
    } else if (state === 'device-full') {
        el.textContent = localStorage.getItem('dpUserId') ? 'THIS DEVICE IS FULL — SAVING TO CLOUD ONLY' : 'NOT SAVED — THIS DEVICE\'S STORAGE IS FULL';
        el.style.color = 'var(--red-ink)';
        el.title = 'Use BACKUP in the ··· menu to keep a copy of your writing.';
    } else if (state === 'local-only') {
        el.textContent = 'SAVED LOCALLY — cloud sync failed';
        el.style.color = 'var(--red-ink)';
    }
}

// ── Cloud sync ────────────────────────────────────────────────────────────────
const cloudTimers = {};
const pendingCloudSaves = new Set();
// Chapters whose cloud save failed or was skipped while offline. They are
// sent again when the connection comes back (and in any case on the next
// sign-in, when this device's newer chapters are sent to the cloud).
const failedCloudSaves = new Set();

// ── Chapter order ─────────────────────────────────────────────────────────────
// A chapter's position is saved to the cloud only with the whole book's order
// (saveOrderToCloud), never with its text: sending one chapter's position on
// its own is what used to jumble books. The one exception is a chapter the
// cloud doesn't have yet, which needs a position to start with.
let cloudChapterIds = null;      // chapters known to be in the cloud (null until it's been read)
let orderConflict   = null;      // { cloudIds } while two devices disagree and the writer hasn't chosen
let orderTimer      = null;

function chapterForCloud(ch) {
    const out = {
        id: ch.id, title: ch.title, content: ch.content,
        wordCount: ch.wordCount, syncedWords: ch.syncedWords || 0,
        projectId: activeProjectId, updatedAt: ch.updatedAt
    };
    if (cloudChapterIds && !cloudChapterIds.has(ch.id)) { out.order = ch.order; out.orderAt = ch.orderAt || 0; }
    return out;
}
function sendChapter(ch) {
    return window.pushWritingChapterToCloud(chapterForCloud(ch)).then(r => { if (cloudChapterIds) cloudChapterIds.add(ch.id); return r; });
}

// The writer moved a chapter: this is now the book's order everywhere
function chaptersReordered() {
    const last = writingData.chapters.reduce((m, c) => Math.max(m, Number(c.orderAt) || 0), 0);
    const now  = Math.max(Date.now(), last + 1);
    writingData.chapters.forEach((c, i) => { c.order = i; c.orderAt = now; });
    orderConflict = null;
    saveMeta();
    renderAll();
    renderOrderNotice();
    scheduleOrderSave();
}
function scheduleOrderSave() {
    if (!window.pushChapterOrderToCloud || !localStorage.getItem('dpUserId')) return;
    clearTimeout(orderTimer);
    orderTimer = setTimeout(saveOrderToCloud, 600);
}
// If this can't be sent (offline, or the cloud hasn't been read yet), the order
// is safe on this device with its time, and is sent on the next visit.
async function saveOrderToCloud() {
    clearTimeout(orderTimer); orderTimer = null;
    if (!window.pushChapterOrderToCloud || !cloudChapterIds || orderConflict) return;
    if (!navigator.onLine) { setSaveStatus('offline'); return; }
    const items = () => writingData.chapters.filter(c => cloudChapterIds.has(c.id)).map(c => ({ id: c.id, order: c.order, orderAt: c.orderAt || 0 }));
    setSaveStatus('saving');
    try {
        // What's there now? Chapters may have been deleted on another device,
        // or the book rearranged there more recently (this page may have been
        // open for a while): then that order stands, and is picked up here on
        // the next visit.
        const now = await window.pullWritingFromCloud(activeProjectId);
        if (!now) throw new Error('cloud not read');
        cloudChapterIds = new Set(now.map(c => c.id));
        const newest = list => list.reduce((m, c) => Math.max(m, Number(c.orderAt) || 0), 0);
        if (newest(now) <= newest(writingData.chapters)) await window.pushChapterOrderToCloud(items());
        setSaveStatus(failedCloudSaves.size ? 'local-only' : 'saved');
    } catch (e) { console.warn('Chapter order not saved to the cloud:', e); setSaveStatus('local-only'); }
}

// Books arranged before Dec 2026 can be in a different order on each device,
// with nothing to say which is right. Ask; change nothing until answered.
function renderOrderNotice() {
    let el = document.getElementById('orderNotice');
    const list = document.getElementById('writeChapterList');
    if (!orderConflict) { if (el) el.remove(); return; }
    if (el || !list) return;
    el = document.createElement('div');
    el.id = 'orderNotice';
    el.style.cssText = 'border:2px solid var(--neon);padding:14px;margin:0 0 14px;line-height:1.5;font-size:0.95rem;';
    el.innerHTML = '<b>Your chapters are in a different order in your account.</b><br>Choose which order to keep. Your writing isn’t affected.' +
        '<button type="button" id="orderCompare" style="display:block;width:100%;margin-top:12px;min-height:44px;">COMPARE THE TWO</button>';
    list.parentNode.insertBefore(el, list);
    document.getElementById('orderCompare').onclick = openOrderChooser;
}
function openOrderChooser() {
    if (!orderConflict) return;
    const byId = {};
    writingData.chapters.forEach(c => { byId[c.id] = c; });
    const here  = writingData.chapters.map(c => c.id);
    const there = window.DPChapterStore.arrange([], [
        ...orderConflict.cloudIds.filter(id => byId[id]).map((id, i) => ({ id, order: i })),
        ...here.filter(id => !orderConflict.cloudIds.includes(id)).map((id, i) => ({ id, order: 1e6 + i }))
    ]).ids;
    const col = (name, ids, key) => `<div style="flex:1 1 220px;min-width:0;border:1px solid var(--border);padding:14px;">
        <h3 style="margin:0 0 10px;font-size:1rem;">${name}</h3>
        <ol style="margin:0 0 14px;padding-left:28px;line-height:1.7;max-height:45vh;overflow-y:auto;">${ids.map((id, i) =>
            `<li style="overflow-wrap:anywhere;${here[i] !== there[i] ? 'font-weight:700;' : 'color:var(--text-dim);'}">${escapeHtml(byId[id].title || 'Untitled')}</li>`).join('')}</ol>
        <button type="button" data-keep="${key}" style="width:100%;min-height:44px;">KEEP THIS ORDER</button></div>`;
    const o = document.createElement('div');
    o.className = 'overlay'; o.id = 'orderOverlay'; o.style.display = 'flex';
    o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true'); o.setAttribute('aria-label', 'Choose your chapter order');
    o.innerHTML = `<div class="congrats-box" style="max-width:640px;width:94%;max-height:90vh;overflow-y:auto;text-align:left;">
        <h2 style="margin:0 0 8px;">WHICH ORDER IS RIGHT?</h2>
        <p style="margin:0 0 16px;line-height:1.5;">Differences are in bold. Only the order changes, and you can still move chapters afterwards.</p>
        <div style="display:flex;flex-wrap:wrap;gap:12px;">${col('On this device', here, 'here')}${col('In your account', there, 'there')}</div>
        <button type="button" class="btn-secondary" data-keep="" style="width:100%;margin-top:12px;">DECIDE LATER</button></div>`;
    o.onclick = e => {
        const b = e.target.closest('[data-keep]');
        if (!b) return;
        o.remove();
        if (!b.dataset.keep) return;
        const now = {};
        writingData.chapters.forEach(c => { now[c.id] = c; });
        const ids = (b.dataset.keep === 'here' ? here : there).filter(id => now[id]);
        writingData.chapters = [...ids.map(id => now[id]), ...writingData.chapters.filter(c => !ids.includes(c.id))];
        chaptersReordered();
        showWriteToast(null, '✓ CHAPTER ORDER SAVED', 'IT WILL MATCH ON ALL YOUR DEVICES');
    };
    document.body.appendChild(o);
}

function scheduleCloudSave(ch) {
    if (!ch) return;
    pendingCloudSaves.add(ch.id);
    clearTimeout(cloudTimers[ch.id]);
    cloudTimers[ch.id] = setTimeout(async () => {
        if (window.pushWritingChapterToCloud && localStorage.getItem('dpUserId') && !navigator.onLine) {
            // Offline: the chapter is saved in this browser; send it later
            failedCloudSaves.add(ch.id);
            setSaveStatus('offline');
        } else if (window.pushWritingChapterToCloud) {
            try {
                await sendChapter(ch);
                failedCloudSaves.delete(ch.id);
                setSaveStatus(failedCloudSaves.size ? 'local-only' : 'saved');
            } catch (e) {
                console.warn('Chapter cloud save failed:', e);
                failedCloudSaves.add(ch.id);
                setSaveStatus('local-only');
            }
        } else {
            setSaveStatus('saved');
        }
        pendingCloudSaves.delete(ch.id);
    }, 800);
}

// Send again any chapters that didn't reach the cloud
let retryingCloud = false;
async function retryFailedCloudSaves() {
    if (retryingCloud || !failedCloudSaves.size || !window.pushWritingChapterToCloud || !navigator.onLine) return;
    retryingCloud = true;
    setSaveStatus('saving');
    try {
        for (const id of [...failedCloudSaves]) {
            const ch = writingData && writingData.chapters.find(c => c.id === id);
            if (!ch) { failedCloudSaves.delete(id); continue; }
            try { await sendChapter(ch); failedCloudSaves.delete(id); }
            catch (e) { console.warn('Chapter cloud save retry failed:', e); }
        }
    } finally { retryingCloud = false; }
    setSaveStatus(failedCloudSaves.size ? 'local-only' : 'saved');
}
window.addEventListener('online', () => {
    scheduleOrderSave();
    if (failedCloudSaves.size) retryFailedCloudSaves();
    else { const el = document.getElementById('writeSaveStatus'); if (el && /OFFLINE/.test(el.textContent)) el.textContent = ''; }
    if (window.schedulePush) window.schedulePush();      // notes, projects and the rest
});
window.addEventListener('offline', () => setSaveStatus('offline'));

// Flush any unsaved chapters immediately when the page closes
window.addEventListener('beforeunload', () => {
    if (orderTimer) saveOrderToCloud();
    if (!window.pushWritingChapterToCloud || pendingCloudSaves.size === 0) return;
    pendingCloudSaves.forEach(id => {
        clearTimeout(cloudTimers[id]);
        const ch = writingData && writingData.chapters.find(c => c.id === id);
        if (ch) sendChapter(ch).catch(() => {});   // page is closing; local copy is already saved
    });
});

// On sign-in: combine this device's chapters with the cloud's, chapter by chapter
document.addEventListener('dpAuthChanged', async function(e) {
    let evidenceDocs = null;
    if (e.detail.user && window.pullEvidenceFromCloud && window.DPEvidence) {
        try {
            evidenceDocs = await window.pullEvidenceFromCloud(activeProjectId);
            if (evidenceDocs) window.DPEvidence.mergeFromCloud(evidenceDocs);
        } catch (err) { console.warn('Writing Record pull failed:', err); }
    }
    if (!e.detail.user || !window.pullWritingFromCloud) return;
    let cloudChapters = await window.pullWritingFromCloud(activeProjectId);
    // Chapters merged into another on a different device: their text is in
    // that chapter now, so a copy still here (or a leftover cloud copy) is
    // not brought back as a duplicate. A copy changed after the merge is
    // kept. Anything removed here is kept in RECENTLY DELETED first.
    if (cloudChapters && evidenceDocs && window.DPChapterMerge.mergedAway) {
        const gone = window.DPChapterMerge.mergedAway(writingData.chapters, cloudChapters, evidenceDocs);
        if (gone.size) {
            if (window.DPVersions) {
                await Promise.all(writingData.chapters.filter(c => gone.has(c.id)).map(c =>
                    window.DPVersions.saveDeleted(c.id, c.content || '', activeProjectId, c.title)
                        .catch(err => console.warn('Merged chapter copy not kept:', err))));
            }
            cloudChapters.filter(c => gone.has(c.id)).forEach(c => {
                if (window.deleteWritingChapterFromCloud) window.deleteWritingChapterFromCloud(c.id);
            });
            cloudChapters = cloudChapters.filter(c => !gone.has(c.id));
            writingData.chapters = writingData.chapters.filter(c => !gone.has(c.id));
            writingData.chapters.forEach((c, i) => c.order = i);
            saveMeta();
            renderAll();
            updateFooter();
        }
    }
    if (!cloudChapters) {
        if (sprintAppendsWaiting()) {
            const st = document.getElementById('writeSaveStatus');
            if (st) { st.textContent = 'SPRINT WAITING — IT WILL BE ADDED WHEN DRAFT PUNK CAN REACH THE CLOUD'; st.style.color = 'var(--text-dim)'; }
        }
        // The cloud couldn't be read (offline or an error). Don't push old
        // local copies over chapters that may be newer in the cloud; edits
        // made from here on still save as normal.
        return;
    }
    cloudChapterIds = new Set(cloudChapters.map(c => c.id));
    // Combine this device's chapters with the cloud's one chapter at a time
    // (chapter-merge.js), so a newer edit to one chapter on another device
    // never wipes out unsynced work on a different chapter here.
    const first = window.DPChapterMerge.merge(writingData.chapters, cloudChapters);

    // Before any chapter's text here is replaced by a newer cloud copy, keep
    // this device's text in version history (skipped if it matches the last
    // saved version, so stale copies don't pile up).
    if (first.replaced.length && window.DPVersions && window.DPVersions.saveBeforeSync) {
        await Promise.all(first.replaced.map(ch =>
            window.DPVersions.saveBeforeSync(ch.id, ch.content || '', activeProjectId)
                .catch(err => console.warn('Version before sync not saved:', err))));
    }
    // Merge again with this device's chapters as they are now, in case the
    // writer typed while those versions were saving (their newer edit wins).
    const result = window.DPChapterMerge.merge(writingData.chapters, cloudChapters);

    // The whole book takes the winning order, with the time it was set
    orderConflict = result.orderConflict ? { cloudIds: window.DPChapterStore.sortByOrder(cloudChapters).map(c => c.id) } : null;
    const cloudPlace = {};
    cloudChapters.forEach(c => { cloudPlace[c.id] = c.order + '|' + (Number(c.orderAt) || 0); });
    let renumbered = false;
    result.chapters.forEach((c, i) => {
        if (c.order !== i || (Number(c.orderAt) || 0) !== result.orderStamp) renumbered = true;
        c.order = i;
        if (result.orderStamp) c.orderAt = result.orderStamp;
    });
    const orderOutOfStep = result.chapters.some(c => cloudPlace[c.id] !== undefined && cloudPlace[c.id] !== c.order + '|' + (Number(c.orderAt) || 0));

    if (result.changed || renumbered) {
        writingData.chapters = result.chapters;
        saveMeta();
        recountChapters();
        reconcileSyncLedger();
        renderAll();
        updateFooter();
    }

    if (result.toPush.length) {
        setSaveStatus('saving');
        Promise.all(result.toPush.map(ch => sendChapter(ch)))
            .then(() => setSaveStatus('saved'))
            .catch(() => setSaveStatus('local-only'));
    } else if (result.changed) {
        setSaveStatus('saved');
    }

    renderOrderNotice();
    if (orderOutOfStep && !orderConflict) scheduleOrderSave();

    // Chapters are now current: add any sprint waiting for the end of one
    applySprintAppends();
});

// ── Font size ─────────────────────────────────────────────────────────────────
const FONT_SIZES = { sm: ['0.82rem', '1.6'], md: ['1.05rem', '1.7'], lg: ['1.5rem', '1.8'] };

function applyWriteAreaFontSize() {
    const [fs, lh] = FONT_SIZES[currentFontSize] || FONT_SIZES.md;
    let styleEl = document.getElementById('writeFontSizeStyle');
    if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = 'writeFontSizeStyle';
        document.head.appendChild(styleEl);
    }
    styleEl.textContent = `.write-area { font-size: ${fs} !important; line-height: ${lh} !important; }`;
    ['sm', 'md', 'lg'].forEach(s => {
        const btn = document.getElementById('fsBtn_' + s);
        if (btn) btn.classList.toggle('active', s === currentFontSize);
    });
}

window.setFontSize = function(size) {
    currentFontSize = size;
    localStorage.setItem('writeFontSize', size);
    applyWriteAreaFontSize();
};

// ── Story import ──────────────────────────────────────────────────────────────
// The import dialog is in import.js. It shows what it found and then calls
// dpAddImportedChapters, which only ever ADDS chapters at the end of the
// project (new ids; nothing existing changes).
window.triggerImportStory = function() {
    if (window.DPImport) window.DPImport.open();
};

// Imported words are already written, so they are marked as counted: they
// show as imported in the Writing Record and are never added to the tracker,
// XP, streaks or the leaderboard. proj.writeWords (the total of counted
// words across chapters) is raised by the same amount to keep the ledger
// consistent; the tracker total itself is not touched.
window.dpAddImportedChapters = function(list) {
    const added = [];
    const now = Date.now();
    list.forEach((item, i) => {
        const html = sanitizeHtml(item.html || '');
        const wc = countWords(html);
        const order = writingData.chapters.length;
        const ch = {
            id: makeId() + i, title: (item.title || '').trim() || ('Chapter ' + (order + 1)),
            order, wordCount: wc, syncedWords: wc, content: html, updatedAt: now + i
        };
        writingData.chapters.push(ch);
        added.push(ch);
        if (window.DPEvidence) {
            const tmp = document.createElement('div'); tmp.innerHTML = html;
            window.DPEvidence.recordNewChapter(ch.id, activeProjectId, tmp.textContent || '', 'import');
        }
    });
    if (!added.length) return 0;
    writingData.chapters.forEach((c, i) => c.order = i);
    saveMeta();
    scheduleOrderSave();

    const counted = added.reduce((s, c) => s + c.syncedWords, 0);
    const dpData = JSON.parse(localStorage.getItem('draftPunkData') || '{}');
    const proj = dpData.projects && dpData.projects[activeProjectId];
    if (proj && counted) {
        // Same as a sync: the ledger total is the sum of every chapter's counted words
        proj.writeWords = writingData.chapters.reduce((s, c) => s + (c.syncedWords || 0), 0);
        localStorage.setItem('draftPunkData', JSON.stringify(dpData));
    }

    renderAll();
    updateFooter();
    if (window.pushWritingChapterToCloud) {
        setSaveStatus('saving');
        Promise.all(added.map(ch => sendChapter(ch)))
            .then(() => setSaveStatus('saved'))
            .catch(() => { added.forEach(ch => failedCloudSaves.add(ch.id)); setSaveStatus('local-only'); });
    }
    return added.length;
};

function escapeHtml(str) {
    return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

// ── Boot ──────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
    init();
    // Writers not signed in: chapters here are the only copy, so add any
    // waiting sprint now. Signed-in writers: after the cloud merge.
    if (!localStorage.getItem('dpUserId')) applySprintAppends();
    applyWriteAreaFontSize();
    if (!navigator.onLine) setSaveStatus('offline');
    // Data menu → RESTORE on another page brings the writer here
    if (/[?&]restore=1/.test(location.search) && window.DPImport) {
        history.replaceState(null, '', location.pathname);
        window.DPImport.open('backup');
    }
});
