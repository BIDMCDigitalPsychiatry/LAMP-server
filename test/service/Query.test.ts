import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest"
import { repoCalls, startApi } from "../helpers/standInApi"

vi.mock("../../src/repository/Bootstrap", async () => (await import("../helpers/standInApi")).bootstrapMock)
vi.mock("../../src/middlewares/authenticateSession", async () => (await import("../helpers/standInApi")).authenticateSessionMock)
vi.mock("../../src/utils/auth", () => ({}))
vi.mock("../../src/utils/queue/Queue", () => ({ PubSubAPIListenerQueue: { add: () => {} }, BulkDataWriteQueue: { add: () => {} } }))
vi.mock("../../src/utils/PushNotificationAPI", async () => ({ PushNotificationAPI: (await import("express")).Router() }))

const REFUSED = "403.security-context-out-of-scope"
let api: Awaited<ReturnType<typeof startApi>>

beforeAll(async () => {
  api = await startApi()
})

afterAll(async () => {
  await api.close()
})

beforeEach(() => {
  repoCalls.length = 0
  vi.spyOn(console, "log").mockImplementation(() => {})
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

describe("query endpoint calls that leave the ID out", () => {
  const reads = [
    "$LAMP.Participant.list()",
    "$LAMP.Participant.list(null)",
    "$LAMP.Participant.list('')",
    "$LAMP.Participant.get()",
    "$LAMP.Activity.list()",
    "$LAMP.Activity.get()",
    "$LAMP.Sensor.list()",
    "$LAMP.Sensor.get()",
    "$LAMP.ActivityEvent.list()",
    "$LAMP.SensorEvent.list()",
    "$LAMP.Tag.list()",
    "$LAMP.Type.parent()",
  ]

  it("are refused for researchers and participants, before any data lookup", async () => {
    for (const user of ["R1", "P1"]) {
      for (const expression of reads) {
        const res = await api.query(user, expression)
        expect({ user, expression, ...res }).toEqual({ user, expression, status: 500, body: { error: REFUSED } })
      }
    }
    expect(repoCalls).toEqual([])
  })

  it("return no tag for researchers and participants", async () => {
    for (const user of ["R1", "P1"]) {
      expect(await api.query(user, "$LAMP.Tag.get($none, 'lamp.name')")).toEqual({ status: 200, body: null })
    }
    expect(repoCalls).toEqual([])
  })

  it("write nothing for researchers and participants", async () => {
    for (const user of ["R1", "P1"]) {
      expect((await api.query(user, "$LAMP.Tag.set($none, '*', 'lamp.dashboard.setting', 'changed')")).status).toBe(200)
      for (const expression of [
        "$LAMP.Participant.create($none, {})",
        "$LAMP.Activity.create($none, {})",
        "$LAMP.Sensor.create($none, {})",
        "$LAMP.ActivityEvent.create($none, {})",
        "$LAMP.SensorEvent.create($none, {})",
      ]) {
        expect((await api.query(user, expression)).body).toEqual({ error: REFUSED })
      }
    }
    expect(repoCalls).toEqual([])
  })

  it("still work for admins", async () => {
    const res = await api.query("admin", "$LAMP.Participant.list()")
    expect(res.status).toBe(200)
    expect(repoCalls).toEqual([{ repo: "Participant", method: "_select", args: [undefined, true] }])
  })
})

describe("query endpoint calls that name an ID", () => {
  it("still work for the owner", async () => {
    expect((await api.query("R1", "$LAMP.Participant.list('S1')")).status).toBe(200)
    expect((await api.query("P1", "$LAMP.ActivityEvent.list('P1')")).status).toBe(200)
    expect((await api.query("P1", "$LAMP.Activity.get('A1')")).status).toBe(200)
  })

  it("are refused for anyone else", async () => {
    expect((await api.query("R2", "$LAMP.Participant.list('S1')")).body).toEqual({ error: REFUSED })
    expect((await api.query("P2", "$LAMP.ActivityEvent.list('P1')")).body).toEqual({ error: REFUSED })
  })
})

describe("spec reads", () => {
  it("work for any signed-in user without an ID", async () => {
    for (const user of ["R1", "P1"]) {
      expect((await api.query(user, "$LAMP.ActivitySpec.list()")).status).toBe(200)
      expect((await api.query(user, "$LAMP.SensorSpec.list()")).status).toBe(200)
      expect((await api.query(user, "$LAMP.ActivitySpec.get('lamp.survey')")).status).toBe(200)
    }
  })
})
