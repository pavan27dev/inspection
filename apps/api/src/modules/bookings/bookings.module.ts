import { Module } from '@nestjs/common';
import { InspectionsModule } from '../inspections/inspections.module.js';
import { BookingsController } from './bookings.controller.js';
import { BookingsService } from './bookings.service.js';

@Module({
  imports: [InspectionsModule],
  controllers: [BookingsController],
  providers: [BookingsService],
})
export class BookingsModule {}
