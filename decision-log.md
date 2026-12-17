# Decision log, version 6: Visual Review Tool for Freelancers

The companion to `blueprint-extended.md`. A **linear record**: decisions appear in the order they were discussed. When a later decision replaces an earlier one, the earlier entry stays, marked **Superseded by Dn**, so the reasoning behind each change is preserved. The blueprint states only the current decisions. Competitor evidence is in `reports/Visual review competitors.md`.

The test for every decision: usability and user experience come first, and implementation complexity is not the main concern. The product may change how people work, but never in a way that makes their work harder.

---

## Session 1: marks, views and audience

**D1. Marks are stored as data, never as flattened screenshots.**
- Why: a screenshot freezes the reviewer's zoom and blurs when the creator zooms in. It bakes the scribble into the work, and it can't be hidden, adjusted, shown over a new version or read as numbers. Data can be redrawn exactly, at any zoom, on any version.
- Rejected: storing the drawing as an image. Its one advantage, an exact record of what the reviewer saw, is matched by redrawing the data on the same version.

**D2. Strokes are lists of points, not editable vector shapes like Figma's.**
- Why: Figma stores curve handles because people edit those shapes. Here nobody edits a stroke afterwards; we record a gesture. `[x, y, pressure]` points are enough, and the smooth line comes from rendering, as in tldraw and Excalidraw.

**D3. Positions are fractions of the item (0–1), not screen pixels.**
- Why: marks stay correct at any zoom, on any screen and on a higher-resolution re-upload, and versions of the same shape can be compared without conversion.

**D4. The creator's main view is the full item with all marks; crops are secondary.**
- Why: the owner pointed out that a crop alone is disorienting. The creator can't tell where it sits, especially with repeated elements. The full view gives orientation, and the crop is a reminder in the list. Linking list and canvas on hover and click follows a pattern freelancers know from Frame.io and Figma.
- Rejected: a creator view made of crops, as the original blueprint implied.

**D5. Crops have generous padding.**
- Why: the owner noted that reviewers draw loosely, so a tight crop cuts off what they meant. That would mislead the creator and any agent the crop is given to.

**D6. Reviewers are expected on phones as well as desktops.**
- Why: clients often review on phones, so finger drawing and voice are first-class ways of giving feedback. The research found no competitor that documents finger or stylus drawing on a phone.

**D7. Several reviewers per review, each with their own layer.**
- Why: clients often involve more than one person. Layers keep each reviewer's marks separate. Stacking them shows overlaps and differences at a glance, and earlier-version layers show progress. The picture is stacked transparent sheets (onion skinning). The research found no competitor that documents this.
- Constraint from the owner: the effect applies only to the marks. The work itself is never filtered or dimmed.

## Session 2: after the competitor research

**D8. Files are handled as visuals; the intrusive approaches competitors use are not taken.**
- Why: the research showed that scripts running on client websites and integrations inside design tools exist for website review. For everything else, the industry treats files as visuals. The owner agreed not to take those approaches.

**D9. Each reviewer has a personal link, and the link is the identity.**
- Why: no account means no friction, and all 11 competitors researched offer access without an account. A personal link ties every action to one known person across all versions, which gives traceability without a login. Recorded link opens and "Not you?" let the creator notice a forwarded link.
- Rejected by the owner: Google sign-in, which adds friction for no real gain; a generic link where reviewers type their name.

**D10. One personal link per reviewer for the whole review, always opening the current round.**
- Why: a new link per round (as in the original blueprint) makes reviewers search for "the latest link" and breaks continuity. It also means the creator never sends a new-round link by hand.

**D11. Nothing is typed on the canvas.**
- Why: the owner's call. Typed text on the canvas gets messy, especially across layers and versions. The canvas is for pointing; the comment panel is for writing.

**D12. Comment threads exist, and creator and reviewers can reply.**
- Why: a creator who starts working on unclear feedback wastes a whole round. Threads cover clarifying before work starts, pushback and confirmation. Every serious competitor has them. The owner was skeptical at first, then concluded they're necessary.
- Rejected: no in-app reply (the original blueprint); a creator note on each comment, added when uploading the new version (proposed as a lighter replacement).

**D13. Approval is explicit, per item, with three options: Approve, Approve with small fixes, Request changes.**
- Why: a client may approve some items and not others. Without an explicit tap, an item with no comments could just mean nobody looked at it. A record with name and time is proof of sign-off. "Approve with small fixes" avoids a whole round for a typo.
- Changes the original blueprint, where approval was implied by all comments being resolved.

