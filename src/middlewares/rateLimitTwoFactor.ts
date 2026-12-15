import { Request, Response } from "express"
import { rateLimit } from "express-rate-limit"

// Counts per signed-in user, not per IP address, so people on a shared network don't share a limit.
const perUser = (req: Request, res: Response) => res.locals.actingUserContext.user.id

const fifteenMinutes = 15 * 60 * 1000

// Each send emails a new code, so sends are limited. Setup and resend share this limit.
export const twoFactorSendLimit = rateLimit({
  windowMs: fifteenMinutes,
  limit: 10,
  keyGenerator: perUser,
  message: { error: "429.too-many-requests" },
  validate: { xForwardedForHeader: false },
})

// Only wrong codes count, so nobody can guess a 6-digit code by trying many.
export const twoFactorVerifyLimit = rateLimit({
  windowMs: fifteenMinutes,
  limit: 10,
  keyGenerator: perUser,
  skipSuccessfulRequests: true,
  message: { error: "429.too-many-requests" },
  validate: { xForwardedForHeader: false },
})
