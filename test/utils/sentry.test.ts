import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest"
import http from "http"
import type { AddressInfo } from "net"
import zlib from "zlib"
import express from "express"

const SECRET = "do-not-send"
const events: any[] = []
let sentryStandIn: http.Server
let server: http.Server
let Sentry: typeof import("@sentry/node")
let baseUrl: string

const listen = (s: http.Server) =>
  new Promise<number>((resolve) => s.listen(0, "127.0.0.1", () => resolve((s.address() as AddressInfo).port)))

beforeAll(async () => {
  // Stands in for Sentry and records each event it receives.
  sentryStandIn = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on("data", (chunk) => chunks.push(chunk))
    req.on("end", () => {
      const raw = Buffer.concat(chunks)
      const lines = (req.headers["content-encoding"] === "gzip" ? zlib.gunzipSync(raw) : raw).toString().split("\n")
      for (let i = 1; i + 1 < lines.length; i += 2) {
        if (JSON.parse(lines[i]).type === "event") events.push(JSON.parse(lines[i + 1]))
      }
      res.end("{}")
    })
  })
  const sentryPort = await listen(sentryStandIn)

  vi.stubEnv("SENTRY_DSN", `http://key@127.0.0.1:${sentryPort}/1`)
  vi.stubEnv("SENTRY_ENV", "test")
  vi.stubEnv("ORG_OPENCONTAINERS_IMAGE_VERSION", "unknown")
  vi.stubEnv("ORG_OPENCONTAINERS_IMAGE_REVISION", "abc123")
  vi.spyOn(console, "log").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})

  const { applySentryForExpress, reportServerErrorResponses } = await import("../../src/utils/sentry")
  Sentry = await import("@sentry/node")

  const app = express()
  reportServerErrorResponses(app)
  app.use(express.json())
  app.post("/throws/:id", (req, res) => {
    console.log(`log output ${SECRET}`)
    throw new Error("thrown by a route")
  })
  app.post("/handled/:id", (req, res) => {
    res.status(500).json({ error: `failed for ${SECRET}` })
  })
  app.post("/forbidden", (req, res) => {
    res.status(403).json({ error: "403.security-context-out-of-scope" })
  })
  applySentryForExpress(app)
  server = http.createServer(app)
  baseUrl = `http://127.0.0.1:${await listen(server)}`
})

afterAll(async () => {
  await Sentry.close(2000)
  server.close()
  sentryStandIn.close()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

beforeEach(() => {
  events.length = 0
})

async function post(path: string, body = JSON.stringify({ password: SECRET })) {
  const res = await fetch(`${baseUrl}${path}?key=${SECRET}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Basic ${SECRET}`,
      Cookie: `session=${SECRET}`,
      "Api-Key": SECRET,
      "X-Forwarded-For": SECRET,
    },
    body,
  })
  const text = await res.text()
  await Sentry.flush(2000)
  return { status: res.status, text }
}

describe("Sentry reporting", () => {
  it("reports a thrown error once and responds with its event ID", async () => {
    const res = await post(`/throws/${SECRET}`)
    expect(res.status).toBe(500)
    expect(events).toHaveLength(1)
    expect(res.text.trim()).toBe(events[0].event_id)
    expect(events[0].exception.values[0].value).toBe("thrown by a route")
    expect(events[0]).toMatchObject({ environment: "test", release: "abc123" })
  })

  it("sends no request data or log output with a thrown error", async () => {
    await post(`/throws/${SECRET}`)
    expect(events).toHaveLength(1)
    expect(JSON.stringify(events[0])).not.toContain(SECRET)
  })

  it("reports a 500 that the route handled itself, by route pattern and without its text", async () => {
    const res = await post(`/handled/${SECRET}`)
    expect(res.text).toBe(JSON.stringify({ error: `failed for ${SECRET}` }))
    expect(events).toHaveLength(1)
    expect(events[0].message).toBe("POST /handled/:id responded with 500")
    expect(JSON.stringify(events[0])).not.toContain(SECRET)
  })

  it("keeps malformed JSON a 400 and doesn't report it", async () => {
    expect((await post("/throws/1", "{")).status).toBe(400)
    expect(events).toHaveLength(0)
  })

  it("doesn't report a permission refusal", async () => {
    expect((await post("/forbidden")).status).toBe(403)
    expect(events).toHaveLength(0)
  })
})
