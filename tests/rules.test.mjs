// Firestore rules tests for the Nov 2026 age changes.
// Needs the Firestore emulator:  npx firebase emulators:exec --only firestore "node tests/rules.test.mjs"
// (requires: npm i -D @firebase/rules-unit-testing firebase)
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { doc, setDoc, getDoc, deleteDoc, updateDoc, getDocs, collection, query, where, writeBatch, deleteField } from 'firebase/firestore';

const env = await initializeTestEnvironment({
    projectId: 'dp-rules-test',
    firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8') }
});
const Y = new Date().getUTCFullYear();
const ADULT = { birthYear: Y - 30, birthMonth: 1, termsVersion: '2026-11' };
const TEEN  = { birthYear: Y - 17, birthMonth: 1, termsVersion: '2026-11' };
const CHILD = { birthYear: Y - 14, birthMonth: 1, termsVersion: '2026-11' };

async function seed() {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async ctx => {
        const db = ctx.firestore();
        const put = (p, d) => setDoc(doc(db, p), d);
        await put('users/adult', { username: 'adult', friends: ['teen', 'child', 'old'] });
        await put('users/teen',  { username: 'teen',  friends: ['adult'] });
        await put('users/child', { username: 'child', friends: ['adult'] });
        await put('users/old',   { username: 'old',   friends: ['adult'] });   // hasn't answered yet
        await put('users/stranger', { username: 'stranger', friends: [] });
        await put('users/adult/private/account', ADULT);
        await put('users/teen/private/account', TEEN);
        await put('users/child/private/account', CHILD);
        await put('users/stranger/private/account', ADULT);
        await put('users/adult/writing/ch1', { text: 'hello' });
        await put('users/child/writing/ch1', { text: 'hello' });
        await put('users/child/private/data', { x: 1 });
        await put('usernames/teen', { uid: 'teen' });
        await put('usernames/adult', { uid: 'adult' });
        await put('users/adult/private/blocks', { uids: ['stranger2'] });
        await put('users/stranger2', { username: 'stranger2', friends: ['adult'] });
        await put('users/stranger2/private/account', ADULT);
        await put('users/adult', { username: 'adult', friends: ['teen', 'child', 'old', 'stranger2'] });
        await put('shares/child_ch1', { ownerId: 'child', sharedWith: ['adult', 'teen'] });
    });
}
const as = uid => env.authenticatedContext(uid).firestore();
const msg = (from, to) => ({ from, to, body: 'hi', read: false, createdAt: 1 });
let n = 0, failed = 0;
async function t(name, fn) {
    try { await fn(); n++; console.log('ok   ', name); }
    catch (e) { failed++; console.log('FAIL ', name, '\n      ', e.message); }
}

await seed();
// Writing is never age-checked
await t('child can still write', () => assertSucceeds(setDoc(doc(as('child'), 'users/child/writing/ch2'), { text: 'x' })));
await t('child can still read own private data', () => assertSucceeds(getDoc(doc(as('child'), 'users/child/private/data'))));
await t('existing writer with no birth date can write', () => assertSucceeds(setDoc(doc(as('old'), 'users/old/writing/ch1'), { text: 'x' })));

// Birth date
await t('can give a birth date', () => assertSucceeds(setDoc(doc(as('old'), 'users/old/private/account'), ADULT)));
await t('can\'t change it', () => assertFails(setDoc(doc(as('child'), 'users/child/private/account'), ADULT)));
await t('can re-accept terms', () => assertSucceeds(setDoc(doc(as('child'), 'users/child/private/account'), { termsVersion: '2027-01' }, { merge: true })));
await t('can\'t read someone else\'s', () => assertFails(getDoc(doc(as('adult'), 'users/child/private/account'))));
await t('silly month refused', () => assertFails(setDoc(doc(as('newbie'), 'users/newbie/private/account'), { birthYear: 2000, birthMonth: 13 })));
await t('own account doc deletable (account deletion)', () => assertSucceeds(deleteDoc(doc(as('teen'), 'users/teen/private/account'))));
await seed();

