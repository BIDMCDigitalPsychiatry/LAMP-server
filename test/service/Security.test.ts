import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from "vitest"

// Replaces the database lookups that _authorize uses, and behaves like the Mongo TypeRepository.
const db = vi.hoisted(() => {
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
    FLAKY: "Participant",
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
    FLAKY: "S2",
  }
  return {
    _self_type: async (id: string) => {
      if (id === "FLAKY") throw new Error("lookup failed")
      return types[id] ?? "__broken_id__"
    },
    _owner: async (id: string) => {
      if (!(id in owners)) throw new Error("404.resource-not-found")
      return owners[id]
    },
  }
})

vi.mock("../../src/repository/Bootstrap", () => ({
  Repository: class {
    getTypeRepository() {
      return db
    }
  },
  MongoClientDB: {},
}))
vi.mock("../../src/utils/auth", () => ({}))
vi.mock("../../src/middlewares/authenticateSession", () => ({}))

import { _authorize, ApiKeyAccessLevels } from "../../src/service/Security"

type Rule = "self" | "sibling" | "parent"
const ALL: Rule[] = ["self", "sibling", "parent"]
const DEFAULT_TAGS = [
  "lamp.dashboard.activity_details",
  "lamp.dashboard.survey_description",
  "lamp.dashboard.percentage_settings",
]

const admin = (apiKey?: object) => ({ user: { origin: null, userType: "admin" }, apiKey } as any)
const researcher = (id: string, apiKey?: object) => ({ user: { origin: id, userType: "researcher" }, apiKey } as any)
const participant = (id: string, apiKey?: object) => ({ user: { origin: id, userType: "participant" }, apiKey } as any)
const KEY = { id: "key" }

const REFUSED = "403.security-context-out-of-scope"
const ENV_KEYS = ["ALLOW_SIBLING_PERMISSIONS", "PARTICIPANT_READABLE_ACTIVITY_TAGS"]
let savedEnv: Record<string, string | undefined>
let warn: MockInstance<typeof console.warn>

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]))
  ENV_KEYS.forEach((k) => delete process.env[k])
  warn = vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  ENV_KEYS.forEach((k) => (savedEnv[k] === undefined ? delete process.env[k] : (process.env[k] = savedEnv[k])))
  vi.restoreAllMocks()
})

describe("API key access levels", () => {
  it("NONE refuses every API key, including an admin's", async () => {
    await expect(_authorize(admin(KEY), [], null, ApiKeyAccessLevels.NONE)).rejects.toThrow(REFUSED)
    await expect(_authorize(researcher("R1", KEY), ALL, "S1", ApiKeyAccessLevels.NONE)).rejects.toThrow(REFUSED)
    await expect(_authorize(participant("P1", KEY), ALL, "P1", ApiKeyAccessLevels.NONE)).rejects.toThrow(REFUSED)
  })

  it("is the default when no level is given", async () => {
    await expect(_authorize(participant("P1", KEY), ALL, "P1")).rejects.toThrow(REFUSED)
  })

  it("SYSTEM_ADMIN allows only admin keys", async () => {
    await expect(_authorize(admin(KEY), [], null, ApiKeyAccessLevels.SYSTEM_ADMIN)).resolves.toBeNull()
    await expect(_authorize(researcher("R1", KEY), ALL, "S1", ApiKeyAccessLevels.SYSTEM_ADMIN)).rejects.toThrow(REFUSED)
  })

  it("RESEARCHER allows researcher keys and refuses participant keys", async () => {
    await expect(_authorize(researcher("R1", KEY), ALL, "S1", ApiKeyAccessLevels.RESEARCHER)).resolves.toBe("R1")
    await expect(_authorize(participant("P1", KEY), ALL, "P1", ApiKeyAccessLevels.RESEARCHER)).rejects.toThrow(REFUSED)
  })

  it("STANDARD allows any key, and the normal rules still apply", async () => {
    await expect(_authorize(participant("P1", KEY), ALL, "P1", ApiKeyAccessLevels.STANDARD)).resolves.toBe("P1")
    await expect(_authorize(participant("P1", KEY), ALL, "P2", ApiKeyAccessLevels.STANDARD)).rejects.toThrow(REFUSED)
  })

  it("does not restrict signed-in sessions", async () => {
    await expect(_authorize(participant("P1"), ALL, "P1", ApiKeyAccessLevels.NONE)).resolves.toBe("P1")
  })
})

describe("admin-only checks", () => {
  it("allows an admin", async () => {
    await expect(_authorize(admin(), [], null)).resolves.toBeNull()
  })

  it("refuses researchers and participants", async () => {
    await expect(_authorize(researcher("R1"), [], null)).rejects.toThrow(REFUSED)
    await expect(_authorize(participant("P1"), [], null)).rejects.toThrow(REFUSED)
  })
})

