/** ④ Settlement reads, at or before a Season's end, the newest positive
 * provider rows of an asset across its eligible sources together, 10 per
 * source (20 for KRX and crypto). A row inside that combined window is inside
 * the newest window-size rows of its own source, so keeping that many per
 * source keeps every row the reader can see. A spec ties this to the policy. */
export const SEASON_EVIDENCE_ROWS = 20;
/** ④ reads at most this many of the asset's next rows (all sources) looking
 * for same-source successors. A row with fewer than SEASON_EVIDENCE_ROWS among
 * them is kept, so the rule never keeps fewer rows than the unbounded one; it
 * bounds the probe for a source that stopped writing while another continues
 * (legacy KIS rows of a KRX stock now fed by KOSCOM), whose successors never come. */
export const SEASON_EVIDENCE_SCAN_ROWS = 10_000;
/** Rows after a batch that the delete statement itself reads per probe. A
 * source that keeps writing has its successors within a few dozen rows. Only
 * a sparse one (US extended hours between two regular sessions) needs more,
 * and those rows are read ahead in separate bounded statements. */
export const INLINE_PROBE_ROWS = 200;

/** A question the delete statement could not answer from INLINE_PROBE_ROWS. */
export type LookaheadNeed = {
  /** ③ a later same-source row before `until`, or ④ SEASON_EVIDENCE_ROWS
   * later positive same-source rows up to and including `until`. */
  kind: 'session' | 'season';
  sourceType: string;
  sourceName: string | null;
  positiveOnly: boolean;
  until: Date;
};

export type LookaheadRow = {
  id: string;
  effectiveAt: Date;
  sourceType: string;
  sourceName: string | null;
  positive: boolean;
};

/** What was read ahead of one batch, for the statement that judges it. */
export type LookaheadEvidence = {
  /** Last effective_at of that batch; positions count the rows after it. */
  anchorAt: Date;
  rowsRead: number;
  /** Every row before this instant was read; null = every row there is. */
  readBefore: Date | null;
  rows: Array<{
    sourceType: string;
    sourceName: string | null;
    effectiveAt: Date;
    position: number;
    positive: boolean;
  }>;
};

/** Where the next read continues: after (at, id), or after every row at `at`. */
export type LookaheadCursor = { effectiveAt: Date; id: string | null };

/**
 * One asset's rows ahead of its retention sweep, in (effective_at, id) order.
 *
 * Rules ③ and ④ ask about rows after a batch. For a sparse source the answer
 * can be thousands of rows away, a cost that does not depend on the batch
 * size: production read 9,400 pages for a batch of 50 (2026-12-30). Held here,
 * each row is read once, in bounded statements, and answers every later batch.
 *
 * Only a sweep that moves forward may reuse it: rows ahead of the sweep are
 * never deleted, so what was read stays true. It stores no price and decides
 * nothing: the delete statement re-checks the rows it relies on.
 */
export class SnapshotLookahead {
  /** Total rows this object has read, for the caller's row budget. */
  rowsRead = 0;
  private from: number | null = null;
  private at: number[] = [];
  /** Source index + 1, negative for a price of zero or less. */
  private tag: number[] = [];
  private readonly sourceTags = new Map<string, number>();
  private readTo: LookaheadCursor | null = null;
  private complete = false;

  /** Rows held now. */
  get size(): number {
    return this.at.length;
  }

  /** Moves the start to `anchorAt`; starts over if that is behind what is held. */
  startAt(anchorAt: Date) {
    const anchor = anchorAt.getTime();
    if (
      this.from === null ||
      this.readTo === null ||
      anchor < this.from ||
      // Nothing was read past the anchor, so nothing is known after it.
      (!this.complete && anchor >= this.readTo.effectiveAt.getTime())
    ) {
      this.at = [];
      this.tag = [];
      this.readTo = { effectiveAt: anchorAt, id: null };
      this.complete = false;
    } else {
      let passed = 0;
      while (passed < this.at.length && this.at[passed] <= anchor) passed++;
      this.at = this.at.slice(passed);
      this.tag = this.tag.slice(passed);
    }
    this.from = anchor;
  }

