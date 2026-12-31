import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { CONFIG, type Config } from '../config';
import { ApiError } from '../errors';
import type { VisitorClinic } from '../session/session.service';
import { patientCookie, readPatient } from '../session/visitor';
import { CurrentClinic, VisitorGuard } from '../session/visitor.guard';
import { idPipe, SchemaPipe } from '../validation';
import { type Account, AccountService, logInBody, registerBody } from './account.service';

@Controller('account')
@UseGuards(VisitorGuard)
export class AccountController {
  constructor(
    private readonly accounts: AccountService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  @Post()
  async register(
    @CurrentClinic() clinic: VisitorClinic,
    @Body(new SchemaPipe(registerBody)) body: z.output<typeof registerBody>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<object> {
    return this.become(response, await this.accounts.register(clinic.id, body));
  }

  @Get()
  async get(@CurrentClinic() clinic: VisitorClinic, @Req() request: Request): Promise<object> {
    return { account: await this.current(clinic, request) };
  }

  @Post('login')
  @HttpCode(200)
  async logIn(
    @CurrentClinic() clinic: VisitorClinic,
    @Body(new SchemaPipe(logInBody)) body: z.output<typeof logInBody>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<object> {
    return this.become(response, await this.accounts.logIn(clinic.id, body));
  }

  @Post('logout')
  @HttpCode(200)
  logOut(@Res({ passthrough: true }) response: Response): object {
    return this.become(response, null);
  }

  @Get('calls')
  async calls(@CurrentClinic() clinic: VisitorClinic, @Req() request: Request): Promise<object> {
    return this.accounts.calls(clinic.id, await this.loggedIn(clinic, request));
  }

  @Get('calls/:callId')
  async call(
    @CurrentClinic() clinic: VisitorClinic,
    @Req() request: Request,
    @Param('callId', idPipe) callId: string,
  ): Promise<object> {
    return this.accounts.call(clinic.id, await this.loggedIn(clinic, request), callId);
  }

  private become(response: Response, account: Account | null): object {
    response.setHeader('Set-Cookie', patientCookie(account?.id ?? null, this.config.sessionSecret, this.config.production));
    return { account };
  }

  private async current(clinic: VisitorClinic, request: Request): Promise<Account | null> {
    const id = readPatient(request.headers.cookie, this.config.sessionSecret);
    return id ? this.accounts.find(clinic.id, id) : null;
  }

  private async loggedIn(clinic: VisitorClinic, request: Request): Promise<string> {
    const account = await this.current(clinic, request);
    if (!account) throw new ApiError('not_logged_in');
    return account.id;
  }
}
