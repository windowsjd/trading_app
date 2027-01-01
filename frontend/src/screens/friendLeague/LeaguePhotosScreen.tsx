import React, { useState } from 'react';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { FlatList, Image, StatusBar, Text, useWindowDimensions, View } from '../../theme/native';
import { useSafeAreaInsets } from '../../theme/safeArea';
import type { FriendLeagueStackParamList } from '../../app/navigation/types';
import ActionPressable from '../../components/common/ActionPressable';
import LeagueIcon from './LeagueIcon';
import { PHOTO_STAGE } from './LeaguePhotoSendScreen';

/** The photos of one message, one per page. */
export default function LeaguePhotosScreen({ navigation, route }: NativeStackScreenProps<FriendLeagueStackParamList, 'LeaguePhotos'>) {
  const { photos, index } = route.params;
  const { width } = useWindowDimensions();
  const { top, bottom } = useSafeAreaInsets();
  const [page, setPage] = useState(index);
  /** A page fills what is left under the bar: it is measured, because a browser's page has no height to fill. */
  const [height, setHeight] = useState(0);
  return (
    <View testID="league-photos" style={{ flex: 1, paddingTop: top, paddingBottom: bottom, backgroundColor: PHOTO_STAGE }}>
      <StatusBar barStyle="light-content" />
      <View style={{ minHeight: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6 }}>
        <ActionPressable testID="league-photos-close" accessibilityRole="button" accessibilityLabel="닫기" onPress={() => { if (navigation.canGoBack()) navigation.goBack(); }}
          style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: PHOTO_STAGE }}>
          <LeagueIcon name="close" size={24} strokeWidth={2.2} color="#ffffff" />
        </ActionPressable>
        {photos.length > 1 ? <Text accessibilityLiveRegion="polite" style={{ fontSize: 15, lineHeight: 22, fontWeight: '700', color: '#ffffff' }}>{page + 1} / {photos.length}</Text> : null}
      </View>
      <View testID="league-photos-area" style={{ flex: 1 }} onLayout={(event) => setHeight(event.nativeEvent.layout.height)}>
        {height > 0 ? (
          <FlatList testID="league-photos-pages" data={photos} horizontal pagingEnabled showsHorizontalScrollIndicator={false} keyExtractor={(photo) => photo.url}
            initialScrollIndex={index} getItemLayout={(_, position) => ({ length: width, offset: width * position, index: position })}
            scrollEventThrottle={32} onScroll={(event) => setPage(Math.round(event.nativeEvent.contentOffset.x / width))}
            renderItem={({ item, index: position }) => (
              <Image testID={`league-photos-${position}`} source={{ uri: item.url }} resizeMode="contain" accessibilityLabel={`사진 ${position + 1}/${photos.length}`} style={{ width, height }} />
            )} />
        ) : null}
      </View>
    </View>
  );
}
