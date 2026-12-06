import { test } from 'node:test';
import assert from 'node:assert/strict';

const { scanOneDrive, folderUrlOf, shareId, recordingName } = await import('../src/onedrive/scan.js');
const { oneDrive, oneDriveFiles } = await import('../src/onedrive/adapter.js');

// A recorded-style SharePoint: url → JSON, or a status to fail with.
function fakeDrive(routes) {
  const asked = [];
  return {
    asked,
    async get(url) {
      asked.push(url);
      const r = routes[url];
      if (r === undefined) throw Object.assign(new Error(`404 for ${url}`), { status: 404 });
      if (typeof r === 'number') throw Object.assign(new Error(`OneDrive answered ${r}`), { status: r });
      return r;
    },
  };
}

const MY = 'https://uni-my.sharepoint.com';
const SITE = 'https://uni.sharepoint.com';
const SEL = '$select=id,name,size,file,folder,parentReference,webUrl,lastModifiedDateTime';
const item = (origin, drive, id) => `${origin}/_api/v2.0/drives/${drive}/items/${id}`;

// Shared dates relative to today: a series is what was recorded in the past year.
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString();
const recording = {
  remoteItem: {
    id: 'R1', name: 'Systems Architecture Online Lecture-20261110_143613-Meeting Recording.mp4', file: {}, size: 9e8,
    webUrl: `${MY}/personal/lecturer/Documents/Recordings/x.mp4`, parentReference: { driveId: 'D1' },
    shared: { sharedDateTime: daysAgo(10), sharedBy: { user: { displayName: 'Tri Huynh' } } },
  },
};
const older = {
  remoteItem: {
    id: 'R0', name: 'Systems Architecture Online Lecture-20261103_143519-Meeting Recording.mp4', file: {},
    webUrl: `${MY}/personal/lecturer/Documents/Recordings/y.mp4`, parentReference: { driveId: 'D1' },
    shared: { sharedDateTime: daysAgo(17), sharedBy: { user: { displayName: 'Tri Huynh' } } },
  },
};
// Recorded with Teams in Vietnamese: the same series.
const vietnamese = {
  remoteItem: {
    id: 'R2', name: 'Systems Architecture Online Lecture-20261116_143636-Bản ghi cuộc họp.mp4', file: {},
    webUrl: `${MY}/personal/lecturer/Documents/Recordings/z.mp4`, parentReference: { driveId: 'D1' },
    shared: { sharedDateTime: daysAgo(14), sharedBy: { user: { displayName: 'Tri Huynh' } } },
  },
};
const workshop = {
  remoteItem: {
    id: 'W1', name: '[Online] Job-Hunt Ready Workshop _2-20260916_064538UTC-Meeting Recording.mp4', file: {},
    webUrl: `${MY}/personal/careers/Documents/Recordings/w.mp4`, parentReference: { driveId: 'D3' },
    shared: { sharedDateTime: daysAgo(30), sharedBy: { user: { displayName: 'Careers' } } },
  },
};
const lastYear = {
  remoteItem: {
    id: 'Y1', name: 'Old notes.pdf', file: {}, webUrl: `${MY}/personal/lecturer/Documents/Old notes.pdf`, parentReference: { driveId: 'D1' },
    shared: { sharedDateTime: daysAgo(400), sharedBy: { user: { displayName: 'Tri Huynh' } } },
  },
};
// In the student's own OneDrive: something they shared themselves.
const own = {
  remoteItem: { id: 'M1', name: 'My report.docx', file: {}, webUrl: `${MY}/personal/me/Documents/My report.docx`, parentReference: { driveId: 'ME' }, shared: { sharedDateTime: daysAgo(1) } },
};
const chatFile = {
  remoteItem: {
    id: 'F1', name: 'c4-lab.html', file: {}, webUrl: `${MY}/personal/lecturer/Documents/Microsoft Teams Chat Files/c4-lab.html`,
    parentReference: { driveId: 'D1' }, shared: { sharedDateTime: daysAgo(9), sharedBy: { user: { displayName: 'Tri Huynh' } } },
  },
};
const sharedFolder = {
  remoteItem: { id: 'S1', name: 'RoomScanner', folder: {}, webUrl: `${MY}/personal/friend/Documents/RoomScanner`, parentReference: { driveId: 'D2' }, shared: { sharedDateTime: daysAgo(20), sharedBy: { user: { displayName: 'An Nguyen' } } } },
};

