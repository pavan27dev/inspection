import { Body, Controller, Delete, Get, Header, Inject, Param, Post, Put, Req, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  createBookingSchema,
  updateBookingSchema,
  type B2cDashboard,
  type BookingDetail,
  type CreateBookingRequest,
  type InspectionDetail,
  type UpdateBookingRequest,
} from '@hi/contracts';
import { CurrentUser, Roles } from '../../common/decorators/auth.decorators.js';
import { UuidParamPipe } from '../../common/pipes/uuid-param.pipe.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AppRequest, RequestUser } from '../../common/request.types.js';
import { BookingsService } from './bookings.service.js';

/**
 * B2C bookings. A Super Admin sees every booking; an Admin sees and edits only
 * the bookings assigned to them. The B2C inspection list itself is GET /inspections?source=B2C.
 */
@ApiTags('B2C bookings')
@ApiBearerAuth()
@Roles('SUPER_ADMIN', 'ADMIN')
@Controller('b2c')
export class BookingsController {
  constructor(@Inject(BookingsService) private readonly bookings: BookingsService) {}

  @Get('dashboard')
  @ApiOperation({ summary: 'B2C inspection counts for the caller’s bookings' })
  dashboard(@CurrentUser() user: RequestUser): Promise<B2cDashboard> {
    return this.bookings.dashboard(user);
  }

  @Post('bookings')
  @ApiOperation({ summary: 'Create a booking and its inspection under the next B2C code' })
  create(
    @Body(new ZodValidationPipe(createBookingSchema)) body: CreateBookingRequest,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
  ): Promise<InspectionDetail> {
    return this.bookings.create(user, body, request.ip ?? null);
  }

  @Get('bookings/:id')
  @ApiOperation({ summary: 'One booking, as entered' })
  get(@Param('id', new UuidParamPipe()) id: string, @CurrentUser() user: RequestUser): Promise<BookingDetail> {
    return this.bookings.get(user, id);
  }

  @Put('bookings/:id')
  @ApiOperation({ summary: 'Edit a booking before the inspection starts' })
  update(
    @Param('id', new UuidParamPipe()) id: string,
    @Body(new ZodValidationPipe(updateBookingSchema)) body: UpdateBookingRequest,
    @CurrentUser() user: RequestUser,
    @Req() request: AppRequest,
  ): Promise<BookingDetail> {
    return this.bookings.update(user, id, body, request.ip ?? null);
  }

  @Get('bookings/:id/floor-plan')
  @Roles('SUPER_ADMIN', 'ADMIN', 'ENGINEER')
  @Header('Cache-Control', 'private, max-age=300')
  @ApiOperation({ summary: 'The booking’s floor plan file' })
  async floorPlan(@Param('id', new UuidParamPipe()) id: string, @CurrentUser() user: RequestUser): Promise<StreamableFile> {
    const file = await this.bookings.floorPlan(user, id);
    return new StreamableFile(file.body, { type: file.contentType, length: file.body.length });
  }

  @Put('bookings/:id/floor-plan')
  @ApiOperation({ summary: 'Upload or replace the floor plan. The request body is the file itself (JPEG, PNG, WebP or PDF).' })
  setFloorPlan(@Param('id', new UuidParamPipe()) id: string, @CurrentUser() user: RequestUser, @Req() request: AppRequest): Promise<BookingDetail> {
    return this.bookings.setFloorPlan(user, id, request.body, request.ip ?? null);
  }

  @Delete('bookings/:id/floor-plan')
  @ApiOperation({ summary: 'Remove the floor plan' })
  removeFloorPlan(@Param('id', new UuidParamPipe()) id: string, @CurrentUser() user: RequestUser, @Req() request: AppRequest): Promise<BookingDetail> {
    return this.bookings.removeFloorPlan(user, id, request.ip ?? null);
  }
}
