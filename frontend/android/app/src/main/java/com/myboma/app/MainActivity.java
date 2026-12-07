package com.myboma.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Clear any stale custom WebView serverBasePath persisted by older installs or OTA runs
        // so Capacitor always serves the bundled assets/public/index.html inside this APK.
        try {
            SharedPreferences prefs = getSharedPreferences(
                com.getcapacitor.plugin.WebView.WEBVIEW_PREFS_NAME,
                Context.MODE_PRIVATE
            );
            if (prefs.contains(com.getcapacitor.plugin.WebView.CAP_SERVER_PATH)) {
                prefs.edit().remove(com.getcapacitor.plugin.WebView.CAP_SERVER_PATH).apply();
            }
        } catch (Exception ignored) {
            // Best-effort safeguard before Bridge initialization.
        }

        // App-local plugins must be registered before the bridge starts.
        registerPlugin(PrivacyScreenPlugin.class);

        super.onCreate(savedInstanceState);

        try {
            if (this.bridge != null && this.bridge.getWebView() != null) {
                WebSettings settings = this.bridge.getWebView().getSettings();
                settings.setJavaScriptEnabled(true);
                settings.setDomStorageEnabled(true);
                settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);

                // Recover automatically if the Android WebView renderer crashes on low-memory devices.
                this.bridge.addWebViewListener(
                    new WebViewListener() {
                        @Override
                        public boolean onRenderProcessGone(WebView webView, RenderProcessGoneDetail detail) {
                            if (bridge != null) {
                                bridge.reload();
                                return true;
                            }
                            return false;
                        }
                    }
                );
            }
        } catch (Exception ignored) {
            // Never block activity startup.
        }
    }
}
