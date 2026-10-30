import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
} from '@nestjs/common';
import { Response } from 'express';

/** Converts Mongoose cast/validation/duplicate-key errors into 400s instead of 500s. */
@Catch()
export class MongoExceptionFilter implements ExceptionFilter {
  catch(exception: any, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const name = exception?.name || '';
    if (name === 'CastError') {
      return res.status(400).json({
        statusCode: 400,
        message: `Invalid identifier format: ${exception?.value}`,
        error: 'Bad Request',
      });
    }
    if (name === 'ValidationError' && exception?.errors) {
      return res.status(400).json({
        statusCode: 400,
        message: Object.values(exception.errors).map((e: any) => e.message).join('; '),
        error: 'Bad Request',
      });
    }
    if (name === 'MongoServerError' && exception?.code === 11000) {
      const field = Object.keys(exception.keyValue || {}).join(', ');
      return res.status(400).json({
        statusCode: 400,
        message: `Duplicate value for: ${field || 'unique field'}`,
        error: 'Bad Request',
      });
    }
    // Not a Mongo error — let Nest's default formatting apply.
    if (!res.headersSent) {
      const status = exception?.status || exception?.statusCode || 500;
      res.status(status).json({
        statusCode: status,
        message: exception?.response?.message || exception?.message || 'Internal server error',
        error: exception?.response?.error || (status >= 500 ? 'Internal Server Error' : 'Error'),
      });
    }
    return exception;
  }
}