describe("requests that name no object", () => {
  it("are refused for researchers and participants", async () => {
    for (const caller of [researcher("R1"), participant("P1")]) {
      for (const object of [undefined, null, ""]) {
        await expect(_authorize(caller, ALL, object)).rejects.toThrow(REFUSED)
        await expect(_authorize(caller, ["self", "parent"], object)).rejects.toThrow(REFUSED)
      }
    }
  })

  it("are still allowed for an admin", async () => {
    await expect(_authorize(admin(), ALL, undefined)).resolves.toBeNull()
  })

  it("are allowed for any signed-in user when the check says so", async () => {
    await expect(_authorize(researcher("R1"), ALL, undefined, ApiKeyAccessLevels.NONE, { anyUser: true })).resolves.toBe("R1")
    await expect(_authorize(participant("P1"), ALL, undefined, ApiKeyAccessLevels.NONE, { anyUser: true })).resolves.toBe("P1")
  })

  it("still apply the API key level when open to any user", async () => {
    const anyUser = { anyUser: true }
    await expect(_authorize(researcher("R1", KEY), ALL, undefined, ApiKeyAccessLevels.RESEARCHER, anyUser)).resolves.toBe("R1")
    await expect(_authorize(participant("P1", KEY), ALL, undefined, ApiKeyAccessLevels.RESEARCHER, anyUser)).rejects.toThrow(
      REFUSED
    )
  })
})

describe('"me"', () => {
  it("means the caller's own ID", async () => {
    await expect(_authorize(participant("P1"), ["self"], "me")).resolves.toBe("P1")
    await expect(_authorize(researcher("R1"), ["self"], "me")).resolves.toBe("R1")
  })

  it("is an error for an admin", async () => {
    await expect(_authorize(admin(), ["self"], "me")).rejects.toThrow("400.context-substitution-failed")
  })
})

describe("ownership", () => {
  it("lets a researcher reach their studies, participants and activities", async () => {
    await expect(_authorize(researcher("R1"), ALL, "S1")).resolves.toBe("R1")
    await expect(_authorize(researcher("R1"), ALL, "P1")).resolves.toBe("R1")
    await expect(_authorize(researcher("R1"), ALL, "A1")).resolves.toBe("R1")
  })

  it("refuses another researcher's studies and participants", async () => {
    await expect(_authorize(researcher("R1"), ALL, "S2")).rejects.toThrow(REFUSED)
    await expect(_authorize(researcher("R1"), ALL, "P9")).rejects.toThrow(REFUSED)
  })

  it("does not apply when only self is allowed", async () => {
    await expect(_authorize(researcher("R1"), ["self"], "P1")).rejects.toThrow(REFUSED)
  })

  it("lets participants reach themselves", async () => {
    await expect(_authorize(participant("P1"), ALL, "P1")).resolves.toBe("P1")
  })

  it("answers 404 for an ID that doesn't exist", async () => {
    await expect(_authorize(researcher("R1"), ALL, "missing")).rejects.toThrow("404.resource-not-found")
  })
})

describe("sibling rule (off by default)", () => {
  it("refuses a participant reaching another participant in the same study", async () => {
    await expect(_authorize(participant("P1"), ALL, "P2")).rejects.toThrow(REFUSED)
  })

  it("refuses a researcher reaching another researcher", async () => {
    await expect(_authorize(researcher("R1"), ALL, "R2")).rejects.toThrow(REFUSED)
  })

  it("refuses a participant reaching their study's sensors", async () => {
    await expect(_authorize(participant("P1"), ALL, "SEN1")).rejects.toThrow(REFUSED)
  })

  it("refuses a participant reaching their study's activities outside the read rule", async () => {
    await expect(_authorize(participant("P1"), ALL, "A1")).rejects.toThrow(REFUSED)
  })

  it('only comes back with ALLOW_SIBLING_PERMISSIONS set to exactly "true"', async () => {
    process.env.ALLOW_SIBLING_PERMISSIONS = "1"
    await expect(_authorize(participant("P1"), ALL, "P2")).rejects.toThrow(REFUSED)
    process.env.ALLOW_SIBLING_PERMISSIONS = "true"
    await expect(_authorize(participant("P1"), ALL, "P2")).resolves.toBe("P1")
    await expect(_authorize(researcher("R1"), ALL, "R2")).resolves.toBe("R1")
    await expect(_authorize(participant("P1"), ALL, "P9")).rejects.toThrow(REFUSED)
  })
})

