import { Body, Controller, HttpCode, Param, Post, Put, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type { z } from 'zod';
import { idPipe, SchemaPipe } from '../validation';
import { callbackBody, CallsService, endBody, searchBody, startBody, timesBody } from './calls.service';
import { confirmBody, ProposalsService } from './proposals.service';
import { ServiceKeyGuard } from './service-key.guard';

@Controller('ai/calls/:callId')
@UseGuards(ServiceKeyGuard)
export class AiController {
  constructor(
    private readonly calls: CallsService,
    private readonly proposals: ProposalsService,
  ) {}

  @Put()
  async start(
    @Param('callId', idPipe) callId: string,
    @Body(new SchemaPipe(startBody)) body: z.output<typeof startBody>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<object> {
    const started = await this.calls.start(callId, body);
    response.status(started.created ? 201 : 200);
    return started.body;
  }

  @Post('availability')
  @HttpCode(200)
  findTimes(
    @Param('callId', idPipe) callId: string,
    @Body(new SchemaPipe(timesBody)) body: z.output<typeof timesBody>,
  ): Promise<object> {
    return this.calls.findTimes(callId, body);
  }

  @Post('appointments/search')
  @HttpCode(200)
  search(
    @Param('callId', idPipe) callId: string,
    @Body(new SchemaPipe(searchBody)) body: z.output<typeof searchBody>,
  ): Promise<object> {
    return this.calls.search(callId, body);
  }

  @Post('proposals')
  propose(@Param('callId', idPipe) callId: string, @Body() body: unknown): Promise<object> {
    return this.proposals.propose(callId, body);
  }

  @Post('proposals/:proposalId/confirm')
  @HttpCode(200)
  confirm(
    @Param('callId', idPipe) callId: string,
    @Param('proposalId', idPipe) proposalId: string,
    @Body(new SchemaPipe(confirmBody)) body: z.output<typeof confirmBody>,
  ): Promise<object> {
    return this.proposals.confirm(callId, proposalId, body);
  }

  @Put('callback')
  async handOver(
    @Param('callId', idPipe) callId: string,
    @Body(new SchemaPipe(callbackBody)) body: z.output<typeof callbackBody>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<object> {
    const saved = await this.calls.handOver(callId, body);
    response.status(saved.created ? 201 : 200);
    return saved.body;
  }

  @Post('end')
  @HttpCode(200)
  end(
    @Param('callId', idPipe) callId: string,
    @Body(new SchemaPipe(endBody)) body: z.output<typeof endBody>,
  ): Promise<object> {
    return this.calls.end(callId, body);
  }
}
