// ── Chapters on this device, one copy per project ────────────────────────────
// Until Dec 2026 this device kept ONE project's chapters (localStorage
// 'writingData'). Opening a different project and typing replaced them, so a
// writer who isn't signed in (no cloud copy) lost the other project's
// chapters. Now, before 'writingData' is given to another project, the copy
// already there is set aside under 'writingDataFor_<projectId>', and opening
// that project again brings it back.
//
// SAFETY: a copy is only ever moved, never dropped. If it can't be set aside
// (storage full), 'writingData' is left exactly as it was and the save is
// reported as failed, rather than writing over another project.
(function (root) {
    const MAIN = 'writingData';
    const PREFIX = 'writingDataFor_';

    function parse(raw) {
        if (!raw) return null;
        try { const v = JSON.parse(raw); return v && typeof v === 'object' ? v : null; } catch (e) { return undefined; }
    }
    function hasChapters(wd) { return !!(wd && Array.isArray(wd.chapters) && wd.chapters.length); }

    function trySet(storage, key, value, onFull) {
        try { storage.setItem(key, value); return true; }
        catch (e) {
            if (onFull) { try { onFull(); } catch (e2) { /* ignore */ } }
            try { storage.setItem(key, value); return true; } catch (e3) { return false; }
        }
    }

    // Save one project's chapters as this device's open copy.
    // Returns { ok: true } or { ok: false, reason: 'stash' | 'full' }.
    function writeMain(wd, storage, onFull) {
        storage = storage || root.localStorage;
        let curRaw = null;
        try { curRaw = storage.getItem(MAIN); } catch (e) { curRaw = null; }
        const cur = parse(curRaw);
        const unreadable = curRaw && cur === undefined;
        if (unreadable || (hasChapters(cur) && cur.projectId !== wd.projectId)) {
            const key = PREFIX + (unreadable ? 'unreadable-' + Date.now() : (cur.projectId || 'unknown'));
            if (!trySet(storage, key, curRaw, onFull)) return { ok: false, reason: 'stash' };
        }
        if (!trySet(storage, MAIN, JSON.stringify(wd), onFull)) return { ok: false, reason: 'full' };
        // This project's set-aside copy is now the open copy (just saved)
        try { if (wd.projectId) storage.removeItem(PREFIX + wd.projectId); } catch (e) { /* harmless */ }
        return { ok: true };
    }

    // A project's chapters on this device: the open copy if it's that
    // project, otherwise its set-aside copy, otherwise null.
    function readFor(projectId, storage) {
        storage = storage || root.localStorage;
        let main = null, stash = null;
        try { main = parse(storage.getItem(MAIN)); } catch (e) { main = null; }
        if (main && main.projectId === projectId && Array.isArray(main.chapters)) return main;
        try { stash = parse(storage.getItem(PREFIX + projectId)); } catch (e) { stash = null; }
        if (stash && Array.isArray(stash.chapters)) return { ...stash, projectId };
        return null;
    }

    // Every set-aside copy (for backups): [{ projectId, chapters }]
    function allSetAside(storage) {
        storage = storage || root.localStorage;
        const out = [];
        try {
            for (let i = 0; i < storage.length; i++) {
                const k = storage.key(i);
                if (!k || k.indexOf(PREFIX) !== 0) continue;
                const v = parse(storage.getItem(k));
                if (v && Array.isArray(v.chapters)) out.push({ projectId: v.projectId || k.slice(PREFIX.length), chapters: v.chapters });
            }
        } catch (e) { /* nothing more to add */ }
        return out;
    }

    // ── Chapter order (Dec 2026) ─────────────────────────────────────────────
    // Moving a chapter stamps every chapter in the book with the same time
    // (orderAt). Two copies of a book are arranged as a whole by whichever was
    // arranged most recently: positions are never mixed chapter by chapter
    // (that used to jumble books).
    //
    // arrange(local, cloud) → { ids, stamp, conflict }
    //   ids       every chapter id from either copy, in order
    //   stamp     when that order was set (0 = never, i.e. before this existed)
    //   conflict  neither copy has a time and they disagree: this device's
    //             order is used here, and the writer is asked which is right
    const stampOf = list => list.reduce((m, c) => Math.max(m, Number(c.orderAt) || 0), 0);
    const at = c => (Number.isFinite(c.order) ? c.order : Infinity);
    function sortByOrder(list) {
        return (Array.isArray(list) ? list : []).filter(c => c && c.id).slice().sort((a, b) => {
            const x = at(a), y = at(b);
            return x === y ? (a.updatedAt || 0) - (b.updatedAt || 0) : x < y ? -1 : 1;
        });
    }
    function arrange(local, cloud) {
        const l = (Array.isArray(local) ? local : []).filter(c => c && c.id), c = sortByOrder(cloud);
        const ls = stampOf(l), cs = stampOf(c);
        const inL = new Set(l.map(x => x.id)), inC = new Set(c.map(x => x.id));
        // Same time on both but different positions: an older copy of the app
        // (a tab left open) saved one chapter's old position to the cloud.
        // This device's order is the one that was arranged, so it stands.
        const useLocal = ls > cs || (ls === cs && l.some(x => inC.has(x.id)));
        const base = (useLocal ? l : c).map(x => x.id), extra = (useLocal ? c : l).map(x => x.id);
        const inBase = new Set(base), out = base.slice();
        extra.forEach((id, i) => {
            if (inBase.has(id)) return;
            // At the end of its own copy → at the end. Otherwise straight after
            // the chapter it followed there.
            if (extra.slice(i + 1).every(x => !inBase.has(x))) { out.push(id); return; }
            out.splice(i ? out.indexOf(extra[i - 1]) + 1 : 0, 0, id);
        });
        const a = l.filter(x => inC.has(x.id)).map(x => x.id), b = c.filter(x => inL.has(x.id)).map(x => x.id);
        return { ids: out, stamp: Math.max(ls, cs), conflict: !ls && !cs && a.join('|') !== b.join('|') };
    }

    const api = { writeMain, readFor, allSetAside, arrange, sortByOrder, PREFIX };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (typeof window !== 'undefined') window.DPChapterStore = api;
})(typeof window !== 'undefined' ? window : globalThis);