// A lecture shared view-only: every sharing link on it blocks downloads.
const viewOnly = { value: [{ roles: ['read'], link: { type: 'blocksDownload', blocksDownload: true } }, { roles: ['owner'] }] };
const downloadable = { value: [{ roles: ['read'], link: { type: 'view', blocksDownload: false } }, { roles: ['owner'] }] };
const baseRoutes = {
  [`${MY}/_api/v2.0/me/drive/sharedWithMe?$top=200`]: { value: [older, lastYear, own, chatFile, workshop, vietnamese, recording, sharedFolder] },
  [`${MY}/_api/v2.0/me/drive?$select=id`]: { id: 'ME' },
  [`${item(MY, 'D1', 'R1')}/media/transcripts`]: { value: [{ id: 'T1', isDefault: true, displayName: 'Lecture.json', size: 1000, temporaryDownloadUrl: `${MY}/t1?tempauth=x` }] },
  [`${item(MY, 'D1', 'R1')}/permissions`]: viewOnly,
  [`${item(MY, 'D1', 'R2')}/permissions`]: viewOnly,
  [`${item(MY, 'D1', 'R0')}/media/transcripts`]: { value: [] },
  [`${item(MY, 'D1', 'R0')}/permissions`]: downloadable,
};

test('the folder a SharePoint tab shows', () => {
  assert.equal(folderUrlOf(`${SITE}/sites/Class/Shared%20Documents/Forms/AllItems.aspx?id=%2Fsites%2FClass%2FShared%20Documents%2FGeneral&viewid=1`), `${SITE}/sites/Class/Shared%20Documents/General`);
  assert.equal(folderUrlOf(`${MY}/my?id=%2Fpersonal%2Fme%2FDocuments%2FNotes`), `${MY}/personal/me/Documents/Notes`);
  // A folder name with characters a URL reserves stays one folder name.
  assert.equal(folderUrlOf(`${SITE}/sites/Class/Shared%20Documents/Forms/AllItems.aspx?id=%2Fsites%2FClass%2FShared%20Documents%2FWeek%20%231%20%3F%20100%25`), `${SITE}/sites/Class/Shared%20Documents/Week%20%231%20%3F%20100%25`);
  assert.equal(folderUrlOf(`${SITE}/sites/Class/Shared%20Documents/Forms/AllItems.aspx`), `${SITE}/sites/Class/Shared%20Documents`);
  assert.equal(folderUrlOf(`${SITE}/:f:/r/sites/Class/Shared%20Documents/General?csf=1`), `${SITE}/:f:/r/sites/Class/Shared%20Documents/General?csf=1`);
  assert.equal(folderUrlOf(`${MY}/`), null);
  assert.equal(shareId('https://a.sharepoint.com/x?y'), `u!${Buffer.from('https://a.sharepoint.com/x?y').toString('base64url')}`);
});

test('a Teams meeting recording is named by its meeting and time', () => {
  assert.deepEqual(recordingName('Systems Architecture and Design Online Lecture-20261110_143613-Meeting Recording.mp4'), { meeting: 'Systems Architecture and Design Online Lecture', when: '10 Nov 2026, 14:36' });
  assert.equal(recordingName('holiday.mp4'), null);
  // The last part is in the recorder's language.
  assert.equal(recordingName('Systems Architecture and Design Online Lecture-20261116_143636-Bản ghi cuộc họp.mp4').meeting, 'Systems Architecture and Design Online Lecture');
  // A UTC time is shown in the student's own zone.
  const local = new Date(Date.UTC(2026, 8, 16, 6, 45));
  assert.deepEqual(recordingName('[Online] Job-Hunt Ready Workshop _2-20260916_064538UTC-Meeting Recording.mp4'), {
    meeting: '[Online] Job-Hunt Ready Workshop _2',
    when: `${local.getDate()} Sep 2026, ${String(local.getHours()).padStart(2, '0')}:45`,
  });
});

