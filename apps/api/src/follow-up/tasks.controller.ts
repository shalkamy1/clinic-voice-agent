import { Body, Controller, Get, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common';
import type { z } from 'zod';
import type { VisitorClinic } from '../session/session.service';
import { CurrentClinic, VisitorGuard } from '../session/visitor.guard';
import { idPipe, SchemaPipe } from '../validation';
import { newTask, taskEnd, taskMove, TasksService } from './tasks.service';

@Controller()
@UseGuards(VisitorGuard)
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get('follow-up')
  followUp(@CurrentClinic() clinic: VisitorClinic): Promise<object> {
    return this.tasks.followUp(clinic.id);
  }

  @Post('patients/:patientId/tasks')
  add(
    @CurrentClinic() clinic: VisitorClinic,
    @Param('patientId', idPipe) patientId: string,
    @Body(new SchemaPipe(newTask)) body: z.output<typeof newTask>,
  ): Promise<object> {
    return this.tasks.add(clinic.id, patientId, body);
  }

  @Patch('tasks/:taskId')
  move(
    @CurrentClinic() clinic: VisitorClinic,
    @Param('taskId', idPipe) taskId: string,
    @Body(new SchemaPipe(taskMove)) body: z.output<typeof taskMove>,
  ): Promise<object> {
    return this.tasks.move(clinic.id, taskId, body);
  }

  @Post('tasks/:taskId/close')
  @HttpCode(200)
  close(
    @CurrentClinic() clinic: VisitorClinic,
    @Param('taskId', idPipe) taskId: string,
    @Body(new SchemaPipe(taskEnd)) body: z.output<typeof taskEnd>,
  ): Promise<object> {
    return this.tasks.close(clinic.id, taskId, body);
  }
}