**D14. Version compare uses Flip (switching in place) as the main mode.**
- Why: the owner proposed it, comparing it to flipping a card. Flip keeps the eye fixed, so changes appear as movement, which people notice instantly; astronomy's "blink comparator" works the same way. Side by side makes the eye jump between two images.
- Motion: the switch is instant, or a fade of about 150 ms. Press and hold shows the old version. A 3D card rotation was rejected, because the image moves during the turn and the eye loses its fixed point.

**D15. No pixel-difference view.**
- Why: the owner's call, confirmed by the research. For human reviewers it adds noise and little information. It mainly matters in packaging and print.

**D16. The drawing tools are pen and box; the arrow is dropped.**
- Why: a hand-drawn arrow seemed enough. **Superseded by D24.**

**D17. One "Needs an answer" flag instead of a tag or priority system.**
- Why: the owner wanted a way to say "this must be answered before I start". Priority tags get overused until everything is "urgent" and they mean nothing. One flag puts the comment on hold, notifies the person who has to answer immediately, and stays pinned until answered.

**D18. Four compare modes: Flip (default), Slider, Fade overlay, Side by side.**
- Why: the owner wanted several ways to see changes. Slider suits inspecting one area, fade overlay suits small shifts, and side by side suits big redesigns.

**D19. Roles: Reviewer and Approver. Only the Approver decides.**
- Why: the research showed that the established fix for conflicting reviewers is one named decision-maker, both in proofing tools and in freelancer advice. Reviewers' comments are input; the Approver's decision is the verdict. The Approver can mark a comment "not needed", which settles conflicts in practice.
- The first person added is the Approver by default, so every review has a decision-maker even if the creator doesn't set one.

**D20. The Approver can decide before other reviewers have finished.**
- Why: the Approver has the final word, and waiting for everyone would stall the freelancer. The others are notified that the round has closed.

**D21. Due dates exist, as reminders that never block anything.**
- Why: chasing clients for feedback is a top freelancer complaint, and automatic reminders do the chasing. **Superseded by D52.**
- Who sets them: the person who is waiting. The creator sets "feedback due"; the Approver can set "next version requested by", which is optional. This part still stands.

**D22. Revision rounds are not counted against a contract.**
- Why: the owner noted that how many rounds are included is a contract matter, and contracts live outside the tool. Rounds are still numbered in the history.

**D23. Reviewers see each other's comments.**
- Why: if five reviewers make four comments each without seeing each other, the creator gets about 20 overlapping comments. Seeing each other lets reviewers add to an existing thread instead of repeating it.
- Accepted trade-off: the owner noted that reviewers who see each other may be influenced; it's a different dynamic, and the visible one was chosen.

**D24. The arrow tool comes back.**
- Why: the owner concluded that an arrow carries direction ("move this there"), which a box can't express. Replaces D16.

**D25. Every mark made while the comment panel is open belongs to that comment.**
- Why: the owner noticed that many drawings take several strokes, such as an arrow's line and head. The open panel is the visible sign that the reviewer is still adding to the same comment, and the reviewer decides when it's done.
- Rejected: one stroke per comment, which is too restrictive; grouping by timing, which is invisible and unpredictable.

**D26. A comment has one crop: a padded box around all its marks, never split.**
- Why: the owner's rule that no information is lost. When marks are far apart, the crop keeps everything between them, and the marks are drawn on the crop so the eye still finds them.
- Rejected: splitting far-apart marks into separate regions. It was proposed to avoid huge crops, but it loses the context between the marks.

**D27. Flip, slider and fade only when versions share an aspect ratio.**
- Why: with the same shape and a different resolution, one version scales cleanly onto the other. With a different shape, content shifts and these modes show differences everywhere, which is noise. The owner set the rule: otherwise only side by side.

**D28. Tools are picked explicitly, as in Excalidraw.**
- Why: the owner's preference, for a familiar pattern: pick the pen to draw, use the hand to move.

**D29. Moving around always works, whichever tool is selected.**
- Why: on touch screens one finger can't both draw and pan, so two fingers pan and zoom. On desktop, the scroll wheel, trackpad and spacebar move the view.

