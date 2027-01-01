import type { LeagueGraph } from './dto.ts';

/**
 * Where the league graph puts its lines, dots, names and dates (screens 01,
 * 02 and 20), for the width it has. Pure numbers: the component draws them.
 * Time runs evenly from the start of the round to its end; as the round nears
 * its end the scale shortens just enough to leave the names their room.
 */
/** A name, and the return beside it (empty in a large league, whose list has them). */
export type GraphLabel = { entryId: string; text: string; rate: string; tone: 'me' | 'leader' | 'other' };
export type GraphInput = {
  graph: LeagueGraph;
  /** Names at the end of the lines, in ranking order. */
  labels: readonly GraphLabel[];
  width: number;
  /** The label font's scale (the caller caps it). */
  scale: number;
  finished: boolean;
};
/** `path` is null while the line is shorter than its dot is wide. */
export type GraphLine = { entryId: string; tone: GraphLabel['tone']; path: string | null; endX: number; endY: number };
export type GraphText = { text: string; x: number; align: 'start' | 'center' | 'end'; strong?: boolean };
export type GraphLayout = {
  height: number;
  plotTop: number;
  axisY: number;
  zeroY: number;
  /** The end of the lines: now, or the end of a finished round. */
  nowX: number;
  endX: number;
  startX: number;
  weekX: number | null;
  lines: GraphLine[];
  labels: Array<GraphLabel & { y: number }>;
  labelX: number;
  labelWidth: number;
  lineHeight: number;
  axis: GraphText[];
};

const EDGE = 8;
const LABEL_GAP = 14;
/** In the first hours, or just after joining, a line would be a bar standing under its dot: the dot alone says it. */
const LINE_MIN = 14;
const LABEL_LINE = 17;
const LABEL_FONT = 13;
/** Between a name and its return. */
export const RATE_GAP = 4;
/** A shortened name (six Hangul) and a rate of two decimals. */
const LABEL_MAX = 148;
const AXIS_FONT = 12;
/** From the lowest line to the axis, and the axis texts under it. */
const PLOT_TOP = 14;
const PLOT_HEIGHT = 124;
const PLOT_FOOT = 34;
const AXIS_ROW = 28;
const DAY_MS = 86_400_000;
const KST_MS = 9 * 3_600_000;

