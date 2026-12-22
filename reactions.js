// ── Reactions ────────────────────────────────────────────────────────────────
// Quick reactions to messages and shared chapters: one per person per item.
// They're kept in their own records (sync.js: setReaction and friends), never
// inside the message or the chapter, so reacting can't change either.
// To add another: add a line here. Anything not listed is simply not shown.
(function () {
    const LIST = [
        { code: 'like', emoji: '👍', label: 'LIKE' },
        { code: 'love', emoji: '❤️', label: 'LOVE' },
        { code: 'lol',  emoji: '😂', label: 'LOL' },
        { code: 'gasp', emoji: '😮', label: 'GASP' },
        { code: 'sob',  emoji: '😭', label: 'SOB' },
        { code: 'fire', emoji: '🔥', label: 'FIRE' }
    ];
    const known = code => LIST.find(r => r.code === code);
    const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const face = r => `<span class="rx-emoji" aria-hidden="true">${r.emoji}</span>`;
    const visible = list => (list || []).filter(x => known(x.reaction) && !(window.dpIsBlocked && window.dpIsBlocked(x.from)));

    window.DPReactions = {
        LIST, visible,
        // The row of choices. `mine` is the code already chosen, if any.
        picker(mine, call, words) {
            return `<div class="rx-picker${words ? ' rx-picker-words' : ''}" role="group" aria-label="React">` + LIST.map(r =>
                `<button type="button" class="rx-choice" data-rx="${r.code}" aria-pressed="${r.code === mine}" aria-label="${r.label}" title="${r.label}" onclick="${call(r.code)}">${face(r)}${words ? `<span class="rx-word">${r.label}</span>` : ''}</button>`).join('') + '</div>';
        },
        // One chip per kind of reaction, with a count when more than one
        chips(list, me, call) {
            const seen = visible(list);
            return LIST.map(r => {
                const who = seen.filter(x => x.reaction === r.code);
                if (!who.length) return '';
                const mine = who.some(x => x.from === me);
                return `<button type="button" class="rx-chip${mine ? ' rx-mine' : ''}" data-rx="${r.code}" aria-label="${r.label}, ${who.length}${mine ? ', including you' : ''}" onclick="${call(r.code)}">${face(r)}${who.length > 1 ? `<span>${who.length}</span>` : ''}</button>`;
            }).join('');
        },
        // "😂 ana, ben" for each kind
        who(list, nameOf) {
            const seen = visible(list);
            return LIST.map(r => {
                const names = seen.filter(x => x.reaction === r.code).map(x => esc(nameOf(x.from)));
                return names.length ? `<span class="rx-who-one">${face(r)}<span class="rx-sr">${r.label}: </span>${names.join(', ')}</span>` : '';
            }).join('');
        }
    };
})();
