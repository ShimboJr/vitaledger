import { Router, type RequestHandler } from 'express';

function wrapHandler(fn: RequestHandler): RequestHandler {
  return (req, res, next) => {
    try {
      const result = fn(req, res, next);
      if (result && typeof (result as Promise<unknown>).catch === 'function') {
        (result as Promise<unknown>).catch(next);
      }
    } catch (err) {
      next(err);
    }
  };
}

/** Creates an Express Router that forwards async rejections to the central errorHandler. */
export function createAsyncRouter(): Router {
  const router = Router();
  const methods = ['get', 'post', 'put', 'patch', 'delete'] as const;
  for (const method of methods) {
    const original = router[method].bind(router) as (
      path: string,
      ...handlers: RequestHandler[]
    ) => Router;
    (router as unknown as Record<string, unknown>)[method] = (
      path: string,
      ...handlers: RequestHandler[]
    ): Router => {
      const wrapped = handlers.map((h) => (h.length === 4 ? h : wrapHandler(h)));
      return original(path, ...wrapped);
    };
  }
  return router;
}
