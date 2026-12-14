const { validationResult } = require("express-validator")
import { Request, Response, NextFunction } from "express"

const validateRequest = (req: Request, res: Response, next: NextFunction) => {
  const errors = validationResult(req)
  if (!errors.isEmpty()) {
    const extractedErrors = errors.array().map((err: any) => ({
      field: err.param,
      message: err.msg,
    }))
    return res.status(400).json({
      // Same field as other API errors, which is what the dashboard checks
      error: extractedErrors.map((e: any) => e.message).join(" "),
      status: "error",
      errors: extractedErrors,
    })
  }
  next()
}

module.exports = {
  validateRequest,
}
