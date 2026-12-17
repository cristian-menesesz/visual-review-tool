# Blueprint (extended), version 6: Visual Review Tool for Freelancers

A review tool where a creator shares work through a link, reviewers mark and explain what they want changed, and the creator responds through comment threads and new rounds. This extends the original blueprint with everything agreed afterwards. The reasons behind each decision are in `decision-log.md`. Competitor evidence is in `reports/Visual review competitors.md`. Earlier versions and the review reports are in `versions/`.

**Guiding principle:** usability and user experience come first. The tool may change how people work, but must never make their work harder.

**Cost rule:** no paid services, subscriptions or paid APIs. Every AI model (speech-to-text, text recognition) is open source and runs on our own servers. Cloud services such as AWS may be used within their free allowances. That is a possibility, not a commitment to a technology stack.

**Information rule:** nothing a person wrote, recorded or marked is silently lost.

**Confirmation rule:** heavy actions always ask for confirmation in a modal window. A heavy action is one that sends something to other people, or that can't be undone. The list is in "Heavy actions" below.

## Actors and roles

- **Creator:** has an account. Creates reviews, uploads items, adds reviewers and assigns roles, sets dates, replies in threads, marks comments done, sends new versions. Can connect an external agent. Can never be a reviewer or the Approver of their own review.
- **Reviewer:** has no account, only a personal link. Draws, highlights and comments (typed or spoken), replies in threads, and can add to other reviewers' threads.
- **Approver:** a reviewer whose link also lets them decide on each item. **There is always exactly one Approver per review.** The first person added is the Approver by default; the creator can reassign the role at any time.
- **External agent** (such as Claude Code): works **only for the creator**, through MCP.

## Who can do what

| Action | Creator | Agent | Reviewer | Approver |
|---|---|---|---|---|
| Create a review | ✓ | ✓ | – | – |
| Archive or delete a review | ✓ | – | – | – |
| Add or remove reviewers, change roles, send a new link | ✓ | Add at creation only | – | – |
| Set the feedback due date | ✓ | ✓ | – | – |
| Give more time (grace) | ✓ | – | – | – |
| Ask to move a date, or answer that request | ✓ | – | – | ✓ |
| Comment and mark while the round is open (including new comments after a first send) | – | – | ✓ | ✓ |
| Reply in threads; ask someone to answer | ✓ | ✓ | ✓ | ✓ |
| Mark a comment done, or undo that | ✓ | ✓ | – | – |
| Skip a change, and undo the skip | – | – | – | ✓ |
| Decide items, change a decision, reopen an approved item | – | – | – | ✓ |
| Send decisions and close the round | – | – | – | ✓ |
| Send a new version | ✓ | ✓ | – | – |
| Upload a final file | ✓ | – | – | – |
| Add, replace or remove items during an open round (see "Items during an open round") | ✓ | – | – | – |

## Heavy actions (always confirmed in a modal)

Each modal says what will happen and who will be told.

| Action | What the modal shows |
|---|---|
| Send a review (creator) | Reviewers, roles, the feedback due date, and the item count |
| Send a new version (creator or agent) | Each file match as thumbnails (old → new), new items, the summary (x done, y open, z waiting on an answer) and the due date |
| Send comments (reviewer) | The summary sheet (see "Sending feedback") |
| Send decisions and close (Approver) | The decisions, and who hasn't sent yet ("Luis and Pedro haven't sent; their saved comments will be sent as they are") |
| Approve all items without open comments (Approver) | The items being approved |
| Upload a final file | The item, and the fix list |
| Give more time (grace) | The length, and who will be told |
| Remove a reviewer | Their unsent comments, and the choice to keep or discard them; a new Approver picker if the person is the Approver |
| Reassign the Approver | The old and new Approver, and that earlier decisions stay recorded |
| Send a new link | That the old link will stop working |
| Reopen an approved item | The required reason, and that the creator will be told |
| Archive a review | That links become read-only |
| Delete a review | A typed confirmation, and the 30-day recovery period |
| Replace or remove an item during an open round | Who has already opened it |

Once confirmed, the action happens immediately.

## Files and limits

**Accepted:** PNG, JPEG, WebP and PDF. No other formats and no conversion: the creator exports to one of these.