test('Shared with you: a card per lecture series, other recordings, files by who shared them, then last year', async () => {
  const course = await scanOneDrive(fakeDrive(baseRoutes), `${MY}/`);
  assert.equal(course.root, 'OneDrive');
  assert.equal(course.name, 'Shared with you');
  assert.equal(course.shared, true);
  assert.deepEqual(course.folders.map((f) => f.title), ['Systems Architecture Online Lecture', 'Other recordings', 'Files', 'Shared over a year ago']);
  const [series, others, files, old] = course.folders;
  // Newest first, whatever language Teams named it in. The transcript is what
  // the AI reads; a view-only video is a link to watch it online.
  assert.deepEqual(series.sections.map((s) => s.title), [null]);
  assert.deepEqual(series.sections[0].items.map((i) => [i.kind, i.title]), [
    ['file', '10 Nov 2026, 14:36 (transcript)'],
    ['link', '10 Nov 2026, 14:36 · watch online'],
    ['link', '16 Nov 2026, 14:36 · watch online'],
    ['file', '3 Nov 2026, 14:35'], // downloadable, no transcript
  ]);
  assert.equal(series.sections[0].items[0].id, `${item(MY, 'D1', 'R1')}/media/transcripts/T1`);
  assert.equal(series.sections[0].items[1].url, recording.remoteItem.webUrl);
  // Recorded once: under its meeting on "Other recordings".
  assert.deepEqual(others.sections.map((s) => [s.title, s.items.length]), [['[Online] Job-Hunt Ready Workshop _2', 1]]);
  // The student's own file is left out.
  assert.deepEqual(files.sections.map((s) => [s.title, s.items.map((i) => [i.title, Boolean(i.locked)])]), [
    ['From Tri Huynh', [['c4-lab.html', false]]],
    ['From An Nguyen', [['RoomScanner', true]]],
  ]);
  assert.deepEqual(old.sections.map((s) => [s.title, s.items.map((i) => i.title)]), [['From Tri Huynh', ['Old notes.pdf']]]);
  const keys = course.folders.flatMap((f) => f.sections.flatMap((s) => s.items.map((i) => i.key)));
  assert.equal(new Set(keys).size, keys.length);
});

test('a lecture recorded once stays with other recordings, not on a card of its own', async () => {
  const course = await scanOneDrive(fakeDrive({ ...baseRoutes, [`${MY}/_api/v2.0/me/drive/sharedWithMe?$top=200`]: { value: [recording] } }), `${MY}/`);
  assert.deepEqual(course.folders.map((f) => [f.title, f.sections.map((s) => s.title)]), [['Other recordings', ['Systems Architecture Online Lecture']]]);
});

test('a shared file named like a recording, but not a video, stays with the files', async () => {
  const notes = { remoteItem: { ...recording.remoteItem, id: 'N1', name: 'Systems Architecture Online Lecture-20261111_090000-v2.pdf', shared: { ...recording.remoteItem.shared, sharedDateTime: daysAgo(8) } } };
  const course = await scanOneDrive(fakeDrive({ ...baseRoutes, [`${MY}/_api/v2.0/me/drive/sharedWithMe?$top=200`]: { value: [notes, recording] } }), `${MY}/`);
  assert.deepEqual(course.folders.map((f) => [f.title, f.sections.map((s) => s.title)]), [
    ['Other recordings', ['Systems Architecture Online Lecture']], // recorded once: no series card
    ['Files', ['From Tri Huynh']],
  ]);
});

test('a class tab can show what was shared instead, read from the OneDrive host', async () => {
  const drive = fakeDrive(baseRoutes);
  const course = await scanOneDrive(drive, `${SITE}/sites/Class/Shared%20Documents/Forms/AllItems.aspx`, { shared: true });
  assert.equal(course.name, 'Shared with you');
  assert.ok(drive.asked.every((u) => u.startsWith(MY)));
});