const WIDE = /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7a3\uff00-\uffef]/;
/** A generous estimate (Hangul is as wide as the font size): labels are never cut by a guess that was too small. */
export function textWidth(text: string, font: number): number {
  return [...text].reduce((sum, char) => sum + (WIDE.test(char) ? 1 : /[ .,'il]/.test(char) ? 0.32 : 0.64), 0) * font;
}

const round1 = (value: number) => Math.round(value * 10) / 10;

/** Moves labels apart so that each keeps a line of its own, as near its dot as it can be. */
export function spreadLabels(wanted: readonly number[], line: number, top: number, bottom: number): number[] {
  const order = wanted.map((y, index) => ({ y, index })).sort((a, b) => a.y - b.y || a.index - b.index);
  // Merge labels that would touch into blocks centred on what they wanted.
  const blocks: Array<{ sum: number; items: number[]; top: number }> = [];
  for (const { y, index } of order) {
    blocks.push({ sum: y, items: [index], top: y - line / 2 });
    for (;;) {
      const last = blocks[blocks.length - 1], before = blocks[blocks.length - 2];
      last.top = Math.max(top, Math.min(bottom - last.items.length * line, last.sum / last.items.length - (last.items.length * line) / 2));
      if (!before || before.top + before.items.length * line <= last.top) break;
      blocks.pop();
      before.sum += last.sum;
      before.items.push(...last.items);
    }
  }
  const placed = new Array<number>(wanted.length);
  for (const block of blocks) block.items.forEach((index, place) => { placed[index] = round1(block.top + (place + 0.5) * line); });
  return placed;
}

const dateOf = (time: number) => { const day = new Date(time + KST_MS); return { month: day.getUTCMonth() + 1, day: day.getUTCDate() }; };

export function layoutGraph({ graph, labels, width, scale, finished }: GraphInput): GraphLayout {
  const start = Date.parse(graph.startAt), end = Date.parse(graph.endAt);
  const until = Math.min(end, Math.max(start, Date.parse(graph.untilAt)));
  const font = LABEL_FONT * scale, lineHeight = Math.ceil(LABEL_LINE * scale);
  const wide = (label: GraphLabel) => textWidth(label.text, font) + (label.rate ? RATE_GAP + textWidth(label.rate, font) : 0);
  const labelWidth = Math.min(LABEL_MAX * scale, Math.ceil(Math.max(0, ...labels.map(wide))) + 2);
  // The scale: to the right edge while the names fit beside today, shorter once they do not.
  const progress = end > start ? (until - start) / (end - start) : 1;
  const room = width - LABEL_GAP - labelWidth - EDGE;
  const startX = EDGE;
  const span = Math.max(1, Math.min(width - 2 * EDGE, progress > 0 ? room / progress : Infinity));
  const x = (time: number) => round1(startX + ((Math.min(until, Math.max(start, time)) - start) / Math.max(1, end - start)) * span);
  const nowX = x(until), endX = round1(startX + span);

  // Values: every line and 0%, with a floor so that a still league stays flat.
  const values = graph.series.flatMap((series) => series.points.map((point) => Number(point.returnRate)));
  let high = Math.max(0, ...values), low = Math.min(0, ...values);
  if (high - low < 1) { const middle = (high + low) / 2; high = middle + 0.5; low = middle - 0.5; }
  const plotHeight = Math.max(PLOT_HEIGHT, labels.length * lineHeight - PLOT_FOOT / 2);
  const y = (value: number) => round1(PLOT_TOP + ((high - value) / (high - low)) * plotHeight);
  const axisY = PLOT_TOP + plotHeight + PLOT_FOOT;

  const toneOf = new Map(labels.map((label) => [label.entryId, label.tone]));
  const order = { other: 0, leader: 1, me: 2 } as const;
  const lines = graph.series.flatMap((series): GraphLine[] => {
    const last = series.points[series.points.length - 1];
    if (!last) return [];
    const endAt = x(Date.parse(last.at));
    return [{
      entryId: series.entryId, tone: toneOf.get(series.entryId) ?? 'other',
      path: !finished && endAt - x(Date.parse(series.points[0].at)) < LINE_MIN ? null
        : series.points.map((point, index) => `${index ? 'L' : 'M'}${x(Date.parse(point.at))} ${y(Number(point.returnRate))}`).join(' '),
      endX: endAt, endY: y(Number(last.returnRate)),
    }];
  // Mine is drawn last, over the others.
  }).sort((a, b) => order[a.tone] - order[b.tone]);

  const endOf = new Map(lines.map((line) => [line.entryId, line.endY]));
  const shown = labels.filter((label) => endOf.has(label.entryId));
  const placed = spreadLabels(shown.map((label) => endOf.get(label.entryId)), lineHeight, 0, axisY - 2);

  // The second week starts seven Korean days after the first one.
  const firstMidnight = Math.floor((start + KST_MS) / DAY_MS) * DAY_MS - KST_MS;
  const week = firstMidnight + 7 * DAY_MS;
  const weekX = round1(startX + ((week - start) / Math.max(1, end - start)) * span);
  return {
    height: axisY + Math.ceil(AXIS_ROW * scale), plotTop: 6, axisY, zeroY: y(0), nowX, endX, startX, weekX: weekX < endX ? weekX : null,
    lines, labels: shown.map((label, index) => ({ ...label, y: placed[index] })), labelX: round1(nowX + LABEL_GAP), labelWidth, lineHeight,
    axis: axisTexts({ start, end, nowX, endX, startX, weekX, width, scale, finished }),
  };
}

/** 1주차 · 2주차 · 오늘 · 1/10 마감, leaving out what would run into its neighbour; a finished round shows its two dates. */
function axisTexts({ start, end, nowX, endX, startX, weekX, width, scale, finished }: {
  start: number; end: number; nowX: number; endX: number; startX: number; weekX: number; width: number; scale: number; finished: boolean;
}): GraphText[] {
  const font = AXIS_FONT * scale, gap = 8;
  const first = dateOf(start), last = dateOf(end - 1);
  if (finished) {
    return [
      { text: `${first.month}월 ${first.day}일`, x: startX, align: 'start' },
      { text: `${last.month}월 ${last.day}일`, x: endX, align: 'end' },
    ];
  }
  const half = (text: string) => textWidth(text, font) / 2;
  const today = Math.max(startX + half('오늘'), nowX);
  const [left, right] = [today - half('오늘') - gap, today + half('오늘') + gap];
  const closing = `${last.month}/${last.day} 마감`;
  const closingEnd = Math.min(width, Math.max(endX, right + 2 * half(closing)));
  const texts: GraphText[] = [];
  if (startX + 2 * half('1주차') <= left) texts.push({ text: '1주차', x: startX, align: 'start' });
  if ((weekX + half('2주차') <= left && weekX - half('2주차') >= startX + 2 * half('1주차') + gap)
    || (weekX - half('2주차') >= right && weekX + half('2주차') + gap <= closingEnd - 2 * half(closing))) {
    texts.push({ text: '2주차', x: weekX, align: 'center' });
  }
  texts.push({ text: '오늘', x: round1(today), align: 'center', strong: true });
  if (closingEnd - 2 * half(closing) >= right - gap / 2) texts.push({ text: closing, x: round1(closingEnd), align: 'end' });
  return texts;
}

/**
 * The small lines of the home card in one box and on one scale: a path each,
 * null for a line with fewer than two points.
 */
export function sparklines(lines: ReadonlyArray<ReadonlyArray<{ at: string; returnRate: string }>>, width: number, height: number, inset: number): Array<string | null> {
  const drawn = lines.filter((points) => points.length > 1);
  const times = drawn.flatMap((points) => points.map((point) => Date.parse(point.at)));
  const values = drawn.flatMap((points) => points.map((point) => Number(point.returnRate)));
  const start = Math.min(...times), length = Math.max(1, Math.max(...times) - start);
  const high = Math.max(...values), low = Math.min(...values), range = Math.max(high - low, 0.5);
  const top = high + (range - (high - low)) / 2;
  const x = (time: number) => round1(inset + ((time - start) / length) * (width - 2 * inset));
  const y = (value: number) => round1(inset + ((top - value) / range) * (height - 2 * inset));
  return lines.map((points) => (points.length > 1
    ? points.map((point, index) => `${index ? 'L' : 'M'}${x(Date.parse(point.at))} ${y(Number(point.returnRate))}`).join(' ') : null));
}
