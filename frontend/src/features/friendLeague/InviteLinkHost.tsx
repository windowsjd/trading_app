import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Linking, Platform } from '../../theme/native';
import { rootNavigationRef } from '../../app/navigation/navigationRef';
import { leaveGuestBrowsing } from '../../app/navigation/seasonRouting';
import TopNoticeBanner from '../../components/common/TopNoticeBanner';
import { MAIN_ROUTES, useRootRouteName, useSessionUserId } from '../notifications/PushNotificationsHost';
import { onQuestReleased, questHolds, questNavigationAllowed } from '../quest/questNavigationGuard';
import { useTradingAccount } from '../tradingAccount/TradingAccountContext';
import { inviteTokenOf, type PendingInvite } from './inviteLink';
import { readPendingInvite, writePendingInvite } from './pendingInviteStorage';

/** Long enough to read before the login form or the mode choice is used. */
const NOTICE_MS = 6_000;
const NOT_NOW = '지금은 열 수 없어요. 잠시 후 다시 눌러 주세요.';
/** A guide that ends first returns to its quest list; the invitation opens after that. */
const AFTER_GUIDE_MS = 600;

/**
 * Links that open the app: 친구 리그 초대 (05). Mounted once beside the root
 * navigator. It joins nothing — it opens the question, where the member picks
 * an account and presses 참가하기.
 *
 * Until 05 can be shown the invitation waits, on the device as well: a signed
 * out person logs in or signs up and chooses a mode first (a notice says so),
 * and a beginner finishes the quest guide under way. Web has no links of its own.
 */
export default function InviteLinkHost() {
  return Platform.OS === 'web' ? null : <NativeInviteLinkHost />;
}

function NativeInviteLinkHost() {
  const client = useQueryClient();
  const userId = useSessionUserId(client);
  const rootRoute = useRootRouteName();
  const { selectedAccount } = useTradingAccount();
  const [pending, setPending] = useState<PendingInvite | null>(null);
  const [released, setReleased] = useState(0);
  const [noticed, setNoticed] = useState<string | null>(null);
  const told = useRef<PendingInvite | null>(null);

  useEffect(() => {
    let mounted = true;
    let heard = false;
    const accept = (url: string | null) => {
      const token = inviteTokenOf(url);
      if (!token) return false;
      const invite = { token, at: Date.now() };
      setPending(invite);
      void writePendingInvite(invite);
      return true;
    };
    const links = Linking.addEventListener('url', ({ url }) => { heard = accept(url) || heard; });
    void (async () => {
      const first = await Linking.getInitialURL().catch(() => null);
      // A link opened meanwhile is the newer one.
      if (!mounted || heard || accept(first)) return;
      const kept = await readPendingInvite();
      if (mounted && !heard && kept) setPending(kept);
    })();
    return () => { mounted = false; links.remove(); };
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = onQuestReleased(() => {
      clearTimeout(timer);
      timer = setTimeout(() => setReleased((count) => count + 1), AFTER_GUIDE_MS);
    });
    return () => { clearTimeout(timer); stop(); };
  }, []);

  // Signed in, a mode chosen, the main screens in front: as for a tapped push.
  const main = !!rootRoute && MAIN_ROUTES.has(rootRoute);
  const ready = !!userId && main && !!selectedAccount;
  useEffect(() => {
    if (!pending || !ready || !rootNavigationRef.isReady()) return;
    if (questHolds('FriendLeague')) {
      // The guide says once why nothing opened; the invitation opens when it ends.
      if (told.current !== pending) questNavigationAllowed('FriendLeague');
      told.current = pending;
      return;
    }
    setPending(null);
    void writePendingInvite(null);
    rootNavigationRef.navigate('FriendLeague', { screen: 'LeagueJoin', params: { token: pending.token } });
  }, [pending, ready, released]);

  const guest = !userId && main;
  const step = !pending || ready ? null : guest || rootRoute === 'AuthStack' ? 'login' : userId && rootRoute === 'ModeSelection' ? 'mode' : null;
  const id = pending && step ? `${step}:${pending.at}` : null;
  const login = useCallback(() => {
    if (!rootNavigationRef.isReady()) return 'unavailable' as const;
    leaveGuestBrowsing(rootNavigationRef, 'Login');
    return 'opened' as const;
  }, []);
  return (
    <TopNoticeBanner
      channel="league-invite"
      notice={id && id !== noticed ? { id, title: '친구 리그 초대를 받았어요', detail: step === 'login' ? '로그인하면 초대를 열어드려요.' : '모드를 고르면 초대를 열어드려요.' } : null}
      visibleMs={NOTICE_MS}
      icon={{ glyph: '+', tone: 'info' }}
      testID="league-invite-banner"
      // On the login screen itself there is nothing to press.
      actionLabel={guest ? '로그인' : undefined}
      actionTestID="league-invite-banner-login"
      onAction={login}
      heldMs={NOTICE_MS}
      notOpened={{ held: NOT_NOW, unavailable: NOT_NOW }}
      onDone={() => setNoticed(id)}
    />
  );
}
