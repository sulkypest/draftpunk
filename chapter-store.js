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

    const api = { writeMain, readFor, allSetAside, PREFIX };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (typeof window !== 'undefined') window.DPChapterStore = api;
})(typeof window !== 'undefined' ? window : globalThis);
