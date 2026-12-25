import { Prisma } from '../src/generated/prisma/client';
import { OperatorAuditService } from '../src/operator/operator-audit.service';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  approveGeneralSeason,
  cancelGeneralSeason,
  excludeSeasonEntry,
  pinBoundaryPrice,
  prepareGeneralSeason,
  readGeneralSeasonStatus,
  rescheduleGeneralSeason,
} from '../src/general-seasons/general-season.operations';
import {
  describeDatabaseTarget,
  formatDatabaseTarget,
  loadRuntimeEnv,
  requireDatabaseUrl,
} from './lib/load-runtime-env';

/**
 * 일반모드 시즌 운영 CLI (docs/general-season-contract.md §13).
 *
 *   pnpm ops:general-season -- status
 *   pnpm ops:general-season -- prepare --id <id> --name <이름> \
 *     --start-at 2027-01-02T00:00:00+09:00 --end-at 2027-04-01T00:00:00+09:00 \
 *     [--choice-opens-at <시각>]
 *   pnpm ops:general-season -- approve --id <id>
 *   pnpm ops:general-season -- reschedule --id <id> [--name …] [--start-at …] …
 *   pnpm ops:general-season -- cancel --id <id>
 *   pnpm ops:general-season -- pin-price --id <id> --boundary-at <시각> \
 *     --kind asset|futures_mark|usd_krw --ref <id> --price <값> \
 *     --effective-at <시각> --source <출처>
 *   pnpm ops:general-season -- exclude-entry --id <id> --account <계정 id> --reason <사유>
 *
 * 기본은 읽기 전용 계획이다. 적용하려면 같은 명령에
 *   --apply --actor <운영자 user id> --confirm <host>:<port>/<db>/<id>
 * 를 붙인다. 적용과 운영 감사 기록은 한 트랜잭션이다.
 */

const VALUE_FLAGS = [
  'id',
  'name',
  'start-at',
  'end-at',
  'choice-opens-at',
  'boundary-at',
  'kind',
  'ref',
  'price',
  'effective-at',
  'source',
  'account',
  'reason',
  'actor',
  'confirm',
] as const;
type Flag = (typeof VALUE_FLAGS)[number];

export function parseGeneralSeasonArgs(argv: string[]) {
  const [action, ...rest] = argv[0] === '--' ? argv.slice(1) : argv;
  const values = new Map<Flag, string>();
  let apply = false;
  for (let i = 0; i < rest.length; i += 1) {
    if (rest[i] === '--apply') {
      apply = true;
      continue;
    }
    const flag = rest[i].replace(/^--/u, '') as Flag;
    const value = rest[i + 1];
    if (
      !rest[i].startsWith('--') ||
      !VALUE_FLAGS.includes(flag) ||
      values.has(flag) ||
      value === undefined ||
      value.startsWith('--')
    )
      throw new Error(`알 수 없거나 값이 없는 옵션입니다: ${rest[i]}`);
    values.set(flag, value);
    i += 1;
  }
  return { action: action ?? '', values, apply };
}

/** A date without a zone would silently mean the server's own. */
export function parseInstant(value: string, flag: string): Date {
  const at = new Date(value);
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/u.test(
      value,
    ) ||
    Number.isNaN(at.getTime())
  )
    throw new Error(
      `--${flag}는 2027-01-02T00:00:00+09:00처럼 시간대가 있는 시각이어야 합니다.`,
    );
  return at;
}

type Args = ReturnType<typeof parseGeneralSeasonArgs>;

