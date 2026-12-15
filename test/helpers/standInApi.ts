import type { AddressInfo } from "net"

// Test data: researcher R1 owns study S1, which has participants P1 and P2, activity A1 and sensor SEN1.
// Researcher R2 owns study S2, which has participant P9 and activity A2.
const types: Record<string, string> = {
  R1: "Researcher",
  R2: "Researcher",
  S1: "Study",
  S2: "Study",
  P1: "Participant",
  P2: "Participant",
  P9: "Participant",
  A1: "Activity",
  A2: "Activity",
  SEN1: "Sensor",
}
const owners: Record<string, string | null> = {
  R1: null,
  R2: null,
  S1: "R1",
  S2: "R2",
  P1: "S1",
  P2: "S1",
  P9: "S2",
  A1: "S1",
  A2: "S2",
  SEN1: "S1",
}

// Records every repository call except ownership lookups, so tests can check what reached the database.
export const repoCalls: { repo: string; method: string; args: any[] }[] = []

function standInRepository(repo: string, overrides: Record<string, Function> = {}) {
  return new Proxy(
    {},
    {
      get(_target, method) {
        if (typeof method !== "string" || method === "then") return undefined
        if (method in overrides) return overrides[method]
        return async (...args: any[]) => {
          repoCalls.push({ repo, method, args })
          return [{ standIn: repo }]
        }
      },
    }
  )
}

const typeRepository = standInRepository("Type", {
  _self_type: async (id: string) => types[id] ?? "__broken_id__",
  _owner: async (id: string) => {
    if (!(id in owners)) throw new Error("404.resource-not-found")
    return owners[id]
  },
})

export const bootstrapMock = {
  Repository: class {
    constructor() {
      return new Proxy(
        {},
        {
          get(_target, getter) {
            if (getter === "getTypeRepository") return () => typeRepository
            const repo = String(getter).replace(/^get(.*)Repository$/, "$1")
            return () => standInRepository(repo)
          },
        }
      )
    }
  },
  ApiResponseHeaders: {},
  MongoClientDB: {},
  RedisClient: undefined,
}

const users: Record<string, { origin: string | null; userType: string }> = {
  admin: { origin: null, userType: "admin" },
  R1: { origin: "R1", userType: "researcher" },
  R2: { origin: "R2", userType: "researcher" },
  P1: { origin: "P1", userType: "participant" },
  P2: { origin: "P2", userType: "participant" },
  P9: { origin: "P9", userType: "participant" },
}

// Signs the request in as the user named in the x-test-user header
export const authenticateSessionMock = {
  authenticateSession: (req: any, res: any, next: any) => {
    const user = users[req.get("x-test-user")]
    if (!user) return res.status(401).json({ error: "401.missing-credentials" })
    res.locals.actingUserContext = { user }
    next()
  },
  configureAuth: () => (_req: any, _res: any, next: any) => next(),
  AuthFlag: { allowMobileToken: "allowMobileToken", skipFullSetupCheck: "skipFullSetupCheck" },
}

// Starts the server's API routes on a free local port, with the same body parsing as app.ts.
export async function startApi() {
  const express = (await import("express")).default
  const { default: API } = await import("../../src/service")
  const app = express()
  app.use(express.json({ limit: "50mb", strict: false }))
  app.use(express.text())
  app.use("/", API)
  const server = app.listen(0, "127.0.0.1")
  await new Promise((resolve) => server.once("listening", resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  const query = async (user: string, expression: string) => {
    const res = await fetch(`${base}/`, {
      method: "POST",
      headers: { "content-type": "text/plain", "x-test-user": user },
      body: expression,
    })
    return { status: res.status, body: await res.json() }
  }
  const get = async (user: string, path: string) => {
    const res = await fetch(`${base}${path}`, { headers: { "x-test-user": user } })
    return { status: res.status, body: await res.json() }
  }
  const close = () => new Promise((resolve) => server.close(resolve))
  return { base, query, get, close }
}
