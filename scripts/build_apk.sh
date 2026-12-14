#!/bin/bash
set -e

echo "=== Building Fully Bundled Standalone Offline-Ready Android APK for NOVA Universe ==="

# 1. Compile React SPA to dist/ with relative paths
echo "Step 1: Building production Web App bundle (VITE_BASE=./ npm run build)..."
VITE_BASE=./ npm run build

BUILD_DIR="/tmp/nova_android_build"
rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR/src/com/nova/social"
mkdir -p "$BUILD_DIR/res/drawable"
mkdir -p "$BUILD_DIR/res/values"
mkdir -p "$BUILD_DIR/res/layout"
mkdir -p "$BUILD_DIR/assets/www"
mkdir -p "$BUILD_DIR/bin"

ANDROID_JAR="/opt/android-sdk/platforms/android-30/android.jar"
if [ ! -f "$ANDROID_JAR" ]; then
    ANDROID_JAR="/usr/lib/android-sdk/platforms/android-23/android.jar"
fi
if [ ! -f "$ANDROID_JAR" ]; then
    echo "ERROR: android.jar not found!"
    exit 1
fi

# 2. Copy production web assets into assets/www (offline fallback)
echo "Step 2: Copying web assets into APK assets/www..."
cp dist/index.html "$BUILD_DIR/assets/www/index.html"
cp -r dist/assets "$BUILD_DIR/assets/www/assets"
cp dist/logo.png "$BUILD_DIR/assets/www/logo.png"
cp dist/nova-logo-v3.png "$BUILD_DIR/assets/www/nova-logo-v3.png" 2>/dev/null || cp public/nova-logo-v3.png "$BUILD_DIR/assets/www/nova-logo-v3.png"
cp dist/favicon.png "$BUILD_DIR/assets/www/favicon.png" || true
cp dist/pwa-*.png "$BUILD_DIR/assets/www/" 2>/dev/null || true
cp dist/nova-icon-*.png "$BUILD_DIR/assets/www/" 2>/dev/null || true
cp dist/manifest.webmanifest "$BUILD_DIR/assets/www/" 2>/dev/null || true

# Copy Latest Launcher App Icon
cp public/nova-icon-512-v3.png "$BUILD_DIR/res/drawable/ic_launcher.png"

# 3. strings.xml & styles.xml
cat << 'EOF' > "$BUILD_DIR/res/values/strings.xml"
<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">NOVA</string>
</resources>
EOF

cat << 'EOF' > "$BUILD_DIR/res/values/styles.xml"
<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="AppTheme" parent="@android:style/Theme.DeviceDefault.NoActionBar">
        <item name="android:windowBackground">@android:color/black</item>
    </style>
</resources>
EOF

# 4. AndroidManifest.xml
cat << 'EOF' > "$BUILD_DIR/AndroidManifest.xml"
<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="com.nova.social"
    android:versionCode="3"
    android:versionName="1.2.0">

    <uses-sdk android:minSdkVersion="21" android:targetSdkVersion="33" />

    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <uses-permission android:name="android.permission.CAMERA" />
    <uses-permission android:name="android.permission.RECORD_AUDIO" />
    <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
    <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" />
    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" />

    <application
        android:label="@string/app_name"
        android:icon="@drawable/ic_launcher"
        android:theme="@style/AppTheme"
        android:hardwareAccelerated="true"
        android:usesCleartextTraffic="true">
        <activity
            android:name=".MainActivity"
            android:label="@string/app_name"
            android:configChanges="orientation|screenSize|keyboardHidden"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
EOF

# 5. MainActivity.java (Live HTTPS Loader with CookieManager + Full Permissions)
cat << 'EOF' > "$BUILD_DIR/src/com/nova/social/MainActivity.java"
package com.nova.social;

import android.app.Activity;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.ValueCallback;
import android.webkit.SslErrorHandler;
import android.net.http.SslError;
import android.net.Uri;
import android.content.Intent;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageView;

public class MainActivity extends Activity {
    private static final String LIVE_NOVA_URL = "https://ais-pre-x2vyp6mu5hpdti3zjjfh67-676860251581.asia-east1.run.app/";
    private WebView webView;
    private FrameLayout splashOverlay;
    private ValueCallback<Uri[]> uploadMessage;
    private final static int FILECHOOSER_RESULTCODE = 1;

    private void hideSplashOverlay() {
        if (splashOverlay != null && splashOverlay.getVisibility() == View.VISIBLE) {
            splashOverlay.animate().alpha(0f).setDuration(220).withEndAction(new Runnable() {
                @Override
                public void run() {
                    splashOverlay.setVisibility(View.GONE);
                }
            }).start();
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
        if (android.os.Build.VERSION.SDK_INT >= 21) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
            getWindow().setStatusBarColor(0xFF070A12);
        }

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xFF070A12);

