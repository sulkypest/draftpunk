// ── Word Runner editor ───────────────────────────────────────────────────────
// The same writing tools as a chapter in WRITE (undo/redo, bold, italic,
// underline, scene headings, clear formatting, clean pasting) for the sprint
// box. It is deliberately separate from write.js, so nothing here can touch a
// chapter: it only ever knows about the one element it is given.
//
// It also measures how the sprint was written for the Writing Record, by the
// same rules as chapters (evidence.js): characters typed, pasted and deleted,
// each paste (time and size, never the text), the writer's own text moved
// within the sprint, and the minutes with writing in them.
(function (root) {
    'use strict';
    const ALLOWED = new Set(['b', 'strong', 'i', 'em', 'u', 'h2', 'h3', 'p', 'br', 'div']);
    const UNDO_MAX_STEPS = 100, UNDO_IDLE_MS = 1000, UNDO_MAX_STEP_MS = 4000, UNDO_BIG_CHANGE = 30;

    // Keeps the allowed tags, with no attributes. Parsed in an inert document,
    // so nothing in the text can load or run.
    function sanitise(html) {
        const body = new DOMParser().parseFromString('<body>' + (html || ''), 'text/html').body;
        body.querySelectorAll('script,style,template,iframe,object').forEach(el => el.remove());
        Array.from(body.querySelectorAll('*')).forEach(el => {
            Array.from(el.attributes).forEach(a => el.removeAttribute(a.name));
            if (!ALLOWED.has(el.tagName.toLowerCase())) el.replaceWith(...Array.from(el.childNodes));
        });
        body.normalize();
        return body;
    }

    // Editors store the first line as bare text and the rest as <div>s. For a
    // chapter every line must be its own block, or a sprint added after a
    // chapter's last line would run on from it. Returns clean <p>/<h2>/<h3>
    // blocks with blank lines trimmed from the start and end.
    function toBlocks(html) {
        const body = sanitise(html), out = [];
        let cur = null;
        // A soft line break (Shift+Enter) stays inside its paragraph, as in
        // WRITE; the one browsers leave at the end of a line is dropped
        const flush = () => {
            if (!cur) return;
            while (cur.lastChild && cur.lastChild.nodeName === 'BR') cur.lastChild.remove();
            out.push(cur); cur = null;
        };
        (function walk(node) {
            Array.from(node.childNodes).forEach(n => {
                const tag = n.nodeType === 1 ? n.tagName.toLowerCase() : '';
                if (tag === 'h2' || tag === 'h3') { flush(); out.push(n); return; }
                if (tag === 'p' || tag === 'div') { flush(); const before = out.length; walk(n); flush();
                    if (out.length === before) out.push(document.createElement('p')); return; }
                if (n.nodeType !== 1 && n.nodeType !== 3) return;
                if (!cur) cur = document.createElement('p');
                cur.appendChild(n.cloneNode(true));
            });
        })(body);
        flush();
        const empty = el => !(el.textContent || '').trim();
        while (out.length && empty(out[0])) out.shift();
        while (out.length && empty(out[out.length - 1])) out.pop();
        return out.map(el => {
            const tag = el.tagName.toLowerCase();
            return empty(el) ? '<p><br></p>' : `<${tag}>${el.innerHTML}</${tag}>`;
        });
    }

    function blocksToText(blocks) {
        const d = document.implementation.createHTMLDocument('');
        return blocks.map(b => {
            d.body.innerHTML = b.replace(/<br>/g, '\n');
            const t = d.body.textContent;
            return b === '<p><br></p>' ? '' : t;
        }).join('\n');
    }

    const squash = t => String(t || '').replace(/\s+/g, '');
    const wordsIn = t => (root.DPWordCount ? root.DPWordCount.countWordsText(t || '') : 0);

    function emptyStats() {
        return { typed: 0, pasted: 0, deleted: 0, moved: 0, pastes: [], moves: [], minutes: [] };
    }

    // el: the contenteditable. opts.onChange(): after every change.
    // opts.onHistory(canUndo, canRedo): when the undo/redo buttons change.
    function create(el, opts) {
        opts = opts || {};
        let stats = emptyStats(), lastLen = 0, pending = null, clips = [];
        let h, lastShiftEnterAt = 0;

        const length = () => (el.textContent || '').length;
        const readOnly = () => el.getAttribute('contenteditable') !== 'true';

        // ── Undo / redo (as in WRITE) ────────────────────────────────────────
        function newHistory(html) {
            h = { stack: [{ html, caret: null, caretBefore: null, sealed: true }], index: 0,
                  lastInputAt: 0, stepStartedAt: 0, lastCategory: null, forceNext: false,
                  pendingBoundary: false, lastSelBefore: null };
            tellHistory();
        }
        function tellHistory() {
            if (opts.onHistory) opts.onHistory(!readOnly() && h.index > 0, !readOnly() && h.index < h.stack.length - 1);
        }
        function caretOffset(useStart) {
            const sel = root.getSelection();
            if (!sel || !sel.rangeCount) return null;
            const r = sel.getRangeAt(0);
            if (!el.contains(r.startContainer)) return null;
            const pre = document.createRange();
            pre.selectNodeContents(el);
            if (useStart) pre.setEnd(r.startContainer, r.startOffset); else pre.setEnd(r.endContainer, r.endOffset);
            return pre.toString().length;
        }
        function placeCaret(offset) {
            if (offset == null) return;
            const r = document.createRange(), w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            let left = offset, node, last = null, set = false;
            while ((node = w.nextNode())) {
                last = node;
                if (left <= node.length) { r.setStart(node, left); set = true; break; }
                left -= node.length;
            }
            if (!set) { if (last) r.setStart(last, last.length); else r.setStart(el, el.childNodes.length); }
            r.collapse(true);
            if (document.activeElement === el) {
                const sel = root.getSelection();
                sel.removeAllRanges(); sel.addRange(r);
            }
            const rect = r.getBoundingClientRect(), box = el.getBoundingClientRect();
            if (rect.height && (rect.top < box.top + 10 || rect.bottom > box.bottom - 10)) {
                el.scrollTop += rect.top - box.top - box.height / 3;
            }
        }
        function category(type) {
            if (!type) return 'other';
            if (type.startsWith('delete')) return 'delete';
            if (type === 'insertText' || type === 'insertCompositionText') return 'type';
            return type;
        }
        function record(type) {
            const html = el.innerHTML, now = Date.now(), cur = h.stack[h.index];
            if (cur.html === html) return;
            const cat = category(type);
            const boundary = h.pendingBoundary || Math.abs(html.length - cur.html.length) > UNDO_BIG_CHANGE ||
                             (cat !== 'type' && cat !== 'delete');
            const caret = caretOffset(false);
            if (cur.sealed || h.forceNext || boundary || cat !== h.lastCategory ||
                now - h.lastInputAt > UNDO_IDLE_MS || now - h.stepStartedAt > UNDO_MAX_STEP_MS) {
                h.stack.length = h.index + 1;
                h.stack.push({ html, caret, caretBefore: h.lastSelBefore != null ? h.lastSelBefore : cur.caret, sealed: boundary });
                h.index = h.stack.length - 1;
                h.stepStartedAt = now;
                if (h.stack.length > UNDO_MAX_STEPS) { h.stack.shift(); h.stack[0].sealed = true; h.index--; }
            } else { cur.html = html; cur.caret = caret; }
            h.lastInputAt = now; h.lastCategory = cat;
            h.forceNext = false; h.pendingBoundary = false; h.lastSelBefore = null;
            tellHistory();
        }
        function restore(index, caret) {
            h.index = index;
            h.forceNext = true;
            el.innerHTML = h.stack[index].html;
            lastLen = length();                    // restored text isn't new writing
            placeCaret(caret);
            tellHistory();
            if (opts.onChange) opts.onChange();
        }
        function undo() {
            if (readOnly() || h.index <= 0) return;
            const from = h.stack[h.index];
            restore(h.index - 1, from.caretBefore != null ? from.caretBefore : h.stack[h.index - 1].caret);
        }
        function redo() {
            if (readOnly() || h.index >= h.stack.length - 1) return;
            restore(h.index + 1, h.stack[h.index + 1].caret);
        }

        // ── Measuring ────────────────────────────────────────────────────────
        function measure(type) {
            const now = Date.now(), len = length(), delta = len - lastLen;
            lastLen = len;
            const p = pending; pending = null;
            const dropped = !p && (type === 'insertFromDrop' || type === 'insertFromPaste' || type === 'insertFromYank');
            const inserted = p ? p.c : Math.max(delta, 0);
            const removed = Math.max(0, inserted - delta);
            if (inserted > 0) {
                if (p && p.clip) {                 // the writer's own words, moved within the sprint
                    stats.moved += inserted;
                    stats.moves.push({ t: now, c: inserted, w: p.w });
                    if (p.clip.cut) {              // the cut was a move, not a deletion
                        stats.deleted = Math.max(0, stats.deleted - Math.min(p.clip.chars, inserted));
                        p.clip.cut = false;
                    }
                } else if (p || dropped) {
                    stats.pasted += inserted;
                    stats.pastes.push({ t: now, c: inserted, w: p ? p.w : 0 });
                } else stats.typed += inserted;
            }
            if (removed > 0) stats.deleted += removed;
            const m = Math.floor(now / 60000);
            if (stats.minutes[stats.minutes.length - 1] !== m) stats.minutes.push(m);
        }

        // ── Events ───────────────────────────────────────────────────────────
        el.addEventListener('beforeinput', e => {
            const type = e.inputType || '';
            if (type === 'historyUndo' || type === 'historyRedo') {
                e.preventDefault();
                if (type === 'historyUndo') undo(); else redo();
                return;
            }
            const sel = root.getSelection();
            h.lastSelBefore = caretOffset(true);
            if ((sel && sel.rangeCount && !sel.getRangeAt(0).collapsed) ||
                /^(deleteBy|insertFrom|insertReplacementText|format|deleteWord|deleteSoftLine|deleteHardLine|deleteEntireSoftLine)/.test(type)) {
                h.pendingBoundary = true;
            }
            // Some phone keyboards send a line break for Return: make it a paragraph
            if (type === 'insertLineBreak' && Date.now() - lastShiftEnterAt > 500) {
                e.preventDefault();
                document.execCommand('insertParagraph');
            }
        });
        el.addEventListener('input', e => { record(e.inputType); measure(e.inputType); if (opts.onChange) opts.onChange(); });
        el.addEventListener('paste', e => {
            e.preventDefault();
            if (readOnly()) return;
            const text = (e.clipboardData || root.clipboardData).getData('text/plain') || '';
            if (!text) return;
            const key = squash(text);
            h.pendingBoundary = true;
            // Line breaks aren't characters in the box, so they aren't counted
            pending = { c: text.replace(/[\r\n]/g, '').length, w: wordsIn(text), clip: clips.find(c => c.key && c.key === key) || null };
            const before = el.innerHTML;
            document.execCommand('insertText', false, text);
            if (el.innerHTML === before) pending = null;
        });
        ['copy', 'cut'].forEach(kind => el.addEventListener(kind, () => {
            const sel = root.getSelection();
            if (!sel || !sel.rangeCount || sel.isCollapsed) return;
            const r = sel.getRangeAt(0);
            if (!el.contains(r.startContainer) || !el.contains(r.endContainer)) return;
            const key = squash(sel.toString());
            clips = clips.filter(c => c.key !== key).slice(-19);
            clips.push({ key, cut: kind === 'cut' && !readOnly(), chars: r.toString().length });
        }));
        el.addEventListener('keydown', e => {
            if (e.key === 'Enter' && e.shiftKey) lastShiftEnterAt = Date.now();
            if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
            const k = e.key.toLowerCase();
            if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
            else if (k === 'y' || k === 'z') { e.preventDefault(); redo(); }
        });

        function format(cmd) {
            if (readOnly()) return;
            if (document.activeElement !== el) el.focus();
            if (cmd !== 'heading') { document.execCommand(cmd); return; }
            const sel = root.getSelection(), n = sel && sel.rangeCount ? sel.anchorNode : null;
            const at = n ? (n.nodeType === 3 ? n.parentElement : n) : null;
            document.execCommand('formatBlock', false, at && at.closest('h2, h3') ? 'p' : 'h2');
        }

        const blocks = () => toBlocks(el.innerHTML);
        // Start again with `html` in the box (a kept draft), or empty
        function load(html, keptStats) {
            el.innerHTML = html ? toBlocks(html).join('') : '';
            stats = Object.assign(emptyStats(), keptStats || {});
            lastLen = length(); pending = null; clips = [];
            newHistory(el.innerHTML);
        }
        load('');

        return {
            load, undo, redo, format,
            html: () => blocks().join(''),
            text: () => blocksToText(blocks()),
            words: () => (root.DPWordCount ? root.DPWordCount.countWordsHtml(el.innerHTML) : wordsIn(el.textContent)),
            isEmpty: () => !(el.textContent || '').trim(),
            stats: () => JSON.parse(JSON.stringify(stats)),
            setReadOnly(on) { el.setAttribute('contenteditable', on ? 'false' : 'true'); tellHistory(); },
            focus: () => el.focus()
        };
    }

    root.DPSprintEditor = { create, toBlocks, blocksToText };
})(window);
