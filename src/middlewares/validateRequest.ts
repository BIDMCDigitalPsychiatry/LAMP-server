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
      // The dashboard reads the "error" field, as it does for other API errors.
      error: extractedErrors.map((e: any) => e.message).join(" "),
      status: "error",
      errors: extractedErrors,
    })
  }
  next()
}

export { validateRequest }
