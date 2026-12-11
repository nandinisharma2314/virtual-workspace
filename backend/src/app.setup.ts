import { ValidationPipe } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { json, urlencoded, RequestHandler } from 'express';
import { NEXT_CURSOR_HEADER } from './common/list-page.js';
import { corsOrigin } from './config/cors.js';
import { AppIoAdapter, RealtimeService } from './common/realtime.js';
import { DatabaseExceptionFilter } from './common/database-exception.filter.js';

/** Request bodies nested deeper than this are refused before validation walks them. */
const MAX_BODY_DEPTH = 32;

function nestedTooDeep(value: unknown, maxDepth: number) {
  const stack: Array<[unknown, number]> = [[value, 1]];
  while (stack.length > 0) {
    const [current, depth] = stack.pop()!;
    if (current && typeof current === 'object') {
      if (depth > maxDepth) return true;
      for (const child of Object.values(current))
        stack.push([child, depth + 1]);
    }
  }
  return false;
}

const limitBodyDepth: RequestHandler = (req, res, next) => {
  if (nestedTooDeep(req.body, MAX_BODY_DEPTH)) {
    res.status(400).json({
      statusCode: 400,
      message: 'Request body is nested too deeply',
      error: 'Bad Request',
    });
    return;
  }
  next();
};

/**
 * HTTP pipeline shared by the server and the e2e tests. The app must be created with
 * `{ bodyParser: false }` because the parsers are registered here.
 */
export function configureApp(app: NestExpressApplication) {
  // Behind a reverse proxy, use the client IP from X-Forwarded-For for rate limiting.
  if (process.env.TRUST_PROXY === 'true') {
    app.set('trust proxy', 1);
  }

  // JSON API: no HTML is served, so only the defaults that don't affect cross-origin API use.
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

  // Raw file uploads to the local development store must reach their handler unparsed.
  const skipRawUploads =
    (parser: RequestHandler): RequestHandler =>
    (req, res, next) =>
      req.path === '/files/dev-upload' ? next() : parser(req, res, next);
  app.use(skipRawUploads(json({ limit: '10mb' })));
  app.use(skipRawUploads(urlencoded({ extended: true, limit: '10mb' })));
  app.use(limitBodyDepth);

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(
    new DatabaseExceptionFilter(app.get(HttpAdapterHost).httpAdapter),
  );
  app.useWebSocketAdapter(new AppIoAdapter(app, app.get(RealtimeService)));

  app.enableCors({
    // Unknown origins get no CORS headers (the browser blocks them) instead of a 500.
    origin: corsOrigin,
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    credentials: true,
    exposedHeaders: [NEXT_CURSOR_HEADER],
  });
}
