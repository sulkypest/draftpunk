// ── Start over ───────────────────────────────────────────────────────────────
// For writers with the one-project limit: set the current book aside and begin
// a new one.
//
// SAFETY: this never deletes anything. The old project gets one extra field,
// `archivedAt`; its chapters, notes, beats, characters, history and Writing
// Record are not opened, moved or changed, on the device or in the cloud. The
// old book stays in PROJECTS with BRING BACK, and BACKUP still includes it.
// Nothing at all is saved until the writer presses START on the new project's
// form, and then the old book is set aside and the new one added in one save.
(function () {
    const $ = id => document.getElementById(id);
    let backupDone = false;

    const signedIn = () => !!localStorage.getItem('dpUserId');
    function current() {
        const dp = loadDpData();
        const id = dp.activeProjectId;
        return { dp, id, p: id && dp.projects && dp.projects[id] };
    }

    window.openStartOver = function () {
        const { p } = current();
        if (!p) return;
        if (window.closeProjectLimit) closeProjectLimit();
        backupDone = false;
        $('soName').textContent = p.title || 'UNTITLED';
        $('soWords').textContent = (p.total || 0).toLocaleString();
        $('soWhere').textContent = signedIn()
            ? 'It stays in your account and on this device.'
            : 'You’re not signed in, so it stays only in this browser. If the browser’s data is cleared, your backup file is the only copy.';
        $('soStatus').textContent = '';
        $('soConfirm').value = '';
        $('soBackup').disabled = false;
        refresh();
        $('startOverOverlay').style.display = 'flex';
        $('soTitle').focus();
    };
    window.closeStartOver = function () { $('startOverOverlay').style.display = 'none'; };

    function refresh() {
        const typed = $('soConfirm').value.trim().replace(/\s+/g, ' ').toUpperCase() === 'START OVER';
        $('soConfirm').disabled = !backupDone;
        $('soGo').disabled = !(backupDone && typed);
    }
    window.startOverRefresh = refresh;

    window.startOverBackup = async function () {
        $('soBackup').disabled = true;
        $('soStatus').textContent = 'Making your backup…';
        let r = null;
        try { r = await window.exportData(); } catch (e) { console.warn('Backup failed:', e); }
        $('soBackup').disabled = false;
        backupDone = !!(r && r.complete);
        $('soStatus').textContent = backupDone
            ? 'Backup downloaded. Check it’s in your downloads before you go on.'
            : 'A complete backup couldn’t be made, so you can’t start over yet. Check your connection and try again.';
        refresh();
    };

    // Confirmed: show the new project's form. Still nothing saved.
    window.startOverContinue = function () {
        const { id, p } = current();
        if (!p || $('soGo').disabled) return;
        window._startOverFrom = id;
        closeStartOver();
        $('mainDashboard').classList.add('hidden');
        $('setup').style.display = 'block';
        $('setupCancel').style.display = '';
        $('setup').scrollIntoView();
    };

    // Called by start() with the new project. One save does both jobs.
    window.finishStartOver = function (newId, project) {
        const { dp, id } = current();
        if (id !== window._startOverFrom || !dp.projects[id]) {
            alert('Your open project has changed since you began, so nothing has been altered. Please try again.');
            location.href = 'index.html?dashboard';
            return;
        }
        dp.projects[id].archivedAt = Date.now();
        dp.projects[newId] = project;
        dp.activeProjectId = newId;
        save(dp, 'write.html');
    };

    // Swap: the archived book comes back, and (with the limit) the open one is set aside.
    window.bringBackProject = function (id) {
        const { dp, id: openId, p } = current();
        const back = dp.projects && dp.projects[id];
        if (!back) return;
        const swap = !!(p && openId !== id && window.dpProjectLimitApplies && window.dpProjectLimitApplies());
        if (!confirm('Bring back "' + (back.title || 'UNTITLED') + '"?' + (swap
            ? '\n\n"' + (p.title || 'UNTITLED') + '" will be set aside in its place. Nothing is deleted, and you can swap them again.' : ''))) return;
        delete back.archivedAt;
        if (swap) dp.projects[openId].archivedAt = Date.now();
        dp.activeProjectId = id;
        save(dp, 'index.html?dashboard');
    };

    function save(dp, next) {
        try { localStorage.setItem('draftPunkData', JSON.stringify(dp)); }
        catch (e) {
            alert('This device’s storage is full, so nothing has been changed.');
            location.href = 'index.html?dashboard';
            return;
        }
        location.href = next;
    }
})();