**D30. Date-change request card.**
- Why: changing an agreed date affects both sides, so it needs agreement, not a silent edit. The person asking (creator or Approver) proposes a date with a reason and can withdraw it; the other side accepts or declines. It was first placed in the conversation threads. **Location superseded by D59.**

**D31. After a comment is saved, the tool returns to Hand.**
- Why: the owner pointed out that after commenting, the reviewer naturally moves elsewhere. With the pen still selected, that movement becomes an unwanted drawing to delete, which hurts first-time reviewers most. A P shortcut and an optional lock keep frequent reviewers fast.
- Rejected: keeping the tool selected after saving, which was proposed first.

## Session 3: closing open points (files, formats, MCP)

**D32. Only PNG, JPEG, WebP and PDF are accepted, with no conversion.**
- Why: the owner judged that converting other formats is unreliable, and that it's smarter for the creator to export a format we handle well.
- Rejected: converting other formats on upload, as some competitors do.

**D33. PDFs are shown with a viewer library, not flattened into images.**
- Why: the owner pointed out that PDFs are mostly vector and have a text layer. A viewer library (pdf.js as the starting point) keeps them sharp at any zoom and lets reviewers select text. The library is a starting point, not a constraint: it can be extended wherever that improves the experience.
- Changes the earlier plan to show each PDF page as an image.

**D34. A Highlighter tool for text.**
- Why: the owner noted that highlighting is a better gesture than circling when pointing at text.

**D35. Text in images is recognized (OCR) at upload.**
- Why: the owner wanted highlighting in every supported format, not only PDFs. OCR gives images the word positions that a PDF's text layer has. Its limits with decorative or tiny text are accepted; pen and box remain the fallback.

**D36. Highlights are found by their position, not by searching for their text.**
- Why: the owner asked how to tell apart a word that appears many times. Storing the page, the position in the text and the word boxes makes each highlight unique. The text and a few surrounding words are kept so people and the agent can read it.

**D37. Sharpness is defined for each kind of element.**
- Why: the owner noted that "sharp at any zoom" is impossible for pixel images. Marks are always sharp because we draw them. PDF text and shapes are sharp because they're redrawn at each zoom. Images are sharp up to 100%; beyond that they show real pixels as crisp squares, because a designer zooming in wants the actual pixels, not blur.

**D38. There is one kind of crop, always padded, cut from the original at full resolution and stored when the comment is saved. The tight box is stored separately, as numbers.**
- Why: the owner corrected wording that suggested two kinds of crop. No unpadded crop exists anywhere. The numbers drive "jump to this spot", and the crop is cut from that box.

**D39. Originals are stored untouched; smaller copies are used only where the screen can't show more.**
- Why: the owner worried that compression damages fine detail, and that huge files hurt performance. Showing a smaller copy where the screen can't display more pixels anyway loses nothing visible. Loading the original in tiles when zooming keeps full detail where the reviewer looks.
- Rejected: guessing whether an image can be shrunk safely, which isn't reliable.

**D40. File limits.**
- Images up to 50 MB and 12,000 px on the longest side (100 megapixels). PDFs up to 100 MB and 300 pages. Up to 50 items per review.
- Why: the owner asked for concrete, sensible limits and left the values to expert judgment. They cover real deliverables (an A1 print poster is about 7,000 × 9,900 px) while stopping files that would degrade the app and storage.
- Edge cases: animated images and phone photo formats are rejected with a clear message. Print-color (CMYK) images are accepted with an "approximate colors" note. Transparent images get a checkerboard toggle.

**D41. The agent works only for the creator, and what it writes appears as the creator's own.**
- Why: the owner's position is that an agent is the creator's tool, like their own work. By connecting it, the creator accepts responsibility for what it writes.
- Rejected: a "sent by assistant" label.

**D42. The agent's read tools.**
- `list_reviews`, `get_review`, `get_item`, `get_item_image`, `list_comments`, `get_comment`.
- Why: the agent needs information and images, not access to the interface. The owner accepted the list; it will be adjusted during development as real needs appear.

**D43. `view_region`: the agent can request any area at full resolution.**
- Why: the owner noted that a crop may miss context, for example when an arrow points outside it. The agent requests an area only when it judges the crop insufficient.

**D44. Arrows give the agent their start and end points as well as the crop.**
- Why: it costs a few numbers and removes guessing when an arrowhead is small or at the crop's edge.

