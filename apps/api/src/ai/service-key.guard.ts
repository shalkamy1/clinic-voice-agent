import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { CONFIG, type Config } from '../config';
import { ApiError } from '../errors';
import { sameText } from '../session/visitor';

@Injectable()
export class ServiceKeyGuard implements CanActivate {
  constructor(@Inject(CONFIG) private readonly config: Config) {}

  canActivate(context: ExecutionContext): boolean {
    const header = context.switchToHttp().getRequest<Request>().headers.authorization ?? '';
    const key = /^Bearer +(.+)$/i.exec(header)?.[1] ?? '';
    if (!sameText(key, this.config.aiServiceKey)) throw new ApiError('bad_service_key');
    return true;
  }
}