// Messages
await t('adult -> teen friend', () => assertSucceeds(setDoc(doc(as('adult'), 'messages/m1'), msg('adult', 'teen'))));
await t('teen -> adult friend', () => assertSucceeds(setDoc(doc(as('teen'), 'messages/m2'), msg('teen', 'adult'))));
await t('adult -> not-yet-answered friend', () => assertSucceeds(setDoc(doc(as('adult'), 'messages/m3'), msg('adult', 'old'))));
await t('child can\'t send', () => assertFails(setDoc(doc(as('child'), 'messages/m4'), msg('child', 'adult'))));
await t('can\'t send to child', () => assertFails(setDoc(doc(as('adult'), 'messages/m5'), msg('adult', 'child'))));
await t('not-yet-answered can\'t send', () => assertFails(setDoc(doc(as('old'), 'messages/m6'), msg('old', 'adult'))));
await t('stranger can\'t message (not a friend)', () => assertFails(setDoc(doc(as('stranger'), 'messages/m7'), msg('stranger', 'teen'))));

// Friend requests
const fr = (from, to) => ({ from, to, fromUsername: from, toUsername: to, createdAt: 1 });
await t('no request to a 16/17 year old', () => assertFails(setDoc(doc(as('stranger'), 'friendRequests/stranger_teen'), fr('stranger', 'teen'))));
await t('16/17 year old can send a request', () => assertSucceeds(setDoc(doc(as('teen'), 'friendRequests/teen_stranger'), fr('teen', 'stranger'))));
await t('request to a not-yet-answered writer', () => assertSucceeds(setDoc(doc(as('stranger'), 'friendRequests/stranger_old'), fr('stranger', 'old'))));
await t('no request to child', () => assertFails(setDoc(doc(as('stranger'), 'friendRequests/stranger_child'), fr('stranger', 'child'))));
await t('child can\'t send request', () => assertFails(setDoc(doc(as('child'), 'friendRequests/child_stranger'), fr('child', 'stranger'))));

// Groups
const grp = owner => ({ ownerId: owner, members: [owner, 'adult'], name: 'G' });
await t('teen can create group', () => assertSucceeds(setDoc(doc(as('teen'), 'groups/g1'), grp('teen'))));
await t('child can\'t create group', () => assertFails(setDoc(doc(as('child'), 'groups/g2'), grp('child'))));

// Shares
await t('child can\'t share', () => assertFails(setDoc(doc(as('child'), 'shares/child_ch2'), { ownerId: 'child', sharedWith: ['adult'] })));
await t('child can narrow an old share', () => assertSucceeds(setDoc(doc(as('child'), 'shares/child_ch1'), { ownerId: 'child', sharedWith: ['adult'] })));
await t('child can delete an old share', () => assertSucceeds(deleteDoc(doc(as('child'), 'shares/child_ch1'))));
await t('adult can share', () => assertSucceeds(setDoc(doc(as('adult'), 'shares/adult_x'), { ownerId: 'adult', sharedWith: ['teen'] })));
await t('nobody can overwrite another\'s share', () => assertFails(setDoc(doc(as('stranger'), 'shares/adult_x'), { ownerId: 'stranger', sharedWith: [] })));

// Usernames
await t('can\'t take someone else\'s username', () => assertFails(setDoc(doc(as('stranger'), 'usernames/teen'), { uid: 'stranger' })));
await t('can claim a free username', () => assertSucceeds(setDoc(doc(as('stranger'), 'usernames/newname'), { uid: 'stranger' })));

