package com.chattly.app;

import android.Manifest;
import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.telecom.CallAudioState;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.MimeTypeMap;
import android.webkit.URLUtil;
import android.webkit.WebView;
import android.widget.FrameLayout;
import androidx.activity.OnBackPressedCallback;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import io.kreador.callkit.CallConnection;
import io.kreador.callkit.CallConnectionService;
import java.util.List;

public class MainActivity extends BridgeActivity {

    @CapacitorPlugin(name = "ChattlySettings")
    public static class ChattlySettingsPlugin extends Plugin {
        private final Handler mainHandler = new Handler(Looper.getMainLooper());
        private volatile Boolean desiredSpeakerOn = null;
        private long lastEnforceMs = 0L;
        private int enforceRetries = 0;
        private Object commListener = null;

        private boolean applySpeakerRoute(AudioManager am, boolean speaker) {
            am.setMode(AudioManager.MODE_IN_COMMUNICATION);

            if (CallConnectionService.currentConnections != null && !CallConnectionService.currentConnections.isEmpty()) {
                final int route = speaker
                        ? CallAudioState.ROUTE_SPEAKER
                        : CallAudioState.ROUTE_WIRED_OR_EARPIECE;
                mainHandler.post(() -> {
                    for (CallConnection conn : CallConnectionService.currentConnections.values()) {
                        if (conn != null) {
                            try {
                                conn.setAudioRoute(route);
                            } catch (Exception ignored) {
                            }
                        }
                    }
                });
            }

            boolean appliedSpeaker = speaker;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                List<AudioDeviceInfo> devices = am.getAvailableCommunicationDevices();
                AudioDeviceInfo target = null;
                if (speaker) {
                    for (AudioDeviceInfo dev : devices) {
                        if (dev.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) {
                            target = dev;
                            break;
                        }
                    }
                } else {
                    for (AudioDeviceInfo dev : devices) {
                        int t = dev.getType();
                        if (t == AudioDeviceInfo.TYPE_BLE_HEADSET
                                || t == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
                                || t == AudioDeviceInfo.TYPE_WIRED_HEADSET
                                || t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
                                || t == AudioDeviceInfo.TYPE_USB_HEADSET) {
                            target = dev;
                            break;
                        }
                    }
                    if (target == null) {
                        for (AudioDeviceInfo dev : devices) {
                            if (dev.getType() == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE) {
                                target = dev;
                                break;
                            }
                        }
                    }
                }

                if (target != null) {
                    am.setCommunicationDevice(target);
                } else {
                    am.clearCommunicationDevice();
                }

                // Always reinforce legacy flag as well for OEM HAL & Chromium AudioManagerAndroid sync
                try {
                    am.setSpeakerphoneOn(speaker);
                } catch (Exception ignored) {
                }

                AudioDeviceInfo current = am.getCommunicationDevice();
                if (current != null) {
                    appliedSpeaker = current.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER;
                } else {
                    appliedSpeaker = am.isSpeakerphoneOn();
                }
            } else {
                am.setSpeakerphoneOn(speaker);
                appliedSpeaker = am.isSpeakerphoneOn();
            }

            return appliedSpeaker;
        }

