import express, { Application, response } from "express"
import cors from "cors"
import morgan from "morgan"
import API from "./service"
import { applySentryForExpress, reportServerErrorResponses } from "./utils/sentry"
import { authenticateSession } from "./middlewares/authenticateSession"
import { getConfiguredOAuthOptions } from "./utils/oauthConfiguration"

var cookieParser = require("cookie-parser")

const app: Application = express()

reportServerErrorResponses(app)

app.use(cookieParser())

app.set("json spaces", 2)
app.use(express.json({ limit: "50mb", strict: false }))
app.use(express.text())

const allowedOrigins = [
      "https://dashboard.dev.lamp.digital",
      "https://dashboard-staging.lamp.digital",
      "https://dashboard.lamp.digital",
      "https://lamp-dashboard.zcodemo.com",
      "https://lamp-secdash.zcodemo.com",
]
if (process.env.DASHBOARD_URL) {
  allowedOrigins.push(process.env.DASHBOARD_URL)
}
app.use(
  cors({
    origin: allowedOrigins,
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"],
    allowedHeaders: [
      "Accept",
      "Access-Control-Allow-Headers",
      "Access-Control-Allow-Origin",
      "Api-Key",
      "Attribution",
      "Content-Range",
      "Content-Type",
      "Geo-Token",
      "Origin",
      "Session-Key",
      "Timestamp",
      "X-Content-Range",
      "X-Forwarded-For",
      "X-Requested-With",
      "Device-Type",
      "App-Type",
      "authorization",
      "Cookie"
    ],
    preflightContinue: false,
    optionsSuccessStatus: 204,
    maxAge: 86400, // Access-Control-Max-Age is 24 hours
  })
)
// One-time login tokens appear in URLs, so the access log hides them.
morgan.token("safe-url", (req: any) => (req.originalUrl || req.url).replace(/(\/one-time-token\/)[^/?#]+/, "$1[redacted]"))
app.use(morgan(":method :safe-url :status - :response-time ms"))
app.use(express.urlencoded({ extended: true }))

// Auth utility routes
app.get("/is-authenticated", authenticateSession, (req, res) => {res.json({message: "ok"})})

app.get("/server-info", (req, res) => {
  // Returns information about the server that should be available to unauthenticated users
  const configuredOAuth = getConfiguredOAuthOptions()
  const configuredProviders = Object.keys(configuredOAuth)
  const responseBody = {
    authScheme: "session",
    configuredProviders: configuredProviders
  }

  res.json(responseBody)
})

// Establish the API router, as well as a few individual utility routes.
app.use("/", API)
app.get(["/favicon.ico", "/service-worker.js"], (req, res) => res.status(204))
app.all("*", (req, res) => res.status(404).json({ message: "404.api-endpoint-unimplemented" }))

applySentryForExpress(app)

export default app