// Profiles are owner-only now
await t('can read own profile', () => assertSucceeds(getDoc(doc(as('adult'), 'users/adult'))));
await t('can\'t read someone else\'s profile', () => assertFails(getDoc(doc(as('teen'), 'users/adult'))));
// Leaderboard
const lb = name => ({ username: name, totalWords: 10, wordsThisWeek: 1, wordsThisMonth: 1, wordsThisYear: 1, weekEndsAt: 1, monthEndsAt: 1, yearEndsAt: 1 });
await t('write own leaderboard record', () => assertSucceeds(setDoc(doc(as('adult'), 'leaderboard/adult'), lb('adult'))));
await t('others can read it', () => assertSucceeds(getDoc(doc(as('teen'), 'leaderboard/adult'))));
await t('can\'t use someone else\'s username', () => assertFails(setDoc(doc(as('stranger'), 'leaderboard/stranger'), lb('adult'))));
await t('can\'t add other fields', () => assertFails(setDoc(doc(as('adult'), 'leaderboard/adult'), { ...lb('adult'), photoURL: 'x' })));
await t('can\'t write someone else\'s record', () => assertFails(setDoc(doc(as('teen'), 'leaderboard/adult'), lb('adult'))));
// Blocking
await t('blocked writer can\'t message (even as a friend)', () => assertFails(setDoc(doc(as('stranger2'), 'messages/b1'), msg('stranger2', 'adult'))));
await t('blocked writer can\'t send a request', () => assertFails(setDoc(doc(as('stranger2'), 'friendRequests/stranger2_adult'), fr('stranger2', 'adult'))));
// Reports
const rep = { from: 'teen', type: 'message', targetUid: 'adult', targetUsername: 'adult', path: 'messages/m1', excerpt: 'hi', reason: 'other', note: '', createdAt: 1 };
await t('can send a report', () => assertSucceeds(setDoc(doc(as('teen'), 'reports/r1'), rep)));
await t('can\'t read reports', () => assertFails(getDoc(doc(as('teen'), 'reports/r1'))));
await t('can\'t report as someone else', () => assertFails(setDoc(doc(as('child'), 'reports/r2'), rep)));

// Admin and suspension
const admin = env.authenticatedContext('ross', { admin: true }).firestore();
await t('admin can read reports', () => assertSucceeds(getDoc(doc(admin, 'reports/r1'))));
await t('admin can mark a report dealt with', () => assertSucceeds(setDoc(doc(admin, 'reports/r1'), { status: 'done', adminNote: 'warned', handledAt: 2 }, { merge: true })));
await t('admin can\'t rewrite what was reported', () => assertFails(setDoc(doc(admin, 'reports/r1'), { excerpt: 'changed' }, { merge: true })));
await t('non-admin can\'t claim admin by field', () => assertFails(getDoc(doc(env.authenticatedContext('teen', { admin: false }).firestore(), 'reports/r1'))));
await t('admin can read a reported message', () => assertSucceeds(getDoc(doc(admin, 'messages/m1'))));
await t('admin can delete a reported message', () => assertSucceeds(deleteDoc(doc(admin, 'messages/m1'))));
await t('non-admin can\'t suspend', () => assertFails(setDoc(doc(as('teen'), 'suspended/adult'), { at: 1 })));
await t('admin can suspend', () => assertSucceeds(setDoc(doc(admin, 'suspended/adult'), { at: 1, reason: 'test' })));
await t('suspended writer can see why', () => assertSucceeds(getDoc(doc(as('adult'), 'suspended/adult'))));
await t('suspended writer can still read their writing', () => assertSucceeds(getDoc(doc(as('adult'), 'users/adult/writing/ch1'))));
await t('suspended writer can\'t add to their writing', () => assertFails(setDoc(doc(as('adult'), 'users/adult/writing/ch1'), { text: 'more' })));
await t('suspended writer can\'t save project data', () => assertFails(setDoc(doc(as('adult'), 'users/adult/private/data'), { x: 2 })));
await t('suspended writer can still delete their writing (account deletion)', () => assertSucceeds(deleteDoc(doc(as('adult'), 'users/adult/writing/ch1'))));
await t('suspended writer can\'t message', () => assertFails(setDoc(doc(as('adult'), 'messages/s1'), msg('adult', 'teen'))));
await t('suspended writer can\'t lift it', () => assertFails(deleteDoc(doc(as('adult'), 'suspended/adult'))));
await t('admin can lift it', () => assertSucceeds(deleteDoc(doc(admin, 'suspended/adult'))));
await t('writing works again after', () => assertSucceeds(setDoc(doc(as('adult'), 'users/adult/writing/ch2'), { text: 'back' })));
await t('other writers unaffected throughout', () => assertSucceeds(setDoc(doc(as('teen'), 'users/teen/writing/ch1'), { text: 'x' })));

