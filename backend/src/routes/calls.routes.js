import { Router } from "express";
import {
    getCallHistory,
    clearCallLog,
    checkActiveCall,
    rejectIncomingCallRest,
} from "../controllers/call.controllers.js";
import { verifyJwt } from "../middleware/auth.middleware.js";

const router = Router();
router.use(verifyJwt);

router.route("/").get(getCallHistory);
router.route("/active/:chatId").get(checkActiveCall);
router.route("/:chatId/reject").post(rejectIncomingCallRest);
router.route("/:callId").delete(clearCallLog);

export default router;
