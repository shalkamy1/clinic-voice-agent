import { Body, Controller, Get, Param, Patch, Post, Put, UseGuards } from '@nestjs/common';
import type { z } from 'zod';
import type { VisitorClinic } from '../session/session.service';
import { CurrentClinic, ManagerGuard, VisitorGuard } from '../session/visitor.guard';
import { idPipe, SchemaPipe } from '../validation';
import {
  clinicBody,
  doctorBody,
  doctorChanges,
  holidaysBody,
  hoursBody,
  insurersBody,
  pricesBody,
  SettingsService,
} from './settings.service';

@Controller('settings')
@UseGuards(VisitorGuard)
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  get(@CurrentClinic() clinic: VisitorClinic): Promise<object> {
    return this.settings.read(clinic.id);
  }
}

@Controller('settings')
@UseGuards(VisitorGuard, ManagerGuard)
export class ManagerSettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Put('clinic')
  setClinic(
    @CurrentClinic() clinic: VisitorClinic,
    @Body(new SchemaPipe(clinicBody)) body: z.output<typeof clinicBody>,
  ): Promise<object> {
    return this.settings.setClinic(clinic.id, body);
  }

  @Post('doctors')
  addDoctor(
    @CurrentClinic() clinic: VisitorClinic,
    @Body(new SchemaPipe(doctorBody)) body: z.output<typeof doctorBody>,
  ): Promise<object> {
    return this.settings.addDoctor(clinic.id, body);
  }

  @Patch('doctors/:doctorId')
  updateDoctor(
    @CurrentClinic() clinic: VisitorClinic,
    @Param('doctorId', idPipe) doctorId: string,
    @Body(new SchemaPipe(doctorChanges)) body: z.output<typeof doctorChanges>,
  ): Promise<object> {
    return this.settings.updateDoctor(clinic.id, doctorId, body);
  }

  @Put('doctors/:doctorId/hours')
  setHours(
    @CurrentClinic() clinic: VisitorClinic,
    @Param('doctorId', idPipe) doctorId: string,
    @Body(new SchemaPipe(hoursBody)) body: z.output<typeof hoursBody>,
  ): Promise<object> {
    return this.settings.setHours(clinic.id, doctorId, body);
  }

  @Put('holidays')
  setHolidays(
    @CurrentClinic() clinic: VisitorClinic,
    @Body(new SchemaPipe(holidaysBody)) body: z.output<typeof holidaysBody>,
  ): Promise<object> {
    return this.settings.setHolidays(clinic.id, body);
  }

  @Put('prices')
  setPrices(
    @CurrentClinic() clinic: VisitorClinic,
    @Body(new SchemaPipe(pricesBody)) body: z.output<typeof pricesBody>,
  ): Promise<object> {
    return this.settings.setPrices(clinic.id, body);
  }

  @Put('insurers')
  setInsurers(
    @CurrentClinic() clinic: VisitorClinic,
    @Body(new SchemaPipe(insurersBody)) body: z.output<typeof insurersBody>,
  ): Promise<object> {
    return this.settings.setInsurers(clinic.id, body);
  }
}
