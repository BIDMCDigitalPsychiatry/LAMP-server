import { Bootstrap, MongoClientDB } from "../../repository/Bootstrap";
import app from "../../app"; // This import is unused but is required for Bootstrap to run correctly
import { runBasicAuthMigrationDataReport } from "./basicAuthMigrationDataReport";
import { clearLegacyPasswordsMigration, passwordHashMigration } from "./passwordHashDataMigrations";
import { runBasicAuthServerMigration } from "./basicAuthServerMigration";
import { Encrypt } from "../auth";

const MIGRATIONS:any = {
    authMigrationDataCheck: {
        run: runBasicAuthMigrationDataReport
    },
    basicAuthAccountUpgrade: {
        run: runBasicAuthServerMigration,
    },
    deleteLegacyPasswords: clearLegacyPasswordsMigration,
    hashPasswords: passwordHashMigration,
    reset: {
    run: async function () {
        const accountCollection = await MongoClientDB.collection("account")
        await accountCollection.updateMany({ "providerId": "credential" }, { $unset: { passwordHashedAt: true, legacyPassword: true, passwordHashed: true } })
        await accountCollection.updateMany({ "providerId": "credential" }, { $set: { password: Encrypt("Welcome1!", "AES256") } })
    }
}
    // testMigration: {
    //     run: async () => {},
    //     mayRun: async () => {}, 
    //     mayNotRunReason: "String including the list of reasons this migration might not be allowed to run.",
    //     excludeBootstrap: false,
    // },
}

const MIGRATION_KEYS = Object.keys(MIGRATIONS)

const args = process.argv.slice(2)

if (args.length == 0) {
    console.log("Provide the name of a data migration to run. Available options:\n\t" + MIGRATION_KEYS.join("\n\t"))
    process.exit(1)
}
const migrationName:string = args[0]

runMigration(migrationName).then(() => {
    process.exit(0)
})


async function runMigration(migrationName:string, force:boolean=false) {
    if (!MIGRATION_KEYS.includes(migrationName)) {
        console.log(`${migrationName} is not a valid data migration. Available options:\n\t` + MIGRATION_KEYS.join("\n\t"))
        return
    }

    const migration:any = MIGRATIONS[migrationName]
    if (!migration.excludeBootstrap) {
        await Bootstrap()
    }

    if (migration.mayRun !== undefined && ! await migration.mayRun()) {
        console.log(`Requirements to run ${migrationName} are not met` + (migration.mayNotRunReason ? ": " + migration.mayNotRunReason : "."))
        return 
    }

    await migration.run()
}

