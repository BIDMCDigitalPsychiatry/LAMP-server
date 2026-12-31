import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest"
import { repoCalls, startApi } from "../helpers/standInApi"

vi.mock("../../src/repository/Bootstrap", async () => (await import("../helpers/standInApi")).bootstrapMock)
vi.mock("../../src/middlewares/authenticateSession", async () => (await import("../helpers/standInApi")).authenticateSessionMock)
vi.mock("../../src/utils/auth", () => ({}))
vi.mock("../../src/utils/queue/Queue", () => ({ PubSubAPIListenerQueue: { add: () => {} }, BulkDataWriteQueue: { add: () => {} } }))
vi.mock("../../src/utils/PushNotificationAPI", async () => ({ PushNotificationAPI: (await import("express")).Router() }))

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

describe("listing participants by activity or sensor", () => {
  it("gives a researcher the participants in that activity's or sensor's study", async () => {
    expect((await api.get("R1", "/activity/A1/participant")).status).toBe(200)
    expect((await api.get("R1", "/sensor/SEN1/participant")).status).toBe(200)
    expect(repoCalls).toEqual([
      { repo: "Participant", method: "_select", args: ["S1", true] },
      { repo: "Participant", method: "_select", args: ["S1", true] },
    ])
  })

  it("refuses a participant passing their own ID", async () => {
    expect((await api.get("P1", "/activity/P1/participant")).status).toBe(403)
    expect((await api.get("P1", "/sensor/P1/participant")).status).toBe(403)
    expect((await api.query("P1", "$LAMP.Participant.list('P1', true)")).body).toEqual({
      error: "403.invalid-sibling-ownership",
    })
    expect(repoCalls).toEqual([])
  })

  it("refuses a participant or another researcher passing the activity", async () => {
    expect((await api.get("P1", "/activity/A1/participant")).status).toBe(403)
    expect((await api.get("R2", "/activity/A1/participant")).status).toBe(403)
    expect(repoCalls).toEqual([])
  })
})
