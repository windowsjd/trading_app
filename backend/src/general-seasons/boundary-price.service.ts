import { Injectable } from '@nestjs/common';
import {
  Prisma,
  type GeneralSeasonPriceKind,
} from '../generated/prisma/client';
import { MARK_MAX_AGE_MS, validMark } from '../futures/futures-mark';
import { PortfolioValuationService } from '../portfolio/portfolio-valuation.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  needsUsdKrw,
  type BoundaryAsset,
  type BoundaryHoldings,
  type BoundaryPrices,
} from './boundary-valuation';

export const USD_KRW_REF = 'USD/KRW';
/** How far before a boundary a Mark may be when none is within 5 s of it. */
export const BOUNDARY_MARK_LOOKBACK_MS = 60_000;

export type MissingPrice = { kind: GeneralSeasonPriceKind; refId: string };

type Observation = {
  price: Prisma.Decimal;
  policy: 'live' | 'at_or_before';
  sourceName: string | null;
  snapshotId: string | null;
  effectiveAt: Date;
  capturedAt: Date;
};

/**
 * Prices of a season boundary. The first account that needs one pins it; every
 * later account of the same boundary reads that row, however late it is
 * settled. Written outside the account transactions, so a rolled-back account
 * never unpins what another one used.
 */
@Injectable()
export class BoundaryPriceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly valuation: PortfolioValuationService,
  ) {}

  /** The pinned prices of `holdings` at `at`, and what is still missing. */
  async resolve(
    holdings: BoundaryHoldings,
    at: Date,
  ): Promise<{ prices: BoundaryPrices; missing: MissingPrice[] }> {
    const missing: MissingPrice[] = [];
    const collect = async (
      kind: GeneralSeasonPriceKind,
      refId: string,
      observe: () => Promise<Observation | null>,
    ) => {
      const price = await this.pinned(at, kind, refId, observe);
      if (!price) missing.push({ kind, refId });
      return price;
    };

    const assets = new Map<string, Prisma.Decimal>();
    for (const { asset } of holdings.positions) {
      const price = await collect('asset', asset.id, () =>
        this.observeAsset(asset, at),
      );
      if (price) assets.set(asset.id, price);
    }
    const marks = new Map<string, Prisma.Decimal>();
    for (const { instrumentId } of holdings.futures) {
      if (marks.has(instrumentId)) continue;
      const price = await collect('futures_mark', instrumentId, () =>
        this.observeMark(instrumentId, at),
      );
      if (price) marks.set(instrumentId, price);
    }
    const usdKrw = needsUsdKrw(holdings)
      ? await collect('usd_krw', USD_KRW_REF, () => this.observeUsdKrw(at))
      : null;
    return { prices: { assets, marks, usdKrw }, missing };
  }

  private async pinned(
    boundaryAt: Date,
    kind: GeneralSeasonPriceKind,
    refId: string,
    observe: () => Promise<Observation | null>,
  ): Promise<Prisma.Decimal | null> {
    const key = { boundaryAt_kind_refId: { boundaryAt, kind, refId } };
    const read = () =>
      this.prisma.generalSeasonBoundaryPrice.findUnique({
        where: key,
        select: { price: true },
      });
    const stored = await read();
    if (stored) return stored.price;
    const observed = await observe();
    if (!observed) return null;
    await this.prisma.generalSeasonBoundaryPrice.createMany({
      data: [{ boundaryAt, kind, refId, ...observed }],
      skipDuplicates: true,
    });
    // Whoever pinned it first decided it.
    return (await read())?.price ?? null;
  }

  private async observeAsset(
    asset: BoundaryAsset,
    at: Date,
  ): Promise<Observation | null> {
    const selected = await this.valuation.selectAssetPriceAsOf(asset, at);
    return selected
      ? this.observation(selected, new Prisma.Decimal(selected.snapshot.price))
      : null;
  }

  private async observeUsdKrw(at: Date): Promise<Observation | null> {
    const selected = await this.valuation.selectUsdKrwAsOf(at);
    return selected
      ? this.observation(selected, new Prisma.Decimal(selected.snapshot.rate))
      : null;
  }

  private observation(
    selected: {
      policy: 'live' | 'at_or_before';
      snapshot: {
        id?: string;
        sourceName?: string | null;
        effectiveAt: Date;
        capturedAt: Date;
      };
    },
    price: Prisma.Decimal,
  ): Observation {
    const { snapshot, policy } = selected;
    return {
      price,
      policy,
      sourceName: snapshot.sourceName ?? null,
      snapshotId: snapshot.id ?? null,
      effectiveAt: snapshot.effectiveAt,
      capturedAt: snapshot.capturedAt,
    };
  }

  /** The newest valid Mark at or before `at`: within 5 s, else within 60 s. */
  private async observeMark(
    instrumentId: string,
    at: Date,
  ): Promise<Observation | null> {
    const instrument = await this.prisma.futuresInstrument.findUnique({
      where: { id: instrumentId },
      include: { underlyingAsset: true },
    });
    if (!instrument) return null;
    const rows = await this.prisma.futuresMarkSnapshot.findMany({
      where: {
        instrumentId,
        effectiveAt: {
          lte: at,
          gte: new Date(at.getTime() - BOUNDARY_MARK_LOOKBACK_MS),
        },
        capturedAt: { lte: at },
      },
      orderBy: [{ effectiveAt: 'desc' }, { capturedAt: 'desc' }],
      take: 20,
    });
    // Its own capture instant: `validMark` then checks identity, not age.
    const mark = rows.find((row) => validMark(row, instrument, row.capturedAt));
    if (!mark) return null;
    return {
      price: mark.price,
      policy:
        at.getTime() - mark.effectiveAt.getTime() <= MARK_MAX_AGE_MS
          ? 'live'
          : 'at_or_before',
      sourceName: mark.source,
      snapshotId: mark.id,
      effectiveAt: mark.effectiveAt,
      capturedAt: mark.capturedAt,
    };
  }
}
