import { MongoClientDB } from "../../repository/Bootstrap";
import fs from "node:fs";
import { body } from "express-validator";
import z4 from "zod/v4";


// Data integrity check pre-migration
/**
 * basicAuthMigrationDataReport should be run BEFORE migrating a server from basic auth to session auth
 * 
 * This script inspects the database and searches for conflicts that will cause problems for new server.
 * Most conflicts can be automatically resolved, but some may require system administrator intervention.
 * 
 * Duplicate Conflicts: While basicAuth servers enforce uniqueness in code, there is no database level 
 *      gaurentee that `access_key` is unique among Credential objects. If there are credentials with
 *      the same `access_key`, and only one of them is not deleted, we can automatically resolve the 
 *      conflict by removing deleted Credential objects from the database.
 *      These cases require system administrator intervention when there are multiple active Credentials
 *      with the same `access_key`.
 * 
 * Username Conflicts: Basic auth servers do not require `access_key` to be an email, but session auth 
 *      servers require all "user" objects to have an email. In most cases this requirement can be 
 *      automatically resolved by using a fake "@digitalpsych.org" email. (This technique is already 
 *      used when creating participants on the dashboard). In rare cases, the automatically generated
 *      fake email may already be access key for a Credential. 
 *      These cases require system admin intervention in order to avoid creating a duplicate conflict.
 * 
 * Refused Usernames: Session auth servers refuse some usernames that basic auth servers allow, such as
 *      names with spaces or dots. Active users with these names cannot sign in after the migration.
 * 
 * This script writes a report of all conflicts to `./migrationDataReportLatest.json`
 */

const EMAIL_DOMAIN = "digitalpsych.org"

// Keep these rules the same as the username plugin settings in auth.ts. The length limits are the plugin defaults.
async function usernameProblem(username: string): Promise<string | undefined> {
    if (username.length < 3) return "shorter than 3 characters"
    if (username.length > 30) return "longer than 30 characters"
    if (/^[\w\-]+$/.test(username)) return undefined
    const isEmail = (await body("username").isEmail().run({body: {username}})).isEmpty()
    if (isEmail) return undefined
    return /\s/.test(username) ? "contains a space" : "contains a character that is not allowed"
}

export async function runBasicAuthMigrationDataReport() {
    const duplicateReportData: any = {}
    const usernameConflictReportData: any = {}

    // Check for credentials with duplicate access keys
    const Credential = MongoClientDB.collection("credential")
    const countedAccessKeys = await Credential.aggregate([
        {$project: {access_key: {$toLower: ["$access_key"]}}},
        {$group: {_id: "$access_key", count: {$sum: 1}}}
    ]).toArray()

    const annotated = Object.fromEntries(
        await Promise.all(countedAccessKeys.map(async (doc: any) => {
            const isEmail = ! (await body("access_key").isEmail().run({body: {access_key: doc._id}})).array().length
            return [
                doc._id,
                {
                    duplicates: doc.count != 1,
                    isEmail: isEmail,
                    fakeEmail: isEmail ? undefined : `${doc._id}@${EMAIL_DOMAIN}` 
                }
            ]
        }))
    )

    const duplicateKeys = Object.entries(annotated).filter(([key, data]) => data.duplicates).map(([key, data]) => key)
    for (let key of duplicateKeys) {
        const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        let search = new RegExp(`^${escapedKey}$`, "i")
        const duplicateCredentials = await Credential.find({access_key: search}).project({_id: true, access_key: true, _deleted: true, origin: true}).toArray()
        const inactive = duplicateCredentials.filter((doc:any) => doc._deleted)
        if (duplicateCredentials.length - inactive.length > 1) {
            duplicateReportData[key] = {
                resolvable: false,
                duplicateCredentials: duplicateCredentials
            }
        } else {
            duplicateReportData[key] = {
                resolvable: true,
                deleteCredentials: inactive
            }
        }
    }

    const noEmails = Object.fromEntries(Object.entries(annotated).filter(([key, data]) => !data.isEmail).map(([key, data]) => ([key, data.fakeEmail])))
    for (let [key, fakeEmail] of Object.entries(noEmails)) {
        if (annotated[fakeEmail]) {
            usernameConflictReportData[key] = {
                resolvable: false,
                automaticNewEmail: fakeEmail,
                conflictsWith: (await Credential.find({access_key: fakeEmail}).project({_id: true, _deleted: true, origin: true, access_key: true}).toArray())
            }
        } else {
            usernameConflictReportData[key] = {
                resolvable: true,
                automaticNewEmail: fakeEmail,
                automaticUsername: key,
            }
        }
    }


    // Check for active users whose username the new server will refuse
    const refusedUsernames: any[] = []
    const activeCredentials = await Credential.find({_deleted: {$ne: true}}).project({_id: true, access_key: true, origin: true}).toArray()
    for (let credential of activeCredentials) {
        // The migration keeps valid emails and turns every other access_key into a username
        if (z4.email().safeParse(credential.access_key).success) continue
        const problem = await usernameProblem(String(credential.access_key ?? ""))
        if (problem) refusedUsernames.push({...credential, problem})
    }
    console.log(`Found ${refusedUsernames.length} active users whose username the new server will refuse`)

    const reportData = {
        usernameConflicts: usernameConflictReportData,
        duplicateConflicts: duplicateReportData,
        refusedUsernames: refusedUsernames,
    }

    fs.writeFileSync('./migrationDataReportLatest.json', JSON.stringify(reportData, null, 2));

}