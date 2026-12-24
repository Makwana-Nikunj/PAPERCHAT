import { lazy, Suspense, useEffect } from "react";
import { useAuth } from "./context/AuthContext";
import { useNotifications } from "./context/NotificationContext";
import { useVideoCall } from "./context/useVideoCall";
import { Routes, Route, Navigate, useNavigate } from "react-router-dom";
import LandingPage from "./pages/LandingPage";
import LoginPage from "./pages/LoginPage";
import CallPiPOverlay from "./components/CallPiPOverlay";
import NotificationToasts from "./components/NotificationToasts";
import MediaPermissionModal from "./components/MediaPermissionModal";

// Code splitting — lazy-load heavy pages
const HomePage = lazy(() => import("./pages/HomePage"));
const ProfilePage = lazy(() => import("./pages/ProfilePage"));
const AddUserPage = lazy(() => import("./pages/AddUserPage"));
const ChatPage = lazy(() => import("./pages/ChatPage"));
const VideoCallPage = lazy(() => import("./pages/VideoCallPage"));

function LoadingScreen({ label = "Loading..." }) {
  return (
    <div className="h-full flex items-center justify-center flex-col gap-gutter-md bg-light-surface text-light-on-surface">
      <div className="w-10 h-10 rounded-full border-3 border-light-outline-variant border-t-light-primary animate-spin" />
      <span className="font-label text-label-md text-light-on-surface-variant">{label}</span>
    </div>
  );
}

function ProtectedRoute({ children }) {
  const { isAuthenticated, loading } = useAuth();

  if (loading) {
    return <LoadingScreen label="Loading your chats..." />;
  }

  return isAuthenticated ? children : <Navigate to="/login" replace />;
}

function PublicRoute({ children }) {
  const { isAuthenticated, loading } = useAuth();

  if (loading) {
    return <LoadingScreen label="Loading Chattly..." />;
  }

  return isAuthenticated ? <Navigate to="/home" replace /> : children;
}

function App() {
  const navigate = useNavigate();
  const { nativeCallNavigation, clearNativeCallNavigation } = useVideoCall();
  const { nativeNotificationTarget, clearNativeNotificationTarget } = useNotifications();

  useEffect(() => {
    if (nativeNotificationTarget?.url) {
      const target = nativeNotificationTarget;
      clearNativeNotificationTarget();
      navigate(target.url);
    }
  }, [nativeNotificationTarget, clearNativeNotificationTarget, navigate]);

  useEffect(() => {
    if (nativeCallNavigation?.chatId) {
      const target = nativeCallNavigation;
      clearNativeCallNavigation();
      navigate(`/call/${target.chatId}`, {
        state: {
          partnerName: target.partnerName,
          partnerAvatar: target.partnerAvatar,
          callType: target.callType,
        },
      });
    }
  }, [nativeCallNavigation, clearNativeCallNavigation, navigate]);

  useEffect(() => {
    const updateViewportHeight = () => {
      const vv = window.visualViewport;
      const height = vv ? vv.height : window.innerHeight;
      document.documentElement.style.setProperty("--vvh", `${height}px`);
      if (window.scrollY !== 0 || (vv && vv.offsetTop !== 0)) {
        window.scrollTo(0, 0);
      }
    };

    updateViewportHeight();
    const vv = window.visualViewport;
    vv?.addEventListener("resize", updateViewportHeight);
    vv?.addEventListener("scroll", updateViewportHeight);
    window.addEventListener("resize", updateViewportHeight);

    return () => {
      vv?.removeEventListener("resize", updateViewportHeight);
      vv?.removeEventListener("scroll", updateViewportHeight);
      window.removeEventListener("resize", updateViewportHeight);
    };
  }, []);

  return (
    <>
    <CallPiPOverlay />
    <NotificationToasts />
    <MediaPermissionModal />
    <Suspense fallback={<LoadingScreen label="Loading page..." />}>
      <Routes>
        <Route
          path="/"
          element={
            <PublicRoute>
              <LandingPage />
            </PublicRoute>
          }
        />
        <Route
          path="/login"
          element={
            <PublicRoute>
              <LoginPage />
            </PublicRoute>
          }
        />
        <Route
          path="/home"
          element={
            <ProtectedRoute>
              <HomePage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/profile"
          element={
            <ProtectedRoute>
              <ProfilePage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/add-user"
          element={
            <ProtectedRoute>
              <AddUserPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/chat/:chatId"
          element={
            <ProtectedRoute>
              <ChatPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/call/:chatId"
          element={
            <ProtectedRoute>
              <VideoCallPage />
            </ProtectedRoute>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
    </>
  );
}

export default App;
