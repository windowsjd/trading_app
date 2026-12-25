import { PrismaService } from '../src/prisma/prisma.service';
import { assertSeasonSchedule } from '../src/general-seasons/general-season.policy';
import { readGeneralSeasonStatus } from '../src/general-seasons/general-season.operations';
import {
  describeDatabaseTarget,
  formatDatabaseTarget,
  loadRuntimeEnv,
  requireDatabaseUrl,
} from './lib/load-runtime-env';

/**
 * 개발용 짧은 일반시즌 (docs/general-season-contract.md "개발시즌").
 *
 *   pnpm dev:general-season -- --minutes 10 --seasons 3 --lead 2 --choice 1
 *   pnpm dev:general-season -- status
 *   pnpm dev:general-season -- cleanup
 *
 * loopback의 개발·테스트 DB에서만 동작한다. 연속 시즌을 바로 승인 상태로 만들고,
 * 시작·정산·다음 시즌 전환은 실행 중인 backend의 worker가 운영과 똑같이 처리한다.
 *   --minutes  시즌 길이(분)        --seasons  연속 시즌 수
 *   --lead     첫 시작까지 남은 분   --choice   시작 몇 분 전부터 선택할 수 있는지
 */

const DEV_PREFIX = 'dev_gs_';
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/** Never anywhere but a developer's own machine. */
export function assertDevelopmentTarget(
  url: string,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const target = describeDatabaseTarget(url);
  if (
    !target ||
    !LOOPBACK.has(target.host) ||
    env.NODE_ENV === 'production' ||
    env.RENDER
  )
    throw new Error(
      '개발시즌은 이 컴퓨터(loopback)의 개발·테스트 DB에서만 만들 수 있습니다.',
    );
}

export async function createDevelopmentSeasons(
  db: PrismaService,
  options: { minutes: number; seasons: number; lead: number; choice: number },
  now = new Date(),
) {
  const { minutes, seasons, lead, choice } = options;
  if (
    [minutes, seasons, lead, choice].some(
      (value) => !Number.isFinite(value) || value < 0,
    ) ||
    minutes < 3 ||
    !Number.isInteger(seasons) ||
    seasons < 1 ||
    seasons > 10
  )
    throw new Error(
      '--minutes는 3 이상, --seasons는 1~10, --lead와 --choice는 0 이상이어야 합니다.',
    );
  const open = await db.generalSeason.findFirst({
    where: { status: { in: ['scheduled', 'active', 'ended'] } },
    select: { id: true },
  });
  if (open)
    throw new Error(
      `정산 전 시즌 ${open.id}이(가) 있습니다. 먼저 끝내거나 cleanup을 실행하세요.`,
    );
  const run = `${DEV_PREFIX}${now.getTime()}`;
  const minute = 60_000;
  const firstStart = now.getTime() + lead * minute;
  const rows = Array.from({ length: seasons }, (_, index) => {
    const startAt = new Date(firstStart + index * minutes * minute);
    return {
      id: `${run}_${index + 1}`,
      name: `개발시즌 ${index + 1}`,
      status: 'scheduled' as const,
      approvedAt: now,
      startAt,
      endAt: new Date(startAt.getTime() + minutes * minute),
      choiceOpensAt: new Date(startAt.getTime() - choice * minute),
    };
  });
  for (const row of rows) assertSeasonSchedule(row);
  await db.generalSeason.createMany({ data: rows });
  return rows;
}

/**
 * Removes development seasons. A season some account was reset in stays as a
 * canceled row: the reset is that account's own history.
 */
export async function cleanupDevelopmentSeasons(
  db: PrismaService,
  now = new Date(),
) {
  return db.$transaction(async (tx) => {
    const seasons = await tx.generalSeason.findMany({
      where: { id: { startsWith: DEV_PREFIX }, status: { not: 'canceled' } },
      include: { _count: { select: { resets: true } } },
    });
    const ids = seasons.map((season) => season.id);
    const where = { generalSeasonId: { in: ids } };
    await tx.generalSeasonEntry.deleteMany({ where });
    await tx.generalSeasonChoice.deleteMany({ where });
    await tx.generalSeasonBoundaryPrice.deleteMany({
      where: {
        boundaryAt: {
          in: seasons.flatMap((season) => [season.startAt, season.endAt]),
        },
      },
    });
    const kept = seasons
      .filter((season) => season._count.resets > 0)
      .map((season) => season.id);
    await tx.generalSeason.updateMany({
      where: { id: { in: kept } },
      data: { status: 'canceled', canceledAt: now, settledAt: null },
    });
    const { count } = await tx.generalSeason.deleteMany({
      where: { id: { in: ids.filter((id) => !kept.includes(id)) } },
    });
    return { deleted: count, canceled: kept };
  });
}

async function main(argv: string[]) {
  const args = argv[0] === '--' ? argv.slice(1) : argv;
  loadRuntimeEnv();
  const url = requireDatabaseUrl();
  assertDevelopmentTarget(url);
  console.log(`대상 DB: ${formatDatabaseTarget(url)}`);
  const db = new PrismaService();
  try {
    if (args[0] === 'status') {
      console.log(
        JSON.stringify(await readGeneralSeasonStatus(db, new Date()), null, 2),
      );
      return;
    }
    if (args[0] === 'cleanup') {
      console.log(await cleanupDevelopmentSeasons(db));
      return;
    }
    const numbers = { minutes: 10, seasons: 2, lead: 2, choice: 1 };
    for (let i = 0; i < args.length; i += 2) {
      const key = args[i].replace(/^--/u, '');
      if (!(key in numbers) || args[i + 1] === undefined)
        throw new Error(`알 수 없는 옵션입니다: ${args[i]}`);
      numbers[key as keyof typeof numbers] = Number(args[i + 1]);
    }
    for (const season of await createDevelopmentSeasons(db, numbers))
      console.log(
        `${season.id} ${season.name}: 선택 ${season.choiceOpensAt.toISOString()} · 시작 ${season.startAt.toISOString()} · 종료 ${season.endAt.toISOString()}`,
      );
    console.log('backend가 실행 중이면 30초 안에 처리하기 시작합니다.');
  } finally {
    await db.$disconnect();
  }
}

if (require.main === module)
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : '실행 실패');
    process.exitCode = 1;
  });
