import { apiClient } from '../../services/api/client';
import { guestReadConfig } from '../auth/guestBrowsing.ts';
import type {
  ApiSuccessResponse,
  AdminDiagnosticDto,
  IsoDateTimeString,
  MoneyString,
  OffsetPagination,
  PercentString,
  SectionState,
  SourceMetadata,
} from '../../models/dto/common';

export type AssetType = 'domestic_stock' | 'us_stock' | 'crypto';
export type CurrencyCode = 'KRW' | 'USD';

export interface MarketAssetPriceDto {
  state: SectionState;
  currentPrice: MoneyString | null;
  priceCurrency: CurrencyCode;
  priceKrwState?: SectionState;
  priceKrw?: MoneyString | null;
  changeRate?: PercentString | null;
  assetPriceSnapshotId?: string | null;
  priceEffectiveAt?: IsoDateTimeString | null;
  priceCapturedAt?: IsoDateTimeString | null;
  priceSource?: SourceMetadata;
}

export interface MarketAssetItemDto {
  id: string;
  assetType: AssetType;
  symbol: string;
  name: string;
  market: string;
  priceCurrency: CurrencyCode;
  /**
   * Unit-price display decimals declared by the provider (Binance
   * PRICE_FILTER.tickSize). Optional/nullable: null or absent keeps the
   * currency's default formatting. Never used for money totals.
   */
  displayPriceDecimals?: number | null;
  changeRate?: PercentString | null;
  settlementCurrency: CurrencyCode;
  turnover?: string | null;
  turnoverPeriod?: 'session' | 'rolling_24h' | 'last_completed_session' | null;
  isActive: boolean;
  marketStatus: string;
  /** See AssetDetailAssetDto.extendedHoursSession. */
  extendedHoursSession?: 'pre_market' | 'after_hours' | null;
  tradable: boolean;
  tradeBlockedReason?: string | null;
  price?: MarketAssetPriceDto | null;
}

export interface AssetPriceErrorDto {
  assetId: string;
  code?: string;
  message?: string;
  diagnostic?: AdminDiagnosticDto;
}

export interface AssetsResponseDto {
  sortSnapshot?: string;
  state?: SectionState;
  filters?: Record<string, unknown>;
  pagination: OffsetPagination;
  assets: MarketAssetItemDto[];
  priceErrors?: AssetPriceErrorDto[];
}

export interface GetAssetsParams {
  sortBy?: 'turnover' | 'changeRate';
  sortOrder?: 'asc' | 'desc';
  sortSnapshot?: string;
  sortRefresh?: boolean;
  assetType?: AssetType;
  currencyCode?: CurrencyCode;
  market?: string;
  search?: string;
  includeInactive?: boolean;
  withPrice?: boolean;
  /** Only the signed-in member's favorites, picked by the server before it pages them. */
  favoritesOnly?: boolean;
  limit?: number;
  offset?: number;
}

function buildFallbackPagination(
  limit: number,
  offset: number,
  returned: number,
): OffsetPagination {
  return {
    limit,
    offset,
    total: offset + returned,
    returned,
    nextOffset: returned >= limit ? offset + returned : null,
  };
}

export async function getAssets(params: GetAssetsParams) {
  const limit = params.limit ?? 20;
  const offset = params.offset ?? 0;
  const searchParams = new URLSearchParams();
  if (params.sortBy) searchParams.set('sortBy', params.sortBy);
  if (params.sortOrder) searchParams.set('sortOrder', params.sortOrder);
  if (params.sortSnapshot) searchParams.set('sortSnapshot', params.sortSnapshot);
  if (params.sortRefresh) searchParams.set('sortRefresh', 'true');

  if (params.assetType) searchParams.set('assetType', params.assetType);
  if (params.currencyCode) searchParams.set('currencyCode', params.currencyCode);
  if (params.market) searchParams.set('market', params.market);
  if (params.search) searchParams.set('search', params.search);
  if (params.includeInactive !== undefined) {
    searchParams.set('includeInactive', String(params.includeInactive));
  }
  if (params.withPrice !== undefined) {
    searchParams.set('withPrice', String(params.withPrice));
  }
  if (params.favoritesOnly) searchParams.set('favoritesOnly', 'true');
  searchParams.set('limit', String(limit));
  searchParams.set('offset', String(offset));

  // Guest browsing reads it as a public request (no credentials).
  const response = await apiClient.get<
    ApiSuccessResponse<AssetsResponseDto & { items?: MarketAssetItemDto[] }>
  >(`/assets?${searchParams.toString()}`, guestReadConfig());

  const data = response.data.data;
  const assets = data.assets ?? data.items ?? [];

  return {
    ...data,
    assets,
    pagination:
      data.pagination ?? buildFallbackPagination(limit, offset, assets.length),
  };
}