test('a Teams channel folder: its files, then a card per subfolder with its own subfolders as sections', async () => {
  const tab = `${SITE}/sites/Class/Shared%20Documents/Forms/AllItems.aspx?id=%2Fsites%2FClass%2FShared%20Documents%2FGeneral`;
  const folder = (id, name) => ({ id, name, folder: {}, webUrl: `${SITE}/sites/Class/Shared Documents/General/${name}`, parentReference: { driveId: 'DC' } });
  const file = (id, name) => ({ id, name, file: {}, size: 10, webUrl: `${SITE}/sites/Class/Shared Documents/General/${name}`, parentReference: { driveId: 'DC' } });
  const children = (id) => `${item(SITE, 'DC', id)}/children?$top=200&${SEL}`;
  const routes = {
    [`${SITE}/_api/v2.0/shares/${shareId(`${SITE}/sites/Class/Shared%20Documents/General`)}/driveItem?${SEL}`]: { ...folder('G', 'General'), webUrl: `${SITE}/sites/Class/Shared Documents/General` },
    [children('G')]: { value: [folder('W10', 'Week 10'), file('O', 'Outline.pdf'), folder('W2', 'Week 2')], '@odata.nextLink': `${children('G')}&page=2` },
    [`${children('G')}&page=2`]: { value: [file('A', 'Assessment.docx')] },
    [children('W2')]: { value: [file('S2', 'Slides.pptx'), folder('L2', 'Lab')] },
    [children('L2')]: { value: [file('L', 'lab.py'), folder('Deep', 'Solutions')] },
    [children('Deep')]: { value: [file('K', 'key.py')] },
    [children('W10')]: 403,
    [`${SITE}/_api/v2.0/drives/DC?$select=name,owner`]: { name: 'Documents', owner: { group: { displayName: 'Real Time Systems Owners' } } },
  };
  const drive = fakeDrive(routes);
  const course = await scanOneDrive(drive, tab);
  assert.equal(course.name, 'Real Time Systems - General'); // the team, then the folder
  assert.equal(course.shared, false);
  assert.ok(!drive.asked.some((u) => u.includes('sharedWithMe'))); // the class only: what's shared is its own view
  assert.deepEqual(course.folders.map((f) => f.title), ['General', 'Week 2', 'Week 10']); // numeric order
  assert.deepEqual(course.folders[0].sections[0].items.map((i) => i.title), ['Assessment.docx', 'Outline.pdf']);
  assert.deepEqual(course.folders[1].sections.map((s) => [s.title, s.items.map((i) => [i.title, Boolean(i.locked)])]), [
    [null, [['Slides.pptx', false]]],
    ['Lab', [['lab.py', false]]],
    ['Lab/Solutions', [['key.py', false]]],
  ]);
  assert.deepEqual(course.folders[2].sections[0].items.map((i) => i.locked), ['A folder: open it in this tab to list its files']); // closed to the student
  assert.equal(course.folders[1].sections[0].items[0].id, item(SITE, 'DC', 'S2'));
});

test('an ended login is said in words, not as a closed course', async () => {
  await assert.rejects(scanOneDrive(fakeDrive({ [`${MY}/_api/v2.0/me/drive/sharedWithMe?$top=200`]: 403 }), `${MY}/`), (e) => e.loggedOut && !e.status && /Log in to OneDrive/.test(e.message));
  const tab = `${SITE}/sites/Class/Shared%20Documents/Forms/AllItems.aspx`;
  const open = `${SITE}/_api/v2.0/shares/${shareId(`${SITE}/sites/Class/Shared%20Documents`)}/driveItem?${SEL}`;
  await assert.rejects(scanOneDrive(fakeDrive({ [open]: 401 }), tab), (e) => e.loggedOut);
  // A class folder answers 403 to a student it is closed to: not an ended login.
  await assert.rejects(scanOneDrive(fakeDrive({ [open]: 403 }), tab), (e) => e.missing && !e.loggedOut);
});

