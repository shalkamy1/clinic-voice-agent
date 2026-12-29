import { Body, Controller, Get, Inject, Post, Put, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { CONFIG, type Config } from '../config';
import { SchemaPipe } from '../validation';
import { SessionService, type VisitorClinic } from './session.service';
import { newVisitor, readVisitor } from './visitor';
import { CurrentClinic, VisitorGuard } from './visitor.guard';

const roleBody = z.strictObject({ role: z.enum(['receptionist', 'manager']) });

@Controller('session')
export class SessionController {
  constructor(
    private readonly sessions: SessionService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  @Post()
  async start(@Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<object> {
    const known = readVisitor(request.headers.cookie, this.config.sessionSecret);
    const fresh = known ? null : newVisitor(this.config.sessionSecret, this.config.production);
    const { created, clinic } = await this.sessions.start(known ?? fresh!.visitorId);
    if (fresh) response.setHeader('Set-Cookie', fresh.setCookie);
    response.status(created ? 201 : 200);
    return this.sessions.dto(clinic);
  }

  @Get()
  @UseGuards(VisitorGuard)
  get(@CurrentClinic() clinic: VisitorClinic): object {
    return this.sessions.dto(clinic);
  }

  @Put('role')
  @UseGuards(VisitorGuard)
  async setRole(
    @CurrentClinic() clinic: VisitorClinic,
    @Body(new SchemaPipe(roleBody)) body: z.output<typeof roleBody>,
  ): Promise<object> {
    return this.sessions.dto(await this.sessions.setRole(clinic.id, body.role));
  }
}