        private void ensureCommDeviceListener(AudioManager am) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || commListener != null) {
                return;
            }
            AudioManager.OnCommunicationDeviceChangedListener listener = (AudioDeviceInfo device) -> {
                Boolean desired = desiredSpeakerOn;
                if (desired == null) return;
                boolean revertedToEarpiece =
                        (device == null) || (device.getType() == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE);
                // Guard against Chromium/Telecom silently falling back to top earpiece during loudspeaker calls
                if (Boolean.TRUE.equals(desired) && revertedToEarpiece) {
                    long now = System.currentTimeMillis();
                    if (now - lastEnforceMs > 120 && enforceRetries < 8) {
                        lastEnforceMs = now;
                        enforceRetries += 1;
                        mainHandler.postDelayed(() -> {
                            if (Boolean.TRUE.equals(desiredSpeakerOn)) {
                                applySpeakerRoute(am, true);
                            }
                        }, 60);
                    }
                }
            };
            try {
                am.addOnCommunicationDeviceChangedListener(getContext().getMainExecutor(), listener);
                commListener = listener;
            } catch (Exception ignored) {
            }
        }

        @PluginMethod
        public void openNotificationSettings(PluginCall call) {
            String channelId = call.getString("channelId", "chattly_messages");
            Intent intent = new Intent();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (channelId != null && !channelId.isEmpty()) {
                    intent.setAction(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS);
                    intent.putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
                    intent.putExtra(Settings.EXTRA_CHANNEL_ID, channelId);
                } else {
                    intent.setAction(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                    intent.putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
                }
            } else {
                intent.setAction(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.fromParts("package", getContext().getPackageName(), null));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        }

        private String cleanMimeType(String rawMime, String url) {
            String mime = rawMime != null ? rawMime.split(";")[0].trim().toLowerCase() : "";
            if (mime.isEmpty() || "application/octet-stream".equals(mime)) {
                String ext = MimeTypeMap.getFileExtensionFromUrl(url);
                if (ext != null && !ext.isEmpty()) {
                    String guessed = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext.toLowerCase());
                    if (guessed != null && !guessed.isEmpty()) {
                        mime = guessed;
                    }
                }
            }
            return mime;
        }

        private String sanitizeFileName(String rawName, String url, String mimeType) {
            String name = rawName != null ? rawName.trim() : "";
            if (name.isEmpty()) {
                name = URLUtil.guessFileName(url, null, mimeType);
            }
            // Strip illegal filesystem characters so DownloadManager never fails
            name = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]+", "_").trim();
            if (name.isEmpty() || ".".equals(name) || "..".equals(name)) {
                name = "chattly-media-" + System.currentTimeMillis();
            }
            // Ensure proper extension so Gallery / Audio / Video players open the file
            if (!name.contains(".")) {
                String ext = null;
                if (mimeType != null && !mimeType.isEmpty()) {
                    ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mimeType);
                }
                if (ext == null || ext.isEmpty()) {
                    ext = MimeTypeMap.getFileExtensionFromUrl(url);
                }
                if (ext != null && !ext.isEmpty()) {
                    name = name + "." + ext.toLowerCase();
                }
            }
            return name;
        }

        private long enqueueDownload(Context ctx, String url, String rawFileName, String rawMime) {
            String mimeType = cleanMimeType(rawMime, url);
            String safeName = sanitizeFileName(rawFileName, url, mimeType);

            DownloadManager dm = (DownloadManager) ctx.getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm == null) {
                throw new IllegalStateException("DownloadManager unavailable");
            }

            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
            req.setTitle(safeName);
            req.setDescription("Downloading from Chattly");
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setAllowedOverMetered(true);
            req.setAllowedOverRoaming(true);

            if (!mimeType.isEmpty()) {
                req.setMimeType(mimeType);
            }

            boolean canUsePublicDownloads = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                    || ContextCompat.checkSelfPermission(ctx, Manifest.permission.WRITE_EXTERNAL_STORAGE)
                            == PackageManager.PERMISSION_GRANTED;

            if (canUsePublicDownloads) {
                req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, "Chattly/" + safeName);
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
                    req.allowScanningByMediaScanner();
                }
            } else {
                req.setDestinationInExternalFilesDir(ctx, Environment.DIRECTORY_DOWNLOADS, "Chattly/" + safeName);
            }

            return dm.enqueue(req);
        }

        @PluginMethod
        public void downloadMedia(PluginCall call) {
            String rawUrl = call.getString("url");
            String fileName = call.getString("fileName", "chattly-media");
            String mimeType = call.getString("mimeType", "");

            if (rawUrl == null || rawUrl.trim().isEmpty()) {
                call.reject("URL is required");
                return;
            }
            try {
                String trimmedUrl = rawUrl.trim();
                Uri uri = Uri.parse(trimmedUrl);
                String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase() : "";
                if (!"http".equals(scheme) && !"https".equals(scheme)) {
                    call.reject("Only http and https URLs are supported");
                    return;
                }

                String cleanedMime = cleanMimeType(mimeType, trimmedUrl);
                String safeName = sanitizeFileName(fileName, trimmedUrl, cleanedMime);
                long downloadId = enqueueDownload(getContext(), trimmedUrl, safeName, cleanedMime);

                boolean isPublic = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                        || ContextCompat.checkSelfPermission(getContext(), Manifest.permission.WRITE_EXTERNAL_STORAGE)
                                == PackageManager.PERMISSION_GRANTED;

                JSObject res = new JSObject();
                res.put("downloadId", downloadId);
                res.put("fileName", safeName);
                res.put("folder", isPublic ? "Downloads/Chattly" : "App Downloads/Chattly");
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Failed to start download", e);
            }
        }

        @PluginMethod
        public void openExternalUrl(PluginCall call) {
            String rawUrl = call.getString("url");
            if (rawUrl == null || rawUrl.trim().isEmpty()) {
                call.reject("URL is required");
                return;
            }
            try {
                Uri uri = Uri.parse(rawUrl.trim());
                String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase() : "";
                if (!"http".equals(scheme) && !"https".equals(scheme)) {
                    call.reject("Only http and https URLs are supported");
                    return;
                }
                Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                intent.addCategory(Intent.CATEGORY_BROWSABLE);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
                call.resolve();
            } catch (Exception e) {
                call.reject("Unable to open URL", e);
            }
        }

        @PluginMethod
        public void setAudioRoute(PluginCall call) {
            boolean speaker = Boolean.TRUE.equals(call.getBoolean("speaker", true));
            AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            if (am == null) {
                call.reject("AudioManager unavailable");
                return;
            }
            try {
                desiredSpeakerOn = speaker;
                enforceRetries = 0;
                ensureCommDeviceListener(am);
                boolean appliedSpeaker = applySpeakerRoute(am, speaker);

                if (getActivity() != null) {
                    getActivity().runOnUiThread(() ->
                        getActivity().setVolumeControlStream(AudioManager.STREAM_VOICE_CALL)
                    );
                }

                int currentType = -1;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    AudioDeviceInfo cur = am.getCommunicationDevice();
                    if (cur != null) currentType = cur.getType();
                }

                JSObject res = new JSObject();
                res.put("speakerOn", appliedSpeaker);
                res.put("mode", am.getMode());
                res.put("isSpeakerphoneOn", am.isSpeakerphoneOn());
                res.put("deviceType", currentType);
                res.put("telecomConnections", CallConnectionService.currentConnections.size());
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Failed to switch audio route", e);
            }
        }

        @PluginMethod
        public void resetAudioRoute(PluginCall call) {
            desiredSpeakerOn = null;
            enforceRetries = 0;
            AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        if (commListener instanceof AudioManager.OnCommunicationDeviceChangedListener) {
                            am.removeOnCommunicationDeviceChangedListener(
                                    (AudioManager.OnCommunicationDeviceChangedListener) commListener
                            );
                        }
                        am.clearCommunicationDevice();
                    }
                    commListener = null;
                    am.setSpeakerphoneOn(false);
                    am.setMode(AudioManager.MODE_NORMAL);
                } catch (Exception ignored) {
                }
            }
            if (getActivity() != null) {
                getActivity().runOnUiThread(() ->
                    getActivity().setVolumeControlStream(AudioManager.USE_DEFAULT_STREAM_TYPE)
                );
            }
            call.resolve();
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(ChattlySettingsPlugin.class);
        super.onCreate(savedInstanceState);

        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);

        WindowInsetsControllerCompat controller =
                WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (controller != null) {
            controller.setAppearanceLightStatusBars(false);
            controller.setAppearanceLightNavigationBars(true);
        }

        final FrameLayout content = findViewById(android.R.id.content);
        if (content != null && content.getChildCount() > 0) {
            final View webRoot = content.getChildAt(0);
            content.setBackgroundColor(Color.parseColor("#FFFFFF"));

            final View statusBarBg = new View(this);
            statusBarBg.setBackgroundColor(Color.parseColor("#008069"));
            FrameLayout.LayoutParams statusParams = new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, 0, Gravity.TOP
            );
            content.addView(statusBarBg, 0, statusParams);

            ViewCompat.setOnApplyWindowInsetsListener(content, (v, windowInsets) -> {
                Insets sysBars = windowInsets.getInsets(
                        WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());

                ViewGroup.LayoutParams sLp = statusBarBg.getLayoutParams();
                if (sLp.height != sysBars.top) {
                    sLp.height = sysBars.top;
                    statusBarBg.setLayoutParams(sLp);
                }

                int bottomMargin = Math.max(sysBars.bottom, ime.bottom);
                ViewGroup.MarginLayoutParams lp = (ViewGroup.MarginLayoutParams) webRoot.getLayoutParams();
                if (lp.leftMargin != sysBars.left ||
                        lp.topMargin != sysBars.top ||
                        lp.rightMargin != sysBars.right ||
                        lp.bottomMargin != bottomMargin) {
                    lp.setMargins(sysBars.left, sysBars.top, sysBars.right, bottomMargin);
                    webRoot.setLayoutParams(lp);
                }

                return WindowInsetsCompat.CONSUMED;
            });

            ViewCompat.requestApplyInsets(content);
        }

        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) -> {
                if (url == null || url.startsWith("blob:") || url.startsWith("data:")) {
                    return;
                }
                try {
                    Uri parsed = Uri.parse(url);
                    String scheme = parsed.getScheme() != null ? parsed.getScheme().toLowerCase() : "";
                    if (!"http".equals(scheme) && !"https".equals(scheme)) {
                        return;
                    }
                    String guessedName = URLUtil.guessFileName(url, contentDisposition, mimeType);
                    DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                    if (dm != null) {
                        DownloadManager.Request req = new DownloadManager.Request(parsed);
                        String cleanMime = mimeType != null ? mimeType.split(";")[0].trim() : "";
                        req.setTitle(guessedName);
                        req.setDescription("Downloading from Chattly");
                        req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                        if (!cleanMime.isEmpty()) req.setMimeType(cleanMime);
                        boolean canPublic = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                                || ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE)
                                        == PackageManager.PERMISSION_GRANTED;
                        if (canPublic) {
                            req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, "Chattly/" + guessedName);
                        } else {
                            req.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, "Chattly/" + guessedName);
                        }
                        dm.enqueue(req);
                    }
                } catch (Exception ignored) {
                }
            });
        }

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView == null) {
                    moveTaskToBack(true);
                    return;
                }

                String url = webView.getUrl();
                Uri uri = url != null ? Uri.parse(url) : null;
                String path = uri != null ? uri.getPath() : "";
                String query = uri != null ? uri.getQuery() : null;

                boolean isHomeList = "/home".equals(path) && (query == null || query.isEmpty());
                boolean isRootAuth = "/".equals(path) || "".equals(path);

                if (isHomeList || isRootAuth) {
                    moveTaskToBack(true);
                    return;
                }

                if (webView.canGoBack()) {
                    webView.goBack();
                } else if ("/login".equals(path)) {
                    moveTaskToBack(true);
                } else {
                    webView.evaluateJavascript("window.location.replace('/home')", null);
                }
            }
        });
    }
}
