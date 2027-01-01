import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import type { VisitorClinic } from '../session/session.service';
import { CurrentClinic, VisitorGuard } from '../session/visitor.guard';
import { id, idPipe, localDate, SchemaPipe } from '../validation';
import { appointmentChanges, attendanceMark, callbackChange, DashboardService, newAppointment } from './dashboard.service';

// Query values the contract does not name are ignored, unlike unknown body fields.
const scheduleQuery = z.object({ date: localDate });
const freeTimesQuery = z.object({ doctorId: id, date: localDate, ignoreAppointmentId: id.optional() });

@Controller()
@UseGuards(VisitorGuard)
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('updates')
  updates(@CurrentClinic() clinic: VisitorClinic): Promise<object> {
    return this.dashboard.updates(clinic.id);
  }

  @Get('schedule')
  schedule(
    @CurrentClinic() clinic: VisitorClinic,
    @Query(new SchemaPipe(scheduleQuery)) query: z.output<typeof scheduleQuery>,
  ): Promise<object> {
    return this.dashboard.schedule(clinic.id, query.date);
  }

  @Get('availability')
  freeTimes(
    @CurrentClinic() clinic: VisitorClinic,
    @Query(new SchemaPipe(freeTimesQuery)) query: z.output<typeof freeTimesQuery>,
  ): Promise<object> {
    return this.dashboard.freeTimes(clinic.id, query.doctorId, query.date, query.ignoreAppointmentId);
  }

  @Post('appointments')
  addAppointment(
    @CurrentClinic() clinic: VisitorClinic,
    @Body(new SchemaPipe(newAppointment)) body: z.output<typeof newAppointment>,
  ): Promise<object> {
    return this.dashboard.addAppointment(clinic.id, body);
  }

  @Patch('appointments/:appointmentId')
  updateAppointment(
    @CurrentClinic() clinic: VisitorClinic,
    @Param('appointmentId', idPipe) appointmentId: string,
    @Body(new SchemaPipe(appointmentChanges)) body: z.output<typeof appointmentChanges>,
  ): Promise<object> {
    return this.dashboard.updateAppointment(clinic.id, appointmentId, body);
  }

  @Post('appointments/:appointmentId/cancel')
  @HttpCode(200)
  cancelAppointment(
    @CurrentClinic() clinic: VisitorClinic,
    @Param('appointmentId', idPipe) appointmentId: string,
  ): Promise<object> {
    return this.dashboard.cancelAppointment(clinic.id, appointmentId);
  }

  @Put('appointments/:appointmentId/attendance')
  setAttendance(
    @CurrentClinic() clinic: VisitorClinic,
    @Param('appointmentId', idPipe) appointmentId: string,
    @Body(new SchemaPipe(attendanceMark)) body: z.output<typeof attendanceMark>,
  ): Promise<object> {
    return this.dashboard.setAttendance(clinic.id, appointmentId, body);
  }

  @Get('calls')
  calls(@CurrentClinic() clinic: VisitorClinic): Promise<object> {
    return this.dashboard.calls(clinic.id);
  }

  @Get('calls/:callId')
  call(@CurrentClinic() clinic: VisitorClinic, @Param('callId', idPipe) callId: string): Promise<object> {
    return this.dashboard.call(clinic.id, callId);
  }

  @Get('callbacks')
  callbacks(@CurrentClinic() clinic: VisitorClinic): Promise<object> {
    return this.dashboard.callbacks(clinic.id);
  }

  @Patch('callbacks/:callbackId')
  setCallbackStatus(
    @CurrentClinic() clinic: VisitorClinic,
    @Param('callbackId', idPipe) callbackId: string,
    @Body(new SchemaPipe(callbackChange)) body: z.output<typeof callbackChange>,
  ): Promise<object> {
    return this.dashboard.setCallbackStatus(clinic.id, callbackId, body);
  }

  @Get('stats')
  stats(@CurrentClinic() clinic: VisitorClinic): Promise<object> {
    return this.dashboard.stats(clinic.id);
  }
}
