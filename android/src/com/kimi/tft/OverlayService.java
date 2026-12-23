package com.kimi.tft;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.graphics.*;
import android.graphics.drawable.*;
import android.hardware.display.DisplayManager;
import android.os.*;
import android.provider.Settings;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.InputStream;

public final class OverlayService extends Service {
    private WindowManager windows;
    private WindowManager.LayoutParams params;
    private LinearLayout panel, header;
    private ImageView ball;
    private WebView web;
    private SharedPreferences prefs;
    private boolean collapsed;
    private AppRuntime runtime;
    private Context ui;
    private OverlayBounds bounds;
    private final DisplayManager.DisplayListener displays = new DisplayManager.DisplayListener() {
        public void onDisplayAdded(int id) {}
        public void onDisplayRemoved(int id) {}
        public void onDisplayChanged(int id) {
            // Reverse landscape can swap the cutout side without a configuration change.
            if (id == Display.DEFAULT_DISPLAY) relayout();
        }
    };

    @Override public void onCreate() {
        super.onCreate();
        prefs = getSharedPreferences("kimi-overlay", MODE_PRIVATE);
        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        manager.createNotificationChannel(new NotificationChannel("kimi-overlay", "阵容悬浮窗", NotificationManager.IMPORTANCE_LOW));
        Intent home = new Intent(this, MainActivity.class);
        PendingIntent open = PendingIntent.getActivity(this, 10, home, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent stop = PendingIntent.getService(this, 11, new Intent(this, OverlayService.class).setAction("STOP"), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification note = new Notification.Builder(this, "kimi-overlay")
            .setSmallIcon(android.R.drawable.ic_menu_view).setContentTitle("tft基米助手 · 阵容悬浮窗")
            .setContentText("拖标题移动，拖 ↘ 缩放，点 ↘ 复位；点猫咪收起或展开")
            .setContentIntent(open).setOngoing(true).addAction(new Notification.Action.Builder(null, "关闭悬浮窗", stop).build()).build();
        if (Build.VERSION.SDK_INT >= 34) startForeground(19, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(19, note);
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && "STOP".equals(intent.getAction())) { stopSelf(); return START_NOT_STICKY; }
        if (!Settings.canDrawOverlays(this)) { stopSelf(); return START_NOT_STICKY; }
        try {
            runtime = AppRuntime.get(this);
            String comp = intent == null ? prefs.getString("comp", "") : intent.getStringExtra("compId");
            if (!CompIds.isValid(comp)) {
                // 错误新 intent 只反馈，不关闭已存在的有效悬浮窗、不改 prefs。
                android.util.Log.w("KimiOverlay", "阵容 ID 无效");
                Toast.makeText(this, "阵容 ID 无效", Toast.LENGTH_LONG).show();
                if (panel == null) stopSelf();
                return START_NOT_STICKY;
            }
            String blocked = runtime.data.compGateReason(comp);
            if (blocked != null) {
                android.util.Log.w("KimiOverlay", blocked);
                Toast.makeText(this, blocked, Toast.LENGTH_LONG).show();
                if (panel == null) stopSelf();
                return START_NOT_STICKY;
            }
            prefs.edit().putString("comp", comp).apply();
            if (panel == null) buildPanel();
            if (collapsed) setCollapsed(false);
            web.loadUrl(runtime.baseUrl() + "overlay.html?comp=" + comp);
        } catch (Exception e) { android.util.Log.e("KimiOverlay", "Overlay start", e); stopSelf(); }
        return START_NOT_STICKY;
    }

    private void buildPanel() {
        DisplayManager dm = getSystemService(DisplayManager.class);
        int type = WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY;
        ui = Build.VERSION.SDK_INT >= 30 ? createDisplayContext(dm.getDisplay(Display.DEFAULT_DISPLAY))
            .createWindowContext(type, null) : this;
        windows = ui.getSystemService(WindowManager.class);
        params = new WindowManager.LayoutParams(1, 1, type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
            PixelFormat.TRANSLUCENT);
        if (Build.VERSION.SDK_INT >= 30) {
            // Use physical screen coordinates; apply bars and cutout exactly once in readBounds.
            params.flags |= WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN;
            params.setFitInsetsTypes(0);
            params.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
        } else if (Build.VERSION.SDK_INT >= 28) {
            params.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_NEVER;
        }
        params.gravity = Gravity.TOP | Gravity.LEFT;
        params.alpha = Math.max(.45f, Math.min(1f, prefs.getFloat("alpha", 1f)));
        bounds = readBounds();
        restore(false);
        panel = new LinearLayout(ui);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setBackground(background(0xff101816, 16));
        panel.setElevation(dp(12));
        panel.setClipToOutline(true);
        header = new LinearLayout(ui);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setBackgroundColor(0xff22302a);
        ImageView cat = cat();
        cat.setPadding(dp(5), dp(5), dp(5), dp(5));
        header.addView(cat, new LinearLayout.LayoutParams(dp(44), -1));
        cat.setContentDescription("收起为哈基米悬浮球");
        cat.setOnClickListener(v -> setCollapsed(true));
        TextView title = label("阵容攻略", 12, 0xfff3f2e9);
        title.setSingleLine();
        title.setContentDescription("拖动移动，点按收起");
        title.setOnClickListener(v -> setCollapsed(true));
        title.setOnTouchListener(drag(false));
        header.addView(title, new LinearLayout.LayoutParams(dp(52), -1, 1));
        SeekBar alpha = new SeekBar(ui);
        alpha.setContentDescription("悬浮窗透明度");
        alpha.setMax(55);
        alpha.setProgress(Math.round(params.alpha * 100) - 45);
        alpha.setProgressTintList(android.content.res.ColorStateList.valueOf(0xff8de0bc));
        alpha.setThumbTintList(android.content.res.ColorStateList.valueOf(0xff8de0bc));
        alpha.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            public void onStartTrackingTouch(SeekBar view) {}
            public void onStopTrackingTouch(SeekBar view) { prefs.edit().putFloat("alpha", params.alpha).apply(); }
            public void onProgressChanged(SeekBar view, int progress, boolean user) {
                if (user) { params.alpha = (45 + progress) / 100f; update(); }
            }
        });
        header.addView(alpha, new LinearLayout.LayoutParams(dp(64), -1, 1));
        TextView resize = label("↘", 22, 0xffb7d8ee);
        resize.setContentDescription("拖动调整大小，点按重置窗口位置和大小");
        resize.setOnClickListener(v -> { restore(true); update(); });
        resize.setOnTouchListener(drag(true));
        header.addView(resize, new LinearLayout.LayoutParams(dp(44), -1));
        TextView close = label("×", 24, 0xfff2aba4);
        close.setContentDescription("关闭悬浮窗");
        close.setOnClickListener(v -> stopSelf());
        header.addView(close, new LinearLayout.LayoutParams(dp(44), -1));
        panel.addView(header, new LinearLayout.LayoutParams(-1, dp(44)));

        web = new WebView(ui);
        web.setBackgroundColor(0xff101816);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setTextZoom(100);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) { return !request.getUrl().toString().startsWith(runtime.baseUrl()); }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onConsoleMessage(ConsoleMessage message) { android.util.Log.i("KimiOverlayWeb", message.message()); return true; }
        });
        panel.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        ball = cat();
        ball.setPadding(dp(4), dp(4), dp(4), dp(4));
        ball.setContentDescription("哈基米悬浮球，点击展开阵容");
        ball.setOnClickListener(v -> setCollapsed(false));
        ball.setOnTouchListener(drag(false));
        ball.setVisibility(View.GONE);
        panel.addView(ball, new LinearLayout.LayoutParams(-1, -1));
        windows.addView(panel, params);
        dm.registerDisplayListener(displays, new Handler(Looper.getMainLooper()));
    }

    private View.OnTouchListener drag(boolean resize) {
        final int slop = ViewConfiguration.get(ui).getScaledTouchSlop();
        return new View.OnTouchListener() {
            float x, y;
            int oldX, oldY, width, height;
            boolean moved;
            OverlayBounds start;
            public boolean onTouch(View view, MotionEvent event) {
                int action = event.getActionMasked();
                if (action == MotionEvent.ACTION_DOWN) {
                    start = bounds;
                    x = event.getRawX(); y = event.getRawY();
                    oldX = params.x; oldY = params.y;
                    width = params.width; height = params.height;
                    moved = false;
                    return true;
                }
                if (start != bounds) return true;
                if (action == MotionEvent.ACTION_CANCEL || action == MotionEvent.ACTION_POINTER_DOWN) {
                    start = null;
                    restore(false);
                    update();
                    return true;
                }
                float dx = event.getRawX() - x, dy = event.getRawY() - y;
                if (!moved && dx * dx + dy * dy > slop * slop) moved = true;
                if (moved) {
                    if (resize) {
                        params.width = bounds.width(width + Math.round(dx), oldX);
                        params.height = bounds.height(height + Math.round(dy), oldY);
                    } else {
                        params.x = bounds.x(oldX + Math.round(dx), width);
                        params.y = bounds.y(oldY + Math.round(dy), height);
                    }
                    update();
                }
                if (action == MotionEvent.ACTION_UP) {
                    start = null;
                    if (moved) remember(resize); else view.performClick();
                }
                return true;
            }
        };
    }

    private void setCollapsed(boolean value) {
        collapsed = value;
        header.setVisibility(value ? View.GONE : View.VISIBLE);
        web.setVisibility(value ? View.GONE : View.VISIBLE);
        ball.setVisibility(value ? View.VISIBLE : View.GONE);
        panel.setBackground(background(value ? 0xff22302a : 0xff101816, value ? 27 : 16));
        restore(false);
        update();
    }

    private String prefix() {
        // Keep legacy pixel preferences for portrait; never overwrite them with a clamped landscape frame.
        return (bounds.landscape ? "land." : "") + (collapsed ? "ball." : "");
    }

    private void remember(boolean resize) {
        String key = prefix();
        SharedPreferences.Editor edit = prefs.edit().putInt(key + "x", params.x).putInt(key + "y", params.y);
        if (resize) edit.putInt(key + "width", params.width).putInt(key + "height", params.height);
        edit.apply();
    }

    private void restore(boolean reset) {
        String key = prefix();
        if (reset) prefs.edit().remove(key + "width").remove(key + "height").remove(key + "x").remove(key + "y").apply();
        if (collapsed) {
            params.width = params.height = bounds.ballSize(dp(54));
        } else {
            int width = bounds.landscape ? bounds.landscapeWidth() : dp(352);
            int height = bounds.landscape ? bounds.landscapeHeight() : dp(470);
            params.width = bounds.width(prefs.getInt(key + "width", width), bounds.left);
            params.height = bounds.height(prefs.getInt(key + "height", height), bounds.top);
        }
        params.x = bounds.x(prefs.getInt(key + "x", bounds.left), params.width);
        params.y = bounds.y(prefs.getInt(key + "y", bounds.top + (bounds.bottom - bounds.top - params.height) / 2), params.height);
    }

    private void update() {
        if (!panel.isAttachedToWindow()) return;
        try { windows.updateViewLayout(panel, params); }
        catch (SecurityException | IllegalArgumentException | WindowManager.BadTokenException e) { stopSelf(); }
    }

    private OverlayBounds readBounds() {
        float density = ui.getResources().getDisplayMetrics().density;
        if (Build.VERSION.SDK_INT >= 30) {
            WindowMetrics metrics = windows.getCurrentWindowMetrics();
            Rect frame = metrics.getBounds();
            Insets safe = metrics.getWindowInsets().getInsetsIgnoringVisibility(WindowInsets.Type.systemBars()
                | WindowInsets.Type.displayCutout() | WindowInsets.Type.systemGestures());
            return new OverlayBounds(frame.width(), frame.height(), safe.left, safe.top, safe.right, safe.bottom, density);
        } else {
            // On 26–29 let WindowManager fit the frame to bars and (28+) cutouts.
            Point size = new Point();
            windows.getDefaultDisplay().getSize(size);
            return new OverlayBounds(size.x, size.y, 0, 0, 0, dp(24), density);
        }
    }

    private void relayout() {
        if (panel == null || !panel.isAttachedToWindow()) return;
        OverlayBounds next = readBounds();
        // Display refresh-rate changes during a gesture must not reset its origin.
        if (bounds.sameFrame(next)) return;
        bounds = next;
        restore(false);
        update();
    }

    @Override public void onConfigurationChanged(android.content.res.Configuration configuration) {
        super.onConfigurationChanged(configuration);
        relayout();
    }

    private int dp(int n) { return Math.round(n * ui.getResources().getDisplayMetrics().density); }
    private GradientDrawable background(int color, int radius) { GradientDrawable bg = new GradientDrawable(); bg.setColor(color); bg.setCornerRadius(dp(radius)); bg.setStroke(dp(1), 0xff3e5448); return bg; }
    private TextView label(String text, int size, int color) { TextView view = new TextView(ui); view.setText(text); view.setTextSize(size); view.setTextColor(color); view.setGravity(Gravity.CENTER); return view; }
    private ImageView cat() {
        ImageView image = new ImageView(ui); image.setScaleType(ImageView.ScaleType.CENTER_CROP);
        try (InputStream input = getAssets().open("art/hachimi.png")) { image.setImageBitmap(BitmapFactory.decodeStream(input)); } catch (Exception ignored) {}
        image.setBackground(background(0xff22302a, 12)); image.setClipToOutline(true); return image;
    }
    @Override public void onDestroy() {
        getSystemService(DisplayManager.class).unregisterDisplayListener(displays);
        if (panel != null && panel.getParent() != null) {
            try { windows.removeViewImmediate(panel); } catch (IllegalArgumentException ignored) {}
        }
        if (web != null) { panel.removeView(web); web.destroy(); }
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
    @Override public IBinder onBind(Intent intent) { return null; }
}
