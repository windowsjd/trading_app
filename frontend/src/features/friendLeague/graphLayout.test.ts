import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { LeagueGraph } from './dto.ts';
import { layoutGraph, sparklines, spreadLabels, textWidth, type GraphLabel } from './graphLayout.ts';

const at = (day: string) => new Date(`2027-01-${day}+09:00`).toISOString();
const START = new Date('2026-12-28T00:00:00+09:00').toISOString();
const END = at('11T00:00:00');
const series = (entryId: string, ...values: number[]) => ({
  entryId,
  points: values.map((value, index) => ({ at: new Date(Date.parse(START) + index * 86_400_000).toISOString(), returnRate: value.toFixed(2) })),
});
const graph = (days: number, lines: LeagueGraph['series']): LeagueGraph => ({
  startAt: START, endAt: END, untilAt: new Date(Date.parse(START) + days * 86_400_000).toISOString(), series: lines,
});
const label = (entryId: string, text = '민수', tone: GraphLabel['tone'] = 'other', rate = '+4.4%'): GraphLabel => ({ entryId, text, rate, tone });
const words = (layout: ReturnType<typeof layoutGraph>) => layout.axis.map((item) => item.text).join(' ');
const layout = (input: Partial<Parameters<typeof layoutGraph>[0]> & { graph: LeagueGraph }) =>
  layoutGraph({ width: 350, scale: 1, finished: false, labels: input.graph.series.map((item) => label(item.entryId)), ...input });

