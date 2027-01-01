import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  @Public()
  @SkipThrottle()
  @Get('live')
  @ApiOperation({ summary: 'The API process is running. Does not touch the database.' })
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  @Public()
  @SkipThrottle()
  @Get()
  @ApiOperation({ summary: 'Liveness and database connectivity, for load balancers and uptime checks' })
  async check(): Promise<{ status: 'ok'; database: 'up' }> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      throw new ServiceUnavailableException('Database is not reachable');
    }
    return { status: 'ok', database: 'up' };
  }
}