// Notices
const note = { type: 'update', title: 'Hello', body: 'News', buttonText: '', buttonUrl: '', startAt: 1, endAt: 0, createdAt: 1 };
await t('admin can post a notice', () => assertSucceeds(setDoc(doc(admin, 'announcements/n1'), note)));
await t('writers can read notices', () => assertSucceeds(getDoc(doc(as('teen'), 'announcements/n1'))));
await t('writers can\'t post notices', () => assertFails(setDoc(doc(as('adult'), 'announcements/n2'), note)));
await t('writers can\'t edit notices', () => assertFails(setDoc(doc(as('adult'), 'announcements/n1'), { ...note, title: 'x' })));
await t('signed-out can\'t read notices', () => assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'announcements/n1'))));
await t('writer can record seen notices', () => assertSucceeds(setDoc(doc(as('adult'), 'users/adult/private/notices'), { seen: ['n1'], offersOff: true })));
await t('admin can delete a notice', () => assertSucceeds(deleteDoc(doc(admin, 'announcements/n1'))));

// Writing Record (Nov 2026): share links are written only by the server
await env.withSecurityRulesDisabled(async ctx => {
    await setDoc(doc(ctx.firestore(), 'evidenceShares/aaaaaaaaaaaaaaaaaaaaaaaa'), { uid: 'adult', title: 'T', issuedBy: 'draft-punk' });
});
const anon = env.unauthenticatedContext().firestore();
await t('anyone can read a share link', () => assertSucceeds(getDoc(doc(anon, 'evidenceShares/aaaaaaaaaaaaaaaaaaaaaaaa'))));
await t('writer can\'t create a share link from the browser', () => assertFails(setDoc(doc(as('adult'), 'evidenceShares/bbbbbbbbbbbbbbbbbbbbbbbb'), { uid: 'adult', title: 'T' })));
await t('writer can\'t rewrite their own share link', () => assertFails(setDoc(doc(as('adult'), 'evidenceShares/aaaaaaaaaaaaaaaaaaaaaaaa'), { uid: 'adult', totals: { typed: 1e9 } })));
await t('others can\'t delete it', () => assertFails(deleteDoc(doc(as('teen'), 'evidenceShares/aaaaaaaaaaaaaaaaaaaaaaaa'))));
await t('writer can stop sharing', () => assertSucceeds(deleteDoc(doc(as('adult'), 'evidenceShares/aaaaaaaaaaaaaaaaaaaaaaaa'))));
await t('writer can still save Writing Record figures', () => assertSucceeds(setDoc(doc(as('teen'), 'users/teen/evidence/ch1'), { projectId: 'p', devices: { d: { typed: 1 } } }, { merge: true })));
await t('writer can still read their share list', () => assertSucceeds(getDoc(doc(as('teen'), 'users/teen/evidence/_shares'))));

