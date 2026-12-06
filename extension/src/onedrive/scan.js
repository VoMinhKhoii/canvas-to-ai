// OneDrive scan: reads what a student has in OneDrive and Teams into a Course
// (see CONTEXT.md), through the OneDrive seam.
//
//   const course = await scanOneDrive(od, tabUrl, { onProgress });
//
// od.get(url) resolves to the JSON SharePoint answers (its v2.0 drive API, on
// the student's own login) and rejects with { status } on a failed request.
// Teams keeps its files in SharePoint: a channel's files are a folder of the
// team's site, a chat's files sit in the sender's OneDrive. So the course is
// one of:
//   - the folder open in the tab (a OneDrive folder, or a class's files from
//     Teams › Files › Open in SharePoint): a card per subfolder, like weeks;
//   - "Shared with you" (OneDrive's home, or { shared: true }): a card per
//     meeting series (lectures recorded week after week), then other
//     recordings, then files by who shared them, then what was shared over a
//     year ago. Each recording's transcript (what an AI can read) sits beside
//     its video. Lecture recordings mostly come this way, from the lecturer's
//     OneDrive, not from the class's files.
// A video its owner shared as view-only can't be downloaded: it is a link to
// watch it online. Item ids are the item's address in the drive API.
import { limiter } from '../limit.js';
import { extOf } from '../pack/names.js';

export const ONEDRIVE_URL = /^https:\/\/[^/]+\.sharepoint\.com\//;
const LIMIT = 6;
const DEPTH = 6; // the open folder, its subfolders (cards), and five levels inside them (sections)
const MAX_FOLDERS = 80; // listings read under the open folder
const MAX_SHARED = 400; // shared items read, newest first
const MAX_VIDEOS = 100; // videos looked up (transcript, view-only)
const VIDEO = /^(mp4|mov|m4v|webm|mkv|avi|wmv)$/;
export const isVideo = (fileName) => VIDEO.test(extOf(fileName));
const SELECT = '$select=id,name,size,file,folder,parentReference,webUrl,lastModifiedDateTime';

// The folder a SharePoint or OneDrive tab shows, as a URL the shares API
// resolves, or null (OneDrive's home, a site's home page).
//   …/Forms/AllItems.aspx?id=/sites/x/Shared Documents/General → that folder
//   …/my?id=/personal/me/Documents/Notes                        → that folder
//   …/sites/x/Shared Documents/Forms/AllItems.aspx              → the library
//   …/:f:/r/sites/x/…, …/:f:/g/…  (a sharing link)              → the link
export function folderUrlOf(tabUrl) {
  const url = new URL(tabUrl);
  const id = url.searchParams.get('id');
  // The id is a decoded path: a folder named "Week #1" must not end the URL at "#".
  if (id?.startsWith('/')) return url.origin + id.split('/').map(encodeURIComponent).join('/');
  if (/^\/:f:\//.test(url.pathname)) return `${url.origin}${url.pathname}${url.search}`;
  const forms = url.pathname.indexOf('/Forms/');
  if (forms > 0) return url.origin + url.pathname.slice(0, forms);
  return null;
}

// The shares API's name for a URL: "u!" and the URL in unpadded base64url.
export function shareId(url) {
  const bytes = new TextEncoder().encode(url);
  return `u!${btoa(String.fromCharCode(...bytes)).replace(/=+$/, '').replace(/\//g, '_').replace(/\+/g, '-')}`;
}

const itemApi = (origin, driveId, id) => `${origin}/_api/v2.0/drives/${driveId}/items/${id}`;
const originOf = (url) => new URL(url).origin;

// "Systems Architecture and Design Online Lecture-20261110_143613-Meeting Recording.mp4"
//   → { meeting: "Systems Architecture and Design Online Lecture", when: "10 Nov 2026, 14:36" }
// Some recordings carry the time in UTC ("…-20260916_064538UTC-Meeting
// Recording.mp4"): that one is shown in the student's own time zone. The last
// part is in the language of whoever recorded it ("…-Bản ghi cuộc họp.mp4").
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function recordingName(name) {
  const m = /^(.*)-(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})\d{2}(UTC)?-[^-]+\.\w+$/.exec(name);
  if (!m) return null;
  const [, meeting, ...parts] = m;
  const [y, mo, d, h, mi] = parts.slice(0, 5).map(Number);
  const t = parts[5] ? new Date(Date.UTC(y, mo - 1, d, h, mi)) : null;
  const [Y, M, D, H, Mi] = t ? [t.getFullYear(), t.getMonth() + 1, t.getDate(), t.getHours(), t.getMinutes()] : [y, mo, d, h, mi];
  const two = (n) => String(n).padStart(2, '0');
  return { meeting: meeting.trim(), when: `${D} ${MONTHS[M - 1]} ${Y}, ${two(H)}:${two(Mi)}` };
}

