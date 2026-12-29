import { createParamDecorator, Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { CONFIG, type Config } from '../config';
import { ApiError } from '../errors';
import { SessionService, type VisitorClinic } from './session.service';
import { readVisitor } from './visitor';

type VisitorRequest = Request & { clinic?: VisitorClinic };

/** Finds the visitor's live clinic copy from the cookie. */
@Injectable()
export class VisitorGuard implements CanActivate {
  constructor(
    private readonly sessions: SessionService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<VisitorRequest>();
    const visitorId = readVisitor(request.headers.cookie, this.config.sessionSecret);
    if (!visitorId) throw new ApiError('no_session');
    const clinic = await this.sessions.findLive(visitorId);
    if (!clinic) throw new ApiError('session_expired');
    request.clinic = clinic;
    return true;
  }
}

/** Use after VisitorGuard. The role comes from the database, not from the browser. */
@Injectable()
export class ManagerGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const { clinic } = context.switchToHttp().getRequest<VisitorRequest>();
    if (clinic?.role !== 'manager') throw new ApiError('manager_only');
    return true;
  }
}

export const CurrentClinic = createParamDecorator(
  (_: unknown, context: ExecutionContext) => context.switchToHttp().getRequest<VisitorRequest>().clinic,
);
