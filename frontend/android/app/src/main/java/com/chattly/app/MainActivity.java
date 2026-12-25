package com.chattly.app;

import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.FrameLayout;
import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

public class MainActivity extends BridgeActivity {

    @CapacitorPlugin(name = "ChattlySettings")
    public static class ChattlySettingsPlugin extends Plugin {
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
