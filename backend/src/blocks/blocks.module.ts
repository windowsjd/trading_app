import { Module } from '@nestjs/common';
import { BlocksController } from './blocks.controller';
import { UserBlockService } from './user-block.service';

/** Blocks between members, shared by the community and the league chats. */
@Module({ controllers: [BlocksController], providers: [UserBlockService] })
export class BlocksModule {}
