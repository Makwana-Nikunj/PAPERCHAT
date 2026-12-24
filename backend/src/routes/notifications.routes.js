import { Router } from "express";
import {
    getVapidKey,
    getNotificationPreferences,
    updateNotificationPreferences,
    subscribePush,
    unsubscribePush,
    muteChat,
    unmuteChat,
    registerFcmToken,
    unregisterFcmToken,
} from "../controllers/notification.controllers.js";
import { verifyJwt } from "../middleware/auth.middleware.js";

const router = Router();
router.use(verifyJwt);

router.route("/vapid-public-key").get(getVapidKey);
router.route("/preferences").get(getNotificationPreferences).patch(updateNotificationPreferences);
router.route("/subscribe").post(subscribePush);
router.route("/unsubscribe").post(unsubscribePush);
router.route("/fcm-token").post(registerFcmToken).delete(unregisterFcmToken);
router.route("/mute/:chatId").post(muteChat).delete(unmuteChat);

export default router;