export function runGeneralSeasonAction(
  tx: Prisma.TransactionClient,
  { action, values, apply }: Args,
  now: Date,
): Promise<unknown> {
  const text = (flag: Flag) => {
    const value = values.get(flag)?.trim();
    if (!value) throw new Error(`--${flag} 값이 필요합니다.`);
    return value;
  };
  const instant = (flag: Flag) => parseInstant(text(flag), flag);
  const optionalInstant = (flag: Flag) =>
    values.has(flag) ? instant(flag) : undefined;
  const id = text('id');
  switch (action) {
    case 'prepare':
      return prepareGeneralSeason(
        tx,
        {
          id,
          name: text('name'),
          startAt: instant('start-at'),
          endAt: instant('end-at'),
          // Two weeks before the start unless the operator says otherwise.
          choiceOpensAt:
            optionalInstant('choice-opens-at') ??
            new Date(instant('start-at').getTime() - 14 * 86_400_000),
        },
        now,
        apply,
      );
    case 'approve':
      return approveGeneralSeason(tx, id, now, apply);
    case 'reschedule':
      return rescheduleGeneralSeason(
        tx,
        id,
        {
          name: values.get('name'),
          startAt: optionalInstant('start-at'),
          endAt: optionalInstant('end-at'),
          choiceOpensAt: optionalInstant('choice-opens-at'),
        },
        now,
        apply,
      );
    case 'cancel':
      return cancelGeneralSeason(tx, id, now, apply);
    case 'pin-price':
      return pinBoundaryPrice(
        tx,
        {
          boundaryAt: instant('boundary-at'),
          kind: text('kind'),
          refId: text('ref'),
          price: text('price'),
          source: text('source'),
          effectiveAt: instant('effective-at'),
        },
        now,
        apply,
      );
    case 'exclude-entry':
      return excludeSeasonEntry(
        tx,
        {
          seasonId: id,
          tradingAccountId: text('account'),
          reason: text('reason'),
        },
        now,
        apply,
      );
    default:
      throw new Error(
        '동작은 status, prepare, approve, reschedule, cancel, pin-price, exclude-entry 중 하나입니다.',
      );
  }
}

/** One action: a read-only plan, or the change and its audit row together. */
export async function executeGeneralSeason(
  db: PrismaService,
  args: Args,
  target: { host: string; port: string; database: string },
): Promise<unknown> {
  if (args.action === 'status') return readGeneralSeasonStatus(db, new Date());
  const id = args.values.get('id')?.trim() ?? '';
  if (!args.apply)
    return db.$transaction(
      (tx) => runGeneralSeasonAction(tx, args, new Date()),
      { timeout: 30_000 },
    );
  const confirmation = `${target.host}:${target.port}/${target.database}/${id}`;
  if (args.values.get('confirm') !== confirmation)
    throw new Error(`적용하려면 --confirm ${confirmation} 이 필요합니다.`);
  return db.$transaction(
    async (tx) => {
      const actor = await tx.user.findUnique({
        where: { id: args.values.get('actor')?.trim() ?? '' },
        select: { id: true, role: true, status: true },
      });
      if (
        actor?.status !== 'active' ||
        !['admin', 'operator'].includes(actor.role)
      )
        throw new Error('--actor는 활성 운영자·관리자 user id여야 합니다.');
      const result = await runGeneralSeasonAction(tx, args, new Date());
      await new OperatorAuditService(db).recordSuccess(
        {
          actorUserId: actor.id,
          actorRole: actor.role,
          action: `general_season.${args.action.replace('-', '_')}`,
          targetType: 'general_season',
          targetId: id,
          metadataJson: JSON.parse(
            JSON.stringify(result),
          ) as Prisma.InputJsonValue,
        },
        tx,
      );
      return result;
    },
    { timeout: 30_000 },
  );
}

async function main(argv: string[]) {
  const args = parseGeneralSeasonArgs(argv);
  loadRuntimeEnv();
  const url = requireDatabaseUrl();
  const target = describeDatabaseTarget(url);
  if (!target) throw new Error('대상 DB를 확인할 수 없습니다.');
  console.log(
    `대상 DB: ${formatDatabaseTarget(url)} · ${args.apply ? '적용' : '읽기 전용 계획'}`,
  );
  const db = new PrismaService();
  try {
    console.log(
      JSON.stringify(await executeGeneralSeason(db, args, target), null, 2),
    );
    if (!args.apply && args.action !== 'status')
      console.log('변경하지 않았습니다. 적용하려면 --apply를 붙이세요.');
  } finally {
    await db.$disconnect();
  }
}

if (require.main === module)
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : '실행 실패');
    process.exitCode = 1;
  });
