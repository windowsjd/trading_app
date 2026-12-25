import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it, type TestContext } from 'node:test';
import { QUERY_KEYS } from '../../constants/queryKeys.ts';

const require = createRequire(import.meta.url);
const { generalSeasonHarness, sheetMocks, active, nextSeason, coded, React } = require('../../../test/generalSeasonHarness.cjs');

/** 다음 시즌 시작 방법: 이어가기 / 초기화 over the real API module and cache. */
const PATH = '/general-seasons/gs-2/choice';
const KEY = QUERY_KEYS.tradingAccount.generalSeason.current('general-account');

async function open(t: TestContext, next: Record<string, unknown> = {}) {
  const h = generalSeasonHarness({ current: active({ next: nextSeason(next) }) });
  t.after(h.close);
  const Sheet = h.load('src/screens/home/SeasonChoiceSheet.tsx', sheetMocks).default;
  h.client.setQueryData(KEY, h.current);
  h.visible = true; h.closed = 0;
  await h.start(() => React.createElement(Sheet, { visible: h.visible, accountId: 'general-account',
    next: h.client.getQueryData(KEY).next, onClose: () => { h.closed += 1; } }));
  h.checked = () => ['carry_over', 'reset'].filter((choice) => h.node(`season-choice-${choice}`).props.accessibilityState.checked);
  h.puts = () => h.sent('PUT', PATH);
  return h;
}

describe('다음 시즌 시작 방법 sheet', () => {
  it('opens on 이어가기 when nothing was chosen, and says what each choice does to the assets', async (t) => {
    const h = await open(t);
    assert.deepEqual(h.checked(), ['carry_over']);
    const text = h.text('season-choice-sheet');
    assert.match(text, /2027 시즌 2 · 4월 1일 시작/u);
    assert.match(h.text('season-choice-carry_over'), /자산 이어가기현금, 보유종목, 포지션과 주문을 그대로 가져가요/u);
    assert.match(h.text('season-choice-reset'), /자산 초기화시즌이 시작될 때 지금 자산과 주문을 모두 정리하고 1,000만 원으로 시작해요/u);
    assert.match(text, /시즌 수익률은 어느 쪽이든 0%에서 시작해요\. 4월 1일 전까지 언제든 바꿀 수 있고, 무료 초기화 횟수는 쓰지 않아요/u);
  });

  it('saves on the button only, shows the server’s answer and touches no asset view', async (t) => {
    const h = await open(t);
    const saved = nextSeason({ choice: 'reset', chosenAt: '2027-03-20T00:00:00.000Z' });
    h.answers[`PUT ${PATH}`] = saved;
    await h.press('season-choice-reset');
    assert.equal(h.puts().length, 0, 'picking an option sends nothing');
    assert.equal(h.text('season-choice-save'), '자산 초기화로 시작하기');
    await h.press('season-choice-save');
    assert.deepEqual(h.puts().map((request: any) => request.body), [{ choice: 'reset' }]);
    assert.equal(h.closed, 1);
    assert.deepEqual([h.client.getQueryData(KEY).next.choice, h.client.getQueryData(KEY).next.chosenAt], ['reset', saved.chosenAt]);
    assert.equal(h.invalidations.length, 0, 'the account is unchanged until the season starts');
  });

  it('이어가기 is stored too when the member says so, and a stored choice reopens and can be changed', async (t) => {
    const h = await open(t);
    h.answers[`PUT ${PATH}`] = ({ body }: any) => nextSeason({ choice: body.choice, chosenAt: '2027-03-20T00:00:00.000Z' });
    await h.press('season-choice-save');
    assert.deepEqual(h.puts().map((request: any) => request.body.choice), ['carry_over']);
    h.visible = false; await h.update(); h.visible = true; await h.update();
    assert.deepEqual(h.checked(), ['carry_over']);
    // The same choice again closes without a request.
    await h.press('season-choice-save');
    assert.deepEqual([h.puts().length, h.closed], [1, 2]);
    await h.press('season-choice-reset'); await h.press('season-choice-save');
    assert.deepEqual(h.puts().map((request: any) => request.body.choice), ['carry_over', 'reset']);
  });

  it('a pick that was not saved is dropped when the sheet closes', async (t) => {
    const h = await open(t);
    await h.press('season-choice-reset');
    h.visible = false; await h.update(); h.visible = true; await h.update();
    assert.deepEqual(h.checked(), ['carry_over']);
    assert.equal(h.puts().length, 0);
  });

  it('a closed period keeps the sheet open with the error and reads the season again', async (t) => {
    const h = await open(t);
    h.answers[`PUT ${PATH}`] = coded(409, 'GENERAL_SEASON_CHOICE_CLOSED');
    await h.press('season-choice-reset'); await h.press('season-choice-save');
    assert.equal(h.closed, 0);
    assert.equal(h.node('season-choice-error').props.code, 'GENERAL_SEASON_CHOICE_CLOSED');
    assert.equal(h.invalidations.includes(KEY.join('/')), true);
    assert.equal(h.client.getQueryData(KEY).next.choice, 'carry_over', 'the stored choice is still the server’s');
  });
});
