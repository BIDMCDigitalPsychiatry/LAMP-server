import { describe, it, expect, vi, beforeEach } from "vitest"

// Test data: P1 and A1 are in study S1 (researcher R1). A1 has one participant-readable tag and one researcher-only tag.
const db = vi.hoisted(() => {
  const types: Record<string, string> = { R1: "Researcher", S1: "Study", P1: "Participant", A1: "Activity" }
  const owners: Record<string, string | null> = { R1: null, S1: "R1", P1: "S1", A1: "S1" }
  const tags: Record<string, string> = {
    "lamp.dashboard.activity_details": "details",
    "team.report.html": "<html>researcher only</html>",
  }
  return {
    _self_type: async (id: string) => types[id] ?? "__broken_id__",
    _owner: async (id: string) => {
      if (!(id in owners)) throw new Error("404.resource-not-found")
      return owners[id]
    },
    _get: vi.fn(async (_mode: string, _id: string, key: string) => tags[key]),
  }
})

vi.mock("../../src/repository/Bootstrap", () => ({
  Repository: class {
    getTypeRepository() {
      return db
    }
  },
  ApiResponseHeaders: {},
  MongoClientDB: {},
}))
vi.mock("../../src/utils/queue/Queue", () => ({ PubSubAPIListenerQueue: {} }))
vi.mock("../../src/middlewares/authenticateSession", () => ({ authenticateSession: vi.fn() }))
vi.mock("../../src/utils/auth", () => ({}))
vi.mock("../../src/utils/PushNotificationAPI", () => ({}))

// Defines Number.parse, as the server does at startup.
import "../../src/utils"
import { TypeService } from "../../src/service/TypeService"

const participant = { user: { origin: "P1", userType: "participant" } } as any
const REFUSED = "403.security-context-out-of-scope"

beforeEach(() => {
  delete process.env.ALLOW_SIBLING_PERMISSIONS
  delete process.env.PARTICIPANT_READABLE_ACTIVITY_TAGS
  db._get.mockClear()
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

describe("TypeService.get for a participant on their study's activity", () => {
  it("returns an allowed tag", async () => {
    await expect(TypeService.get(participant, "A1", "lamp.dashboard.activity_details")).resolves.toBe("details")
  })

  it("refuses a researcher-only tag without reading it", async () => {
    await expect(TypeService.get(participant, "A1", "team.report.html")).rejects.toThrow(REFUSED)
    expect(db._get).not.toHaveBeenCalled()
  })

  it("refuses a read with no key without reading anything", async () => {
    await expect(TypeService.get(participant, "A1", undefined as any)).rejects.toThrow(REFUSED)
    expect(db._get).not.toHaveBeenCalled()
  })
})
