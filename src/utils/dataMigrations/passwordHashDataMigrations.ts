import { auth, Decrypt } from "../auth"
import { MongoClientDB } from "../../repository/Bootstrap";

async function passwordMigration() {
    const accountCollection = await MongoClientDB.collection("account")

    // Temporarily save the old encrypted password
    await accountCollection.updateMany(
        { providerId: 'credential', passwordHashedAt: { $exists: false } },
        [{ $set: { legacyPassword: "$password" } }]
    )

    const toUpdate = await accountCollection.aggregate([
        { $match: { providerId: "credential", passwordHashedAt: { $exists: false } } },
        { $match: { $expr: { $eq: ["$password", "$legacyPassword"] } } },
    ]).toArray()

    const internalAdapter = (await auth.$context).internalAdapter
    const hashPassword = (await auth.$context).password.hash

    const succeeded: any = []
    const failed: any = []

    for (let account of toUpdate) {
        if (!account.legacyPassword) { continue }
        const decrypted: any = Decrypt(account.legacyPassword, "AES256")
        if (decrypted) {
            try {
                await internalAdapter.updatePassword(account.userId, await hashPassword(decrypted))
                await accountCollection.updateOne({ _id: account._id }, { $set: { passwordHashedAt: new Date() } })
                succeeded.push(account._id)
            } catch (e) {
                failed.push(account._id)
            }
        } else {
            failed.push(account._id)
        }
    }

    console.log(`Hashed passwords for ${succeeded.length} accounts.`)
    if (failed.length) {
        console.log(`Failed to hash passwords the following ${failed.length} accounts: `)
        console.log(failed)
    }
}


export const passwordHashMigration = {
    run: passwordMigration,
    mayRun: () => {return process.env.USE_LEGACY_PASSWORD_HASHING !== "true"},
    mayNotRunReason: "Set USE_LEGACY_PASSWORD_HASHING=false in your environment to run this migration.",
}

export const clearLegacyPasswordsMigration = {
    run: async function () {
        const accountCollection = await MongoClientDB.collection("account")
        const updateResult = await accountCollection.updateMany(
            { providerId: "credential", legacyPassword: { $exists: true }, passwordHashedAt: { $exists: true } },
            [{ $unset: "legacyPassword" }]
        )
        console.log(`Cleared legacy passwords for ${updateResult?.modifiedCount} accounts.`)
    },
    mayRun: () => {return process.env.RUN_DESTRUCTIVE_UPGRADE_STEPS === "true"},
    mayNotRunReason: "This data migration deletes legacy passwords permanently. Set RUN_DESTRUCTIVE_UPGRADE_STEPS to 'true' in your environment.",
}
