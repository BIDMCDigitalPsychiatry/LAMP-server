import { Repository } from "../repository/Bootstrap"
import { MongoClientDB } from "../repository/Bootstrap"
import {Session} from "../utils/auth"
import { ActingUserContext } from "../middlewares/authenticateSession"

// Not all endpoints should be accessible using only an api key
// For example: You should not be able to use an admin api key to make more admin api keys
// ApiKeyAccessLevels restrict which types of user may access an endpoint using their api key 
export enum ApiKeyAccessLevels {
  NONE = "NONE",                  // No one may use api keys for these endpoints
  SYSTEM_ADMIN = "SYSTEM_ADMIN",  // Only system admins may use api keys for these endpoints
  RESEARCHER = "RESEARCHER",      // Researchers and admins may use api keys for these endpoints
  STANDARD = "STANDARD",          // There are no additional restrictions for api key use
}

async function checkApiKeyAccessLevel(user:Session["user"], accessLevel:ApiKeyAccessLevels) {
  if (accessLevel === ApiKeyAccessLevels.NONE) {
    return false
  } 
  if (accessLevel === ApiKeyAccessLevels.SYSTEM_ADMIN) {
    // TODO: Check for actual system admin role permissions
    return user.userType === "admin"
  }
  if (accessLevel === ApiKeyAccessLevels.RESEARCHER) {
    return ["admin", "researcher"].includes(user.userType || "")
  }
  
  return true
}

// Simple Role-Based-Access-Control (RBAC) to answer: Can (subject) (verb) (object)?
// The (subject) is indicated as the Authorization header of the HTTP call and passed in here.
//    - We assume the authSubject has already been authenticated
// The (verb) is indicated in the function that calls _authorize (ie. Activity.create).
// The (object) is provided in the URL (usually) and passed in here (either string ID or null for "root").
// - Additionally, the "type" array allows restricting hierarchical ownership of subject -> object.
//   Use [] (empty array) to indicate that ONLY root credentials are allowed to (verb).
export async function _authorize(
  authSubject: ActingUserContext,
  authType: Array<"self" | "sibling" | "parent"> /* 'root' = [] */,
  authObject?: string | null,
  apiKeyAccessLevel = ApiKeyAccessLevels.NONE,
  // participantActivityRead: a participant may read an activity in their own study, or ("tag") only its readable tags
  options: { participantActivityRead?: "activity" | "tag"; tagKey?: string } = {},
):Promise<string|null|undefined> {
  const actingUser = authSubject.user
  const authenticatedApiKey = authSubject.apiKey
  
  if (!!authenticatedApiKey && !(await checkApiKeyAccessLevel(actingUser, apiKeyAccessLevel))) {
    await logRefusal(actingUser, authObject, authType, "api-key-level")
    throw new Error("403.security-context-out-of-scope")
  }
  
  const TypeRepository = new Repository().getTypeRepository()
  
  function authMatches(testAuthType: Array<"self" | "sibling" | "parent">): boolean {
    // Returns true if the the provided authType matches the one passed into the function and false otherwise
    if (testAuthType.length !== authType.length) {
      return false
    }
    for (let permission of testAuthType) {
      if (!authType.includes(permission)) {
        return false
      }
    }
    return true
  }
  
  function authContains(permission: "self" | "sibling" | "parent"): boolean {
    // Returns true if the provided permission is included in the authType passed to _authorize
    return authType.includes(permission)
  }
  

  const isRoot = actingUser.origin === null;
  // Non root user's may substitute "me" with their origin
  if (authObject === "me" && !isRoot) {
    authObject = actingUser.origin 
  } else if (authObject === "me" && isRoot) {
    throw new Error("400.context-substitution-failed")
  }

  // Root users can do anything
  if (isRoot) {
    return actingUser.origin
  }

  // Check if self permissions apply
  if (authType.includes("self") && actingUser.origin === authObject || 
  authMatches(["self", "sibling", "parent"]) && authObject === undefined) {
    return actingUser.origin
  }
  
  if (authContains("parent") || authContains("sibling")) {
    let objectOwner = await TypeRepository._owner(authObject ?? "")
    let subjectOwner = await TypeRepository._owner(actingUser.origin ?? "")
    
    // The broad sibling rule (same owner) is off; ALLOW_SIBLING_PERMISSIONS=true turns it back on in an emergency
    if (process.env.ALLOW_SIBLING_PERMISSIONS === "true" && authContains("sibling") && objectOwner === subjectOwner) {
      return actingUser.origin
    }
    
    let currentOwner = objectOwner
    // Check if parent or sibling permissions apply
    while (currentOwner !== null) {
      if (currentOwner === actingUser.origin) {
        return actingUser.origin
      }
      currentOwner = await TypeRepository._owner(currentOwner)
    }
  }

  if (options.participantActivityRead && (await isOwnStudyActivity(actingUser.origin, authObject))) {
    if (options.participantActivityRead === "activity" || participantReadableActivityTags().includes(options.tagKey ?? "")) {
      return actingUser.origin
    }
  }
  await logRefusal(actingUser, authObject, authType, "no-matching-rule")
  throw new Error("403.security-context-out-of-scope")
}

// Tags participants may read on their study's activities; PARTICIPANT_READABLE_ACTIVITY_TAGS (comma-separated) replaces the defaults
const DEFAULT_PARTICIPANT_READABLE_ACTIVITY_TAGS = [
  "lamp.dashboard.activity_details",
  "lamp.dashboard.survey_description",
  "lamp.dashboard.percentage_settings",
]
export function participantReadableActivityTags(): string[] {
  const configured = process.env.PARTICIPANT_READABLE_ACTIVITY_TAGS
  if (configured === undefined) return DEFAULT_PARTICIPANT_READABLE_ACTIVITY_TAGS
  return configured.split(",").map((key) => key.trim()).filter((key) => key.length > 0)
}

// True only when the caller is a participant and the object is an activity in that participant's study
async function isOwnStudyActivity(callerId: string | null | undefined, objectId: string | null | undefined) {
  if (!callerId || !objectId) return false
  const TypeRepository = new Repository().getTypeRepository()
  try {
    if ((await TypeRepository._self_type(callerId)) !== "Participant") return false
    if ((await TypeRepository._self_type(objectId)) !== "Activity") return false
    const study = await TypeRepository._owner(objectId)
    return !!study && study === (await TypeRepository._owner(callerId))
  } catch (e) {
    return false
  }
}

// One line per refusal, types and IDs only, so access these rules block shows up in the logs
async function logRefusal(
  actingUser: Session["user"],
  authObject: string | null | undefined,
  authType: string[],
  reason: string
) {
  try {
    const objectType = authObject ? await new Repository().getTypeRepository()._self_type(authObject) : "none"
    console.warn(
      `[authorize] refused ${JSON.stringify({
        reason,
        caller: actingUser.userType ?? "unknown",
        callerId: actingUser.origin ?? null,
        object: objectType,
        objectId: authObject ?? null,
        rules: authType,
      })}`
    )
  } catch (e) {}
}

//function to get role of authorized user
export async function findPermission(accessKey: any) {
  const users = await MongoClientDB.collection("tag").findOne({ key: "lamp.dashboard.admin_permissions" })

  const permissions = JSON.parse(users.value)

  for (let i = 0; i < permissions.length; i++) {
    const item = permissions[i]

    for (let key in item) {
      if (key === accessKey) {
        return item[key]
      }
    }
  }

  return null
}