// Record codes and owners (Nov 2026): no account ID in the public report
await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'evidenceShares/cccccccccccccccccccccccc'), { title: 'T', code: 'DP-0000-AAAA', issuedBy: 'draft-punk' });
    await setDoc(doc(db, 'recordOwners/cccccccccccccccccccccccc'), { uid: 'adult', code: 'DP-0000-AAAA' });
    await setDoc(doc(db, 'recordCodes/DP-0000-AAAA'), { shareId: 'cccccccccccccccccccccccc' });
});
await t('anyone can look up a record code', () => assertSucceeds(getDoc(doc(anon, 'recordCodes/DP-0000-AAAA'))));
await t('nobody can make a record code', () => assertFails(setDoc(doc(as('adult'), 'recordCodes/DP-1111-BBBB'), { shareId: 'cccccccccccccccccccccccc' })));
await t('nobody can repoint a record code', () => assertFails(setDoc(doc(as('adult'), 'recordCodes/DP-0000-AAAA'), { shareId: 'x' })));
await t('owner can read their record owner entry', () => assertSucceeds(getDoc(doc(as('adult'), 'recordOwners/cccccccccccccccccccccccc'))));
await t('others can\'t read who owns a record', () => assertFails(getDoc(doc(as('teen'), 'recordOwners/cccccccccccccccccccccccc'))));
await t('signed-out can\'t read who owns a record', () => assertFails(getDoc(doc(anon, 'recordOwners/cccccccccccccccccccccccc'))));
await t('nobody can claim a record', () => assertFails(setDoc(doc(as('teen'), 'recordOwners/cccccccccccccccccccccccc'), { uid: 'teen' })));
await t('others can\'t delete the code', () => assertFails(deleteDoc(doc(as('teen'), 'recordCodes/DP-0000-AAAA'))));
await t('others can\'t delete the report', () => assertFails(deleteDoc(doc(as('teen'), 'evidenceShares/cccccccccccccccccccccccc'))));
await t('owner can delete the code', () => assertSucceeds(deleteDoc(doc(as('adult'), 'recordCodes/DP-0000-AAAA'))));
await t('owner can delete the report (no account ID in it)', () => assertSucceeds(deleteDoc(doc(as('adult'), 'evidenceShares/cccccccccccccccccccccccc'))));
await t('owner can delete the owner entry last', () => assertSucceeds(deleteDoc(doc(as('adult'), 'recordOwners/cccccccccccccccccccccccc'))));
await t('a report with no owner entry and no account ID can\'t be deleted by anyone', async () => {
    await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), 'evidenceShares/dddddddddddddddddddddddd'), { title: 'T' }));
    await assertFails(deleteDoc(doc(as('adult'), 'evidenceShares/dddddddddddddddddddddddd')));
});

