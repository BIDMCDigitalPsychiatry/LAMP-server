import { Decrypt } from "../auth"
import { MongoClientDB } from "../../repository/Bootstrap";
import { hashPassword } from "better-auth/crypto";
import { settings } from "../settings";

async function passwordMigration() {
    const accountCollection = await MongoClientDB.collection("account")
    console.log(`Found ${await accountCollection.countDocuments({providerId: "credential", passwordHashed: {$exists: false}})} accounts without a hashed password.`)
    
    // Create a list of update statements
    let updateCommands:any = []
    const skippedIds:string[] = []
    await (await accountCollection.find({providerId: "credential", passwordHashed: {$exists: false}})).forEach(
        (account:any) => {
            const password = Decrypt(account.password, "AES256")
            if (!password) {
                skippedIds.push(String(account._id))
                return
            }
            updateCommands.push(
                (async () => ({
                    updateOne: {
                        filter: {_id: account._id},
                        update: {
                            $set: {passwordHashed: await hashPassword(password)}
                        }
                    }
                }))()
            )
        }
    )
    if (skippedIds.length) {
        console.log(`Skipped ${skippedIds.length} accounts whose password could not be decrypted: ${skippedIds.join(", ")}`)
    }
    // A wrong ROOT_KEY makes almost every password fail.
    if (skippedIds.length > updateCommands.length) {
        throw new Error("Most passwords could not be decrypted. No hashes were saved. Check ROOT_KEY.")
    }
    updateCommands = await Promise.all(updateCommands)
    
    if (!updateCommands.length) {
        console.log(`No accounts without hashed passwords.`)
        return
    }

    console.log(`Preparing to hash passwords for ${updateCommands.length} accounts.`)
    
    // Run update commands in batches
    const updateBatchSize = 25
    let updatedCount = 0
    while (updateCommands.length) {
        const r = await accountCollection.bulkWrite(updateCommands.slice(0, updateBatchSize))
        updateCommands = updateCommands.slice(updateBatchSize)
        updatedCount += r.modifiedCount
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
