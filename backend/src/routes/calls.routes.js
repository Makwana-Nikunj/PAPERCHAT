import { Router } from "express";
import { getCallHistory, clearCallLog } from "../controllers/call.controllers.js";
import { verifyJwt } from "../middleware/auth.middleware.js";

const router = Router();
router.use(verifyJwt);

router.route("/").get(getCallHistory);
router.route("/:callId").delete(clearCallLog);

export default router;