// Chapter order and deleting a project (Dec 2026)
await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    for (const c of ['o1', 'o2']) await setDoc(doc(db, 'users/adult/writing/' + c), { projectId: 'p', content: 'text ' + c, order: 0 });
    await setDoc(doc(db, 'users/adult/writing/o1/versions/v1'), { projectId: 'p' });
    await setDoc(doc(db, 'users/adult/evidence/o1'), { projectId: 'p' });
    await setDoc(doc(db, 'users/adult/private/data'), { updatedAt: 1, draftPunkData: { activeProjectId: 'q', projects: { p: { title: 'P' }, q: { title: 'Q' } } }, notesData: { p: [1], q: [2] } });
    await setDoc(doc(db, 'shares/adult_o1'), { ownerId: 'adult', projectId: 'p', sharedWith: ['teen'] });
});
const batchOrder = who => { const db = as(who), b = writeBatch(db); ['o1', 'o2'].forEach((c, i) => b.update(doc(db, 'users/adult/writing/' + c), { order: 1 - i, orderAt: 5 })); return b.commit(); };
await t('owner can save a whole book\'s order', () => assertSucceeds(batchOrder('adult')));
await t('saving the order leaves the text alone', async () => { const d = (await getDoc(doc(as('adult'), 'users/adult/writing/o1'))).data(); if (d.content !== 'text o1' || d.order !== 1) throw new Error(JSON.stringify(d)); });
await t('nobody else can change the order', () => assertFails(batchOrder('teen')));
await t('looking up a link with no owner entry is refused (the app allows for this)', () => assertFails(getDoc(doc(as('adult'), 'recordOwners/none'))));
await t('deleting a link that has already gone is refused (the app allows for this)', () => assertFails(deleteDoc(doc(as('adult'), 'evidenceShares/none'))));
await t('deleting a project: owner can find their shares', () => assertSucceeds(getDocs(query(collection(as('adult'), 'shares'), where('ownerId', '==', 'adult')))));
await t('deleting a project: chapters, history, record and shares go together', () => { const db = as('adult'), b = writeBatch(db); ['users/adult/writing/o1/versions/v1', 'users/adult/evidence/o1', 'shares/adult_o1', 'users/adult/writing/o1', 'users/adult/writing/o2'].forEach(p => b.delete(doc(db, p))); return assertSucceeds(b.commit()); });
await t('deleting a project: only that project leaves the record', async () => {
    const ref = doc(as('adult'), 'users/adult/private/data');
    await assertSucceeds(setDoc(ref, { updatedAt: 2, draftPunkData: { projects: { p: deleteField() } }, notesData: { p: deleteField() } }, { merge: true }));
    const d = (await getDoc(ref)).data();
    if (JSON.stringify(Object.keys(d.draftPunkData.projects)) !== '["q"]' || d.draftPunkData.activeProjectId !== 'q' || d.notesData.p || !d.notesData.q) throw new Error(JSON.stringify(d));
});