  next(): LookaheadCursor {
    if (this.readTo === null)
      // @diagnosticSurface internal: Programming guard; the message names only the call order.
      throw new Error('SnapshotLookahead.startAt must be called first');
    return this.readTo;
  }

  /** Adds the rows read from `next()`; fewer than `limit` = no more rows. */
  append(rows: readonly LookaheadRow[], limit: number) {
    for (const row of rows) {
      this.at.push(row.effectiveAt.getTime());
      const tag = this.tagOf(row.sourceType, row.sourceName);
      this.tag.push(row.positive ? tag : -tag);
    }
    this.rowsRead += rows.length;
    const last = rows.at(-1);
    if (last) this.readTo = { effectiveAt: last.effectiveAt, id: last.id };
    this.complete = rows.length < limit;
  }

  answers(needs: readonly LookaheadNeed[]): boolean {
    return needs.every(
      (need) =>
        this.complete ||
        this.passed(need) ||
        this.matches(need).length >=
          (need.kind === 'season' ? SEASON_EVIDENCE_ROWS : 1),
    );
  }

  evidence(needs: readonly LookaheadNeed[]): LookaheadEvidence {
    const indexes = new Set(needs.flatMap((need) => this.matches(need)));
    const sources = [...this.sourceTags.keys()].map(
      (key) => JSON.parse(key) as [string, string | null],
    );
    return {
      anchorAt: new Date(this.from ?? 0),
      rowsRead: this.at.length,
      readBefore: this.complete ? null : this.next().effectiveAt,
      rows: [...indexes]
        .sort((left, right) => left - right)
        .map((index) => {
          const [sourceType, sourceName] =
            sources[Math.abs(this.tag[index]) - 1];
          return {
            sourceType,
            sourceName,
            effectiveAt: new Date(this.at[index]),
            position: index + 1,
            positive: this.tag[index] > 0,
          };
        }),
    };
  }

  /** Forgets rows at or after `before`, where late rows may still arrive, so
   * that a later run reads them again. */
  forgetFrom(before: Date) {
    const limit = before.getTime();
    let kept = this.at.length;
    while (kept > 0 && this.at[kept - 1] >= limit) kept--;
    this.complete = false;
    if (kept === this.at.length) return;
    this.at.length = kept;
    this.tag.length = kept;
    this.readTo = {
      effectiveAt: new Date(kept > 0 ? this.at[kept - 1] : (this.from ?? 0)),
      id: null,
    };
  }

  /** Indexes of the rows that answer a need, no more than it takes. */
  private matches(need: LookaheadNeed): number[] {
    const tag = this.sourceTags.get(
      JSON.stringify([need.sourceType, need.sourceName]),
    );
    if (tag === undefined) return [];
    const until = need.until.getTime();
    const wanted = need.kind === 'season' ? SEASON_EVIDENCE_ROWS : 1;
    const end =
      need.kind === 'season'
        ? Math.min(this.at.length, SEASON_EVIDENCE_SCAN_ROWS)
        : this.at.length;
    const found: number[] = [];
    for (let index = 0; index < end && found.length < wanted; index++) {
      const at = this.at[index];
      if (need.kind === 'season' ? at > until : at >= until) break;
      if (
        this.tag[index] === tag ||
        (!need.positiveOnly && this.tag[index] === -tag)
      )
        found.push(index);
    }
    return found;
  }

  /** Whether everything a need may look at has been read. */
  private passed(need: LookaheadNeed): boolean {
    const readTo = this.next().effectiveAt.getTime();
    return need.kind === 'season'
      ? this.at.length >= SEASON_EVIDENCE_SCAN_ROWS ||
          readTo > need.until.getTime()
      : readTo >= need.until.getTime();
  }

  private tagOf(sourceType: string, sourceName: string | null): number {
    const key = JSON.stringify([sourceType, sourceName]);
    let tag = this.sourceTags.get(key);
    if (tag === undefined) {
      tag = this.sourceTags.size + 1;
      this.sourceTags.set(key, tag);
    }
    return tag;
  }
}
