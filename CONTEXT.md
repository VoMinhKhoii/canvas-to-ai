# Canvas to AI · domain glossary

Words used in code, tests and the interface. Keep them exact.

- **Course**: one Canvas course as the extension sees it: its name and code, its folders, and the pictures its pages display.
- **Folder**: one card in the side panel. A Canvas module ("Week 1/Topic 1 - …", "Getting Started"), or the course's announcements, or its syllabus, or the student's own submissions.
- **Section**: a run of items inside a folder, under one of the lecturer's Canvas sub-headers ("Pre-class", "In-class", "Tutorial", "Lab"), or under one assignment in the student's submissions. Items before the first sub-header form a section with no title.
- **Item**: one thing a student can pick:
  - a **file** (PDF, slides, Word, web page, code, image, zip…), known by its Canvas file id; a submitted file also carries the file details from the submissions listing, and the pack and downloads use those instead of looking the id up;
  - a **page**: Canvas page, assignment, discussion, announcement or syllabus text, held as HTML;
  - a **link**: an external URL the lecturer listed (lecture recording, reading).
- **Locked**: an item Canvas will not give this student yet (an unlock date, a prerequisite). It is shown but cannot be picked.
- **Selection**: what the student has picked. Picking a folder or a section picks every unlocked item in it; a folder is "on", "off" or "some".
- **Pack**: what "Copy for AI" produces from a selection: one Markdown document, the pictures it refers to, and the items that could not be read (with the reason).
- **Readable**: a file whose text the pack can extract (PDF, PowerPoint, Word, HTML, notebooks, code, plain text). Other files (zip, video) can be downloaded but are listed under "Not included" in the pack.
- **Export**: what "Download all of Canvas" saves: the courses a student ticks, one folder each, everything in them including what sits outside the modules, quizzes, group spaces, their grades (course totals, rubric marks, teacher comments), earlier attempts and annotated copies of submitted files (the lecturer's notes, from Canvadocs), and (only if turned on) discussion replies and inbox messages. Files are saved as they are; pages are saved as PDFs, made to be read, with the pictures they show. Its size is shown before anything is saved. An export is kept as it goes, so one that stopped (or whose size check stopped) continues where it was, into the same folder.
- **Page image**: a picture a page displays (`<img>`). It belongs to its page and appears in the pack where the page shows it; it is not listed as an item.

## Seams

- **Canvas seam** (`src/canvas`): everything the extension asks Canvas goes through one `get(url)` adapter. In the panel the adapter asks a tiny script in the Canvas tab, which fetches with the student's own session; in tests it serves recorded responses.
- **OneDrive seam** (`src/onedrive`): OneDrive and Teams files go through one `get(url)` adapter too. The panel asks SharePoint's drive API itself (the extension's optional `*.sharepoint.com` permission sends the student's login cookies). A OneDrive "course" is one of two things. The folder open in the tab (a class's files from Teams): a card for each subfolder, named after its team. Or "Shared with you" (OneDrive's home, or the class's "Show what's shared with you"): a card per lecture series (a meeting recorded more than once in the past year), then other recordings, files by who shared them, and what was shared over a year ago. Each Teams recording's transcript sits beside its video; a video shared view-only is a link to watch it online. Downloads keep folder names without numbers, and "Download the whole course" leaves videos out.
- **File seam** (`src/pack`): the pack reads file details, bytes and page renders through adapters, so the whole pack can be built in Node.
