import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuditService } from './audit.service';
import { Roles } from '../../common/decorators/roles.decorator';

@ApiTags('audit')
@ApiBearerAuth()
@Controller('audit')
export class AuditController {
  constructor(private audit: AuditService) {}

  @Get()
  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  list(
    @Query('entity') entity?: string,
    @Query('entityId') entityId?: string,
    @Query('actorId') actorId?: string,
    @Query('actionPrefix') actionPrefix?: string,
    @Query('limit') limit?: string,
  ) {
    return this.audit.query({ entity, entityId, actorId, actionPrefix, limit: Number(limit || 100) });
  }
}