| Rule | Limit |
|---|---|
| Image file size | Up to 50 MB |
| Image dimensions | Longest side up to 12,000 px; total up to 100 megapixels |
| PDF file size | Up to 100 MB |
| PDF length | Up to 300 pages |
| Items per review | Up to 50, counted across all rounds (removed items and versions don't count) |
| Reviewers per review | Up to 20 |
| Comments per item per round | Up to 500 |
| Storage per creator | A total quota (value to set before launch). An upload over it is rejected with a message pointing to the creator's largest or oldest reviews |

There is no limit on rounds or on versions per item.

- **Upload errors** are shown per file, with the reason and the fix ("HEIC: export as JPEG or PNG"; "62 MB: the limit is 50 MB"). Valid files upload anyway.
- **Animated images** are rejected. **Phone photo formats** (HEIC and similar) are rejected with "export as JPEG or PNG".
- **Print-color images (CMYK)** are accepted. The screen shows a converted version, the original stays untouched, and a note says that colors on screen are approximate.
- **Transparent images** are shown on a neutral background, with a toggle to a checkerboard.
- **Originals are stored untouched.** Only lossless optimization is allowed. Every version is kept as history.

**Processing:** after upload, items are processed (display copies, text recognition, PDF preparation), and progress is shown. The creator can press Send at any time.
- After Send, the review shows "Sending when ready · 3 of 5 files processed". The round opens and messages go out automatically when processing finishes.
- If a file fails to process, sending pauses and asks the creator: "invoice.pdf couldn't be prepared: replace it or send without it". Nothing goes out half-ready without asking.
- A text-recognition failure never blocks sending. The item works without highlightable text, and the creator sees a note.

## Display and sharpness

| What | How sharp |
|---|---|
| Strokes, boxes, arrows, highlights, markers | Sharp at any zoom (drawn from stored points) |
| PDF text and shapes | Sharp at any zoom (redrawn at the current zoom) |
| Photos inside a PDF | As sharp as the photo's own resolution |
| Uploaded images | Sharp up to 100%. Beyond that, the real pixels show as crisp squares, not blurred |

- **Images:** smaller display copies are made from the original and used only where the screen can't show more detail anyway. When zooming in, the original loads in tiles. Tiles show a soft loading state, never a blank.
- **PDFs** are not flattened into images. They're shown with a PDF viewer library (pdf.js as the starting point), which gives sharp rendering and a text layer. The library is a starting point, not a constraint: it can be extended wherever that improves the experience.

## Text recognition

- **PDFs:** the text layer gives the real text and its position.
- **Images and scanned PDFs:** text recognition (OCR) runs once, at upload, and stores every recognized word with its position. Text in images can then be highlighted like text in a PDF.
- OCR has known limits: decorative fonts, curved or tiny text, text over busy photos. Where it misses, the reviewer uses the pen or the box. A highlighter drag that finds no text becomes a box automatically (see Tools).

## Languages

- **Launch languages** for the interface and for voice transcription: **Spanish, English, Portuguese, French, German, Italian.** Each is checked against the speech model's quality. More can be added later, but only languages the open-source speech model recognizes well.
- **Messages use the creator's language,** unless the creator sets another language for a reviewer (optional).
- **The canvas follows the message language** when the creator set one for that reviewer; otherwise it follows the browser's language. The language switcher sits in the name menu and shows languages by their own names ("Español"). A switch is remembered for that link.
- **Transcription detects the spoken language automatically,** starting from the interface language.

## Time

- Every date is stored as an exact moment and shown in each viewer's local time.
- **Display:** relative plus local ("Fri 18:00 · in 2 days"), in the locale's 12- or 24-hour format. The time zone appears only when it differs from the creator's.
- The creator sets dates in their own time zone. When a reviewer is elsewhere, the date picker shows the equivalent ("= Fri 17:00 for Marta (Lima)").

## Review link and identity

- The creator adds each reviewer with a name and a contact (see "Create a review"). Each reviewer gets a **personal link** with a long random code nobody can guess. **The link is the identity**; there is no login.
- **One link per reviewer for the whole review.** It always opens that reviewer's current state, and everything they do is tied to them across all versions.
- **Copy link:** next to each reviewer, the creator can copy the link and send it from their own chat, in addition to the automatic messages.
- **Link opens:** the creator sees a neutral list of opens per link: time and device type, no location. Reviewers switch between phone and desktop, so a new device is not treated as a forwarded link. The reviewer's name menu says "Ana can see when this link is opened (time and device)".
- **"Not you?"** explains how to get your own link and notifies the creator in-app. After a confirmation, it makes the page read-only in that browser. An "It's me, undo" option is available for that browser session, and undoing withdraws the creator's notice.
- **Sending a new link:** the old link stops working, the history is kept, and the reviewer is sent the new one with an explanation ("Ana sent you a new personal link. The old one no longer works").
- **Reviewer status**, visible to the creator: not viewed / viewed · has unsent comments (a count only) / sent.
- **After a review is completed or archived,** links stay read-only for as long as the review exists.

## Managing reviewers

- **Adding during an open round:** the reviewer joins the current round. Their first view opens on the current round, with earlier rounds collapsed under "History (Rounds 1–2)".
- **Adding during the work window:** the reviewer can read everything and reply in threads, and joins decisions from the next round.
- **Removing a reviewer:** their link stops working immediately, and their sent comments stay under their name. The confirmation says "Luis has 3 unsent comments", with two choices:
  - **Keep** (the default): the comments are sent, noted "kept when Luis was removed";
  - **Discard**: for a wrong person or a forwarded link.
- **Removing the Approver:** the same confirmation includes "New Approver: [pick]".
- **Role changes** (including reassigning the Approver) are allowed at any time and recorded. Only the person who now has to act gets a message. The former Approver sees a one-time banner on their next visit: "Ana made Luis the Approver. Your earlier decisions stay recorded." Decisions already made stay under the name of whoever made them, and undecided items stay undecided.
- **Contact changes:** the creator can edit a reviewer's contact at any time.

## The canvas

- An index of the review's items. PDFs show their pages.
  - Each item and page shows how many comments it has, and a "seen" tick for this reviewer.
  - For the Approver, each item shows its decision, and "5 of 8 decided" appears next to the send button.
- The selected item is shown at full size, with pan and zoom.
- **Moving around always works, whichever tool is selected:** two-finger pan and pinch on touch screens; scroll wheel, trackpad or holding the spacebar on desktop.
- **Touch handling:**
  - The canvas captures all touch: no page zoom and no pull-to-refresh.
  - A stroke that gets a second finger within about 150 ms is cancelled and becomes pan or zoom.
  - A 16 px edge is inert, so a back swipe doesn't draw.
  - When a stylus is present, finger touches don't draw.
- **Markers:**
  - Every comment appears as a numbered marker with its marks drawn on the item.
  - Touch targets are at least 44 px.
  - Overlapping markers merge into a cluster ("3") that expands on tap.
  - Tapping a marker opens its thread.
- **Numbering:** comment numbers are per item, assigned when the comment is saved, and permanent across rounds. Carried-over comments keep their number, and new ones continue the sequence.
- Reviewers are expected on phones as well as desktops. Drawing with a finger and voice are first-class on phones.

**Phone layout**
- **Top bar:** the name menu (with "Not you?", the language and the link-opens note), the due date and the send button.
- **Bottom:** the tool bar.
- The item index is a swipeable strip.
- The people legend and the compare modes sit behind one "View" button.
- Approver decisions sit in a fixed bar per item, above the tools.
- The comment panel is a bottom sheet (see Marking).
- A small connection indicator appears in the top bar.

**When no review window is open** (the creator is working, or the review is finished), the link shows a short status page:
- the status line ("Ana is working on v2 · expected Fri"; if that date has passed: "v2 was expected Fri", with no blame);
- the threads, which are still open for replies;
- the full history, read-only.

The tools are hidden, with a line saying why ("Comments open again when v2 arrives").

**Every other link state has its own status page,** each with the same header and never a generic error:
- link replaced ("This link was replaced. Check your messages for the new one from Ana");
- removed ("You're no longer on this review");
- archived ("Closed by Ana");
- completed ("All approved. Review complete");
- "Not you?" confirmed;
- review deleted.

## Tools

- **Hand** (move), **Pen** (draw), **Box**, **Arrow**, **Highlighter** (text).
- The toolbar shows icons. Tools are picked explicitly, as in Excalidraw, and the canvas starts on Hand.
- **There is no text tool. Nothing is typed on the canvas;** writing happens in the comment panel.
- **After a comment is saved, the tool returns to Hand.**
- **Tool lock:** an optional lock keeps a tool selected. It shows a lock badge, and it's remembered for that link on that device. In a new visit or round it's restored, but the canvas still starts on Hand.
- A single tap with a drawing tool makes a small default-size region around the point.
- **Arrow:** carries direction ("move this there").
- **Highlighter:** the reviewer drags across text (the PDF's text layer, or recognized text in images), and a translucent band appears over it.
  - It snaps to whole words.
  - A small magnifier shows above the finger while dragging.
  - Native text selection is turned off on the canvas.
  - If a drag finds no text, it becomes a box over the dragged area, and the panel says "No text found here, marked as an area".
- **Undo/Redo** buttons on the toolbar apply to the comment that's open.

**Keyboard (desktop)**

| Key | Action |
|---|---|
| H or V | Hand |
| P | Pen |
| B | Box |
| A | Arrow |
| T | Highlighter |
| Esc | Cancel the current mark, or close the panel |
| Ctrl/Cmd+Enter | Save the comment |
| Ctrl/Cmd+Z, Shift+Ctrl/Cmd+Z | Undo, redo |
| Hold O | Show the old version (in compare) |
| Hold Space | Pan |
| ? | List the keys |

Single-key shortcuts are off while a text field has focus.

## Marking: one comment, many marks

- **After the first mark, the comment panel opens.** On desktop it docks to the side. On phones it's a **bottom sheet** with three heights:
  - **collapsed:** "Comment 4 · 2 marks · 🎤 · Save";
  - **half:** the text field and microphone;
  - **full:** the thread.

  The sheet collapses while a finger is drawing and expands when the stroke ends. The canvas scrolls to keep the current mark above the sheet.
- **Every mark made while the panel is open belongs to the same comment.** This grouping is visible:
  - the comment's marks share a dashed outline;
  - the panel lists them as chips ("Mark 1 ✕, Mark 2 ✕"), so one mark can be removed.
- **Saving:** **Save**, and **Save & start new**, which saves and opens a fresh comment.
  - Comments with only marks and no words are allowed.
  - Closing the panel saves it, if there's any content.
  - **Discard** is a separate, explicit action, with a 5-second "Undo" toast. Nothing is discarded silently.
- **General comment:** "Comment on the whole item" is available to everyone, for feedback without a target ("overall too dark", "looks great"). It's stored with the whole item as its region, numbered like the others, with a marker at the item's corner.
- **Editing saved marks:** tapping one of your own saved comment's marks with Hand reopens that comment for editing. Boxes and arrows get handles only while their comment is open.
- **Drafts are saved on the server automatically** as the reviewer works, so a dropped connection or a reload never loses the open comment.
- **Nearby comments:** before a new comment is saved, if its marks overlap someone else's comment, the panel offers "Pedro commented nearby (#3). Add to his thread instead?". This is an overlap check only.

## What is stored for each mark

Marks are stored as data, never as screenshots. Example:

```json
{
  "tool": "pen",
  "points": [[0.41, 0.32, 0.5], [0.42, 0.33, 0.6], [0.44, 0.35, 0.6]],
  "box": { "x": 0.40, "y": 0.31, "w": 0.12, "h": 0.08 }
}
```

- **`points`:** every position the pen passed through, as `[x, y, pressure]`. Positions are fractions of the item (0.41 means 41% of the way across). The smooth line is produced when drawing; it's not stored.
- **`box`:** the tight rectangle around the mark. It drives "jump to this spot", and the crop is cut from it.
- **Arrows** also store their start and end points.
- **Highlights** store:
  - the page;
  - the position in the page's text, for example "characters 1,204–1,219 on page 3";
  - the boxes around the words;
  - the text itself, with a few words before and after it.

  The position keeps repeated words apart.
- **A general comment's** region is the whole item.
- Each mark also records the reviewer, the item version and the page. A mark belongs to its author's layer for the round it was made in.

**The crop**
- **There's one kind of crop, and it's always padded.** Padding is a proportion of the region's size on each side, with a minimum size, and stays inside the item's edges.
- **One box around all of a comment's marks, never split.**
- **Cut from the original at full resolution, and stored when the comment is saved.** It can be regenerated if the padding rule changes.
- The marks are drawn on the crop. The same crop is used everywhere: the creator's list, notifications and the agent.

**Marks shown on another version**
- Old marks are drawn over a new version only when that page exists in it and has the same aspect ratio. Otherwise only the crop is shown beside it.
- Old marks always appear faint and dashed, with "from v1" in the marker.
- Highlights appear only on the version they were made on, plus their crop.

## The comment

- **Typed text or voice.** Voice is transcribed by an open-source model on our servers, and both the transcript and the audio are attached. The transcript is the main record. The audio keeps tone and helps resolve transcription errors.
- **Recording:**
  - Tap to start and tap to stop.
  - A large timer, a level meter and a red recording dot are shown.
  - Each recording can last up to 5 minutes. At 4:50 the sheet shows "Continuing in a new clip…", and recording continues into the next clip with no tap.
  - Each clip is a row with play (▶), its transcript (editable before sending) and delete (✕).
  - If the app goes to the background, the recording stops and is kept, and the reviewer is told when they return.
- **Weak connections:** each clip shows uploading / saved / "Waiting for connection, will send automatically". It's kept on the device until the upload is confirmed.
- **Transcription timing:** a reviewer can send before a transcript is ready. It's attached when done, and the creator's view shows "transcribing…" until then. If transcription fails, the audio stays and the transcript reads "transcription unavailable". A reviewer who spots an error in a late transcript can add a correction as a thread reply. Reviewers see their own transcripts in the history.
- **Consent:**
  - The notice appears once per link, before the first recording: the voice is saved, the creator and co-reviewers can see and play the comment, and the audio is deleted 12 months after the review completes.
  - Afterwards, a one-line reminder sits under the microphone: "Saved and shared with Ana and co-reviewers · deleted after 12 months".
- **Deleting recordings:** before sending, the reviewer can delete a recording, and its transcript goes with it. After sending, recordings are locked like everything else. A request to remove data goes through the creator.
- **Audio retention:** audio is deleted 12 months after the review completes. Transcripts are kept.

**Editing**
- A reviewer can edit or delete their own comments until they send them.
- Once someone has replied to an unsent comment, its author can still edit it but can't delete it. The delete control explains: "Can't delete: Pedro replied. You can still edit it."
- A comment edited after others could see it shows a small "edited" note.
- Sent comments can't be changed or deleted by anyone.

## Sending feedback

- **Saved is not sent.** Each of your own comments shows its state: "Not sent yet · visible to Luis and Pedro".
- **The send button** is always visible and shows a count: **"Send 4 comments to Ana"**.
- **Leaving the page** with unsent comments shows the browser's leave warning, once per session.
- **The send confirmation** is a summary sheet: "4 comments on 3 items · 2 items not viewed · 1 voice clip uploading (it will follow)". It has Send and Back. In round 2 it also lists changes not yet checked.
- **Sending with zero comments** is allowed: "Send 'No changes from me'".
- **After sending:** "Sent to Ana at 15:40. You can still reply in threads."
- **Sending more later:** while the round is open, a reviewer who has already sent can add **new** comments and send them as another batch. Comments already sent stay locked. The creator is told "Marta sent 1 more comment".

## Multiple reviewers and visibility

- **Co-reviewers see each other's saved comments live**, including later edits, and can add to each other's threads. Marks still being drawn are not shown live. New co-reviewer comments appear with a "New" dot, and never move the canvas in the middle of a stroke.
- **Reviewers get a comment list** (in their sheet or side panel), like the creator's, filterable by "Mine" or "Everyone".
- **The creator sees a reviewer's comments when that reviewer sends them.**
- **The Approver's decisions appear to the creator immediately, in-app.** A "Request changes" or "Approve with small fixes" decision also sends the Approver's saved comments on that item. The button says so: "Request changes · sends your 2 comments".
- **People (layers):**
  - Each reviewer's marks are their own layer, one per reviewer per round, in that reviewer's color.
  - The **People** legend toggles each person on or off. By default, all are stacked.
  - Earlier-version marks can be shown faintly ("Show earlier marks"). By default only the current round shows, plus the marks of a selected carried-over comment.
  - The see-through, stacked effect applies **only to the marks**: slight transparency, darker where they overlap, a soft fade when toggled. **The work itself is never filtered, tinted or dimmed.** (The reference is onion skinning.)

## Comment threads

- Every comment has a thread. The creator and reviewers reply there to clarify, push back or confirm.
- **Threads stay open while the review is active.** Replies after a due date or a missed date are allowed, and their timestamps show they came late.
- **Reply drafts** are saved like comment drafts. If a thread closes (archive or completion) with a reply half-typed, the writer sees "Your reply wasn't sent", with a Copy button.
- **Asking someone to answer** ("Needs an answer") is one flag, not a tag system.
  - **In the reply box:** a toggle, "Ask {name} to answer (sends them a message)". Tapping the name redirects the question to anyone in the thread or to the Approver.
  - **Unflagged replies:** the button reads "Reply", with a hint line: "{name} won't be notified. Ask them to answer?". The link in the hint turns the flag on.
  - **Default person:** if the creator asks, the comment's author answers. If a reviewer asks, the creator answers.
  - **While it's up:** the comment shows "Question for you" or "Waiting for {name}'s answer", is pinned at the top of both views, and the person who has to answer gets a message.
  - **Grouped bursts:** questions to the same person within about 10 minutes go out as one message ("Ana has 8 questions for you"), with one combined reminder.
  - **Clearing:** a reply from the person answering clears it, or the asker clears it.
  - **Reminder:** if there's no answer, one reminder goes out 24 hours after the question. Only an answer, clearing the flag or the next delivery stops it.
  - **On an unsent comment:** a question aimed at the creator is held, and delivered when the comment is sent.
- **Skip this change** (Approver only): the comment closes immediately, reads "Skipped by {Approver}", and this is recorded. The thread stays open so the author can push back. The author sees it with a dot the next time they open the link. The Approver can undo it until the next version is sent.

## Items during an open round

- The creator can **add items** at any time.
- An item can be **replaced or removed** only while nobody has a comment on it, including an open draft. The creator sees "Someone is commenting on this item" when a draft exists.
- Reviewers who already opened a replaced item see "Ana replaced this file".
- An item that has comments changes only through a new version.

## Review and round lifecycle

**Review states:** Draft (before Send) → Active → Completed, plus **Archived**. **Deleting** removes the review after a 30-day recovery period; it isn't a working state.
- **Archive:** links become read-only and show "Closed by Ana". No message is sent.
- **Delete:** needs a typed confirmation. Files, audio and links are removed after 30 days.
- **Completed:** every item still in the review is approved, including any small fixes. Removed items don't count. The review becomes read-only. The creator can still send a new version that adds items, which makes the review Active again.

**Round states:** Open for feedback → Closed → Work window → next version sent. "Closed" has two triggers: the Approver closing it, or the feedback due date (the lock).

**Review window**
- **Opens** when the creator sends a new review or a new version. Reviewers are notified with their link.
- **Feedback due date: required.**
  - It's always pre-filled: the previous round's length, or 3 days by default.
  - It must be at least 1 hour in the future.
  - The creator sets it freely until the round opens. After that, changing it needs an accepted request to move the date.
- **The due time shows in the top bar from the first visit** ("Due today 18:00 · in 3 h"). A prominent banner appears in the last hour.
- Reviewers mark, comment and reply, then **send**, and can send more batches while the round is open.
- **If all reviewers send before the due date,** the round stays open until the Approver closes it or the date arrives. The last send message tells the creator "all reviewers sent, waiting on Approver decisions".
- **Send decisions and close (Approver):** once every item has a decision, the Approver's main button becomes "Send decisions and comments". This sends their comments and closes the round early, after confirmation. Other reviewers' drafts are then handled as at the lock.
- **The lock** happens at the feedback due date. **It freezes** new comments, marks, decisions and sends. **Threads stay open.**
- **Drafts at the lock:** any draft with text, audio or marks, including a comment still open, is sent automatically with the note "sent automatically at the deadline". A recording in progress is stopped and kept. The reviewer sees: "Time's up. Your 2 comments were sent as they were. You can still add a clarification as a reply in each thread."
- **Items without a decision** at the lock show "No decision: moves to next round". They join the next round when it's sent, and can still be decided during grace time.
- **Give more time (grace):**
  - Only the creator can give it, only after the due date has passed, and only for rounds that locked by date (not rounds the Approver closed).
  - It reopens the round for a window starting now: 4 hours, 8 hours, 1 day, or a custom length up to 7 days.
  - During it, reviewers who hadn't sent can work, and the Approver can decide undecided items. Already-sent comments stay locked.
  - **It ends automatically** once every reviewer it was given to has sent and no item is undecided, and the creator is told "Grace ended: everyone's in". Otherwise it runs its full length; the creator can't cut it short.
  - It can be given more than once, each time recorded, but only before the next version is sent.
  - Reviewers who still owe work, and the Approver if items are undecided, are notified automatically. Reviewers see "Reopened for you until 14:00"; the word "grace" is never shown to them.

**Decisions**
- **Per item.** Only the Approver decides. Each button carries a subtitle that says what happens next:
  - **Approve:** done, no more changes.
  - **Approve with small fixes:** Ana fixes the open comments and sends the final file, with no new round.
  - **Request changes:** Ana sends a new version for review.
- An item with no comments still needs an explicit Approve. Silence is not approval.
- **"Approve all items without open comments"** is one explicit action. Its confirmation lists the items.
- **Request changes** and **Approve with small fixes** each need at least one open comment on the item, or a comment written with the decision. If none exists, the button opens the general-comment field in place, instead of showing an error.
- **Changing a decision** is allowed until the round closes, and every change is kept.
- **Approving an item** closes its open comments ("Closed: item approved"). With "small fixes", the open comments become the fix list instead.
- **An approved item is read-only.** Only the Approver can reopen it, with a reason; this is recorded, and the creator gets a message.
  - **If the round is open:** the item returns to "no decision", and its comments return to their earlier states.
  - **If it's between rounds:** the item joins the next round, with the reason posted as a general comment.
- Every decision is recorded with name, date and time.

**"Approve with small fixes": reaching done**
1. The item shows **"Fix list (3)"** to everyone, with ticks.
2. The creator's item card is a two-step checklist, done in any order: "Upload final file ☐ · Mark 3 fixes done ☐".
3. When both are complete, the item is done. The Approver's card shows "Final file ready. Compare with v2" (in Flip), and the sign-off record names both versions.
4. If something is wrong, the Approver can reopen the item.

**Work window**
- **"v2 expected":** one optional date per round, set by the Approver with an inline field under the decision bar: "When do you need v2? (optional)".
  - The date picker starts after the lock.
  - The field appears once per round, can be skipped, and can be edited from the dates area until the round closes.
  - If there's no such date, the creator can set their own target date at the close. Reviewers see it with the same "v2 expected" label.
- **Mark done** is the creator's checklist, for example "7 of 10 done".
  - The creator can undo it until the next version is sent.
  - Reviewers see these marks when the new version arrives.
  - An optional note is posted as a creator reply in the thread.
  - A comment with an open question can also be marked done.
- **Early delivery:** sending a new version before "v2 expected" opens the next round immediately, and the date is recorded as met. The round-opened message highlights comments still waiting on an answer.
- **Missed date:** at the "v2 expected" date, a snapshot is recorded (what's open, and that the date was missed). **Threads stay open.** The creator can still send the new version, and it's recorded as late.

**Next round (a new version)**
- **Every item not yet approved is in every new round.** Items without a new file show "Same as before (no new file)". They can still be commented on and decided.
- A new round can **add new items**.
- **Sending a new version:**
  - The creator matches each new file to an item, or marks it as new. The tool suggests matches, and the creator corrects them.
  - The confirmation shows each match as thumbnails (old → new), the summary (x done, y open, z waiting on an answer), and the pre-filled due date.
- Reviewers use the **same personal link**. Rounds are numbered ("Round 3") in the history.
- **A carried-over comment is the same comment,** with a status history per round. Counts such as "7 of 10" cover the comments that were open when the round started.
- **"Check changes" queue:** round 2 opens on a queue for each reviewer: "Ana marked 7 of your comments done". Each card shows:
  - the old crop and the creator's note;
  - the new version, in Flip;
  - two big buttons, **"✓ Fixed"** (closes the comment) and **"✗ Not yet"** (reopens it, with the reply box focused but no text required);
  - a "more" menu with **"I preferred the earlier version"**, which reopens the comment and shows it to the Approver.

  Responses save immediately and count toward a progress line ("3 of 7 checked"). Unchecked cards are listed in the send summary.
- **Who responds:** the comment's author. If the author was removed, the Approver responds. The Approver can override any response.
- **A comment that's marked done but still has an open question** follows the done path, and its question stays visible in the thread.
- **A comment with an open question** stays flagged, with its thread as the record.
- **A comment not marked done** stays visibly open ("Still open"). No reason is required.
- **A carried-over comment with no response** at the lock stays open.

**The round record**
- At every close or lock, a record is stored: each item's decision or "no decision", open comments and open questions, who sent and who didn't, and the time.
- **Everyone on the review can see it.**

## Asking to move a date

- **Who:** the creator or the Approver, about the feedback due date or "v2 expected".
- **Where:** in the round's dates area, not inside comment threads.
- **How:** the person asking proposes a new date with a reason, and can withdraw it while it's pending. The other side accepts (the date updates automatically) or declines, optionally with a reason. The card shows "Expires Fri 18:00" while it's pending.
- Only one pending request per date at a time.
- A request still unanswered when its date arrives expires, and the date proceeds as planned. Both sides see in-app: "Your request to move the date to Mon expired. The date stayed Fri."
- It notifies the other side immediately and stays pinned until answered.
- **Giving more time (grace)** is a different tool: the creator uses it after a deadline has been missed.

## Notifications

- **Only events that need someone to act send a message.** There are no scheduled summaries; the only grouping is for bursts of questions, described above.
- **The in-app notification panel holds everything**, including events that send no message.
- **Every message starts with the creator's name and the project:** "Ana López: your review of 'Brand v1' is ready".
- **One main channel per person,** so the same message never arrives in several places.
- **Backup channel:** used only when the main one fails, meaning a delivery error, not an unread message. If both fail, the creator gets a message on their own main channel.
- **Delivery status:** for each reviewer, the creator sees how the last message arrived ("delivered by WhatsApp" / "WhatsApp failed, sent by email").
- **Unsubscribe:** every message has an unsubscribe link for that review. The reviewer then gets in-app updates only. The creator sees "Notifications off: send them the link yourself", with Copy link, when sending a new version. Their link and history keep working.

| Event | Who is notified |
|---|---|
| Round opened (a new review, or a new version including early delivery), with their link. Comments waiting on an answer are highlighted | Reviewers |
| A reviewer sends: who, which items, how many comments, and a link. The last one adds "all reviewers sent, waiting on Approver decisions" when that applies | Creator |
| A reviewer sends more comments ("Marta sent 1 more comment") | Creator |
| Round closed, by the Approver or at the lock: each item's decision, and the "v2 expected" date | Creator and reviewers |
| More time given | Reviewers who still owe work, and the Approver if items are undecided |
| Question asked (grouped within about 10 minutes), and its 24-hour reminder | The person who has to answer |
| That question answered | The person who asked |
| Request to move a date: made, accepted or declined | The other side |
| Feedback due soon: 24 hours before, or at the halfway point if the round is shorter than 48 hours. Says "You have 4 comments not yet sent" when that applies | Reviewers who haven't sent, and the Approver if items are undecided |
| "v2 expected" soon (same timing) | Creator |
| Approved item reopened | Creator |
| Role change, or Approver reassigned | The person who now has to act |
| New link sent | That reviewer |
| Both channels failed for a reviewer | Creator |

**In-app only (no message):**
- individual decisions before the round closes (the Approver's comments attached to them are visible too);
- ordinary replies;
- skipped changes;
- link opens;
- co-reviewers' comments;
- a final file uploaded (shown to the Approver);
- an expired date request;
- the review completed or archived.

**Channels**

| Channel | Use |
|---|---|
| In-app panel | Everyone; the full history |
| Email | Creator and reviewers. The only channel that reaches every reviewer. Sent through a sending service within its free allowance; AWS is a possibility, not a commitment. If the monthly cap is reached, the creator is warned and messages wait for the next period |
| Slack, Discord | The creator, connected to their own workspace. Reviewers only when the creator's connected workspace includes them |
| WhatsApp | Automated, through a free self-hosted library on a dedicated number. This breaks WhatsApp's terms and the number can be banned, so every WhatsApp reviewer also has an email backup, which takes over automatically. The creator's setup says "Tell your client to expect a message from…" |

- The creator picks their own main channel and backup channel in settings.
- Connecting a channel sends a test message. If a connection is lost, the creator is told in-app, and messages fall back to email.

**Links opened inside apps:** WhatsApp and Gmail open links in their own built-in browser. If the microphone is blocked there, the record button shows "Voice needs your browser: open in Chrome/Safari", with the link carried over. Everything else keeps working in place.

## The creator's view

- **Home: what needs me.** Reviews are sorted by what's waiting on the creator: questions for you, new feedback, decisions that have arrived, final files pending, "v2 expected" dates approaching. Each row shows its count.
- **Inside a review:** the view is grouped by item.
- **The main canvas shows the whole item with all marks drawn** and numbered, and the People layers can be toggled.
- **The side list** shows each comment with:
  - its padded crop, the reviewer, and their original words;
  - the transcript and the audio player;
  - the thread;
  - one status label (see "Labels users see").

  It can be filtered by reviewer, status or question. Comments added since the last visit are marked "New since your last visit".
- The list and the canvas are linked: hovering a comment lights up its mark, clicking it pans and zooms there, and clicking a mark scrolls to its comment.
- **Reviewer status** (not viewed / viewed · has unsent comments / sent), delivery status, and the round record are shown for the current round.
- **Agent actions** carry a small "via {token name}" tag, in the creator's view only, linking to the private history. Reviewers see nothing.

## Creator flows

**Create a review**
1. Title.
2. Upload items. Each file is checked against the limits, with errors per file.
3. Add reviewers. Each row has a **name and one contact field**:
   - The channel is worked out from the contact: a phone number means WhatsApp, an address means email.
   - A backup email field appears only when WhatsApp is the channel.
   - The first row shows an **"Approver" chip**, which the creator can move to another row.
   - A message language is optional, under "More".
   - **Copy link** is available next to each reviewer.
4. Feedback due date, pre-filled.
5. Send, with a confirmation. A preview as a reviewer is available, but optional.

Until it's sent, the review is a draft and nothing goes out.

**Send a new version:** see "Next round".

**Account:** an email-based creator account, with self-service deletion. Deleting the account deletes all its reviews after 30 days. A reviewer can ask the creator to delete their contact details.

**Settings:** notification channels (main and backup), storage used against the quota, and agent access tokens (see MCP).

## Version compare

| Mode | What it is | Best for |
|---|---|---|
| **Flip** (default) | Same position and zoom, switching between old and new. Instant, or a fade of about 150 ms | Spotting *that* something changed |
| **Slider** | A divider you drag, with old on one side and new on the other | Inspecting one area closely |
| **Overlay** | The new version on top, at adjustable transparency | Small shifts in position or size |
| **Side by side** | Two panes | Big redesigns; the only option when the shapes differ |

- **Showing the old version in Flip:** a dedicated on-screen **"Hold to see v1"** button (press and hold the button, never the canvas), or holding **O** on a keyboard. The spacebar keeps its meaning (pan).
- **A large version label is always visible** in a corner of the canvas: "v2 · Round 2".
- A version picker appears when there are more than two versions.
- The motion never moves or distorts the image. Flipping happens only while the user holds; nothing flips or blinks by itself.
- **Same aspect ratio** (the resolution may differ, and is scaled): all modes. **Different aspect ratio:** side by side only. For PDFs, this is checked page by page.
- There is no pixel-difference view.

## Labels users see

Internal states stay as defined above. On screen, **each comment shows at most one status label, and each item one.** Details about where something came from ("sent automatically at the deadline", "kept when Luis was removed", "edited") appear as small grey text in the comment's history line, never as statuses.

**Comment status**

| Situation | Reviewers and Approver see | Creator sees |
|---|---|---|
| Saved, not sent | **Not sent yet** (visible to co-reviewers) | (not visible) |
| Sent | **Sent** | **To do** |
| Question waiting | **Question for you** / **Waiting for {name}** | **Question for you** / **Waiting for {name}** |
| Marked done by the creator | **Ana says it's fixed. Check it** | **Done ✓** |
| Confirmed fixed | **Fixed ✓** | **Confirmed fixed** |
| Not fixed | **Not yet** | **Reopened: not what they meant** |
| Earlier version preferred | **I preferred the earlier version** | **Prefers the earlier version** |
| Skipped by the Approver | **Skipped by {Approver}** | **Skipped by {Approver}** |
| Item approved | **Closed: item approved** | **Closed: item approved** |
| In the fix list | **To fix before the final file** | **Fix before the final file** |
| Carried over and not marked done | **Still open** | **Still open** |

**Item status:** Waiting for {Approver}'s decision · Approved · Approved: small fixes pending (becomes Approved once the final file is in) · Changes requested · No decision: moves to next round · Same as before (no new file) · Reopened by {Approver} · Final file.

**Round status (reviewers):** Open for your feedback · due Fri 18:00 · Feedback closed · Ana is working on v2 · expected Fri · v2 was expected Fri · Reopened for you until 14:00 · All approved. Review complete · Closed by Ana.

**Words to keep consistent:**
- **Closed** is for rounds. Items get a lock icon. **Archived** is a creator-only word.
- **Still open** is for comments; **open for feedback** is for rounds; **viewed** is for link status.
- **Save** keeps a comment. **Send** delivers it to the creator, or a review or new version to reviewers.
- **Done** is the creator's mark; **Fixed** is the reviewer's confirmation.
- **No decision** is always used (never "undecided").
- **Feedback due** and **v2 expected** are the only two date labels.
- The legend is called **People**, not layers.

## Sign-off record export

The creator can download the decision history as a PDF: item, version, decision, name, date and time. When there's a final file, both versions are named. It's generated with free, open-source tools.

## MCP (external agent)

**Principles**
- The agent works **only for the creator**, and **sees exactly what the creator sees.** Unsent comments are excluded.
- **What the agent writes appears as the creator's own.** Reviewers see no "sent by assistant" label. In the creator's own view, a small "via {token name}" tag marks agent actions.
- **Never allowed:** editing or deleting comments, approving items, giving more time, or answering requests to move a date.
- The agent receives no notifications; it reads through the tools.
- **Access tokens:** the creator creates named tokens in settings, and each is shown once. A token can be revoked at any time, and its last use is listed. An expiry date is optional. Agent actions are kept in the creator's private history.

**Read tools**

| Tool | Returns |
|---|---|
| `list_reviews` | Each review: title, state, current round, open comments, items awaiting a decision, and dates (feedback due, v2 expected, grace end, pending requests) as exact times with their time zone |
| `get_review` | Items, reviewers (names, roles, status), each item's decision, dates, round records |
| `get_item` | Versions, file type, dimensions, page count |
| `get_item_image` | The full item as an image, clean or annotated (all marks drawn and numbered) |
| `list_comments` | Comment summaries, filterable by item, version, status or open question |
| `get_comment` | Reviewer, version, page; the padded crop; the region; mark types with the arrow's start and end; highlighted text with the surrounding words; original words and transcript; thread; status history and flags |
| `view_region` | Any area of an item (version, page, area) at full resolution. For when a crop seems cut off. Only on request |

**Write tools**

| Tool | Does |
|---|---|
| `reply_to_comment` | Replies in a thread as the creator; can ask someone to answer |
| `mark_addressed` | Marks a comment done, with an optional note posted as a creator reply |
| `start_follow_up_round` | Sends new versions, each file matched to the item it replaces, and can add new items. **Requires a feedback due date.** If the agent can't tell which file replaces which item, it asks the creator |
| `create_review` | Creates and sends a new review: files, reviewers (name, role, contact) and a **required feedback due date** |

**Images:** crops are stored at full resolution and sent as they are. The agent's model compresses large images on its side. `view_region` covers fine detail.

## End state

- An item is done when the Approver approves it, or approves with small fixes and the final file is uploaded with the fixes marked done.
- The review is completed when every item still in it is done.
- Versions, comments, threads, decisions, dates and round records stay as history. Audio follows its retention rule.

## Open decisions

- The storage quota per creator.
- Padding values for crops (proportion and minimum size).
- The reviewer color palette.
- The email sending service and its free allowance.
- The visual design of the screens. The flows and contents are defined above.
