import { randomBytes } from 'node:crypto';
import { Controller, Get, Headers, Logger, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../auth/auth.decorators';
import { classifyFailureCause } from '../common/safe-failure-cause';
import { leagueError } from './league.errors';
import {
  androidAssetLinks,
  appleAppSiteAssociation,
  linkOrigin,
  LINK_TOKEN,
} from './league-link.config';
import { APP_LOGO_JPEG } from './league-link.logo';
import { deviceOf, type LinkState, renderLinkPage } from './league-link.page';
import { LeagueInviteService } from './league-invite.service';

/**
 * The four addresses outside `/api/v1` (docs/friend-league-contract.md §9): an
 * invite link's page with the logo its previews show, and the two files by
 * which a phone lets the app open these links itself. Public: they name a
 * league only to someone who holds its running link, and nothing else.
 */
@Public()
@Controller()
export class LeagueLinkController {
  private readonly logger = new Logger(LeagueLinkController.name);

  constructor(private readonly invites: LeagueInviteService) {}

  @Get('l/logo.jpg')
  logo(@Res() response: Response): void {
    response
      .set('Cache-Control', 'public, max-age=86400')
      .type('image/jpeg')
      .send(APP_LOGO_JPEG);
  }

  @Get('l/:token')
  async page(
    @Param('token') token: string,
    @Headers('user-agent') userAgent: string | undefined,
    @Res() response: Response,
  ): Promise<void> {
    const link = await this.stateOf(token);
    const nonce = randomBytes(16).toString('base64');
    response
      .status(link === 'ended' ? 410 : 200)
      .set({
        // A link ends, and its address is what lets people in: neither the
        // answer nor the address is left behind anywhere.
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      })
      .type('html')
      .send(
        renderLinkPage({
          token,
          link,
          device: deviceOf(userAgent),
          origin: linkOrigin(),
          nonce,
        }),
      );
  }

  /** Someone who tapped a link gets a page even when the database is away. */
  private async stateOf(token: string): Promise<LinkState> {
    if (!LINK_TOKEN.test(token)) return 'ended';
    try {
      const leagueName = await this.invites.leagueNameOf(token);
      return leagueName === null ? 'ended' : { leagueName };
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          event: 'league_link_not_read',
          safeCause: classifyFailureCause(error),
        }),
      );
      return 'unknown';
    }
  }

  @Get('.well-known/assetlinks.json')
  assetLinks() {
    return configured(androidAssetLinks());
  }

  @Get('.well-known/apple-app-site-association')
  appSiteAssociation(@Res({ passthrough: true }) response: Response) {
    response.type('application/json');
    return configured(appleAppSiteAssociation());
  }
}

/** Without the operator's own values there is no such file. */
function configured<T>(value: T | null): T {
  if (value === null) throw leagueError('APP_LINK_NOT_SET');
  return value;
}
