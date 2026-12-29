import { Decrypt } from "../../utils/auth"
import { CredentialInterface } from "../interface/RepositoryInterface"
import { MongoClientDB } from "../Bootstrap"
import { auth } from "../../utils/auth"
import { hashPassword } from "better-auth/crypto"
import { settings } from "../../utils/settings"

const { isLocked, recordFailedAttempts, clearAttempts } = require("../../utils/accountLockout")

export class CredentialRepository implements CredentialInterface {
  // if used with secret_key, will throw error if mismatch, else, will return confirmation of existence
  public async _find(access_key: string, secret_key?: string): Promise<string> {
    if (isLocked(access_key)) {
      throw new Error("Account is temporarily locked. Try again later.")
    }
    const res = (
      await MongoClientDB.collection("credential")
        .find({ _deleted: false, access_key: access_key })
        .limit(2_147_483_647)
        .maxTimeMS(60000)
        .toArray()
    ).filter((x: any) => (!!secret_key ? Decrypt(x.secret_key, "AES256") === secret_key : true))

    if (res.length !== 0) return (res[0] as any).origin
    else {
      throw new Error("401.no-such-credentials")
    }
  }

  public async _select(type_id: string | null, include_deleted: boolean = false): Promise<any[]> {
    let deletedFilter: {_deleted?: boolean} = {_deleted: false}
    if (include_deleted) {
      deletedFilter = {}
    }

    const res = await MongoClientDB.collection("credential")
      .find({origin: type_id, ...deletedFilter })
      .limit(2_147_483_647)
      .maxTimeMS(60000)
      .toArray()

    return res.map((x: any) => ({
      ...x,
      secret_key: undefined,
      _deleted: include_deleted ? x._deleted :  undefined,
    }))
  }

  public async _insert(type_id: string | null, credential: any): Promise<{}> {
    if (credential.origin === "me" || credential.origin === null) {
      // FIXME: context substitution doesn't actually work within the object here, so do it manually.
      credential.origin = type_id
    }
    // Verify this is "our" credential correctly
    if (credential.origin !== type_id || !credential.access_key || !credential.secret_key) {
      throw new Error("400.malformed-credential-object")
    }
    const res = await MongoClientDB.collection("credential").findOne({
      _deleted: false,
      access_key: credential.access_key,
    })
    if (res !== null) { throw new Error("403.access-key-already-in-use") }

    // Save Credential via betterauth User model
    const signUpResult = await auth.api.signUpEmail({body: {
      email: credential.access_key,
      password: credential.secret_key,
      origin: credential.origin,
      name: credential.access_key,
      description: credential.description,
      username: credential.username,
      userType: credential.user_type,
      accountSetupState: credential.account_setup_state,
    }})
    
    if (settings.USE_LEGACY_PASSWORD_HASHING) {
      // Save a hashed version of the password to facilitate moving away from legacy password handling
      const authContext = await auth.$context
      const internalAdapter = authContext.internalAdapter
        const accounts = (await internalAdapter.findAccountByUserId(signUpResult.user.id)).filter((account) => account.providerId === "credential")
        const credentialAccount = accounts.length ? accounts[0] : null
        if (credentialAccount) {
          await MongoClientDB.collection("account").updateOne(
            {_id: credentialAccount.accountId},
            {$set: {passwordHashed: await hashPassword(credential.secret_key)}})
        }
      }

    return {}
  }

  public async _update(type_id: string | null, access_key: string, credential: any): Promise<{}> {
    const res: any = await MongoClientDB.collection("credential").findOne({ origin: type_id, access_key: access_key })
    if (res === null) { throw new Error("404.no-such-credentials") }
    
    // Prefer using better auth utilities to interact with credentials (users) and accounts
    const authContext = await auth.$context
    const internalAdapter = authContext.internalAdapter
    
    // Update the user's description and origin
    const oldCred = res._id as any
    const updateValues = {} as any

    if (!!credential.description) {
      updateValues.description = credential.description
    }

    if (!!credential.origin || credential.origin === null) {
      updateValues.origin = credential.origin
    }

    if (credential._deleted === false) {
      updateValues._deleted = false
    }

    if (!!Object.keys(updateValues).length) {
      const updateResult = await internalAdapter.updateUser(oldCred, updateValues)
      if (updateResult === null) {
        throw new Error("500.credential-update-failed")
      }
    }

    // Update the user's password
    if (!!credential.secret_key) {
      const encryptedPassword = await authContext.password.hash(credential.secret_key)
      await internalAdapter.updatePassword(oldCred as string, encryptedPassword)

      if (settings.USE_LEGACY_PASSWORD_HASHING) {
        // Save a hashed version of the password to facilitate moving away from legacy password handling
        const accounts = (await internalAdapter.findAccountByUserId(oldCred)).filter((account) => account.providerId === "credential")
        const credentialAccount = accounts.length ? accounts[0] : null
        if (credentialAccount) {
          await MongoClientDB.collection("account").updateOne(
            {_id: credentialAccount.accountId},
            {$set: {passwordHashed: await hashPassword(credential.secret_key)}})
        }
      }
    }

    return {}
  }

  public async _delete(type_id: string | null, access_key: string): Promise<{}> {
    const res = await MongoClientDB.collection("credential").findOne({ origin: type_id, access_key: access_key })
    if (res === null) throw new Error("404.no-such-credentials")
    const oldCred = res._id as any
    await MongoClientDB.collection("credential").findOneAndUpdate({ _id: oldCred }, { $set: { _deleted: true } })

    return {}
  }

  public async _login(accessKey: string | null, secretKey: string): Promise<any> {
    if (accessKey === null || accessKey === undefined ) {
      throw new Error("404.no-such-credentials")
    }
    if (secretKey === null || secretKey === undefined) {
      throw new Error("404.no-such-credentials")
    }

    // Failed sign-ins are counted per lowercase login name, so changing letter case doesn't reset the count.
    const lockKey = accessKey.trim().toLowerCase()
    if (isLocked(lockKey)) {
      throw new Error("429.account-locked")
    }

    try {
      // Sign in user allowing for either username sign in, or email sign in
      let res
      try {
        res = await auth.api.signInEmail({returnHeaders: true, body: {email: accessKey, password: secretKey}})
      } catch(e) {
        // Also allow people to log in using a username
        res = await auth.api.signInUsername({returnHeaders: true, body: {username: accessKey, password: secretKey}})
      }
      
      // Do not allow deleted users to log in
      if (!!res.response?.user?.id) {
        const userEmail = res.response.user.email
        const user = await MongoClientDB.collection("credential").findOne({access_key: userEmail})
        if (user._deleted) {
          await this._logout(res.response.token)
          throw new Error("403.no-such-credentials-deleted")
        }
      }

      // If the login attempt in successful, clear the failed login attempt count
      clearAttempts(lockKey)
      return res as any
    }
    catch(err) {
      recordFailedAttempts(lockKey)
      throw new Error(`404.no-such-credentials: ${err}`)
    }
  }

  public async _logout(token: string | undefined): Promise<any> {
    if (token) {
      const result = await MongoClientDB.collection("session").deleteOne({token: token})
    }
    return {"message": "Logged out"}
  }
}
