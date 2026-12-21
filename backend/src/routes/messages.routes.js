import { Router } from "express";
const router = Router();

import { getMessagesByChatId, sendMediaMessage } from "../controllers/message.controllers.js";
import { verifyJwt } from "../middleware/auth.middleware.js";
import { uploadMedia } from "../middleware/multer.middleware.js";

router.use(verifyJwt);

// Fetch paginated chat history
router.route("/:chatId").get(getMessagesByChatId);

// Upload & send one or more media files (images, videos, audio, voice)
router.route("/:chatId/media").post(uploadMedia.array("files", 10), sendMediaMessage);

export default router;
