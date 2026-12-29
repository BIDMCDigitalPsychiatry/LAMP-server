import { Decrypt } from "../auth"
import { MongoClientDB } from "../../repository/Bootstrap";
import { hashPassword } from "better-auth/crypto";
import { settings } from "../settings";

async function passwordMigration() {
    const accountCollection = await MongoClientDB.collection("account")
    const accounts = await accountCollection.find({providerId: "credential", passwordHashed: {$exists: false}}).toArray()
    console.log(`Found ${accounts.length} accounts without a hashed password.`)

    const toHash: {_id: any, password: string}[] = []
    const skippedIds: string[] = []
    for (let account of accounts) {
        const password = Decrypt(account.password, "AES256")
        if (password) {
            toHash.push({_id: account._id, password})
        } else {
            skippedIds.push(String(account._id))
        }
    }
    if (skippedIds.length) {
        console.log(`Skipped ${skippedIds.length} accounts whose password could not be decrypted: ${skippedIds.join(", ")}`)
    }
    // A wrong ROOT_KEY makes almost every password fail.
    const alreadyHashed = await accountCollection.countDocuments({providerId: "credential", passwordHashed: {$exists: true}})
    if (skippedIds.length > toHash.length + alreadyHashed) {
        throw new Error("Most passwords could not be decrypted. No hashes were saved. Check ROOT_KEY.")
    }

    // Each hash uses about 34 MB of memory, so hash and save a few accounts at a time.
    // If this stops early, run it again to continue.
    const batchSize = 10
    let updatedCount = 0
    for (let start = 0; start < toHash.length; start += batchSize) {
        const updates = await Promise.all(toHash.slice(start, start + batchSize).map(async ({_id, password}) => ({
            updateOne: {
                // Do not replace a hash that was saved by a password change during this run
                filter: {_id, passwordHashed: {$exists: false}},
                update: {$set: {passwordHashed: await hashPassword(password)}}
            }
        })))
        const result = await accountCollection.bulkWrite(updates)
        updatedCount += result.modifiedCount
        if ((start / batchSize) % 50 === 0) console.log(`Hashed ${updatedCount} of ${toHash.length} passwords`)
    }
    console.log(`Successfully hashed ${updatedCount} passwords.`)
}


export const passwordHashMigration = {
    run: passwordMigration,
    mayRun: async () => {
        const accountCollection = await MongoClientDB.collection("account")
        return await accountCollection.countDocuments({providerId: "credential", passwordHashed: {$exists: false}, password: {$exists: true}})
    },
    mayNotRunReason: "There are no accounts with unhashed passwords.",
}

export const clearLegacyPasswordsMigration = {
    run: async function () {
        const accountCollection = await MongoClientDB.collection("account")
        const credentialCollection = await MongoClientDB.collection("credential")

        let updateResult = await accountCollection.updateMany(
            { providerId: "credential", password: { $exists: true }},
            [{ $unset: "password" }]
        )
        console.log(`Cleared legacy passwords for ${updateResult?.modifiedCount} accounts.`)
        
        updateResult = await credentialCollection.updateMany(
            {secret_key: { $exists: true }},
            [{ $unset: "secret_key" }]
        )
        console.log(`Cleared legacy passwords for ${updateResult?.modifiedCount} credentials.`)
    },
    mayRun: async () => {
        if (settings.RUN_DESTRUCTIVE_UPGRADE_STEPS) {
            const accountCollection = await MongoClientDB.collection("account")
            return (await accountCollection.countDocuments({providerId: "credential", passwordHashed: {$exists: false}})) === 0
        }
        return false
    },
    mayNotRunReason: "This data migration deletes legacy passwords permanently from accounts and credentials. Set RUN_DESTRUCTIVE_UPGRADE_STEPS to 'true' in your environment, and check that all accounts have a hashed password.",
}
