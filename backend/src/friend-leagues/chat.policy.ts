import {
  COMMUNITY_MAX_PHOTOS,
  COMMUNITY_PHOTO_CACHE_CONTROL,
} from '../community/community.policy';
import { LEAGUE_SMALL_SIZE } from './league.limits';

/** The rules of the league chat in one place
 * (docs/friend-league-contract.md §8-§10). */

export const CHAT_BODY_MAX = 500;
export const CHAT_MAX_PHOTOS = COMMUNITY_MAX_PHOTOS;
export const CHAT_PHOTO_KEY_PREFIX = 'league-images/';
export const CHAT_PHOTO_CACHE_CONTROL = COMMUNITY_PHOTO_CACHE_CONTROL;

/** Text, photos and shared trades are gone this many days after sending. */
export const CHAT_RETENTION_DAYS = 60;

export const CHAT_PAGE_DEFAULT = 30;
export const CHAT_PAGE_MAX = 50;
/** On the league's own screen: the newest lines of its chat card. */
export const CHAT_CARD_MESSAGES = 2;
/** Unread messages are counted up to here (the app shows 99+). */
export const CHAT_UNREAD_MAX = 100;

const DAY_MS = 24 * 3_600_000;

/** Messages sent before this instant are no longer shown, purged or not. */
export function chatCutoff(now: Date): Date {
  return new Date(now.getTime() - CHAT_RETENTION_DAYS * DAY_MS);
}

/** Without a choice of the member's own: on in a small league, off in a large
 * one. */
export function notifiesMessages(
  choice: boolean | null,
  memberCount: number,
): boolean {
  return choice ?? memberCount <= LEAGUE_SMALL_SIZE;
}
