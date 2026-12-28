package com.kimi.tft;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.content.res.Configuration;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.hardware.display.DisplayManager;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.view.*;
import android.webkit.WebView;
import android.widget.*;
import static android.view.WindowManager.LayoutParams.*;

public final class OverlayService extends Service implements DisplayManager.DisplayListener {
    static final String CHANNEL = "kimi-overlay";
    private final Handler main = new Handler(Looper.getMainLooper());
    private final AppOpsManager.OnOpChangedListener permissions = (op,pkg) -> main.post(() -> {
        if (!Settings.canDrawOverlays(this)) stopSelf();
    });
    private SharedPreferences prefs;
    private WindowManager windows;
    private WindowManager.LayoutParams params;
    private Context ui;
    private FrameLayout root;
    private LinearLayout panel;
    private TextView ball;
    private WebView web;
    private OverlayBounds bounds;
    private boolean collapsed, attached;
    private int generation;
    private float density;

    @Override public IBinder onBind(Intent intent) { return null; }
    @Override public int onStartCommand(Intent intent,int flags,int startId) {
        if (intent == null || "close".equals(intent.getAction())) { stopSelf(); return START_NOT_STICKY; }
        String id = intent.getStringExtra("comp");
        Library library = Library.get(this);
        try {
            if (!Settings.canDrawOverlays(this) || !library.contains(id)) throw new IllegalStateException();
            foreground();
            if (root == null) createWindow();
            if (collapsed) toggle();
            prefs.edit().putString("comp",id).apply();
            web.loadUrl(library.origin + "overlay.html?comp=" + Uri.encode(id));
        } catch (RuntimeException denied) { fail(); }
        return START_NOT_STICKY;
    }
    private void fail() {
        Toast.makeText(this,"无法显示攻略，请检查悬浮窗权限和系统 WebView",Toast.LENGTH_LONG).show();
        stopSelf();
    }
    private void foreground() {
        NotificationManager nm = getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel(CHANNEL,"攻略悬浮窗",NotificationManager.IMPORTANCE_LOW));
        PendingIntent close = PendingIntent.getService(this,1,new Intent(this,OverlayService.class).setAction("close"),PendingIntent.FLAG_IMMUTABLE);
        PendingIntent open = PendingIntent.getActivity(this,2,new Intent(this,MainActivity.class),PendingIntent.FLAG_IMMUTABLE);
        Notification n = new Notification.Builder(this,CHANNEL).setContentTitle("基米 · 攻略悬浮窗")
                .setSmallIcon(android.R.drawable.ic_menu_view).setContentText("点按返回助手")
                .setContentIntent(open).setOngoing(true).addAction(android.R.drawable.ic_menu_close_clear_cancel,"关闭攻略",close).build();
        if (Build.VERSION.SDK_INT >= 34) startForeground(19,n,ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(19,n);
    }
    private void createWindow() {
        DisplayManager displays = getSystemService(DisplayManager.class);
        ui = Build.VERSION.SDK_INT >= 30 ? createDisplayContext(displays.getDisplay(Display.DEFAULT_DISPLAY))
                .createWindowContext(TYPE_APPLICATION_OVERLAY,null) : this;
        windows = ui.getSystemService(WindowManager.class);
        prefs = getSharedPreferences("kimi-overlay",MODE_PRIVATE);
        params = new WindowManager.LayoutParams(1,1,TYPE_APPLICATION_OVERLAY,FLAG_NOT_FOCUSABLE | FLAG_NOT_TOUCH_MODAL,PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.TOP | Gravity.LEFT;
        if (Build.VERSION.SDK_INT >= 30) {
            params.flags |= FLAG_LAYOUT_IN_SCREEN;
            params.setFitInsetsTypes(0);
            params.layoutInDisplayCutoutMode = LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
        } else if (Build.VERSION.SDK_INT >= 28) params.layoutInDisplayCutoutMode = LAYOUT_IN_DISPLAY_CUTOUT_MODE_NEVER;
        measure();
        root = new FrameLayout(ui);
        panel = new LinearLayout(ui);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setBackground(shape(14));
        panel.setClipToOutline(true);
        LinearLayout bar = new LinearLayout(ui);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        TextView handle = control("基米  ·  拖动","拖动攻略面板");
        drag(handle,false);
        bar.addView(handle,new LinearLayout.LayoutParams(0,-1,1));
        TextView resize = control("↘","拖动缩放，点按恢复默认尺寸");
        resize.setOnClickListener(v -> {
            prefs.edit().remove(bounds.key+"width").remove(bounds.key+"height").apply();
            restore();
        });
        drag(resize,true);
        bar.addView(resize,dp(48),-1);
        TextView opacity = control("透明","调节透明度");
        bar.addView(opacity,dp(48),-1);
        TextView fold = control("收起","收起攻略");
        fold.setOnClickListener(v -> toggle());
        bar.addView(fold,dp(48),-1);
        TextView close = control("关闭","关闭攻略");
        close.setOnClickListener(v -> stopSelf());
        bar.addView(close,dp(48),-1);
        panel.addView(bar,-1,dp(48));
        SeekBar slider = new SeekBar(ui);
        slider.setContentDescription("攻略透明度");
        slider.setMax(55);
        Object old = prefs.getAll().get("alpha");
        float alpha = old instanceof Number ? ((Number)old).floatValue() : 0.96f;
        params.alpha = Math.max(.45f,Math.min(1f,alpha));
        slider.setProgress(Math.round(params.alpha*100)-45);
        slider.setVisibility(View.GONE);
        slider.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            public void onStartTrackingTouch(SeekBar s) {}
            public void onStopTrackingTouch(SeekBar s) { prefs.edit().putFloat("alpha",params.alpha).apply(); }
            public void onProgressChanged(SeekBar s,int progress,boolean user) {
                if (user) { params.alpha = (45+progress)/100f; update(); }
            }
        });
        opacity.setOnClickListener(v -> slider.setVisibility(slider.getVisibility() == View.GONE ? View.VISIBLE : View.GONE));
        panel.addView(slider,-1,dp(48));
        web = Pages.create(ui,"overlay.html",this::fail);
        web.addJavascriptInterface(new Object() {
            @android.webkit.JavascriptInterface public String getDataStatus() { return Library.get(ui).status(); }
            @android.webkit.JavascriptInterface public void copyText(String text) {
                if (text == null || text.length() > 65536) return;
                main.post(() -> {
                    if (!attached || collapsed) return;
                    try { getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("阵容",text)); }
                    catch (RuntimeException denied) { Toast.makeText(ui,"复制失败，请检查剪贴板权限",Toast.LENGTH_SHORT).show(); }
                });
            }
        },"Kimi");
        panel.addView(web,new LinearLayout.LayoutParams(-1,0,1));
        root.addView(panel);
        ball = control("基米","展开攻略，拖动移动");
        ball.setBackground(shape(28));
        ball.setOnClickListener(v -> toggle());
        drag(ball,false);
        ball.setVisibility(View.GONE);
        root.addView(ball);
        restore();
        windows.addView(root,params);
        attached = true;
        displays.registerDisplayListener(this,main);
        getSystemService(AppOpsManager.class).startWatchingMode(AppOpsManager.OPSTR_SYSTEM_ALERT_WINDOW,getPackageName(),permissions);
    }
    private int dp(int value) { return Math.round(value*density); }
    private GradientDrawable shape(int radius) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(Color.rgb(19,37,53));
        d.setCornerRadius(dp(radius));
        return d;
    }
    private TextView control(String label,String description) {
        TextView text = new TextView(ui);
        text.setText(label);
        text.setContentDescription(description);
        text.setGravity(Gravity.CENTER);
        text.setTextColor(Color.rgb(169,244,223));
        text.setTextSize(13);
        text.setSingleLine(true);
        return text;
    }
    private void measure() {
        density = ui.getResources().getDisplayMetrics().density;
        if (Build.VERSION.SDK_INT >= 30) {
            WindowMetrics metrics = windows.getCurrentWindowMetrics();
            Rect screen = metrics.getBounds();
            Insets safe = metrics.getWindowInsets().getInsetsIgnoringVisibility(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.systemGestures());
            bounds = new OverlayBounds(screen.width(),screen.height(),safe.left,safe.top,safe.right,safe.bottom);
        } else {
            // WM fits the application frame to bars and cutouts on API 26–29.
            Point area = new Point();
            windows.getDefaultDisplay().getSize(area);
            int inset = Build.VERSION.SDK_INT == 29 ? dp(20) : 0;
            bounds = new OverlayBounds(area.x,area.y,inset,0,inset,inset);
        }
    }
    private String prefix() { return bounds.key + (collapsed ? "ball-" : ""); }
    private void restore() {
        generation++;
        String k = prefix();
        params.width = bounds.width(collapsed ? dp(52) : prefs.getInt(k+"width",dp(360)),collapsed ? 1 : dp(260));
        params.height = bounds.height(collapsed ? dp(52) : prefs.getInt(k+"height",dp(328)),collapsed ? 1 : dp(228));
        params.x = bounds.x(prefs.getInt(k+"x",bounds.left),params.width);
        params.y = bounds.y(prefs.getInt(k+"y",(bounds.top+bounds.bottom-params.height)/2),params.height);
        update();
    }
    private void toggle() {
        collapsed = !collapsed;
        panel.setVisibility(collapsed ? View.GONE : View.VISIBLE);
        ball.setVisibility(collapsed ? View.VISIBLE : View.GONE);
        restore();
    }
    private void drag(View handle,boolean resize) {
        int slop = ViewConfiguration.get(ui).getScaledTouchSlop();
        handle.setOnTouchListener(new View.OnTouchListener() {
            int startX,startY,w,h,epoch;
            float downX,downY;
            boolean moved;
            @Override public boolean onTouch(View v,MotionEvent e) {
                if (e.getActionMasked() == MotionEvent.ACTION_DOWN) {
                    startX = params.x; startY = params.y; w = params.width; h = params.height;
                    downX = e.getRawX(); downY = e.getRawY(); epoch = generation; moved = false;
                    return true;
                }
                if (epoch != generation) return true;
                int dx = Math.round(e.getRawX()-downX), dy = Math.round(e.getRawY()-downY);
                switch (e.getActionMasked()) {
                    case MotionEvent.ACTION_MOVE:
                        if (!moved && Math.hypot(dx,dy) < slop) return true;
                        moved = true;
                        if (resize) {
                            params.width = Math.min(bounds.right-startX,bounds.width(w+dx,dp(260)));
                            params.height = Math.min(bounds.bottom-startY,bounds.height(h+dy,dp(228)));
                        } else {
                            params.x = bounds.x(startX+dx,w);
                            params.y = bounds.y(startY+dy,h);
                        }
                        update(); break;
                    case MotionEvent.ACTION_UP:
                        if (!moved) { v.performClick(); break; }
                        String k = prefix();
                        SharedPreferences.Editor edit = prefs.edit();
                        if (resize) edit.putInt(k+"width",params.width).putInt(k+"height",params.height);
                        else edit.putInt(k+"x",params.x).putInt(k+"y",params.y);
                        edit.apply(); break;
                    case MotionEvent.ACTION_POINTER_DOWN:
                    case MotionEvent.ACTION_CANCEL: restore(); break;
                }
                return true;
            }
        });
    }
    private void update() {
        if (!attached) return;
        try { windows.updateViewLayout(root,params); }
        catch (RuntimeException unavailable) { stopSelf(); }
    }
    private void reflow() {
        if (!attached) return;
        try { measure(); restore(); } catch (RuntimeException unavailable) { stopSelf(); }
    }
    @Override public void onDisplayChanged(int id) { if (id == Display.DEFAULT_DISPLAY) reflow(); }
    @Override public void onDisplayAdded(int id) {}
    @Override public void onDisplayRemoved(int id) { if (id == Display.DEFAULT_DISPLAY) stopSelf(); }
    @Override public void onConfigurationChanged(Configuration c) { super.onConfigurationChanged(c); reflow(); }
    @Override public void onDestroy() {
        boolean added = attached;
        attached = false;
        main.removeCallbacksAndMessages(null);
        getSystemService(DisplayManager.class).unregisterDisplayListener(this);
        getSystemService(AppOpsManager.class).stopWatchingMode(permissions);
        if (added) {
            try { windows.removeViewImmediate(root); } catch (IllegalArgumentException detached) { /* already removed */ }
        }
        if (web != null) { web.removeJavascriptInterface("Kimi"); panel.removeView(web); web.destroy(); }
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
}
