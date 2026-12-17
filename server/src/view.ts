import { all, now, one } from './db.js';
import { deliveryStatus } from './delivery.js';
import { clipsOf } from './voice.js';
import * as repo from './repos/index.js';
import {
  activeReviewers, currentRound, getReview, itemApprovedBefore, itemDone, latestDecision, liveItems, openQuestion, reopenedInfo,
} from './service.js';

export type Viewer = { kind: 'creator'; creatorId: number } | { kind: 'reviewer'; reviewer: any };

const versionOut = (v: any) => ({
  id: v.id, number: v.number, kind: v.kind, url: `/files/${v.file}`, displayUrl: v.display_file ? `/files/${v.display_file}` : null,
  originalName: v.original_name, width: v.width, height: v.height, pageCount: v.page_count,
  pages: v.pages_json ? JSON.parse(v.pages_json) : null, cmyk: !!v.cmyk, hasAlpha: !!v.has_alpha, roundNumber: v.round_number,
  textState: v.text_state, wordsUrl: v.text_state === 'done' ? `/files/${v.file}.words.json` : null,
  tilesBase: v.tiles_state === 'done' && v.tiles_base ? `/files/${v.tiles_base}_files` : null, tileFormat: v.has_alpha ? 'png' : 'jpeg',
});

/** Everything a screen needs for one review, filtered to what this viewer may see. */
export function reviewPayload(reviewId: number, viewer: Viewer) {
  const review = getReview(reviewId)!;
  const creator = repo.accounts.findPublic(review.creator_id)!;
  const round = currentRound(reviewId);
  const rounds = repo.rounds.listOf(reviewId).map((r) => ({
    id: r.id, number: r.number, state: r.state, dueAt: r.due_at, openedAt: r.opened_at, closedAt: r.closed_at,
    closeReason: r.close_reason, record: r.record_json ? JSON.parse(r.record_json) : null,
  }));
  const reviewers = repo.reviewers.listOf(reviewId).map((r) => {
    const sends = round ? repo.rounds.sendsOf(r.id, round.id) : [];
    const opens = repo.reviewers.linkOpens(r.id);
    const unsent = repo.comments.countUnsentOf(r.id)!.n;
    const base: any = { id: r.id, name: r.name, role: r.role, removed: !!r.removed_at, position: r.position };
    if (viewer.kind === 'creator') {
      Object.assign(base, {
        contact: r.contact, link: `/r/${r.token}`,
        status: sends.length ? 'sent' : opens.length ? (unsent ? 'viewed_unsent' : 'viewed') : 'not_viewed',
        unsentCount: unsent, lastSentAt: sends.at(-1)?.sent_at ?? null, opens,
        backupEmail: r.backup_email ?? null, lang: r.lang ?? null, unsubscribed: !!r.unsubscribed_at, delivery: deliveryStatus(r.id), tz: r.tz ?? null,
      });
    } else {
      base.sent = sends.length > 0;
    }
    return base;
  });

  const isCreator = viewer.kind === 'creator';
  const me = viewer.kind === 'reviewer' ? viewer.reviewer : null;
  const items = liveItems(reviewId).map((item) => {
    const versions = repo.versions.listOf(item.id)
      .filter((v) => isCreator || v.round_number != null)
      .map(versionOut);
    const comments = repo.comments.listOfItem(item.id)
      .filter((c) => {
        if (me && c.reviewer_id === me.id) return true; // own comments, every state
        if (isCreator) return c.state === 'sent';
        return c.state === 'saved' || c.state === 'sent'; // co-reviewers see saved comments live
      })
      .map((c) => commentOut(c, viewer, round));
    const decisions = repo.decisions.listWithAuthors(item.id).map((d) => ({ id: d.id, round: d.round_number, decision: d.decision, by: d.reviewer_name, reason: d.reason, at: d.created_at }));
    const current = round ? latestDecision(item.id, round.number) : null;
    const final = repo.items.latestFinalFile(item.id);
    // Creator only: active reviewers who opened the item's current version (for the replace/remove confirmation).
    const extra: any = {};
    if (isCreator) {
      const live = repo.versions.latestSentById(item.id);
      extra.openedBy = live
        ? repo.reviewers.viewersOf(item.id, live.id).map((r) => r.name as string)
        : [];
    }
    return {
      ...extra,
      id: item.id, title: item.title, position: item.position, versions, comments, decisions,
      inRound: round ? !itemApprovedBefore(item.id, round.number) : true,
      currentDecision: current?.decision ?? null,
      done: itemDone(item.id),
      finalVersionNumber: final?.number ?? null,
      reopened: reopenedInfo(item.id),
      approvedBefore: round ? itemApprovedBefore(item.id, round.number) || (round.state === 'closed' && ['approve', 'small_fixes'].includes(current?.decision)) : false,
    };
  });

  return {
    review: { id: review.id, title: review.title, state: review.state, draftDueAt: review.draft_due_at, vExpectedAt: review.v_expected_at, createdAt: review.created_at },
    creator: { name: creator.name },
    round: round ? rounds.at(-1) : null,
    rounds, reviewers, items,
    me: me ? { id: me.id, name: me.name, role: me.role, lang: me.lang ?? null, sentThisRound: reviewers.find((r) => r.id === me.id)?.sent ?? false } : null,
    creatorTz: repo.accounts.timeZoneOf(review.creator_id)?.tz ?? null,
  };
}

/**
 * Blueprint, "Work window": the creator's done marks are their checklist; "Reviewers see these marks when the new
 * version arrives". For reviewers, a mark made in the current round (closed, or reopened with extra time) is hidden:
 * the comment shows the status it had before, without the done note or the mark's history events.
 */
