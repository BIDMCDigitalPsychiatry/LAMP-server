import { describe, it, expect } from "vitest"

// Needs a real database, so it only runs when DB is set
describe.skipIf(!process.env.DB)("Bootstrap", () => {
  it("creates an admin credential if one does not exist", async () => {
    const { Bootstrap, MongoClientDB } = await import("../../src/repository/Bootstrap")
    await Bootstrap()
    const data = await MongoClientDB.collection("credential")
      .find({ _deleted: false, origin: null, access_key: "admin" })
      .maxTimeMS(60000)
      .toArray()
    expect(data).toHaveLength(1)
  })
})
