import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common';
import type { z } from 'zod';
import { DashboardService, newPatientAppointment } from '../dashboard/dashboard.service';
import type { VisitorClinic } from '../session/session.service';
import { CurrentClinic, ManagerGuard, VisitorGuard } from '../session/visitor.guard';
import { idPipe, SchemaPipe } from '../validation';
import { mergeBody, newNote, newPatient, patientChanges, patientSearch, PatientsService } from './patients.service';

@Controller('patients')
@UseGuards(VisitorGuard)
export class PatientsController {
  constructor(
    private readonly patients: PatientsService,
    private readonly dashboard: DashboardService,
  ) {}

  @Post()
  add(
    @CurrentClinic() clinic: VisitorClinic,
    @Body(new SchemaPipe(newPatient)) body: z.output<typeof newPatient>,
  ): Promise<object> {
    return this.patients.add(clinic.id, body);
  }

  @Post('search')
  @HttpCode(200)
  search(
    @CurrentClinic() clinic: VisitorClinic,
    @Body(new SchemaPipe(patientSearch)) body: z.output<typeof patientSearch>,
  ): Promise<object> {
    return this.patients.search(clinic.id, body);
  }

  @Get(':patientId')
  detail(@CurrentClinic() clinic: VisitorClinic, @Param('patientId', idPipe) patientId: string): Promise<object> {
    return this.patients.detail(clinic.id, patientId);
  }

  @Patch(':patientId')
  correct(
    @CurrentClinic() clinic: VisitorClinic,
    @Param('patientId', idPipe) patientId: string,
    @Body(new SchemaPipe(patientChanges)) body: z.output<typeof patientChanges>,
  ): Promise<object> {
    return this.patients.correct(clinic.id, patientId, body);
  }

  @Post(':patientId/appointments')
  book(
    @CurrentClinic() clinic: VisitorClinic,
    @Param('patientId', idPipe) patientId: string,
    @Body(new SchemaPipe(newPatientAppointment)) body: z.output<typeof newPatientAppointment>,
  ): Promise<object> {
    return this.dashboard.bookForPatient(clinic.id, patientId, body);
  }

  @Post(':patientId/notes')
  addNote(
    @CurrentClinic() clinic: VisitorClinic,
    @Param('patientId', idPipe) patientId: string,
    @Body(new SchemaPipe(newNote)) body: z.output<typeof newNote>,
  ): Promise<object> {
    return this.patients.addNote(clinic.id, clinic.role, patientId, body);
  }
}

@Controller('patients')
@UseGuards(VisitorGuard, ManagerGuard)
export class ManagerPatientsController {
  constructor(private readonly patients: PatientsService) {}

  @Post(':patientId/merge')
  @HttpCode(200)
  merge(
    @CurrentClinic() clinic: VisitorClinic,
    @Param('patientId', idPipe) patientId: string,
    @Body(new SchemaPipe(mergeBody)) body: z.output<typeof mergeBody>,
  ): Promise<object> {
    return this.patients.merge(clinic.id, patientId, body.fromPatientId);
  }

  @Delete(':patientId')
  remove(@CurrentClinic() clinic: VisitorClinic, @Param('patientId', idPipe) patientId: string): Promise<object> {
    return this.patients.remove(clinic.id, patientId);
  }
}
