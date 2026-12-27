import * as Sentry from "@sentry/node"
import { Application, NextFunction, Request, Response } from "express"

const { SENTRY_DSN, SENTRY_ENV, ORG_OPENCONTAINERS_IMAGE_VERSION, ORG_OPENCONTAINERS_IMAGE_REVISION } = process.env

// Images built from a bare sha are labelled with the version "unknown", so identify those by their revision instead.
const release =
  ORG_OPENCONTAINERS_IMAGE_VERSION && ORG_OPENCONTAINERS_IMAGE_VERSION !== "unknown"
    ? ORG_OPENCONTAINERS_IMAGE_VERSION
    : ORG_OPENCONTAINERS_IMAGE_REVISION

if (!!SENTRY_DSN) {
  Sentry.init({
    dsn: SENTRY_DSN,
    environment: SENTRY_ENV || undefined,
    release: release || undefined,

    // Requests carry credentials and participant data. `sendDefaultPii: false` alone still sends the Authorization,
    // Cookie and Api-Key headers and the request body, so request data is turned off explicitly. The method is kept.
    sendDefaultPii: false,
    integrations: [
      Sentry.httpIntegration({ maxIncomingRequestBodySize: "none" }),
      Sentry.requestDataIntegration({
        include: { cookies: false, data: false, headers: false, ip: false, query_string: false, url: false },
      }),
    ],
    // Sentry names the transaction after the raw path, which can contain participant IDs and one-time login tokens.
    beforeSend: (event) => {
      delete event.transaction
      return event
    },
    // Breadcrumbs copy console output and outgoing URLs, either of which can contain participant data or secrets.
    maxBreadcrumbs: 0,
    // Don't add Sentry's tracing headers to requests made to other services.
    tracePropagationTargets: [],
  })
  console.log("Sentry initialized")
}

// Most routes catch their own errors and respond with a 5xx, so those errors never reach the Express error handler.
// Report the response itself, by route pattern. The error text is left out because it can contain participant data.
// Must be applied before the routes.
export function reportServerErrorResponses(app: Application) {
  if (!SENTRY_DSN) return

  app.use((req: Request, res: Response, next: NextFunction) => {
    res.on("finish", () => {
      // res.sentry is set when the Express error handler has already reported this error.
      if (res.statusCode < 500 || (res as any).sentry) return
      const route = `${req.method} ${req.route ? req.baseUrl + req.route.path : "(unknown route)"}`
      Sentry.captureMessage(`${route} responded with ${res.statusCode}`, {
        level: "error",
        tags: { route, status_code: res.statusCode },
        fingerprint: ["server-error-response", route, String(res.statusCode)],
      })
    })
    next()
  })
}

// Must be applied after the routes.
export function applySentryForExpress(app: Application) {
  if (!SENTRY_DSN) return

  Sentry.setupExpressErrorHandler(app)

  app.use(function onError(err: any, req: Request, res: Response, next: NextFunction) {
    // Leave client errors, such as malformed JSON, to Express so they keep their 4xx status.
    const status = err?.status ?? err?.statusCode
    if (res.headersSent || (status >= 400 && status < 500)) return next(err)

    res.statusCode = 500
    res.end((res as any).sentry + "\n") // res.sentry is the sentry error id
  })
}
