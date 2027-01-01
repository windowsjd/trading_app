import assert from 'node:assert/strict';
import { it } from 'node:test';
import { leagueSections, openLeagueSection } from './leagueSections.ts';

const opens = (...[mode, season]: Parameters<typeof leagueSections>) => {
  const { sections, first } = leagueSections(mode, season);
  return `${sections.join(' ')} > ${first}`;
};

it('every mode has 리그; the ranking comes first only while a season runs', () => {
  assert.equal(opens('general', true), 'ranking friendLeague community > ranking');
  assert.equal(opens('general', false), 'ranking friendLeague community > friendLeague');
  assert.equal(opens('beginner', false), 'friendLeague community > friendLeague');
  assert.equal(opens('beginner', true), 'friendLeague community > friendLeague', 'a general season changes nothing for a beginner account');
  assert.equal(opens('season', false), 'ranking friendLeague community > ranking');
});

it('a link opens its section wherever the account has it, and the first one otherwise', () => {
  for (const [mode, season] of [['general', true], ['general', false], ['beginner', false], ['season', false]] as const) {
    const own = leagueSections(mode, season);
    assert.equal(openLeagueSection('community', own), 'community', `${mode} ${season}`);
    assert.equal(openLeagueSection('friendLeague', own), 'friendLeague', `${mode} ${season}`);
    assert.equal(openLeagueSection(undefined, own), own.first, `${mode} ${season}`);
  }
  assert.equal(openLeagueSection('ranking', leagueSections('beginner', false)), 'friendLeague', 'an old link to the ranking');
  assert.equal(openLeagueSection('ranking', leagueSections('general', false)), 'ranking', 'chosen by the member, between seasons');
});