describe('league graph', () => {
  it('nine days in: the lines end today, the rest of the axis is still to come', () => {
    const drawn = layout({ graph: graph(9, [series('a', 0, 1, 2, 2, 2, 2, 2, 3, 4, 4.4), series('me', 0, 1, 1, 1, 2, 2, 2, 3, 3, 3.1)]) });
    assert.equal(words(drawn), '1주차 2주차 오늘 1/10 마감');
    assert.equal(drawn.endX, 342);
    assert.equal(Math.round(drawn.nowX), 223);
    assert.equal(drawn.weekX, 175);
    assert.equal(drawn.lines.every((line) => line.endX === drawn.nowX), true);
    assert.equal(drawn.zeroY > drawn.lines[0].endY, true, 'above zero is higher on the screen');
  });

  it('the first hours show dots, not bars standing on one spot; a finished round keeps every line', () => {
    const opened = (hours: number, finished = false) => layout({ finished, graph: {
      ...graph(hours / 24, []),
      series: [{ entryId: 'me', points: [{ at: START, returnRate: '0.00' }, { at: new Date(Date.parse(START) + hours * 3_600_000).toISOString(), returnRate: '6.10' }] }],
    } }).lines[0];
    assert.equal(opened(1).path, null);
    assert.equal(opened(1).endY < 20, true, 'the dot is where the return is');
    assert.equal(opened(24).path === null, false);
    assert.equal(opened(1, true).path === null, false);
    // The same for someone who joined an hour ago, beside a line of nine days.
    const joined = layout({ graph: { ...graph(9, [series('a', 0, 1, 2, 2, 2, 2, 2, 3, 4, 4.4)]), series: [
      series('a', 0, 1, 2, 2, 2, 2, 2, 3, 4, 4.4),
      { entryId: 'new', points: [{ at: at('05T23:00:00'), returnRate: '0.00' }, { at: at('06T00:00:00'), returnRate: '2.00' }] },
    ] } });
    assert.deepEqual(joined.lines.map((line) => line.path === null), [false, true]);
  });

  it('the names always have room: near the end the scale shortens instead of cutting them', () => {
    for (const width of [280, 350, 520]) {
      for (const scale of [1, 1.3]) {
        for (let days = 0; days <= 14; days += 0.5) {
          const drawn = layout({ graph: graph(days, [series('a', 0)]), width, scale });
          assert.equal(drawn.labelX + drawn.labelWidth <= width, true, `${width} ${scale} ${days}`);
          assert.equal(drawn.nowX >= drawn.startX && drawn.nowX <= drawn.endX && drawn.endX <= width - 8 + 0.1, true, `${width} ${scale} ${days}`);
        }
      }
    }
  });

  it('axis texts never run into each other or out of the graph, whatever the day', () => {
    for (const width of [280, 350]) {
      for (const scale of [1, 1.3]) {
        for (let days = 0; days <= 14; days += 0.25) {
          const drawn = layout({ graph: graph(days, [series('a', 0)]), width, scale });
          const boxes = drawn.axis.map((item) => {
            const size = textWidth(item.text, 12 * scale);
            const left = item.align === 'start' ? item.x : item.align === 'end' ? item.x - size : item.x - size / 2;
            return [left, left + size];
          }).sort((a, b) => a[0] - b[0]);
          assert.equal(boxes[0][0] >= 0 && boxes[boxes.length - 1][1] <= width + 0.5, true, `${width} ${scale} ${days}: inside`);
          assert.equal(boxes.every((box, index) => index === 0 || box[0] >= boxes[index - 1][1]), true, `${width} ${scale} ${days}: apart`);
          assert.equal(words(drawn).includes('오늘'), true);
        }
      }
    }
  });

  it('names that would overlap are spread, in the order of their lines', () => {
    const y = spreadLabels([100, 101, 102, 10], 17, 0, 200);
    assert.equal(y.join(' '), '84 101 118 10');
    const crowded = spreadLabels(Array.from({ length: 10 }, () => 195), 17, 0, 200);
    assert.equal(crowded[9] <= 200 - 17 / 2 && crowded[0] >= 17 / 2, true, 'inside the box');
    assert.equal(crowded.every((value, index) => index === 0 || value - crowded[index - 1] >= 16.9), true, 'one line each');
  });

  it('ten members at large text make the graph taller instead of stacking their names', () => {
    const lines = Array.from({ length: 10 }, (_, index) => series(String(index), 0, index / 10));
    const drawn = layout({ graph: graph(1, lines), scale: 1.3 });
    const ys = drawn.labels.map((item) => item.y).sort((a, b) => a - b);
    assert.equal(ys.every((value, index) => index === 0 || value - ys[index - 1] >= drawn.lineHeight - 0.2), true);
    assert.equal(ys[0] - drawn.lineHeight / 2 >= -0.2 && ys[9] + drawn.lineHeight / 2 <= drawn.axisY, true);
  });

  it('someone who joined later starts on their own day; my line is drawn last', () => {
    const late = { entryId: 'late', points: [{ at: at('02T12:00:00'), returnRate: '0.00' }, { at: at('05T00:00:00'), returnRate: '1.00' }] };
    const drawn = layout({ graph: graph(8, [series('me', 0, 1, 2), late]), labels: [label('me', '나', 'me', '+2.0%'), label('late')] });
    assert.equal(drawn.lines[drawn.lines.length - 1].entryId, 'me');
    const startX = Number(drawn.lines[0].path.slice(1).split(' ')[0]);
    assert.equal(startX > drawn.startX + 100, true, 'January 2, not the start of the round');
  });

  it('a finished round shows its two dates, and flat lines stay in the middle', () => {
    const drawn = layout({ graph: graph(14, [series('a', 0, 0, 0)]), finished: true });
    assert.equal(words(drawn), '12월 28일 1월 10일');
    assert.equal(drawn.nowX, drawn.endX);
    assert.equal(drawn.lines[0].endY > drawn.plotTop + 40 && drawn.lines[0].endY < drawn.axisY - 40, true);
  });

  it('nobody has traded: an empty graph still has its axis', () => {
    const drawn = layoutGraph({ graph: graph(3, []), labels: [], width: 350, scale: 1, finished: false });
    assert.equal(drawn.lines.length + drawn.labels.length, 0);
    assert.equal(words(drawn).includes('1/10 마감'), true);
  });

  it('the home lines share one box and one scale; one point draws nothing', () => {
    const [mine, rival] = [series('me', 0, 2, 1).points, series('a', 0, 4, 4).points];
    assert.equal(sparklines([mine, []], 72, 40, 5).join('|'), 'M5 35 L36 5 L67 20|');
    assert.equal(sparklines([mine, rival], 72, 40, 5).join('|'), 'M5 35 L36 20 L67 27.5|M5 35 L36 5 L67 5');
    assert.equal(sparklines([mine.slice(0, 1), []], 72, 40, 5).every((path) => path === null), true);
    assert.equal(sparklines([series('a', 1, 1).points], 72, 40, 5)[0], 'M5 20 L67 20', 'a still line stays in the middle');
  });
});
