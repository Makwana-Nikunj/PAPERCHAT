import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import { NotificationProvider } from "./context/NotificationContext";
import { ChatProvider } from "./context/ChatContext";
import { VideoCallProvider } from "./context/VideoCallContext";
import "./index.css";
import App from "./App.jsx";

createRoot(document.getElementById("root")).render(
  <BrowserRouter>
    <AuthProvider>
      <NotificationProvider>
        <ChatProvider>
          <VideoCallProvider>
            <App />
          </VideoCallProvider>
        </ChatProvider>
      </NotificationProvider>
    </AuthProvider>
  </BrowserRouter>
);
