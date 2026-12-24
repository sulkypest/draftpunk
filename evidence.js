// ── Writing Record (evidence of how text was entered) ─────────────────────────
// Records, per chapter, how text arrived in Draft Punk: typed (keyboard,
// phone keyboard, dictation, Word Runner sprints), pasted, dropped in or
// imported from a file, plus what was deleted, active writing minutes per day
// and every paste (time and size only — never the pasted text).
//
// SAFETY: this is kept apart from the chapter text, in its own storage key
// ('writingEvidence'). Every write is wrapped so a failure here can never stop
// a chapter from saving, and the record is size-capped. If browser storage
// fills up, write.js drops this record locally (it is backed up to the cloud
// for signed-in writers) so the chapter text can still be saved.
//
// RESTORING (Nov 2026): a chapter record that is (re)created in this browser
// is marked `restore` until this device's own figures in the cloud have been
// checked. Its figures are not sent to the cloud before then, and any figures
// the cloud already holds for this device (for example after the local copy
// was dropped to make room for chapter text) are added back first. Before
// this, a dropped local copy started again from zero and then overwrote this
// device's figures in the cloud.
(function () {
    const KEY          = 'writingEvidence';
    const MAX_PASTES   = 300;         // per chapter per device; older ones are summarised
    const MAX_BYTES    = 400 * 1024;  // hard cap for the local record
    const SAVE_DELAY   = 2000;
    const CLOUD_DELAY  = 10000;

    function pad(n) { return String(n).padStart(2, '0'); }
    function dayKey(t) { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
    function minuteKey(t) { return Math.floor(t / 60000); }

    function deviceId() {
        let id = null;
        try { id = localStorage.getItem('dpDeviceId'); } catch (e) {}
        if (!id) {
            id = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
            try { localStorage.setItem('dpDeviceId', id); } catch (e) {}
        }
        return id;
    }

    function emptyCounters() {
        return { typed: 0, pasted: 0, dropped: 0, imported: 0, deleted: 0,
                 pastes: [], earlierPastes: 0, earlierPastedChars: 0, days: {}, lastMinute: 0,
                 // Moving your own text (Dec 2026). Text cut or copied from a
                 // chapter and pasted into one in the same project is counted
                 // once, where it first arrived: not again as typed or pasted.
                 moved: 0, moves: [],
                 gave: {},                 // chapter id -> characters moved out of this chapter into it
                 folded: [],               // ids of chapters whose records were folded into this one
                 foldedBaselineChars: 0,   // their untracked text
                 foldedBaselineWords: 0 };
    }
    function fill(c) {          // records made before Dec 2026 lack the newer fields
        if (!c) return c;
        if (!(Number(c.moved) >= 0)) c.moved = 0;
        if (!Array.isArray(c.moves)) c.moves = [];
        if (!c.gave || typeof c.gave !== 'object') c.gave = {};
        if (!Array.isArray(c.folded)) c.folded = [];
        if (!(Number(c.foldedBaselineChars) >= 0)) c.foldedBaselineChars = 0;
        if (!(Number(c.foldedBaselineWords) >= 0)) c.foldedBaselineWords = 0;
        return c;
    }

    let data = null;
    function load() {
        if (data) return data;
        try { data = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { data = null; }
        if (!data || typeof data !== 'object' || !data.chapters) data = { v: 1, chapters: {} };
        data.device = deviceId();
        return data;
    }

    let saveTimer = null;
    function scheduleSave() {
        clearTimeout(saveTimer);
        saveTimer = setTimeout(saveNow, SAVE_DELAY);
    }
    function saveNow() {
        clearTimeout(saveTimer);
        if (!data) return;
        try {
            let json = JSON.stringify(data);
            if (json.length > MAX_BYTES) { compact(); json = JSON.stringify(data); }
            localStorage.setItem(KEY, json);
        } catch (e) {
            // Storage full or unavailable: keep the record in memory only.
            // Never let this affect the writing itself.
            console.warn('Writing Record not saved locally:', e);
        }
    }
    // Shrink paste lists if the record gets large
    function compact() {
        Object.values(data.chapters).forEach(rec => {
            const c = rec.mine;
            if (c && c.pastes.length > 50) {
                const old = c.pastes.splice(0, c.pastes.length - 50);
                c.earlierPastes += old.length;
                c.earlierPastedChars += old.reduce((s, p) => s + p.c, 0);
            }
        });
    }

    // Plain text of the editor, used to measure changes
    function textLen(editor) { return (editor.textContent || '').length; }
    function wordsIn(text) { const t = (text || '').trim(); return t ? t.split(/\s+/).length : 0; }

    // Make sure a chapter has a record. Text already in the chapter when its
    // record is first made is marked as "untracked" — neither typed nor pasted.
    function ensure(id, projectId, currentText) {
        const d = load();
        let rec = d.chapters[id];
        if (!rec) {
            rec = d.chapters[id] = {
                projectId: projectId,
                startedAt: Date.now(),
                baselineChars: (currentText || '').length,
                baselineWords: wordsIn(currentText),
                mine: emptyCounters(),
                others: {},
                restore: true
            };
            scheduleSave();
        }
        if (!rec.mine) rec.mine = emptyCounters();
        fill(rec.mine);
        if (!rec.others) rec.others = {};
        return rec;
    }

    function d0() { return load(); }
    const lastLen   = {};   // chapter id -> text length after the last recorded change
    const lastWords = {};
    const pending   = {};   // chapter id -> { source, inserted } set just before a known insert

    function today(rec, t) {
        const k = dayKey(t);
        const c = rec.mine;
        if (!c.days[k]) c.days[k] = { typed: 0, pasted: 0, deleted: 0, min: 0, words: 0 };
        return c.days[k];
    }

    function touchMinute(rec, t) {
        const m = minuteKey(t);
        if (rec.mine.lastMinute !== m) {
            rec.mine.lastMinute = m;
            today(rec, t).min++;
        }
    }

    const cloudTimers = {};
    function scheduleCloud(id) {
        clearTimeout(cloudTimers[id]);
        cloudTimers[id] = setTimeout(() => pushChapter(id), CLOUD_DELAY);
    }
    // Add two sets of one device's figures together (used when restoring:
    // `a` is what the cloud held, `b` what this browser recorded since).
    function addCounters(a, b) {
        const out = emptyCounters();
        ['typed', 'pasted', 'dropped', 'imported', 'deleted', 'earlierPastes', 'earlierPastedChars']
            .forEach(k => out[k] = (Number(a[k]) || 0) + (Number(b[k]) || 0));
        out.pastes = [...(Array.isArray(a.pastes) ? a.pastes : []), ...(Array.isArray(b.pastes) ? b.pastes : [])]
            .sort((x, y) => x.t - y.t);
        while (out.pastes.length > MAX_PASTES) {
            const old = out.pastes.shift();
            out.earlierPastes++; out.earlierPastedChars += old.c || 0;
        }
        [a.days || {}, b.days || {}].forEach(days => Object.entries(days).forEach(([k, v]) => {
            const t = out.days[k] || (out.days[k] = { typed: 0, pasted: 0, deleted: 0, min: 0, words: 0 });
            ['typed', 'pasted', 'deleted', 'min', 'words'].forEach(f => t[f] += Number(v && v[f]) || 0);
        }));
        out.lastMinute = Math.max(Number(a.lastMinute) || 0, Number(b.lastMinute) || 0);
        out.moved = (Number(a.moved) || 0) + (Number(b.moved) || 0);
        out.moves = [...(Array.isArray(a.moves) ? a.moves : []), ...(Array.isArray(b.moves) ? b.moves : [])]
            .sort((x, y) => x.t - y.t);
        if (out.moves.length > MAX_PASTES) out.moves.splice(0, out.moves.length - MAX_PASTES);
        [a.gave, b.gave].forEach(g => Object.entries(g && typeof g === 'object' ? g : {})
            .forEach(([k, v]) => { out.gave[k] = (out.gave[k] || 0) + (Number(v) || 0); }));
        out.folded = Array.from(new Set([...(Array.isArray(a.folded) ? a.folded : []), ...(Array.isArray(b.folded) ? b.folded : [])]));
        out.foldedBaselineChars = (Number(a.foldedBaselineChars) || 0) + (Number(b.foldedBaselineChars) || 0);
        out.foldedBaselineWords = (Number(a.foldedBaselineWords) || 0) + (Number(b.foldedBaselineWords) || 0);
        return out;
    }

    // Bring back this device's own figures from the cloud copy of a chapter
    // (doc may be null: the cloud has nothing for this chapter yet).
    function restoreFrom(rec, doc, device) {
        if (!rec.restore) return;
        if (doc) {
            const own = doc.devices && doc.devices[device];
            if (own && typeof own === 'object') rec.mine = addCounters(own, rec.mine || emptyCounters());
            if (doc.startedAt && doc.startedAt < rec.startedAt) {
                rec.startedAt = doc.startedAt;
                rec.baselineChars = doc.baselineChars || 0;
                rec.baselineWords = doc.baselineWords || 0;
            }
        }
        delete rec.restore;
    }

    async function pushChapter(id) {
        const d = load();
        let rec = d.chapters[id];
        if (!rec || !window.pushEvidenceToCloud) return;
        if (rec.restore) {
            if (!window.pullEvidenceChapter) return;
            let doc;
            try { doc = await window.pullEvidenceChapter(id); }
            catch (e) { console.warn('Writing Record: cloud copy not checked yet; will try again', e); return; }
            if (doc === undefined) return;            // signed out
            rec = d.chapters[id];
            if (!rec) return;
            restoreFrom(rec, doc, d.device);
            saveNow();
        }
        await window.pushEvidenceToCloud(id, {
            projectId: rec.projectId, startedAt: rec.startedAt,
            baselineChars: rec.baselineChars, baselineWords: rec.baselineWords
        }, d.device, rec.mine);
    }

    window.DPEvidence = {
        // Call when an editor is (re)rendered, so the next change is measured
        // from its current length. Creates the record if needed.
        attach(id, projectId, editor) {
            const text = editor.textContent || '';
            ensure(id, projectId, text);
            lastLen[id]   = text.length;
            lastWords[id] = wordsIn(text);
        },

        // Called by the paste handler just before inserting pasted text
        // source 'moved': the writer's own text from a chapter of this project
        // (write.js recognises it). move: { from, cut, cutChars, cutDay }.
        notePaste(id, text, source, move) {
            pending[id] = { source: source || 'pasted', inserted: (text || '').length, words: wordsIn(text), move: move || null };
        },

        // Called on every input event in a chapter editor
        recordInput(id, projectId, editor, inputType) {
            const rec = ensure(id, projectId, '');
            const now = Date.now();
            const len = textLen(editor);
            const prev = (lastLen[id] != null) ? lastLen[id] : len;
            const delta = len - prev;
            lastLen[id] = len;

            const p = pending[id]; delete pending[id];
            let source = 'typed';
            let inserted = Math.max(delta, 0);
            if (p) { source = p.source; inserted = p.inserted; }
            else if (inputType === 'insertFromDrop')  source = 'dropped';
            else if (inputType === 'insertFromPaste' || inputType === 'insertFromYank') source = 'pasted';
            const removed = Math.max(0, inserted - delta);

            const c = rec.mine, day = today(rec, now);
            if (inserted > 0 && source === 'moved') {
                // Already counted where it first arrived: not typed, not pasted
                const mv = (p && p.move) || {};
                c.moved = (c.moved || 0) + inserted;
                c.moves.push({ t: now, c: inserted, w: p ? p.words : 0, from: String(mv.from || '') });
                if (c.moves.length > MAX_PASTES) c.moves.shift();
                const src = mv.from && d0().chapters[mv.from];
                if (src && src.mine) {
                    fill(src.mine);
                    if (mv.from !== id) src.mine.gave[id] = (src.mine.gave[id] || 0) + inserted;
                    // The cut that took it out of its chapter was a move, not a deletion
                    const back = Math.min(Number(mv.cutChars) || 0, inserted);
                    if (mv.cut && back > 0) {
                        src.mine.deleted = Math.max(0, (src.mine.deleted || 0) - back);
                        const cd = mv.cutDay && src.mine.days[mv.cutDay];
                        if (cd) cd.deleted = Math.max(0, (cd.deleted || 0) - back);
                    }
                    if (mv.from !== id) scheduleCloud(mv.from);
                }
            } else if (inserted > 0) {
                c[source] += inserted;
                if (source === 'typed') day.typed += inserted; else day.pasted += inserted;
                if (source !== 'typed') {
                    c.pastes.push({ t: now, c: inserted, w: p ? p.words : 0, k: source });
                    if (c.pastes.length > MAX_PASTES) {
                        const old = c.pastes.shift();
                        c.earlierPastes++; c.earlierPastedChars += old.c;
                    }
                }
            }
            if (removed > 0) { c.deleted += removed; day.deleted += removed; }

            const w = wordsIn(editor.textContent);
            day.words += w - (lastWords[id] != null ? lastWords[id] : w);
            lastWords[id] = w;

            touchMinute(rec, now);
            scheduleSave();
            scheduleCloud(id);
        },

        // Undo/redo restores earlier text: re-measure without counting it
        resync(id, editor) {
            lastLen[id]   = textLen(editor);
            lastWords[id] = wordsIn(editor.textContent);
        },

        // A chapter created from imported or sprint text
        recordNewChapter(id, projectId, text, source, pastedChars) {
            const d = load();
            const rec = d.chapters[id] = {
                projectId: projectId, startedAt: Date.now(),
                baselineChars: 0, baselineWords: 0,
                mine: emptyCounters(), others: {}
            };
            const now = Date.now(), len = (text || '').length, day = today(rec, now);
            if (source === 'sprint') {
                const pasted = Math.min(len, pastedChars || 0);
                rec.mine.typed += len - pasted; day.typed += len - pasted;
                if (pasted > 0) {
                    rec.mine.pasted += pasted; day.pasted += pasted;
                    rec.mine.pastes.push({ t: now, c: pasted, w: 0, k: 'pasted', note: 'Word Runner sprint' });
                }
                rec.sprint = true;
            } else {
                rec.mine.imported += len; day.pasted += len;
                rec.mine.pastes.push({ t: now, c: len, w: wordsIn(text), k: 'imported' });
            }
            day.words += wordsIn(text);
            saveNow();
            if (window.pushEvidenceToCloud) setTimeout(() => pushChapter(id), 3000);
        },

        // A Word Runner sprint added to a chapter (Dec 2026). `s` holds what
        // the sprint box measured as it was written: characters typed, pasted
        // and deleted, each paste (time and size), the minutes with writing
        // in them (minute numbers since 1970) and the final word count.
        // isNew: the sprint became a new chapter. Otherwise it was added to
        // the end of an existing one: that chapter's record (or, if it has
        // none, a new one counting its earlier text as untracked) is added to.
        recordSprint(id, projectId, existingText, s, isNew) {
            const d = load();
            let rec;
            if (isNew) {
                rec = d.chapters[id] = { projectId, startedAt: Date.now(), baselineChars: 0, baselineWords: 0,
                                         mine: emptyCounters(), others: {} };
            } else {
                rec = ensure(id, projectId, existingText || '');
            }
            const n = v => Math.max(0, Number(v) || 0);
            const now = Date.now(), c = rec.mine, day = today(rec, now);
            const typed = n(s.typed), pasted = n(s.pasted), deleted = n(s.deleted);
            c.typed += typed;     day.typed += typed;
            c.pasted += pasted;   day.pasted += pasted;
            c.deleted += deleted; day.deleted += deleted;
            // The writer's own words cut or copied and pasted within the sprint:
            // counted once, where they were typed, as in a chapter
            c.moved = n(c.moved) + n(s.moved);
            (Array.isArray(s.moves) ? s.moves : []).forEach(m => {
                c.moves.push({ t: n(m.t) || now, c: n(m.c), w: n(m.w), from: String(id) });
            });
            while (c.moves.length > MAX_PASTES) c.moves.shift();
            (Array.isArray(s.pastes) ? s.pastes : []).forEach(p => {
                c.pastes.push({ t: n(p.t) || now, c: n(p.c), w: n(p.w), k: 'pasted', note: 'Word Runner sprint' });
            });
            while (c.pastes.length > MAX_PASTES) {
                const old = c.pastes.shift();
                c.earlierPastes++; c.earlierPastedChars += old.c || 0;
            }
            // Active minutes, on the day each minute fell
            const mins = Array.from(new Set((Array.isArray(s.minutes) ? s.minutes : []).map(Number)))
                .filter(m => m > 0).sort((a, b) => a - b);
            mins.forEach(m => {
                if (m === c.lastMinute) return;
                today(rec, m * 60000).min++;
            });
            if (mins.length) c.lastMinute = Math.max(c.lastMinute || 0, mins[mins.length - 1]);
            day.words += n(s.words);
            rec.sprint = true;
            saveNow();
            if (window.pushEvidenceToCloud) setTimeout(() => pushChapter(id), 3000);
        },

        removeChapter(id) {
            const d = load();
            if (d.chapters[id]) { delete d.chapters[id]; saveNow(); }
        },

        // Today's key for a chapter's daily figures (write.js notes it when
        // text is cut, so a later move can take the cut back off that day)
        dayKey(t) { return dayKey(t || Date.now()); },

        // The chapter that received most of the text moved out of this one,
        // if it's still in the project (existingIds). Used when a chapter is
        // deleted: its record goes with its text rather than disappearing.
        foldTargetFor(id, existingIds) {
            const d = load(), rec = d.chapters[id];
            if (!rec) return null;
            const have = new Set(existingIds || []);
            const gave = {};
            [rec.mine, ...Object.values(rec.others || {})].filter(Boolean).forEach(c =>
                Object.entries(c.gave && typeof c.gave === 'object' ? c.gave : {}).forEach(([k, v]) => {
                    if (k !== id && have.has(k)) gave[k] = (gave[k] || 0) + (Number(v) || 0);
                }));
            let best = null;
            Object.keys(gave).forEach(k => { if (gave[k] > 0 && (!best || gave[k] > gave[best])) best = k; });
            return best;
        },

        // Fold one chapter's Writing Record into another's (merging chapters,
        // or deleting one whose text was moved elsewhere). Every device's
        // figures for `fromId` are added to this device's figures for `toId`,
        // so nothing is counted twice and nothing is lost: typed stays typed,
        // pasted stays pasted, and its untracked text stays untracked. The
        // cloud copy of `fromId` is then emptied and marked, so it is never
        // counted again. Never throws: the writing itself is never held up.
        async foldInto(fromId, toId, projectId, toText, opts) {
            try {
                const d = load();
                // The receiving chapter's record is made now, before the page
                // redraws, so the folded chapter's text is never taken as its
                // untracked text
                ensure(toId, projectId, toText || '');
                let src = d.chapters[fromId];
                // Bring in the latest cloud copy of the chapter being folded in
                let doc = null;
                if (window.pullEvidenceChapter) {
                    try { doc = await window.pullEvidenceChapter(fromId); } catch (e) { doc = null; }
                }
                if (doc && doc.foldedInto) doc = null;          // already folded elsewhere
                if (!src && doc) {
                    src = { projectId, startedAt: doc.startedAt || Date.now(),
                            baselineChars: doc.baselineChars || 0, baselineWords: doc.baselineWords || 0,
                            mine: emptyCounters(), others: {}, restore: true };
                }
                if (!src) return false;                         // nothing recorded for it
                if (src.restore) restoreFrom(src, doc, d.device);
                const others = doc && doc.devices
                    ? Object.fromEntries(Object.entries(doc.devices).filter(([k]) => k !== d.device))
                    : (src.others || {});
                let all = fill(JSON.parse(JSON.stringify(src.mine || emptyCounters())));
                Object.values(others).forEach(c => { if (c && typeof c === 'object') all = addCounters(all, c); });
                all.gave = {};                                  // only needed to find a fold target
                const dst = ensure(toId, projectId, toText || '');
                dst.mine = addCounters(dst.mine, all);
                dst.mine.folded = Array.from(new Set([...dst.mine.folded, fromId, ...(all.folded || [])]));
                dst.mine.foldedBaselineChars += Number(src.baselineChars) || 0;
                dst.mine.foldedBaselineWords += Number(src.baselineWords) || 0;
                if (src.sprint) dst.sprint = true;
                // Moves into this chapter from the folded one are now within it
                delete d.chapters[fromId];
                saveNow();
                if (window.clearEvidenceChapter) {
                    try {
                        await window.clearEvidenceChapter(fromId, { projectId, foldedInto: toId,
                            chapterMerged: !!(opts && opts.merged), foldedAt: Date.now() });
                    } catch (e) { console.warn('Writing Record: folded chapter not cleared in the cloud yet', e); }
                }
                if (window.pushEvidenceToCloud) setTimeout(() => pushChapter(toId), 1500);
                return true;
            } catch (e) {
                console.warn('Writing Record fold:', e);
                return false;
            }
        },

        // A chapter brought back from RECENTLY DELETED after being merged or
        // folded into another: its old figures already count there, so it
        // starts a fresh record (its text untracked), and its cloud copy loses
        // the merged mark so other devices don't remove it again.
        unfold(id, projectId) {
            const d = load();
            delete d.chapters[id];
            saveNow();
            if (window.clearEvidenceChapter) {
                window.clearEvidenceChapter(id, { projectId }).catch(e => console.warn('Writing Record unfold:', e));
            }
        },

        // Merge records pulled from the cloud: other devices' figures are
        // replaced by the cloud copy; this device's own figures stay local.
        mergeFromCloud(docs) {
            const d = load();
            (docs || []).forEach(doc => {
                if (doc.foldedInto) {                 // folded into another chapter (merge)
                    if (d.chapters[doc.id]) delete d.chapters[doc.id];
                    return;
                }
                const devices = doc.devices || {};
                let rec = d.chapters[doc.id];
                if (!rec) {
                    rec = d.chapters[doc.id] = {
                        projectId: doc.projectId, startedAt: doc.startedAt || Date.now(),
                        baselineChars: doc.baselineChars || 0, baselineWords: doc.baselineWords || 0,
                        mine: emptyCounters(), others: {}, restore: true
                    };
                }
                if (rec.restore) restoreFrom(rec, doc, d.device);
                else if (doc.startedAt && doc.startedAt < rec.startedAt) {
                    // Another device started tracking earlier — its baseline is the true one
                    rec.startedAt = doc.startedAt;
                    rec.baselineChars = doc.baselineChars || 0;
                    rec.baselineWords = doc.baselineWords || 0;
                }
                rec.others = {};
                Object.keys(devices).forEach(dev => { if (dev !== d.device) rec.others[dev] = devices[dev]; });
            });
            saveNow();
        },

        // Totals for one chapter across all devices
        summarise(id) {
            const d = load();
            const rec = d.chapters[id];
            if (!rec) return null;
            const all = [rec.mine, ...Object.values(rec.others || {})].filter(Boolean);
            const sum = { typed: 0, pasted: 0, dropped: 0, imported: 0, deleted: 0, pastes: [], earlierPastes: 0, earlierPastedChars: 0, days: {},
                          moved: 0, moves: [], folded: [], foldedBaselineWords: 0 };
            all.forEach(c => {
                ['typed', 'pasted', 'dropped', 'imported', 'deleted', 'earlierPastes', 'earlierPastedChars', 'moved', 'foldedBaselineWords'].forEach(k => sum[k] += Number(c[k]) || 0);
                (c.pastes || []).forEach(p => sum.pastes.push(p));
                (Array.isArray(c.moves) ? c.moves : []).forEach(m => sum.moves.push(m));
                (Array.isArray(c.folded) ? c.folded : []).forEach(f => { if (!sum.folded.includes(f)) sum.folded.push(f); });
                Object.entries(c.days || {}).forEach(([k, v]) => {
                    const t = sum.days[k] || (sum.days[k] = { typed: 0, pasted: 0, deleted: 0, min: 0, words: 0 });
                    t.typed += v.typed || 0; t.pasted += v.pasted || 0; t.deleted += v.deleted || 0;
                    t.min += v.min || 0; t.words += v.words || 0;
                });
            });
            sum.pastes.sort((a, b) => a.t - b.t);
            sum.moves.sort((a, b) => a.t - b.t);
            return { startedAt: rec.startedAt, baselineChars: rec.baselineChars, baselineWords: rec.baselineWords,
                     sprint: !!rec.sprint, devices: all.length, ...sum };
        },

        // Drop the local copy (used only to free space for chapter text)
        dropLocal() {
            try { localStorage.removeItem(KEY); } catch (e) {}
        },

        // Send every chapter record of a project to the cloud now (before a
        // share link is issued from the cloud copy). Never throws.
        async pushAll(projectId) {
            const d = load();
            const ids = Object.keys(d.chapters).filter(id => d.chapters[id].projectId === projectId);
            for (const id of ids) {
                clearTimeout(cloudTimers[id]);
                try { await pushChapter(id); } catch (e) { console.warn('Writing Record push:', e); }
            }
        },

        flush: saveNow,
        _load: load,
        _addCounters: addCounters,
        _restoreFrom: restoreFrom
    };

    window.addEventListener('pagehide', saveNow);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveNow(); });
})();