        webView = new WebView(this);
        webView.setBackgroundColor(0xFF070A12);
        root.addView(webView, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ));

        splashOverlay = new FrameLayout(this);
        splashOverlay.setBackgroundColor(0xFF070A12);
        ImageView logoView = new ImageView(this);
        logoView.setImageResource(R.drawable.ic_launcher);
        int sizePx = (int) (136 * getResources().getDisplayMetrics().density);
        FrameLayout.LayoutParams logoLp = new FrameLayout.LayoutParams(sizePx, sizePx, Gravity.CENTER);
        splashOverlay.addView(logoView, logoLp);
        root.addView(splashOverlay, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ));
        setContentView(root);

        new Handler(Looper.getMainLooper()).postDelayed(new Runnable() {
            @Override
            public void run() {
                hideSplashOverlay();
            }
        }, 2800);

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        if (android.os.Build.VERSION.SDK_INT >= 21) {
            cookieManager.setAcceptThirdPartyCookies(webView, true);
        }

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setAllowFileAccessFromFileURLs(true);
        settings.setAllowUniversalAccessFromFileURLs(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        settings.setUserAgentString(settings.getUserAgentString() + " NOVA-Android-App");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                hideSplashOverlay();
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                if (url.contains("wa.me/") || url.contains("whatsapp.com/") || url.startsWith("whatsapp:") || url.startsWith("tel:") || url.startsWith("mailto:")) {
                    try {
                        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                        startActivity(intent);
                        return true;
                    } catch (Exception ignored) {}
                }
                if (url.startsWith("file://") || url.startsWith("http://") || url.startsWith("https://")) {
                    view.loadUrl(url);
                    return true;
                }
                try {
                    Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                    startActivity(intent);
                } catch (Exception ignored) {}
                return true;
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.proceed();
            }

            @Override
            public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
                if (failingUrl != null && failingUrl.startsWith("https://")) {
                    view.loadUrl("file:///android_asset/www/index.html");
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        request.grant(request.getResources());
                    }
                });
            }

            @Override
            public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> filePathCallback, FileChooserParams fileChooserParams) {
                if (uploadMessage != null) {
                    uploadMessage.onReceiveValue(null);
                }
                uploadMessage = filePathCallback;
                Intent intent = fileChooserParams.createIntent();
                try {
                    startActivityForResult(intent, FILECHOOSER_RESULTCODE);
                } catch (Exception e) {
                    uploadMessage = null;
                    return false;
                }
                return true;
            }
        });

        // Load live HTTPS NOVA web app so Cloud Run session cookies, real-time login, and new logos work seamlessly
        webView.loadUrl(LIVE_NOVA_URL);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILECHOOSER_RESULTCODE) {
            if (uploadMessage == null) return;
            uploadMessage.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
            uploadMessage = null;
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
EOF

# 6. Compile Resources with AAPT (including all bundled assets)
echo "Step 3: Compiling resources with AAPT..."
aapt package -f -m \
    -J "$BUILD_DIR/src" \
    -M "$BUILD_DIR/AndroidManifest.xml" \
    -S "$BUILD_DIR/res" \
    -A "$BUILD_DIR/assets" \
    -I "$ANDROID_JAR"

# 7. Compile Java Source Code with javac
echo "Step 4: Compiling Java code..."
javac -d "$BUILD_DIR/bin" \
    -cp "$ANDROID_JAR" \
    -source 1.8 -target 1.8 \
    "$BUILD_DIR/src/com/nova/social/"*.java

# 8. Convert Java Classes to Dalvik DEX with dx or dalvik-exchange
echo "Step 5: Converting to classes.dex..."
if command -v dx >/dev/null 2>&1; then
    dx --dex --output="$BUILD_DIR/bin/classes.dex" "$BUILD_DIR/bin"
else
    dalvik-exchange --dex --output="$BUILD_DIR/bin/classes.dex" "$BUILD_DIR/bin"
fi

# 9. Package APK with AAPT
echo "Step 6: Packaging APK with bundled assets..."
aapt package -f \
    -M "$BUILD_DIR/AndroidManifest.xml" \
    -S "$BUILD_DIR/res" \
    -A "$BUILD_DIR/assets" \
    -I "$ANDROID_JAR" \
    -F "$BUILD_DIR/bin/unaligned.apk"

# Add classes.dex to the APK
cd "$BUILD_DIR/bin"
aapt add unaligned.apk classes.dex
cd -

# 10. Align APK with zipalign (4-byte boundary)
echo "Step 7: Aligning APK..."
zipalign -f -v 4 "$BUILD_DIR/bin/unaligned.apk" "$BUILD_DIR/bin/aligned.apk" > /dev/null

# 11. Sign APK with apksigner
echo "Step 8: Signing APK with release keystore..."
KEYSTORE="/opt/android-sdk/nova-release.keystore"
if [ ! -d "/opt/android-sdk" ]; then
    KEYSTORE="/tmp/nova-release.keystore"
fi
if [ ! -f "$KEYSTORE" ]; then
    keytool -genkeypair -v \
        -keystore "$KEYSTORE" \
        -alias nova \
        -keyalg RSA -keysize 2048 -validity 10000 \
        -storepass novapass123 -keypass novapass123 \
        -dname "CN=NOVA Universe, OU=Mobile, O=NOVA, L=NewDelhi, C=IN"
fi

mkdir -p downloads
apksigner sign \
    --ks "$KEYSTORE" \
    --ks-key-alias nova \
    --ks-pass pass:novapass123 \
    --key-pass pass:novapass123 \
    --out "downloads/nova-universe.apk" \
    "$BUILD_DIR/bin/aligned.apk"

# Verify APK signature
apksigner verify -v "downloads/nova-universe.apk"

echo "=== SUCCESS! Fully Bundled Standalone Offline-Ready APK: downloads/nova-universe.apk ==="
ls -lh "downloads/nova-universe.apk"
