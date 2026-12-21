import { Router } from "express";
const router = Router();

import {
    getUserChats,
    deleteChat,
    clearChat
} from "../controllers/chats.controllers.js";
import { verifyJwt } from "../middleware/auth.middleware.js";

router.use(verifyJwt);

router.route("/").get(getUserChats);
router.route("/:chatId").delete(deleteChat);
router.route("/:chatId/clear").post(clearChat);



export default router;