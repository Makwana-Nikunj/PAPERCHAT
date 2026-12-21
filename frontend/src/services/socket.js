import { io } from "socket.io-client";
import { getAccessToken } from "./api";

const DEFAULT_SOCKET_URL = import.meta.env.PROD
    ? "https://chattly-ytdr.onrender.com"
    : "http://localhost:3000";
const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || DEFAULT_SOCKET_URL;

let socket = null;

function connectSocket(accessToken) {
    if (socket) {
        if (!socket.connected) {
            socket.connect();
        }
        return socket;
    }

    socket = io(SOCKET_URL, {
        auth: (cb) => cb({ accessToken: getAccessToken() || accessToken }),
        transports: ["websocket", "polling"],
        reconnection: true,
        reconnectionAttempts: Infinity,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 5000,
        timeout: 10000,
    });

    socket.on("connect", () => {
        console.log("Socket connected:", socket.id);
    });

    socket.on("connect_error", (err) => {
        console.error("Socket connection error:", err.message);
    });

    return socket;
}

function disconnectSocket() {
    if (socket) {
        socket.disconnect();
        socket = null;
    }
}

function getSocket() {
    return socket;
}

export { connectSocket, disconnectSocket, getSocket };
