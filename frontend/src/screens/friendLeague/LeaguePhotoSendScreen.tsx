import React, { useState } from 'react';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Image, ScrollView, StatusBar, Text, View } from '../../theme/native';
import { useSafeAreaInsets } from '../../theme/safeArea';
import type { FriendLeagueStackParamList } from '../../app/navigation/types';
import ActionPressable from '../../components/common/ActionPressable';
import WhaleLoader from '../../components/states/WhaleLoader';
import { pickCommunityPhotos } from '../../features/community/photoPicker';
import { photoProblemText, remainingPhotoSlots } from '../../features/community/photoRules';
import { CHAT_MAX_PHOTOS } from '../../features/friendLeague/chat';
import { useLeagueOverview, useLeagueViewer } from '../../features/friendLeague/useFriendLeague';
import { useChatSender } from '../../features/friendLeague/useLeagueChat';
import LeagueIcon from './LeagueIcon';
import { LeagueButton, PAGE } from './LeagueParts';

/** Photos are looked at on black, in both appearances. */
export const PHOTO_STAGE = '#11151a';

/** 09 the photos just picked: look at each, take one out or add more, and send them together. */
export default function LeaguePhotoSendScreen({ navigation, route }: NativeStackScreenProps<FriendLeagueStackParamList, 'LeaguePhotoSend'>) {
  const { leagueId } = route.params;
  const { userId } = useLeagueViewer();
  const { data } = useLeagueOverview(userId, leagueId, false);
  const { send } = useChatSender(userId, leagueId);
  const { top, bottom } = useSafeAreaInsets();
  const [photos, setPhotos] = useState(route.params.photos);
  const [selected, setSelected] = useState(0);
  const [picking, setPicking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const shown = photos[Math.min(selected, photos.length - 1)];
  const room = remainingPhotoSlots(photos.length, CHAT_MAX_PHOTOS);

  const back = () => { if (navigation.canGoBack()) navigation.goBack(); };
  const add = () => {
    if (picking) return;
    setPicking(true);
    setProblem(null);
    pickCommunityPhotos(room).then(
      (picked) => { if (picked.length) { setPhotos((now) => [...now, ...picked].slice(0, CHAT_MAX_PHOTOS)); setSelected(photos.length); } },
      (error: unknown) => setProblem(photoProblemText(error)),
    ).finally(() => setPicking(false));
  };
  const remove = (index: number) => {
    setPhotos((now) => now.filter((_, position) => position !== index));
    setSelected((now) => Math.max(0, now > index || now === photos.length - 1 ? now - 1 : now));
  };
  const submit = () => {
    if (!photos.length || !userId) return;
    // Names are unique in one request whatever was added when.
    send({ photos: photos.map((photo, index) => ({ ...photo, name: `photo-${index + 1}.jpg` })) });
    navigation.popTo('LeagueChat', { leagueId });
  };
  return (
    <View testID="league-photo-send" style={{ flex: 1, paddingTop: top, backgroundColor: PHOTO_STAGE }}>
      <StatusBar barStyle="light-content" />
      <View style={{ minHeight: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6 }}>
        <ActionPressable testID="league-photo-cancel" accessibilityRole="button" accessibilityLabel="취소" onPress={back}
          style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: PHOTO_STAGE }}>
          <LeagueIcon name="close" size={24} strokeWidth={2.2} color="#ffffff" />
        </ActionPressable>
        <Text accessibilityRole="header" numberOfLines={1} maxFontSizeMultiplier={1.6} style={{ flex: 1, minWidth: 0, fontSize: 17, lineHeight: 24, fontWeight: '700', color: '#ffffff' }}>
          {data ? `${data.league.name}에 보내기` : '채팅방에 보내기'}
        </Text>
      </View>
      <View style={{ flex: 1, justifyContent: 'center' }}>
        {shown ? <Image testID="league-photo-preview" source={{ uri: shown.uri }} resizeMode="contain" accessibilityLabel={`고른 사진 ${Math.min(selected, photos.length - 1) + 1}/${photos.length}`} style={{ flex: 1 }} /> : null}
      </View>
      {problem ? <Text testID="league-photo-problem" accessibilityLiveRegion="polite" style={{ paddingHorizontal: PAGE, paddingTop: 12, fontSize: 13, lineHeight: 19, color: '#ffd479' }}>{problem}</Text> : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 10, paddingHorizontal: PAGE, paddingVertical: 16 }}>
        {photos.map((photo, index) => {
          const on = photo === shown;
          return (
            <View key={photo.uri} style={{ width: 64, height: 64 }}>
              <ActionPressable testID={`league-photo-thumb-${index}`} feedback="selection" accessibilityRole="imagebutton" accessibilityLabel={`사진 ${index + 1}`} accessibilityState={{ selected: on }}
                onPress={() => setSelected(index)} style={{ width: 64, height: 64, borderRadius: 10, borderWidth: 2, borderColor: on ? '#ffffff' : 'transparent', overflow: 'hidden', backgroundColor: '#2a3038' }}>
                <Image source={{ uri: photo.uri }} resizeMode="cover" style={{ width: 60, height: 60 }} />
              </ActionPressable>
              {on && photos.length > 1 ? (
                <ActionPressable testID="league-photo-remove" accessibilityRole="button" accessibilityLabel={`사진 ${index + 1} 빼기`} hitSlop={10} onPress={() => remove(index)}
                  style={{ position: 'absolute', top: -6, right: -6, width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#ffffff' }}>
                  <LeagueIcon name="close" size={14} strokeWidth={3} color={PHOTO_STAGE} />
                </ActionPressable>
              ) : null}
            </View>
          );
        })}
        {room ? (
          <ActionPressable testID="league-photo-add" accessibilityRole="button" accessibilityLabel="갤러리에서 사진 더 고르기" accessibilityState={{ busy: picking }} onPress={add}
            style={{ width: 64, height: 64, borderRadius: 10, borderWidth: 1, borderColor: '#6b7683', alignItems: 'center', justifyContent: 'center', backgroundColor: PHOTO_STAGE }}>
            {picking ? <WhaleLoader size={22} tone="onAction" /> : <LeagueIcon name="plus" size={24} color="#ffffff" />}
          </ActionPressable>
        ) : null}
      </ScrollView>
      <View style={{ paddingHorizontal: PAGE, paddingTop: 4, paddingBottom: Math.max(bottom, 12) + 12 }}>
        <LeagueButton testID="league-photo-submit" label={`사진 ${photos.length}장 보내기`} state={userId && !picking ? 'enabled' : 'disabled'} onPress={submit} />
      </View>
    </View>
  );
}
