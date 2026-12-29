import { Catch, Logger, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import { ApiError, validationFailed } from './errors';

/** Turns everything thrown into the one error shape of the contract. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('Error');

  catch(thrown: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const error = this.toApiError(thrown);
    if (response.headersSent) {
      response.end();
      return;
    }
    response.status(error.status).json(error.body);
  }

  private toApiError(thrown: unknown): ApiError {
    if (thrown instanceof ApiError) return thrown;
    // NestJS and the body reader throw errors that carry an HTTP status.
    const { status, statusCode } = (thrown ?? {}) as { status?: unknown; statusCode?: unknown };
    const http = status ?? statusCode;
    if (http === 404) return new ApiError('not_found');
    if (http === 413) return validationFailed({ path: '', problem: 'The body is larger than 4 MB' });
    if (typeof http === 'number' && http >= 400 && http < 500) {
      return validationFailed({ path: '', problem: 'The request could not be read' });
    }
    // Message and stack only. A database error also has a `detail` that can hold a patient's name.
    this.logger.error(thrown instanceof Error ? (thrown.stack ?? thrown.message) : 'Unknown error');
    return new ApiError('internal_error');
  }
}