test('a missing folder and OneDrive (404) are not called an ended login', async () => {
  const tab = `${SITE}/sites/Gone/Shared%20Documents/Forms/AllItems.aspx`;
  await assert.rejects(scanOneDrive(fakeDrive({}), tab), (e) => e.missing && !e.loggedOut && !e.status && /couldn't find your files/.test(e.message));
});

test('a class library is named after its team, and a class with no files of its own is empty', async () => {
  const tab = `${SITE}/sites/Class/Shared%20Documents/Forms/AllItems.aspx`;
  const routes = {
    [`${SITE}/_api/v2.0/shares/${shareId(`${SITE}/sites/Class/Shared%20Documents`)}/driveItem?${SEL}`]: { id: 'ROOT', name: 'root', folder: {}, webUrl: `${SITE}/sites/Class/Shared%20Documents`, parentReference: { driveId: 'DC' } },
    [`${SITE}/_api/v2.0/drives/DC?$select=name,owner`]: { name: 'Documents', owner: { group: { displayName: 'Real Time Systems, Semester 2 Owners' } } },
    [`${item(SITE, 'DC', 'ROOT')}/children?$top=200&${SEL}`]: { value: [{ id: 'X', name: 'Unit guide.pdf', file: {}, webUrl: `${SITE}/sites/Class/Shared%20Documents/Unit guide.pdf`, parentReference: { driveId: 'DC' } }] },
  };
  const course = await scanOneDrive(fakeDrive(routes), tab);
  assert.equal(course.name, 'Real Time Systems, Semester 2'); // the team's name, from its library's owner
  assert.deepEqual(course.folders.map((f) => [f.title, f.sections[0].items.map((i) => i.title)]), [['Files', ['Unit guide.pdf']]]);
  const empty = await scanOneDrive(fakeDrive({ ...routes, [`${item(SITE, 'DC', 'ROOT')}/children?$top=200&${SEL}`]: { value: [] } }), tab);
  assert.deepEqual(empty.folders, []);
});

test('a channel recording its owner lets students download stays a download, beside its transcript', async () => {
  const tab = `${SITE}/sites/Class/Shared%20Documents/Forms/AllItems.aspx`;
  const rec = { id: 'V', name: 'Lecture Class-20260818_071651UTC-Meeting Recording.mp4', file: {}, size: 5e8, webUrl: `${SITE}/sites/Class/Shared%20Documents/Recordings/v.mp4`, parentReference: { driveId: 'DC' } };
  const course = await scanOneDrive(fakeDrive({
    [`${SITE}/_api/v2.0/shares/${shareId(`${SITE}/sites/Class/Shared%20Documents`)}/driveItem?${SEL}`]: { id: 'ROOT', name: 'root', folder: {}, webUrl: `${SITE}/sites/Class/Shared%20Documents`, parentReference: { driveId: 'DC' } },
    [`${item(SITE, 'DC', 'ROOT')}/children?$top=200&${SEL}`]: { value: [rec] },
    [`${item(SITE, 'DC', 'V')}/media/transcripts`]: { value: [{ id: 'T', size: 10 }] },
    [`${item(SITE, 'DC', 'V')}/permissions`]: 403, // students may not list who has access: not view-only
  }), tab);
  assert.deepEqual(course.folders[0].sections[0].items.map((i) => [i.kind, i.fileName]), [
    ['file', 'Lecture Class-20260818_071651UTC-Meeting Recording.vtt'],
    ['file', 'Lecture Class-20260818_071651UTC-Meeting Recording.mp4'],
  ]);
});

test('SharePoint slowing the student down (429) is marked to be sent again', async () => {
  const od = oneDrive({ fetch: async () => new Response('', { status: 429 }) });
  await assert.rejects(od.get(`${MY}/x`), (e) => e.throttled && e.status === 429);
  const ok = oneDrive({ fetch: async () => new Response('', { status: 500 }) });
  await assert.rejects(ok.get(`${MY}/x`), (e) => !e.throttled && e.status === 500);
});

test('file details: carried by each item, with download addresses that do not expire', async () => {
  const course = await scanOneDrive(fakeDrive(baseRoutes), `${MY}/`);
  const [transcript] = course.folders[0].sections[0].items;
  const video = course.folders[0].sections[0].items.at(-1);
  assert.deepEqual(video.details, { name: older.remoteItem.name, size: 0, url: `${item(MY, 'D1', 'R0')}/content`, locked: null });
  // Named after its video: every lecture in a series has a transcript called "<meeting>.json".
  assert.deepEqual(transcript.details, { name: 'Systems Architecture Online Lecture-20261110_143613-Meeting Recording.vtt', size: 1000, url: `${item(MY, 'D1', 'R1')}/media/transcripts/T1/streamContent`, locked: null });
  const asked = [];
  await oneDriveFiles({ fetch: async (url, init) => (asked.push([url, init.credentials]), new Response('x')) }).bytes(transcript.details.url);
  assert.deepEqual(asked, [[transcript.details.url, 'include']]); // sent with the student's login
});