**D45. Crops go to the agent at full resolution, as stored.**
- Why: the owner pointed out that the agent's model compresses large images on its side, which we can't control.
- Rejected: twice proposed, sending the agent a reduced crop or full image plus a temporary download link for the full file.

**D46. The agent can never edit or delete comments, and never approve.**
- Why: editing submitted comments has no business purpose, and approval belongs to the Approver alone.

**D47. Reviewers can edit their marks and comments only until they submit.** *(Adding new comments after a first send is allowed by D88.)*
- Why: the owner's rule. A reviewer can fix their own feedback while it's still theirs; once submitted, others act on it, so it must not change. This settles the original blueprint's "the reviewer can adjust the box afterward": allowed only before submitting.

**D48. "Mark addressed" is the creator's checklist.**
- Why: it tracks progress while working ("7 of 10"), and in the next round it shows reviewers which comments the creator says are done. This gives a clear meaning to the original blueprint's vague "marking a comment addressed". It's available to the agent as `mark_addressed`.

**D49. The agent can reply in threads and set "Needs an answer".**
- Why: the owner wanted the agent to interact with the review like the creator does.

**D50. The agent can deliver follow-up rounds (`start_follow_up_round`) and create new reviews (`create_review`).**
- Why: the owner asked for both, as separate tools, because a new review doesn't refer to an existing one. Naming: "follow-up round" replaced "create version", because the action opens a round. For a follow-up, each file is matched to the item it replaces; if the agent can't tell which, it asks the creator.

**D51. Follow-up rounds can include only some items, and can add new items.**
- Why: unchanged items don't need a new version, and projects grow.
- Adding new items was first proposed as "start a new review instead". The owner accepted adding them.

## Session 4: rounds, dates and communication

**D52. Rounds lock at their due date.** *(What the lock freezes is refined by D65; the work-window part is superseded by D69.)*
- Why: the owner's view is that an agreed date only means something if it holds. At the lock, what is unresolved is recorded with timestamps, so nobody can dispute who waited on whom. Replaces the reminder-only part of D21. The same applies to the work window: if the creator hasn't delivered by "next version requested by", that window locks and what's open is recorded.

**D53. Open comments carry over exactly as they are, with no blocking and no required reasons.**
- Why: the owner's rule is that the creator never ticks "addressed" on something they didn't do; unaddressed comments simply stay open. Threads and timestamps already show what happened ("I asked for the photos, no answer").
- History: the owner first held that the creator should not deliver while comments are open, but wait for the due date. Proposed and dropped along the way: a hard block on new rounds (traps the creator), a "start anyway?" warning, and a required "postponed because…" reason (unnecessary given the record).

**D54. No bundled notifications; messages only for events that need someone to act.** *(Narrow exception for question bursts in D92.)*
- Why: the owner pointed out that reviewing ends in one action, submitting, so there's nothing to send piece by piece. Everything else is visible in the in-app panel. Notification overload is a common complaint about PageProof and Ziflow.
- Rejected: periodic bundled summaries, which were proposed first.

**D55. The creator sees a reviewer's comments when that reviewer submits; co-reviewers see them live.**
- Why: co-reviewers can add to each other's threads, while the creator never acts on feedback that is still changing. Comments edited after others saw them show an "edited" mark. The submit notification tells the creator who reviewed, which items and how many comments, with a link.

**D56. Notifications go to reviewers as well as the creator.**
- Why: with threads, "Needs an answer" and dates, reviewers also have to act. The original blueprint only notified the creator.

**D57. One main channel per person; no duplicate messages.**
- Why: the owner asked that the same message not arrive through several apps. People respond fastest on the channel they actually use; in Bolivia that's often WhatsApp rather than email. A backup channel is used only if the main one fails. An unanswered "Needs an answer" question gets one reminder after a day.

**D58. Channels: in-app, email, Slack, Discord, WhatsApp. No browser push. The agent gets no notifications.** *(WhatsApp implementation decided in D67.)*
- Why: these cover work tools and personal messaging. Browser push was dropped because people open the tool only when something reaches them through a direct channel anyway. The agent reads through its tools instead.
- WhatsApp is an automated channel like the others; a manual "send via WhatsApp" button was rejected. Its implementation must be accounted for: Meta's official service charges per message, and unofficial libraries are free but against WhatsApp's terms.

**D59. The date-change card sits outside comment threads.**
- Why: the owner moved it out of the threads so it isn't lost among feedback. Replaces the location in D30.