// Reactions (Dec 2026)
await seed();
await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore(), put = (p, d) => setDoc(doc(db, p), d);
    await put('messages/rm', { from: 'adult', to: 'teen', body: 'hi' });
    await put('messages/rc', { from: 'adult', to: 'child', body: 'hi' });
    await put('messages/rb', { from: 'adult', to: 'stranger2', body: 'hi' });
    await put('shares/rs', { ownerId: 'adult', chapterId: 'ch1', sharedWith: ['teen', 'stranger'], content: 'words' });
    await put('groups/rg', { ownerId: 'adult', members: ['adult', 'teen', 'stranger'], name: 'G' });
    await put('groups/rg/messages/gm', { from: 'stranger', body: 'hi' });
});
const rxm = (me, target, more) => ({ kind: 'message', from: me, ownerId: 'adult', targetId: target, reaction: 'lol', createdAt: 1, ...more });
const rxc = (me, more) => ({ kind: 'chapter', from: me, ownerId: 'adult', targetId: 'rs', chapterId: 'ch1', reaction: 'love', createdAt: 1, ...more });
const rxg = (me, more) => ({ from: me, ownerId: 'stranger', messageId: 'gm', reaction: 'fire', createdAt: 1, ...more });
const R = (who, path) => doc(as(who), path);
await t('react to a message sent to me', () => assertSucceeds(setDoc(R('teen', 'reactions/m_rm_teen'), rxm('teen', 'rm'))));
await t('change my reaction', () => assertSucceeds(setDoc(R('teen', 'reactions/m_rm_teen'), rxm('teen', 'rm', { reaction: 'like' }))));
await t('can\'t react to a message sent to someone else', () => assertFails(setDoc(R('stranger', 'reactions/m_rm_stranger'), rxm('stranger', 'rm'))));
await t('can\'t react as someone else', () => assertFails(setDoc(R('adult', 'reactions/m_rm_teen'), rxm('teen', 'rm'))));
await t('can\'t have a second reaction to one message', () => assertFails(setDoc(R('teen', 'reactions/another'), rxm('teen', 'rm'))));
await t('under-16 can\'t react', () => assertFails(setDoc(R('child', 'reactions/m_rc_child'), rxm('child', 'rc'))));
await t('blocked writer can\'t react', () => assertFails(setDoc(R('stranger2', 'reactions/m_rb_stranger2'), rxm('stranger2', 'rb'))));
await t('a reaction can\'t carry other text', () => assertFails(setDoc(R('teen', 'reactions/m_rm_teen'), rxm('teen', 'rm', { note: 'x' }))));
await t('a reaction can\'t be a sentence', () => assertFails(setDoc(R('teen', 'reactions/m_rm_teen'), rxm('teen', 'rm', { reaction: 'you are awful' }))));
await t('react to a chapter shared with me', () => assertSucceeds(setDoc(R('teen', 'reactions/c_adult_ch1_teen'), rxc('teen'))));
await t('non-friend can\'t react to a chapter', () => assertFails(setDoc(R('stranger', 'reactions/c_adult_ch1_stranger'), rxc('stranger'))));
await t('can\'t react to a chapter not shared with me', () => assertFails(setDoc(R('old', 'reactions/c_adult_ch1_old'), rxc('old'))));
await t('writer can list reactions to their work', async () => { const s = await getDocs(query(collection(as('adult'), 'reactions'), where('ownerId', '==', 'adult'))); if (s.size !== 2) throw new Error('got ' + s.size); });
await t('writer can list reactions to one share', () => assertSucceeds(getDocs(query(collection(as('adult'), 'reactions'), where('ownerId', '==', 'adult'), where('targetId', '==', 'rs')))));
await t('other readers can\'t see them', () => assertFails(getDocs(query(collection(as('stranger'), 'reactions'), where('ownerId', '==', 'adult')))));
await t('others can\'t remove a reaction', () => assertFails(deleteDoc(R('stranger', 'reactions/c_adult_ch1_teen'))));
await t('I can remove mine', () => assertSucceeds(deleteDoc(R('teen', 'reactions/m_rm_teen'))));
await t('removing one already gone is fine', () => assertSucceeds(deleteDoc(R('teen', 'reactions/m_rm_teen'))));
await t('writer can clear reactions to their chapter', () => assertSucceeds(deleteDoc(R('adult', 'reactions/c_adult_ch1_teen'))));
await t('reacting still doesn\'t let a reader change the chapter', () => assertFails(setDoc(R('teen', 'shares/rs'), { content: 'changed' }, { merge: true })));
await t('group member can react', () => assertSucceeds(setDoc(R('teen', 'groups/rg/reactions/gm_teen'), rxg('teen'))));
await t('can\'t react to my own group message', () => assertFails(setDoc(R('stranger', 'groups/rg/reactions/gm_stranger'), rxg('stranger'))));
await t('outsider can\'t react in a group', () => assertFails(setDoc(R('old', 'groups/rg/reactions/gm_old'), rxg('old'))));
await t('members see the group\'s reactions', () => assertSucceeds(getDocs(collection(as('adult'), 'groups/rg/reactions'))));
await t('outsiders don\'t', () => assertFails(getDocs(collection(as('old'), 'groups/rg/reactions'))));
await t('account deletion: find mine in a group', () => assertSucceeds(getDocs(query(collection(as('teen'), 'groups/rg/reactions'), where('from', '==', 'teen')))));
await t('another member can\'t remove my group reaction', async () => {
    await env.withSecurityRulesDisabled(ctx => updateDoc(doc(ctx.firestore(), 'groups/rg'), { members: ['adult', 'teen', 'stranger', 'old'] }));
    await assertFails(deleteDoc(R('old', 'groups/rg/reactions/gm_teen')));
});
await t('group creator can remove one', () => assertSucceeds(deleteDoc(R('adult', 'groups/rg/reactions/gm_teen'))));
await t('suspended writer can\'t react', async () => {
    await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), 'suspended/teen'), { at: 1 }));
    await assertFails(setDoc(R('teen', 'reactions/m_rm_teen'), rxm('teen', 'rm')));
});

console.log(`\n${n} passed, ${failed} failed`);
await env.cleanup();
process.exit(failed ? 1 : 0);
