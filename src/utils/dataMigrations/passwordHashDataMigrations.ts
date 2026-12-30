import { Decrypt } from "../auth"
import { MongoClientDB } from "../../repository/Bootstrap";
import { hashPassword } from "better-auth/crypto";
import { settings } from "../settings";

async function passwordMigration() {
    const accountCollection = await MongoClientDB.collection("account")
    let remainingAccounts = await accountCollection.countDocuments({providerId: "credential", passwordHashed: {$exists: false}})
    const startingTotal = remainingAccounts
    
    if (!remainingAccounts) {
        console.log(`No accounts without hashed passwords.`)
        return
    }
    
    console.log(`Found ${remainingAccounts} accounts without a hashed password.`)
    let decryptFailed:string[] = []

    while (remainingAccounts) {
        // Build a list of update commands
        let updateCommands:any = []
        await (await accountCollection.find({providerId: "credential", passwordHashed: {$exists: false}})).limit(100).forEach(
            (account:any) => {
                let decrypted = Decrypt(account.password, "AES256")
                if (decrypted) {
                    updateCommands.push(
                        (async () => ({
                            updateOne: {
                                filter: {_id: account._id},
                                update: {
                                    $set: {passwordHashed: await hashPassword(decrypted)}
                                }
                            }
                        }))()
                    )
                } else {
                    decryptFailed.push(account._id?.toString())
                }
            }
        )
        updateCommands = await Promise.all(updateCommands)
 
        // Run update commands in batches
        const updateBatchSize = 25
        let updatedCount = 0
        while (updateCommands.length) {
            const r = await accountCollection.bulkWrite(updateCommands.slice(0, updateBatchSize))
            updateCommands = updateCommands.slice(updateBatchSize)
            updatedCount += r.modifiedCount
        }

        remainingAccounts = await accountCollection.countDocuments({providerId: "credential", passwordHashed: {$exists: false}})
        console.log(`\t${remainingAccounts} passwords left to hash`)
    }


    console.log(`${decryptFailed.length}/${startingTotal} passwords could not be hashed. The following accounts have unhashable passwords: `)
    console.log(decryptFailed.join(", "))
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