**D60. Items without an Approver decision at the lock pass to the next round.**
- Why: the owner's rule. An undecided item isn't approved, and carrying it forward is the professional handling of a missed review.

**D61. Early delivery is allowed, and the due date doesn't move.** *(Meaning clarified by D66.)*
- Why: the owner sees delivering early as professional and a sign of good work. Early delivery notifies reviewers, highlighting open questions, so they can send what's missing before the due date. If they don't, the round ends at the due date and what's open moves to a new round.

**D62. Grace time: only the creator, only after a due date has passed, as a window starting now.**
- Why: a missed deadline is the creator's to forgive. Reviewers are notified automatically when grace time opens. It's distinct from the date-change card, which renegotiates a date before it arrives.
- History: the owner first suggested reviewers could ask for hours or a day more. An "I need more time" card for reviewers was then proposed and rejected. Next, the creator extending an open round was proposed, and the owner corrected it to apply only after the due date.

**D63. No paid services or APIs; AI models are open source and run on our servers.**
- Why: the product must run without subscriptions or paid APIs. The rule was set first for notification channels and then extended to speech-to-text and OCR.

**D64. Languages: Spanish and English are required, plus as many widely used languages as possible.**
- Why: Spanish-speaking markets matter from the start, and adding languages isn't hard. This applies to the interface and to voice transcription; transcription is limited to the languages the open-source speech model recognizes well.

## Session 5: resolving the requirements review

Three agent reviews informed this session: completeness, requirements, and an evaluation of the proposed rules (`versions/review-*.md`). The owner chose each answer below. Remaining items were applied as the evaluation accepted or adjusted them.

**D65. The feedback lock freezes comments, marks, decisions and submissions; threads stay open.**
- Why: the owner expects reviewers to send missing information during the work window. Locking threads would make "Needs an answer", its reminder and early delivery useless. Threads stay open until the next delivery or the "next version" date, and timestamps show lateness.

**D66. Early delivery means delivering before "next version requested by", and it opens the follow-up round immediately.**
- Why: the creator's delivery date is the one early delivery relates to. Delivering a new version while reviewers are still giving feedback would break the review-then-work order.

**D67. WhatsApp uses a free, self-hosted unofficial library on a dedicated number, with email as an automatic backup.**
- Why: the owner wants WhatsApp automated like the other channels, and nothing paid. The library breaks WhatsApp's terms and the number can be banned, so WhatsApp reviewers also give an email, which takes over automatically.

**D68. At the lock, every draft with content is submitted automatically, including the comment still open.**
- Why: the information rule. Discarding a comment that was half-written at the deadline would silently lose the reviewer's work. The items are marked "submitted at lock".

**D69. A missed "next version" date records a snapshot and locks threads, but the creator can still deliver (recorded as late).** *(Thread locking superseded by D89.)*
- Why: blocking a late delivery would trap both sides. The snapshot keeps the record honest. Replaces the work-window part of D52.

**D70. The feedback due date is required and always pre-filled.**
- Why: locking needs a date, and a pre-filled date costs no extra step. The agent's tools refuse to open a round without one, instead of silently creating drafts.

**D71. The Approver closes a round early only when every item has a decision, plus one confirming tap.** *(Merged into one button by D85.)*
- Why: it prevents an accidental close from a single decision, and keeps the Approver's final word (D20).

