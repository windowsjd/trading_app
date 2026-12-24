import { apiClient } from '../../services/api/client';
import type { ApiSuccessResponse } from '../../models/dto/common';

/** A spot asset (stock or coin) or a futures contract: the same coin's two are separate favorites. */
export type FavoriteKind = 'asset' | 'futures';

/** The signed-in member's favorites, whichever trading account is selected. */
export interface MarketFavoritesDto {
  assetIds: string[];
  futuresInstrumentIds: string[];
}

const isIdList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((id) => typeof id === 'string' && id.length > 0);

export async function getMarketFavorites(signal?: AbortSignal): Promise<MarketFavoritesDto> {
  const response = await apiClient.get<ApiSuccessResponse<Partial<MarketFavoritesDto>>>('/market-favorites', { signal });
  const { assetIds, futuresInstrumentIds } = response.data?.data ?? {};
  if (!isIdList(assetIds) || !isIdList(futuresInstrumentIds)) throw new Error('Invalid market favorites response');
  return { assetIds, futuresInstrumentIds };
}

/** Sets one favorite to a state (never "the opposite"), so repeating a request changes nothing. */
export async function setMarketFavorite(kind: FavoriteKind, id: string, favorited: boolean): Promise<void> {
  const path = `/market-favorites/${kind === 'asset' ? 'assets' : 'futures'}/${encodeURIComponent(id)}`;
  const response = favorited
    ? await apiClient.put<ApiSuccessResponse<{ favorited?: unknown }>>(path)
    : await apiClient.delete<ApiSuccessResponse<{ favorited?: unknown }>>(path);
  if (response.data?.data?.favorited !== favorited) throw new Error('Invalid market favorite response');
}