export async function scanOneDrive(od, tabUrl, { shared: sharedView = false, onProgress = () => {} } = {}) {
  const limit = limiter(LIMIT);
  const get = (url) => limit(() => od.get(url));
  const origin = originOf(tabUrl);
  // A listing read whole: SharePoint gives it a page at a time.
  const getAll = async (url, max = Infinity) => {
    const out = [];
    for (let next = url; next && out.length < max; ) {
      const page = await get(next);
      out.push(...page.value);
      next = page['@odata.nextLink'];
    }
    return out;
  };
  const loggedOut = () => Object.assign(new Error('Log in to OneDrive in this tab, then press Scan again.'), { loggedOut: true });
  const missing = () => Object.assign(new Error("OneDrive couldn't find your files here. Open your OneDrive or a class's files in this tab, then press Scan again."), { missing: true });
  // What the first read's failure means. A 401 is an ended login; so is a 403
  // from the student's own OneDrive, while a class folder answers 403 to a
  // student it is closed to.
  const firstRead = (ended) => (e) => {
    if (ended.includes(e.status)) throw loggedOut();
    if ([403, 404].includes(e.status)) throw missing();
    throw e;
  };
  const closed = (e) => ([403, 404].includes(e.status) ? null : Promise.reject(e)); // a folder this student can't open

  // A drive item as a Course item, with its details: its download address is
  // the drive API's content address, which never expires (adapter.js).
  const fileItem = (it) => {
    const id = itemApi(originOf(it.webUrl), it.parentReference.driveId, it.id);
    return { kind: 'file', id, title: it.name, fileName: it.name, locked: null, details: { name: it.name, size: it.size ?? 0, url: `${id}/content`, locked: null } };
  };
  const folderItem = (it) => ({ kind: 'file', id: `folder:${it.webUrl}`, title: it.name, fileName: it.name, locked: 'A folder: open it in this tab to list its files' });

  // A video as items: its transcript first, when Teams made one, then the
  // video, or a link to watch it online when its owner shared it view-only
  // (every sharing link on it blocks downloads: the download would be
  // refused). A meeting recording is named by its time: its meeting (the
  // card or section) or its folder (often "Recordings") already says what it is.
  let lookups = 0;
  async function videoItems(it) {
    const item = fileItem(it);
    if (!isVideo(it.name)) return [item];
    const title = recordingName(it.name)?.when ?? it.name.replace(/\.\w+$/, '');
    const [list, perms] = lookups++ < MAX_VIDEOS
      ? await Promise.all([get(`${item.id}/media/transcripts`).then((r) => r.value ?? [], () => []), get(`${item.id}/permissions`).then((r) => r.value ?? [], () => [])])
      : [[], []];
    const links = perms.filter((p) => p.link);
    const viewOnly = links.length > 0 && links.every((p) => p.link.blocksDownload);
    const video = viewOnly ? { kind: 'link', title: `${title} · watch online`, url: it.webUrl } : { ...item, title: list.length ? `${title} (video)` : title };
    if (!list.length) return [video];
    const t = list.find((x) => x.isDefault) ?? list[0];
    const id = `${item.id}/media/transcripts/${t.id}`;
    const fileName = `${it.name.replace(/\.\w+$/, '')}.vtt`; // named after its video: a meeting's transcripts share one name
    const transcript = { kind: 'file', id, title: `${title} (transcript)`, fileName, locked: null, details: { name: fileName, size: t.size ?? 0, url: `${id}/streamContent`, locked: null } };
    return [transcript, video];
  }

  onProgress('Reading OneDrive…');
  const folderUrl = sharedView ? null : folderUrlOf(tabUrl);
  let name;
  let folders;
  if (folderUrl) {
    const top = await get(`${origin}/_api/v2.0/shares/${shareId(folderUrl)}/driveItem?${SELECT}`).catch(firstRead([401]));
    if (!top.folder) throw missing();
    onProgress(`Reading ${top.name === 'root' ? 'the folder' : top.name}…`);
    [name, folders] = await Promise.all([folderName(top), openFolder(top)]);
  } else {
    // "Shared with you" lives on the student's OneDrive host (<tenant>-my), not on a team site's.
    const myOrigin = origin.replace(/^https:\/\/([^.]+?)(-my)?\./, 'https://$1-my.');
    const [list, mine] = await Promise.all([
      getAll(`${myOrigin}/_api/v2.0/me/drive/sharedWithMe?$top=200`, MAX_SHARED).catch(firstRead([401, 403])),
      get(`${myOrigin}/_api/v2.0/me/drive?$select=id`).then((d) => d.id, () => null),
    ]);
    onProgress('Reading what was shared with you…');
    name = 'Shared with you';
    folders = await sharedFolders(list, mine);
  }

  let n = 0;
  for (const folder of folders) for (const section of folder.sections) for (const item of section.items) item.key = `${folder.id}:${n++}`;
  return { name, code: new URL(origin).hostname, root: 'OneDrive', shared: !folderUrl, folders: folders.filter((f) => f.sections.length) };

  // A class's files are named after its team: "<team>" for the whole
  // library, "<team> - <folder>" for a folder in it. Someone's OneDrive: the
  // folder's own name, or "OneDrive - <owner>" for all of it.
  async function folderName(top) {
    const drive = await get(`${originOf(top.webUrl)}/_api/v2.0/drives/${top.parentReference.driveId}?$select=name,owner`).catch(() => ({}));
    const team = drive.owner?.group?.displayName?.replace(/\s+Owners$/, '');
    if (top.name !== 'root') return team ? `${team} - ${top.name}` : top.name;
    return team || (drive.owner?.user && `OneDrive - ${drive.owner.user.displayName}`) || drive.name || 'Files';
  }

  // The open folder: its own files on one card, then a card per subfolder,
  // whose own subfolders are its sections (DEPTH levels deep; deeper folders,
  // and folders past MAX_FOLDERS, are listed, to be opened in the tab).
  async function openFolder(top) {
    let budget = MAX_FOLDERS;
    const byName = (a, b) => a.name.localeCompare(b.name, 'en', { numeric: true });
    // A folder's files as items (sorted, videos with their transcripts) and
    // its subfolders (sorted), or null when it can't be read (closed to this
    // student, or past MAX_FOLDERS).
    async function contents(it) {
      const children = budget-- > 0 ? await getAll(`${itemApi(originOf(it.webUrl), it.parentReference.driveId, it.id)}/children?$top=200&${SELECT}`).catch(closed) : null;
      if (!children) return null;
      const items = (await Promise.all(children.filter((c) => c.file).sort(byName).map(videoItems))).flat();
      return { items, subs: children.filter((c) => c.folder).sort(byName) };
    }
    // Every file under `it`, as sections titled by their path below it.
    async function sections(it, path, depth) {
      const found = await contents(it);
      if (!found) return [{ title: path, items: [folderItem(it)] }];
      const { items, subs } = found;
      if (depth >= DEPTH) items.push(...subs.map(folderItem));
      const own = items.length ? [{ title: path, items }] : [];
      const nested = depth < DEPTH ? await Promise.all(subs.map((s) => sections(s, path ? `${path}/${s.name}` : s.name, depth + 1))) : [];
      return [...own, ...nested.flat()];
    }
    const { items: loose, subs } = (await contents(top)) ?? { items: [], subs: [] };
    const cards = await Promise.all(subs.map(async (s) => ({ id: `folder-${s.id}`, title: s.name, sections: await sections(s, null, 2) })));
    const title = top.name === 'root' ? 'Files' : top.name;
    return [...(loose.length ? [{ id: 'here', title, sections: [{ title: null, items: loose }] }] : []), ...cards];
  }

  // Shared with the student, newest first: a card for each meeting recorded
  // more than once in the past year (a lecture series), then one-off
  // recordings by meeting, then files by who shared them, then what was
  // shared over a year ago. What sits in the student's own OneDrive (files
  // they shared themselves) is theirs already, so it is left out.
  async function sharedFolders(list, mine) {
    const items = list.map((s) => s.remoteItem ?? s).filter((it) => it?.parentReference?.driveId && it.webUrl && it.parentReference.driveId !== mine);
    const when = (it) => it.shared?.sharedDateTime ?? it.lastModifiedDateTime ?? '';
    items.sort((a, b) => when(b).localeCompare(when(a)));
    const yearAgo = new Date(Date.now() - 365 * 864e5).toISOString();
    const sharer = (it) => it.shared?.sharedBy?.user?.displayName ?? it.createdBy?.user?.displayName ?? 'Someone';
    const placed = await Promise.all(
      items.map(async (it) => {
        const old = when(it) < yearAgo;
        const from = `From ${sharer(it)}`;
        if (it.folder) return { old, title: from, entries: [folderItem(it)] };
        // Only a video is a recording: a shared "…-20261110_143613-v2.pdf" is a file.
        if (isVideo(it.name)) {
          const meeting = recordingName(it.name)?.meeting;
          return { old, recording: true, meeting, title: meeting ?? from, entries: await videoItems(it) };
        }
        return { old, title: from, entries: [fileItem(it)] };
      }),
    );
    // Sections in the order of their newest share, items newest first.
    const sections = (rows) => {
      const map = new Map();
      for (const { title, entries } of rows) map.set(title, [...(map.get(title) ?? []), ...entries]);
      return [...map].map(([title, list]) => ({ title, items: list }));
    };
    const recent = placed.filter((p) => !p.old);
    const times = new Map();
    for (const p of recent) if (p.meeting) times.set(p.meeting, (times.get(p.meeting) ?? 0) + 1);
    const series = [...times].filter(([, count]) => count > 1).map(([meeting]) => meeting);
    return [
      ...series.map((meeting, i) => ({ id: `series-${i}`, title: meeting, sections: [{ title: null, items: recent.filter((p) => p.meeting === meeting).flatMap((p) => p.entries) }] })),
      { id: 'recordings', title: 'Other recordings', sections: sections(recent.filter((p) => p.recording && !series.includes(p.meeting))) },
      { id: 'files', title: 'Files', sections: sections(recent.filter((p) => !p.recording)) },
      { id: 'older', title: 'Shared over a year ago', sections: sections(placed.filter((p) => p.old)) },
    ];
  }
}
