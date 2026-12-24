package com.chattly.app;

import android.graphics.Color;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);

        WindowInsetsControllerCompat controller =
                WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (controller != null) {
            controller.setAppearanceLightStatusBars(false);
            controller.setAppearanceLightNavigationBars(true);
        }

        final FrameLayout content = findViewById(android.R.id.content);
        if (content == null || content.getChildCount() == 0) return;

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
}