function hiddenDoneMark(c: any, viewer: Viewer, round: any) {
  if (viewer.kind !== 'reviewer' || c.status !== 'done' || !round) return null;
  if (round.state !== 'closed' && !round.grace_until) return null;
  const mark = repo.comments.lastDoneMark(c.id);
  if (!mark || mark.round_number !== round.number) return null;
  if (mark.event.includes('fix list')) return { status: 'fix_list', markId: mark.id };
  const before = repo.comments.lastResponseBefore(c.id, mark.id);
  const status = before?.event === 'not yet' ? 'not_yet' : before?.event === 'preferred the earlier version' ? 'preferred_earlier' : 'open';
  return { status, markId: mark.id };
}

function commentOut(c: any, viewer: Viewer, round?: any) {
  const replies = repo.threads.repliesOf(c.id).map((p) => ({
    id: p.id, author: p.author_kind === 'creator' ? 'creator' : p.reviewer_name, authorKind: p.author_kind, reviewerId: p.reviewer_id, text: p.text, at: p.created_at,
    // Agent actions carry "via {token name}" in the creator's view only; reviewers see nothing.
    ...(viewer.kind === 'creator' && p.via_name ? { via: p.via_name as string } : {}),
  }));
  const author = repo.reviewers.nameOf(c.reviewer_id)!;
  const q = openQuestion(c.id);
  const qTarget = q ? (q.target_kind === 'creator' ? 'creator' : repo.reviewers.nameOf(q.target_reviewer_id)?.name) : null;
  const events = repo.comments.eventsOf(c.id).map(({ via_name, ...e }) => (viewer.kind === 'creator' && via_name ? { ...e, via: via_name as string } : e));
  const hidden = hiddenDoneMark(c, viewer, round);
  if (hidden) {
    // Drop this round's done/undone events from the reviewer's history.
    for (let i = events.length - 1; i >= 0; i--)
      if (events[i].round_number === round.number && (events[i].event.startsWith('marked done') || events[i].event === 'undid done')) events.splice(i, 1);
  }
  return {
    id: c.id, number: c.number, itemId: c.item_id, versionId: c.version_id, page: c.page, round: c.round_number,
    reviewerId: c.reviewer_id, author: author.name, text: c.text, marks: JSON.parse(c.marks_json), box: c.box_json ? JSON.parse(c.box_json) : null,
    general: !!c.general, state: c.state, status: hidden ? hidden.status : c.status, doneNote: hidden ? null : c.done_note,
    skippedBy: c.status === 'skipped' ? events.filter((e) => e.event.startsWith('Skipped by')).at(-1)?.actor ?? null : null,
    cropUrl: c.crop_file ? `/files/${c.crop_file}` : null, historyNote: c.history_note, edited: !!c.edited,
    createdAt: c.created_at, sentAt: c.sent_at, replies, events,
    clips: clipsOf(c.id),
    question: q ? { targetKind: q.target_kind, targetReviewerId: q.target_reviewer_id, targetName: qTarget, askerKind: q.asker_kind, askerReviewerId: q.asker_reviewer_id, at: q.created_at } : null,
  };
}

/**
 * Creator home: reviews sorted by what's waiting on the creator (blueprint, "The creator's view"): questions for you,
 * new feedback, decisions that have arrived, final files pending, "v2 expected" dates approaching. Each row has its counts.
 */
export function homePayload(creatorId: number) {
  const reviews = repo.reviews.listOfCreator(creatorId, 'deleted');
  const t = now();
  const unreadOf = (reviewId: number, kinds: string[]) => repo.notifications.countUnreadOfKinds(reviewId, kinds)!.n as number;
  const rows = reviews.map((r) => {
    const round = currentRound(r.id);
    const questions = repo.threads.countOpenOfReview(r.id)!.n;
    const toDo = repo.comments.countOpenAnyItemOfReview(r.id)!.n;
    const unread = repo.notifications.countUnreadOfCreator(r.id)!.n;
    const items = repo.items.countRowOf(r.id)!.n;
    const sent = round ? repo.rounds.countSenders(round.id)!.n : 0;
    const newFeedback = unreadOf(r.id, ['sent', 'reply', 'answer']);
    const decisions = unreadOf(r.id, ['decision', 'round_closed']);
    // Items approved with small fixes whose final file or fixes are still pending.
    const finalPending = r.state === 'active'
      ? liveItems(r.id).filter((i) => {
        const d = latestDecision(i.id);
        if (d?.decision !== 'small_fixes' || itemDone(i.id)) return false;
        return repo.rounds.stateOf(r.id, d.round_number)?.state === 'closed';
      }).length
      : 0;
    const vExpectedSoon = r.state === 'active' && r.v_expected_at && round?.state === 'closed' && r.v_expected_at - t <= 48 * 3600e3 ? 1 : 0;
    const counts = [questions, newFeedback, decisions, finalPending, vExpectedSoon];
    return {
      id: r.id, title: r.title, state: r.state, items, reviewers: activeReviewers(r.id).length,
      round: round ? { number: round.number, state: round.state, dueAt: round.due_at } : null,
      vExpectedAt: r.v_expected_at, questions, toDo, unread, sent,
      newFeedback, decisions, finalPending, vExpectedSoon: !!vExpectedSoon,
      // Tiered: each category outranks the ones after it (counts capped at 99 per tier), then unread, then open comments.
      priority: counts.reduce((p, n) => p * 100 + Math.min(n, 99), 0) * 1e4 + Math.min(unread, 99) * 100 + (round?.state === 'closed' ? Math.min(toDo, 99) : 0),
      updatedAt: r.updated_at,
    };
  });
  return rows.sort((a, b) => b.priority - a.priority || b.updatedAt - a.updatedAt);
}
