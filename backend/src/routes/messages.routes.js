import { Router } from "express";
const router = Router();

import {
    getMessagesByChatId,
    sendMediaMessage,
    getMyMedia,
    deleteMyMediaAttachment,
} from "../controllers/message.controllers.js";
import { verifyJwt } from "../middleware/auth.middleware.js";
import { uploadMedia } from "../middleware/multer.middleware.js";

router.use(verifyJwt);

// User uploaded media management (storage cleanup)
router.route("/my-media").get(getMyMedia);
router.route("/my-media/:attachmentId").delete(deleteMyMediaAttachment);

// Fetch paginated chat history
router.route("/:chatId").get(getMessagesByChatId);

// Upload & send one or more media files (images, videos, audio, voice)
router.route("/:chatId/media").post(uploadMedia.array("files", 10), sendMediaMessage);

export default router;