describe("participant activity reads", () => {
  const read = { participantActivityRead: "activity" as const }
  const tagRead = { participantActivityRead: "tag" as const }

  it("lets a participant read an activity in their own study", async () => {
    await expect(_authorize(participant("P1"), ALL, "A1", ApiKeyAccessLevels.STANDARD, read)).resolves.toBe("P1")
  })

  it("refuses an activity in another study", async () => {
    await expect(_authorize(participant("P1"), ALL, "A2", ApiKeyAccessLevels.STANDARD, read)).rejects.toThrow(REFUSED)
  })

  it("only applies to activities", async () => {
    await expect(_authorize(participant("P1"), ALL, "P2", ApiKeyAccessLevels.STANDARD, read)).rejects.toThrow(REFUSED)
    await expect(_authorize(participant("P1"), ALL, "SEN1", ApiKeyAccessLevels.STANDARD, read)).rejects.toThrow(REFUSED)
  })

  it("gives researchers nothing extra", async () => {
    await expect(_authorize(researcher("R2"), ALL, "A1", ApiKeyAccessLevels.STANDARD, read)).rejects.toThrow(REFUSED)
  })

  it("allows the default tags and refuses others", async () => {
    for (const tagKey of DEFAULT_TAGS) {
      await expect(
        _authorize(participant("P1"), ALL, "A1", ApiKeyAccessLevels.STANDARD, { ...tagRead, tagKey })
      ).resolves.toBe("P1")
    }
    await expect(
      _authorize(participant("P1"), ALL, "A1", ApiKeyAccessLevels.STANDARD, { ...tagRead, tagKey: "team.report.html" })
    ).rejects.toThrow(REFUSED)
  })

  it("refuses a tag read with no key", async () => {
    await expect(_authorize(participant("P1"), ALL, "A1", ApiKeyAccessLevels.STANDARD, tagRead)).rejects.toThrow(
      REFUSED
    )
    await expect(
      _authorize(participant("P1"), ALL, "A1", ApiKeyAccessLevels.STANDARD, { ...tagRead, tagKey: "" })
    ).rejects.toThrow(REFUSED)
  })

  it("uses PARTICIPANT_READABLE_ACTIVITY_TAGS in place of the defaults", async () => {
    process.env.PARTICIPANT_READABLE_ACTIVITY_TAGS = " team.custom.key , lamp.dashboard.activity_details ,"
    const tag = (tagKey: string) =>
      _authorize(participant("P1"), ALL, "A1", ApiKeyAccessLevels.STANDARD, { ...tagRead, tagKey })
    await expect(tag("team.custom.key")).resolves.toBe("P1")
    await expect(tag("lamp.dashboard.activity_details")).resolves.toBe("P1")
    await expect(tag("lamp.dashboard.survey_description")).rejects.toThrow(REFUSED)
  })

  it("allows no tags when PARTICIPANT_READABLE_ACTIVITY_TAGS is empty", async () => {
    process.env.PARTICIPANT_READABLE_ACTIVITY_TAGS = ""
    await expect(
      _authorize(participant("P1"), ALL, "A1", ApiKeyAccessLevels.STANDARD, { ...tagRead, tagKey: DEFAULT_TAGS[0] })
    ).rejects.toThrow(REFUSED)
    await expect(_authorize(participant("P1"), ALL, "A1", ApiKeyAccessLevels.STANDARD, read)).resolves.toBe("P1")
  })
})

describe("refusal logging", () => {
  const logged = () => warn.mock.calls.map((call) => String(call[0]))

  it("logs one line per refusal with types and IDs only", async () => {
    await expect(_authorize(participant("P1"), ALL, "P2")).rejects.toThrow(REFUSED)
    expect(logged()).toHaveLength(1)
    const line = logged()[0]
    expect(line.startsWith("[authorize] refused ")).toBe(true)
    expect(JSON.parse(line.slice("[authorize] refused ".length))).toEqual({
      reason: "no-matching-rule",
      caller: "participant",
      callerId: "P1",
      object: "Participant",
      objectId: "P2",
      rules: ALL,
    })
  })

  it("names refusals for a missing object", async () => {
    await expect(_authorize(participant("P1"), ALL, undefined)).rejects.toThrow(REFUSED)
    expect(logged()).toHaveLength(1)
    expect(JSON.parse(logged()[0].slice("[authorize] refused ".length))).toMatchObject({
      reason: "no-object",
      object: "none",
      objectId: null,
    })
  })

  it("names API key refusals", async () => {
    await expect(_authorize(participant("P1", KEY), ALL, "P1", ApiKeyAccessLevels.RESEARCHER)).rejects.toThrow(REFUSED)
    expect(logged()).toHaveLength(1)
    expect(logged()[0]).toContain('"reason":"api-key-level"')
  })

  it("logs nothing for allowed requests", async () => {
    await _authorize(participant("P1"), ALL, "P1")
    await _authorize(researcher("R1"), ALL, "P1")
    await _authorize(admin(), [], null)
    expect(logged()).toHaveLength(0)
  })

  it("never changes the outcome when logging fails", async () => {
    await expect(_authorize(participant("P1"), ALL, "FLAKY")).rejects.toThrow(REFUSED)
  })
})
