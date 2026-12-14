import { body } from "express-validator"

// Names can be any printable text except < and >
const NAME_PATTERN = /^[^<>\p{Cc}]+$/u
const NAME_MESSAGE = "Name can't contain < or > or line breaks"

const credentialValidationRules = () => [
  body("access_key")
    .trim()
    .notEmpty()
    .withMessage("Email is required")
    .isLength({ max: 50 })
    .withMessage("Email must be less than 50 characters")
    .isEmail()
    .withMessage("Invalid email address"),
  body("description")
    .trim()
    .notEmpty()
    .withMessage("Name is required")
    .isLength({ max: 200 })
    .withMessage("Name must be less than 200 characters")
    .matches(NAME_PATTERN)
    .withMessage(NAME_MESSAGE),
  body("secret_key")
    .trim()
    .notEmpty()
    .withMessage("password is required")
    .isLength({ min: 6, max: 50 })
    .withMessage("Password must be 6–50 characters long"),
]

const inputValidationRules = () => [
  body("name")
    .trim()
    .isLength({ max: 200 })
    .withMessage("Name must be less than 200 characters")
    .matches(NAME_PATTERN)
    .withMessage(NAME_MESSAGE),
]

const sensorValidationRules = () => [
  body("name")
    .trim()
    .isLength({ max: 200 })
    .withMessage("Name must be less than 200 characters")
    .matches(NAME_PATTERN)
    .withMessage(NAME_MESSAGE),
  body("spec").trim().isLength({ max: 50 }).withMessage("spec must be less than 50 characters"),
  body("id").trim().isLength({ max: 50 }).withMessage("Id must be less than 50 characters"),
]

const activityValidationRules = () => [
  body("name")
    .trim()
    .isLength({ max: 200 })
    .withMessage("Name must be less than 200 characters")
    .matches(NAME_PATTERN)
    .withMessage(NAME_MESSAGE),
  body("spec").trim().isLength({ max: 50 }).withMessage("spec must be less than 50 characters"),
  body("id").trim().isLength({ max: 50 }).withMessage("Id must be less than 50 characters"),
]

const activitySpecValidationRules = () => [
  body("name")
    .trim()
    .isLength({ max: 200 })
    .withMessage("Name must be less than 200 characters")
    .matches(NAME_PATTERN)
    .withMessage(NAME_MESSAGE),
  body("description").trim().isLength({ max: 50 }).withMessage("decription must be less than 50 characters"),
  body("executable").trim().isLength({ max: 50 }).withMessage("executable must be less than 50 characters"),
]

module.exports = {
  credentialValidationRules,
  inputValidationRules,
  sensorValidationRules,
  activityValidationRules,
  activitySpecValidationRules,
}
