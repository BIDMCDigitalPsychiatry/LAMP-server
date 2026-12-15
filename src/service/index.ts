import { Router } from "express"
import { QueryAPI } from "./Query"
import { PushNotificationAPI } from "../utils/PushNotificationAPI"

import { TypeService } from "./TypeService"
import { CredentialService } from "./CredentialService"
import { ResearcherService } from "./ResearcherService"
import { StudyService } from "./StudyService"
import { ParticipantService } from "./ParticipantService"
import { ActivityService } from "./ActivityService"
import { ActivitySpecService } from "./ActivitySpecService"
import { ActivityEventService } from "./ActivityEventService"
import { SensorService } from "./SensorService"
import { SensorSpecService } from "./SensorSpecService"
import { SensorEventService } from "./SensorEventService"
import { SystemInfoAPI } from "../utils/SystemInfoAPI"
import { ApiKeyService } from "./ApiKeyService"
import { authenticateSession } from "../middlewares/authenticateSession"
import { _authorize, ApiKeyAccessLevels } from "./Security"

export { TypeService } from "./TypeService"
export { CredentialService } from "./CredentialService"
export { ResearcherService } from "./ResearcherService"
export { StudyService } from "./StudyService"
export { ParticipantService } from "./ParticipantService"
export { ActivityService } from "./ActivityService"
export { ActivitySpecService } from "./ActivitySpecService"
export { ActivityEventService } from "./ActivityEventService"
export { SensorService } from "./SensorService"
export { SensorSpecService } from "./SensorSpecService"
export { SensorEventService } from "./SensorEventService"

const API = Router()
API.use(TypeService.Router)
API.use(CredentialService.Router)
API.use(ResearcherService.Router)
API.use(StudyService.Router)
API.use(ParticipantService.Router)
API.use(ActivityService.Router)
API.use(ActivitySpecService.Router)
API.use(ActivityEventService.Router)
API.use(SensorService.Router)
API.use(SensorSpecService.Router)
API.use(SensorEventService.Router)
API.use(ApiKeyService.Router)
API.use(QueryAPI)
// /subscribe was removed because it streamed live study data without a login. Old callers get 410 Gone.
API.use("/subscribe", (req, res) => {
  res.status(410).json({ error: "410.subscribe-removed", message: "This endpoint was removed. See the LAMP-server release notes." })
})
// This can push to any participant, so only admins may use it (by session or admin API key).
API.use(
  "/send",
  authenticateSession,
  async (req, res, next) => {
    try {
      await _authorize(res.locals.actingUserContext, [], null, ApiKeyAccessLevels.SYSTEM_ADMIN)
      next()
    } catch (e: any) {
      res.status(403).json({ error: e.message })
    }
  },
  PushNotificationAPI
)
API.use("/system", SystemInfoAPI)

export default API
