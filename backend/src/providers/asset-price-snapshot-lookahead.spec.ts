import {
  SEASON_EVIDENCE_ROWS,
  SEASON_EVIDENCE_SCAN_ROWS,
  SnapshotLookahead,
  type LookaheadNeed,
  type LookaheadRow,
} from './asset-price-snapshot-lookahead';

const START = Date.parse('2026-12-01T00:00:00.000Z');
const at = (second: number) => new Date(START + second * 1000);
const row = (
  second: number,
  sourceName: string | null = 'dense',
  positive = true,
): LookaheadRow => ({
  id: `row-${second}`,
  effectiveAt: at(second),
  sourceType: 'provider_api',
  sourceName,
  positive,
});
const need = (partial: Partial<LookaheadNeed> = {}): LookaheadNeed => ({
  kind: 'season',
  sourceType: 'provider_api',
  sourceName: 'sparse',
  positiveOnly: true,
  until: at(1_000_000),
  ...partial,
});
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

describe('SnapshotLookahead', () => {
  it('answers a session question with the first later row of the source inside the day', () => {
    const lookahead = new SnapshotLookahead();
    const question = need({ kind: 'session', until: at(10) });
    lookahead.startAt(at(0));
    expect(lookahead.next()).toEqual({ effectiveAt: at(0), id: null });
    expect(lookahead.answers([question])).toBe(false);
    lookahead.append([row(1), row(2, 'sparse', false)], 2);
    // A price of zero does not replace the last positive one …
    expect(lookahead.answers([question])).toBe(false);
    // … but it does supersede another row without a price.
    expect(lookahead.answers([{ ...question, positiveOnly: false }])).toBe(
      true,
    );
    expect(lookahead.next()).toEqual({ effectiveAt: at(2), id: 'row-2' });
    lookahead.append([row(3), row(9, 'sparse')], 2);
    expect(lookahead.answers([question])).toBe(true);
    expect(lookahead.evidence([question])).toEqual({
      anchorAt: at(0),
      rowsRead: 4,
      readBefore: at(9),
      rows: [
        {
          sourceType: 'provider_api',
          sourceName: 'sparse',
          effectiveAt: at(9),
          position: 4,
          positive: true,
        },
      ],
    });
  });

  it('answers "none" only when it read past the end of the day or to the last row', () => {
    const question = need({ kind: 'session', until: at(10) });
    const lookahead = new SnapshotLookahead();
    lookahead.startAt(at(0));
    lookahead.append([row(1), row(9)], 2);
    expect(lookahead.answers([question])).toBe(false);
    // The end of the day is exclusive.
    lookahead.append([row(10, 'sparse')], 1);
    expect(lookahead.answers([question])).toBe(true);
    expect(lookahead.evidence([question]).rows).toEqual([]);

    const short = new SnapshotLookahead();
    short.startAt(at(0));
    short.append([row(1)], 2);
    expect(short.answers([question])).toBe(true);
    expect(short.evidence([question])).toMatchObject({
      readBefore: null,
      rows: [],
    });
  });

  it('collects the season successors up to and including the season end', () => {
    const lookahead = new SnapshotLookahead();
    lookahead.startAt(at(0));
    const rows = range(1, 60).map((second) =>
      row(second, second % 2 === 0 ? 'sparse' : null),
    );
    lookahead.append(rows, 60);
    const all = lookahead.evidence([need()]);
    expect(all.rows.map((entry) => entry.position)).toEqual(
      range(1, SEASON_EVIDENCE_ROWS).map((index) => index * 2),
    );
    // Ends at 38: nineteen successors, the last one at the very end.
    const ended = need({ until: at(38) });
    expect(lookahead.answers([ended])).toBe(true);
    expect(lookahead.evidence([ended]).rows).toHaveLength(19);
    expect(lookahead.evidence([ended]).rows.at(-1)?.effectiveAt).toEqual(
      at(38),
    );
  });

  it('gives up on season successors after the scan limit and counts positions from the batch', () => {
    const lookahead = new SnapshotLookahead();
    lookahead.startAt(at(0));
    const last = SEASON_EVIDENCE_SCAN_ROWS;
    lookahead.append(
      range(1, last - 1).map((second) => row(second)),
      last - 1,
    );
    expect(lookahead.answers([need()])).toBe(false);
    lookahead.append([row(last, 'sparse')], 1);
    expect(lookahead.answers([need()])).toBe(true);
    lookahead.append([row(last + 1, 'sparse')], 1);
    expect(
      lookahead.evidence([need()]).rows.map((entry) => entry.position),
    ).toEqual([last]);
    // One row further on, the next one comes within the limit.
    lookahead.startAt(at(1));
    expect(
      lookahead.evidence([need()]).rows.map((entry) => entry.position),
    ).toEqual([last - 1, last]);
  });

  it('is reused by a sweep that moves forward and starts over behind or beyond what it holds', () => {
    const lookahead = new SnapshotLookahead();
    lookahead.startAt(at(0));
    lookahead.append(
      range(1, 10).map((second) => row(second)),
      10,
    );
    lookahead.startAt(at(4));
    expect(lookahead.size).toBe(6);
    expect(lookahead.next()).toEqual({ effectiveAt: at(10), id: 'row-10' });
    for (const anchor of [3, 10, 50]) {
      const copy = new SnapshotLookahead();
      copy.startAt(at(4));
      copy.append(
        range(5, 10).map((second) => row(second)),
        6,
      );
      copy.startAt(at(anchor));
      expect([copy.size, copy.next()]).toEqual([
        0,
        { effectiveAt: at(anchor), id: null },
      ]);
    }
  });

  it('forgets the newest rows, so that late ones among them are read', () => {
    const lookahead = new SnapshotLookahead();
    lookahead.startAt(at(0));
    lookahead.append([row(1), row(2), row(5), row(5), row(6)], 100);
    const question = need({ kind: 'session', until: at(10) });
    expect(lookahead.answers([question])).toBe(true);
    lookahead.forgetFrom(at(5));
    expect(lookahead.answers([question])).toBe(false);
    expect(lookahead.size).toBe(2);
    expect(lookahead.next()).toEqual({ effectiveAt: at(2), id: null });
    lookahead.forgetFrom(at(0));
    expect(lookahead.next()).toEqual({ effectiveAt: at(0), id: null });
    // Nothing to forget, but the end it had seen is no longer the end.
    const older = new SnapshotLookahead();
    older.startAt(at(0));
    older.append([row(1)], 100);
    older.forgetFrom(at(5));
    expect([older.size, older.answers([question])]).toEqual([1, false]);
    expect(older.next()).toEqual({ effectiveAt: at(1), id: 'row-1' });
  });

  it('refuses to read before it knows where to start', () => {
    expect(() => new SnapshotLookahead().next()).toThrow(/startAt/);
  });
});