**D72. "Needs an answer" has a default person to answer, and the asker can redirect it with one tap.**
- Why: the defaults cover most cases (creator asks the comment's author; reviewer asks the creator). Redirecting covers the conflict case, where the creator needs the Approver or both reviewers.

**D73. "Approve with small fixes" ends with a final-fix upload, with no new round.**
- Why: before this there was no way for such an item to reach "done". The Approver must name the fixes, the creator uploads the fixed file and ticks them, and the sign-off record names both versions.

**D74. A comment that has a reply can be edited by its author but not deleted.**
- Why: live co-reviewer threads (D23) would otherwise lose their context. Forbidding replies to unsubmitted comments was rejected, because it would weaken those live threads.

**D75. Audio is deleted 12 months after the review completes; transcripts are kept.**
- Why: the owner's choice, to limit self-funded storage. The transcript remains the main record.

**D76. The sign-off record can be exported as a minimal PDF.**
- Why: it makes "proof of sign-off" (D13) usable outside the app, using free, open-source tools.

**D77. Launch languages: Spanish, English, Portuguese, French, German, Italian.**
- Why: an explicit list keeps the scope testable. Each language is checked against the speech model's quality. Refines D64.

**D78. Recordings lock on submit.**
- Why: the creator relies on audio to resolve transcription errors, and submitted content doesn't change (D47). Before submitting, deleting a recording also deletes its transcript.

**D79. During an open round, items can be added at any time, and replaced or removed only while they have no comments.**
- Why: a creator who uploads a wrong file shouldn't be stuck until the due date. Items that already have feedback change only through a follow-up round, so no comment loses its target.

**D80. Between rounds, a reviewer's link shows a status, the open threads and the history.**
- Why: one link always opens "the current state", so the screen with no review window open needed a definition. It shows what's happening ("Ana is working on v2"), and lets reviewers answer open questions.

**D81. The Approver's decisions appear to the creator immediately, in-app.** *(Their comments now travel with the decision: D85.)*
- Why: the creator can start planning, while the Approver's comments still follow the submit rule. No message is sent until the round closes.

**D82. Reviewers can submit before transcription finishes; the transcript attaches later.**
- Why: transcription runs on our own servers and may queue. Making reviewers wait adds friction for no gain.

**D83. Email goes through a sending service within its free allowance. AWS is a possibility, not a commitment.**
- Why: email is the only channel that reaches every reviewer, so it needs reliable inbox delivery. Reaching the monthly cap warns the creator, and messages wait for the next period.

**D84. Other rules adopted from the evaluation.**
- Review and round states, and archive and delete with 30-day recovery.
- Exactly one Approver; the creator can't approve their own work.
- Reassigning roles, and removing reviewers while keeping their drafts by default.
- Regenerating links, and a neutral list of link opens.
- A permission table.
- Exact times shown with their time zone.
- Date validation, and one pending date-change request per date.
- Reminder timing, grace presets (up to 7 days, only for rounds that locked by date), and unsubscribe.
- Items, reviewer and comment limits, with no limit on rounds or versions, and a storage quota.
- Upload processing that never blocks Send.
- 5-minute recordings that continue as further clips.
- Server-side autosave of drafts.
- Agent tokens and the agent seeing what the creator sees.
- A round record visible to everyone.
- Why: each closes a gap or a contradiction the requirements review found. The evaluation judged each one workable and consistent with the owner's decisions. Rejected parts of the proposals:
  - a version cap per item, because it acts as a round limit (against D22);
  - "review completed" messages to everyone (against D54);
  - a required message language per reviewer, because it adds a setup step;
  - treating a new device as a forwarded link, because reviewers switch between phone and desktop.

## Session 6: resolving the UX and usability review

A UX reviewer walked every user flow screen by screen (`versions/review-ux.md`, 66 problems). The owner chose each answer below. The remaining proposals were applied as written, except those about accessibility, which the owner chose not to address for now.

**D85. A "Request changes" or "small fixes" decision sends the Approver's comments on that item. Once every item is decided, one button sends decisions and comments and closes the round.**
- Why: decisions reached the creator without their reasons, and an Approver who had decided everything felt finished and might never press Submit. One action for "I'm done" removes the second, easily forgotten step.

**D86. Saved and sent are clearly different.**
- Each of your own comments shows "Not sent yet · visible to …".
- The send button carries a count ("Send 4 comments to Ana").
- Leaving with unsent comments warns once.
- Sending shows a summary sheet first.
- Why: clients used to WhatsApp assume that what they've written is already sent, and the creator would wait until the deadline.

**D87. The first-visit experience stays as decided: an icon toolbar, starting on Hand.**
- Why: the owner kept D28 and D31, and rejected word labels on phone tools and an "Add comment" button.

**D88. Everyone can leave a general comment on the whole item, and reviewers can send new comments after a first send while the round is open.**
- Why: feedback like "overall too dark" has no target, and without a general comment reviewers would scribble over everything. Clients routinely remember one more thing after sending. Comments already sent stay locked, so D47's reasoning still holds.

**D89. Threads stay open while the review is active, including after a missed "v2 expected" date.**
- Why: a client most wants to ask "where is v2?" exactly when the creator is late. Taking the reply box away then pushes the conversation out of the tool. This replaces D69's thread lock; the snapshot remains.

**D90. On phones, the comment panel is a bottom sheet, and mark grouping is visible.**
- The sheet has three heights and collapses while you draw.
- The comment's marks share a dashed outline and show as removable chips.
- A "Save & start new" button sits next to Save.
- Why: a side panel doesn't fit on a phone. If grouping can't be seen, a client meaning to start a new comment merges into the open one by accident, which produces a huge crop.

**D91. Undo and redo, and editing your own saved marks.**
- Why: without undo, every slip of a finger means a delete flow. That is the same kind of headache D31 prevents.

**D92. Questions to the same person within about 10 minutes go as one message, with one reminder.**
- Why: eight flags in five minutes would otherwise send a client eight WhatsApp messages, then eight reminders. This groups a burst of the same event; it is not a scheduled summary, so D54 otherwise stands.

**D93. Compare uses a dedicated "Hold to see v1" button (key O), and the version label is always visible.**
- Why: the spacebar already pans, and a long press on phones clashes with drawing and with system menus. Users also lost track of which version was showing.

**D94. Round 2 opens on a "Check changes" queue.**
- Each card shows the old crop, the creator's note and the new version in Flip, with "Fixed" and "Not yet" buttons.
- "I preferred the earlier version" sits in a "more" menu.
- Responses save immediately.
- Why: responding to fixed comments was undefined and heavy. A queue with progress makes it quick, and visible to the creator.

**D95. WhatsApp and in-app browser trust.**
- Every message starts with the creator's name and project.
- The creator sees how each message was delivered, and has a Copy link per reviewer.
- If the microphone is blocked in an app's built-in browser, the reviewer is offered "open in your browser".
- Why: a link from an unknown number that can be banned looks like phishing, and built-in browsers often block the microphone.

**D96. One status label per comment and per item, in plain words.**
- Details like "sent automatically at the deadline" go in a grey history line.
- Why: features had accumulated about 15 statuses on one comment card, too many for a client to learn without tutorials. Internal states are unchanged; only what's shown is simplified. The labels are in the blueprint section "Labels users see".

**D97. Approving keeps closing open comments without a prompt, as decided.**
- Why: the owner kept this and rejected a confirmation on approval. The Approver has the final word (D19).

**D98. Grace time ends automatically once everyone it was given to has sent and no item is without a decision.**
- Why: otherwise the creator waits out a full day after the late reviewer finished in 20 minutes. The creator still can't cut reviewers short.

**D99. Heavy actions always ask for confirmation in a modal.**
- Heavy actions are the ones that send something to others or can't be undone:
  - sending a review, a new version or comments;
  - closing a round;
  - uploading a final file;
  - giving more time;
  - removing a reviewer or reassigning the Approver;
  - sending a new link;
  - reopening, archiving or deleting;
  - replacing or removing an item.
- Once confirmed, the action happens immediately.
- Why: the owner's rule. It replaces the earlier "no extra confirmation" on the delivery screen, because a wrong file match that reaches a client by WhatsApp can't be taken back.

**D100. Accessibility is not addressed in this version.**
- Why: the owner's decision for now.

**D101. Other UX rules adopted from the review.**
- Why: each makes a flow buildable, or removes friction a user would hit, without changing an owner decision. Co-reviewers can play each other's audio, and the consent notice says so.
- The rules:
  - **Layout and touch:** the phone layout and touch handling; index badges and progress; marker size and clustering.
  - **Marking:** a highlighter drag with no text becomes a box; comments made only of marks are allowed; closing the panel saves; a keyboard map.
  - **Voice:** the recording experience and the weak-connection states; a consent notice that names co-reviewers.
  - **Comments and threads:** a reviewer comment list with "Mine / Everyone"; a suggestion to reply to nearby comments; hints in the reply box; permanent comment numbers.
  - **Deadlines and link states:** a clear deadline display and a lock message; a status page for every link state; notices when a date request expires.
  - **Decisions:** decision subtitles; "Approve all without open comments"; the fix list, the final-file checklist and the reopen states.
  - **Creator side:** a reviewer setup row with a name and one contact, with the channel worked out from it; sending when processing is ready, with errors shown per file; a "what needs me" home; filters and "new since last visit"; dialogs for removing a reviewer and reassigning the Approver; a "via token" tag on agent actions, shown to the creator only.
  - **Links and language:** link-open disclosure and "It's me, undo"; the canvas language following the message language; time display.
  - **Items and history:** an open draft protects an item from being replaced; collapsed history for reviewers who join later.
