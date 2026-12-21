// ── Start over ───────────────────────────────────────────────────────────────
// For writers with the one-project limit: give up the current book, for good,
// to begin a new one. Deliberately hard, and there is no way back in the app.
//
// SAFETY
//   • Locked until a COMPLETE backup has been made in this visit, and the
//     writer has typed the book's title.
//   • The erasing itself is in sync.js (dpEraseProject): it finds everything
//     first, touches only things labelled with this project's id, and leaves
//     this device's copy until the account's copy has gone. If anything fails
//     part-way the book stays listed and it can be run again.
//   • Never offered to writers who can have several projects. They use ✕ in
//     PROJECTS, for a project that isn't open: same warning and typed title,
//     with the backup offered rather than required.
(function () {
    const $ = id => document.getElementById(id);
    let target = null, title = '', backupDone = false, busy = false, startingOver = true;

    const tidy = s => String(s || '').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase();
    const plural = (n, one) => n.toLocaleString() + ' ' + one + (n === 1 ? '' : 's');

    window.openStartOver = function () {
        const id = loadDpData().activeProjectId;
        if (!(window.dpProjectLimitApplies && window.dpProjectLimitApplies())) return;
        closeProjectSettings();
        open(id, true);
    };
    window.openDeleteProject = function (id) {
        if (id && id !== loadDpData().activeProjectId) open(id, false);
    };
    function open(id, over) {
        const p = (loadDpData().projects || {})[id];
        if (!p) return;
        target = id; startingOver = over;
        title = tidy(p.title) ? p.title : 'UNTITLED';
        $('soTitle').textContent = over ? 'DELETE THIS BOOK AND START OVER?' : 'DELETE THIS PROJECT?';
        $('soKeeps').textContent = over ? 'Only your daily streak carries on.' : 'Your other projects and your daily streak aren’t affected.';
        $('soExport').style.display = over ? '' : 'none';
        $('soBackup').textContent = over ? '1. DOWNLOAD A BACKUP' : '1. DOWNLOAD A BACKUP (RECOMMENDED)';
        $('soCancel').textContent = over ? 'KEEP MY BOOK' : 'KEEP THIS PROJECT';
        backupDone = busy = false;
        $('soName').textContent = $('soName2').textContent = title;
        $('soFigures').textContent = plural(p.total || 0, 'word') + ', level ' + window.DPTracker.writerLevel(p.xp || 0)
            + ' and ' + plural((p.inventory || []).length, 'buddy').replace('buddys', 'buddies');
        $('soStatus').textContent = $('soError').textContent = '';
        $('soConfirm').value = '';
        refresh();
        $('startOverOverlay').style.display = 'flex';
        $('soTitle').focus();
    }
    window.closeStartOver = function () { if (!busy) $('startOverOverlay').style.display = 'none'; };

    function refresh() {
        $('soBackup').disabled = $('soCancel').disabled = busy;
        const ready = backupDone || !startingOver;
        $('soConfirm').disabled = busy || !ready;
        $('soGo').disabled = busy || !ready || tidy($('soConfirm').value) !== tidy(title);
    }
    window.startOverRefresh = refresh;

    window.startOverBackup = async function () {
        busy = true; backupDone = false; refresh();
        $('soStatus').textContent = 'Making your backup…';
        try {
            await window.dpSyncBeforeErase();              // bring in work from other devices first
            const r = await window.exportData();
            backupDone = !!(r && r.complete);
        } catch (e) { console.warn('Backup before starting over failed:', e); }
        busy = false;
        $('soStatus').textContent = backupDone
            ? 'Backup downloaded. Find it in your downloads and keep it safe before you go on.'
            : 'A complete backup couldn’t be made' + (startingOver ? ', so nothing can be deleted' : '') + '. Check your connection and try again.';
        refresh();
    };

    window.startOverErase = async function () {
        if ($('soGo').disabled) return;
        if ((loadDpData().activeProjectId === target) !== startingOver) { $('soError').textContent = 'A different project is open now, so nothing has been deleted. Close this and try again.'; return; }
        if (!confirm('Last chance.\n\nDelete "' + title + '" from Draft Punk for good?')) return;
        busy = true; refresh();
        $('soError').textContent = 'Deleting… keep this page open.';
        try {
            await window.dpEraseProject(target);
            location.href = 'index.html?dashboard';        // after starting over: the new project form
        } catch (e) {
            console.error('Start over failed:', e);
            busy = false; refresh();
            $('soError').textContent = 'That didn’t finish, so your book is still listed and still on this device. Check your connection and try again.';
        }
    };
})();
