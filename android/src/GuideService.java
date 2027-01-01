package com.kimi.tft.standalone;

import android.app.*;
import android.content.*;
import android.content.res.Configuration;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.hardware.display.DisplayManager;
import android.os.*;
import android.provider.Settings;
import android.util.DisplayMetrics;
import android.view.*;
import android.widget.*;
import static android.view.WindowManager.LayoutParams.*;
import static com.kimi.tft.standalone.Policy.*;

public final class GuideService extends Service implements Studio.Client,DisplayManager.DisplayListener {
    private Studio app;
    private Context ui;
    private WindowManager windows;
    private WindowManager.LayoutParams params;
    private SharedPreferences prefs;
    private DisplayManager displays;
    private FrameLayout root;
    private LinearLayout panel;
    private TextView bubble,toggle,grip;
    private SeekBar opacity;
    private Reader page;
    private Box box,area;
    private String prefix,key;
    private boolean compact,folded,closing;
    private final Runnable relayout=()->{if(!closing && root!=null) restore(false);};
    private final Runnable verifyPermission=new Runnable() {
        public void run() {
            if(closing) return;
            if(!Settings.canDrawOverlays(GuideService.this)) fail();
            else app.main.postDelayed(this,3000);
        }
    };
    @Override public IBinder onBind(Intent i) { return null; }
    @Override public void onCreate() {
        super.onCreate(); app=(Studio)getApplication();
        try {
            Intent home=new Intent(this,MainActivity.class);
            Intent close=new Intent(this,GuideService.class).setAction("dismiss");
            Notification n=new Notification.Builder(this,Studio.CHANNEL)
                .setSmallIcon(android.R.drawable.ic_menu_view).setContentTitle("对局攻略")
                .setContentText("点此返回基米助手").setOngoing(true)
                .setContentIntent(PendingIntent.getActivity(this,0,home,PendingIntent.FLAG_IMMUTABLE))
                .addAction(new Notification.Action.Builder((android.graphics.drawable.Icon)null,"关闭攻略",
                    PendingIntent.getService(this,1,close,PendingIntent.FLAG_IMMUTABLE)).build()).build();
            startForeground(65,n);
            prefs=getSharedPreferences("guide-cn",MODE_PRIVATE);
            displays=getSystemService(DisplayManager.class);
            ui=Build.VERSION.SDK_INT>=30?createDisplayContext(displays.getDisplay(Display.DEFAULT_DISPLAY))
                    .createWindowContext(TYPE_APPLICATION_OVERLAY,null):this;
            windows=ui.getSystemService(WindowManager.class);
            displays.registerDisplayListener(this,app.main); app.clients.add(this);
            app.main.post(verifyPermission);
        } catch(RuntimeException e) { fail(); }
    }
    @Override public int onStartCommand(Intent intent,int flags,int id) {
        if(closing || intent==null || "dismiss".equals(intent.getAction())) { stopSelf(); return START_NOT_STICKY; }
        key=intent.getStringExtra("key");
        if(!validKey(key) || !Settings.canDrawOverlays(this)) fail();
        else if(app.ready) {
            if(folded) fold(false);
            published(true,true);
        }
        return START_NOT_STICKY;
    }
    @Override public void published(boolean changed,boolean ok) {
        if(closing || key==null || (!changed && root!=null)) return;
        if(app.catalog.current==null || !app.catalog.current.keys.contains(key)) {
            Toast.makeText(this,"当前资料已无此阵容，请重新选择",Toast.LENGTH_LONG).show(); stopSelf(); return;
        }
        try {
            if(root==null) build();
            String[] parts=key.split(":");
            page.show("?comp="+parts[1]+"&source="+parts[0]);
        } catch(RuntimeException e) { fail(); }
    }
    private void fail() {
        if(closing) return; closing=true;
        Toast.makeText(this,"攻略窗口无法显示，请检查悬浮窗权限",Toast.LENGTH_LONG).show(); stopSelf();
    }
    private int dp(int value) { return Math.round(value*ui.getResources().getDisplayMetrics().density); }
    private TextView button(String label,String description,View.OnClickListener click) {
        TextView b=new TextView(ui); b.setText(label); b.setContentDescription(description);
        b.setGravity(Gravity.CENTER); b.setTextSize(14); b.setTextColor(0xfffff8eb);
        b.setSingleLine(true); b.setOnClickListener(click); b.setFocusable(true);
        return b;
    }
    private void build() {
        params=new WindowManager.LayoutParams(1,1,TYPE_APPLICATION_OVERLAY,
                FLAG_NOT_FOCUSABLE|FLAG_NOT_TOUCH_MODAL|FLAG_LAYOUT_IN_SCREEN,PixelFormat.TRANSLUCENT);
        params.gravity=Gravity.TOP|Gravity.LEFT;
        if(Build.VERSION.SDK_INT>=30) {
            params.setFitInsetsTypes(0); params.layoutInDisplayCutoutMode=LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
        }
        root=new FrameLayout(ui); root.setLayoutDirection(View.LAYOUT_DIRECTION_LTR);
        GradientDrawable background=new GradientDrawable(); background.setColor(0xff142337); background.setCornerRadius(dp(13));
        root.setBackground(background); root.setClipToOutline(true);
        panel=new LinearLayout(ui); panel.setOrientation(LinearLayout.VERTICAL); root.addView(panel);
        LinearLayout bar=new LinearLayout(ui); panel.addView(bar,-1,dp(44));
        TextView drag=button("⠿","拖动窗口",null); drag.setOnTouchListener(new Move(false)); drag.setTextColor(0xffffc766);
        bar.addView(drag,dp(44),-1);
        opacity=new SeekBar(ui); opacity.setContentDescription("不透明度"); opacity.setMax(60);
        opacity.setProgress(clamp(saved("light",60),0,60));
        opacity.setProgressTintList(android.content.res.ColorStateList.valueOf(0xff66e2c3));
        opacity.setThumbTintList(android.content.res.ColorStateList.valueOf(0xff66e2c3));
        opacity.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener(){
            public void onStartTrackingTouch(SeekBar s) {}
            public void onProgressChanged(SeekBar s,int value,boolean user) { if(user) apply(); }
            public void onStopTrackingTouch(SeekBar s) { prefs.edit().putInt("light",s.getProgress()).apply(); }
        });
        bar.addView(opacity,new LinearLayout.LayoutParams(0,-1,1));
        bar.addView(button("复位","复位尺寸位置与透明度",v->{
            compact=false; opacity.setProgress(60); prefs.edit().putInt("light",60).apply(); restore(true); save();
        }),dp(44),-1);
        toggle=button("紧凑","切换紧凑或展开",v->{compact=!compact; restore(false);}); bar.addView(toggle,dp(44),-1);
        bar.addView(button("—","收起攻略",v->fold(true)),dp(44),-1);
        bar.addView(button("×","关闭攻略",v->stopSelf()),dp(44),-1);
        page=new Reader(ui,app,"overlay",new Reader.Actions(app),this::fail);
        panel.addView(page.view,new LinearLayout.LayoutParams(-1,0,1));
        grip=button("◢","拖动缩放窗口",null); grip.setTextColor(0xffffc766); grip.setOnTouchListener(new Move(true));
        root.addView(grip,new FrameLayout.LayoutParams(dp(32),dp(32),Gravity.RIGHT|Gravity.BOTTOM));
        bubble=button("攻略","点击还原攻略，拖动调整位置",v->fold(false)); bubble.setTextColor(0xffffc766);
        bubble.setOnTouchListener(new Move(false)); root.addView(bubble);
        restore(false); windows.addView(root,params);
    }
    private void fold(boolean flag) {
        folded=flag; if(flag) page.view.onPause(); else page.view.onResume(); restore(false);
    }
    private Box bounds() {
        int edge=dp(6),x=edge,y=edge,w,h;
        if(Build.VERSION.SDK_INT>=30) {
            WindowMetrics metrics=windows.getCurrentWindowMetrics(); Rect r=metrics.getBounds();
            Insets cut=metrics.getWindowInsets().getInsetsIgnoringVisibility(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());
            x+=cut.left; y+=cut.top; w=r.width()-cut.right; h=r.height()-cut.bottom;
        } else {
            DisplayMetrics m=new DisplayMetrics(); windows.getDefaultDisplay().getMetrics(m);
            w=m.widthPixels; h=m.heightPixels; y+=dp(28);
            if(Build.VERSION.SDK_INT>=28) params.layoutInDisplayCutoutMode=LAYOUT_IN_DISPLAY_CUTOUT_MODE_NEVER;
        }
        return new Box(x,y,Math.max(1,w-x-edge),Math.max(1,h-y-edge));
    }
    private int saved(String name,int fallback) { return restored(prefs.getAll().get(name),fallback); }
    private void restore(boolean reset) {
        try {
            area=bounds(); boolean wide=area.w>area.h;
            prefix=(wide?"横":"竖")+(folded?"球":compact?"简":"窗");
            int w=dp(folded?52:compact?280:wide?390:352),h=dp(folded?52:compact?204:wide?344:470);
            int x=area.x,y=area.y+Math.max(0,(area.h-h)/2);
            if(!reset) {
                x=saved(prefix+"x",x); y=saved(prefix+"y",y);
                if(!folded && !compact) { w=saved(prefix+"w",w); h=saved(prefix+"h",h); }
            }
            toggle.setText(compact?"展开":"紧凑");
            bubble.setVisibility(folded?View.VISIBLE:View.GONE); panel.setVisibility(folded?View.GONE:View.VISIBLE);
            grip.setVisibility(folded || compact?View.GONE:View.VISIBLE);
            box=new Box(x,y,w,h); apply();
        } catch(RuntimeException e) { fail(); }
    }
    private void apply() {
        box.fit(area,dp(folded?52:280),dp(folded?52:204));
        params.x=box.x; params.y=box.y; params.width=box.w; params.height=box.h;
        params.alpha=folded?1f:(40+opacity.getProgress())/100f;
        if(root.getParent()!=null) {
            try { windows.updateViewLayout(root,params); } catch(RuntimeException e) { fail(); }
        }
    }
    private void save() {
        prefs.edit().putInt(prefix+"x",box.x).putInt(prefix+"y",box.y)
                .putInt(prefix+"w",box.w).putInt(prefix+"h",box.h).apply();
    }
    private final class Move implements View.OnTouchListener {
        final boolean scale;
        float downX,downY;
        Box initial,active;
        boolean moving;
        Move(boolean scale) { this.scale=scale; }
        @Override public boolean onTouch(View v,MotionEvent e) {
            int action=e.getActionMasked();
            if(action==MotionEvent.ACTION_DOWN) {
                downX=e.getRawX(); downY=e.getRawY(); moving=false; active=box;
                initial=new Box(box.x,box.y,box.w,box.h); return true;
            }
            if(active!=box) return true;
            if(action==MotionEvent.ACTION_MOVE) {
                int dx=Math.round(e.getRawX()-downX),dy=Math.round(e.getRawY()-downY);
                if(!moving && Math.hypot(dx,dy)<ViewConfiguration.get(ui).getScaledTouchSlop()) return true;
                moving=true;
                if(scale) {
                    box.w=Math.min(initial.w+dx,area.x+area.w-box.x);
                    box.h=Math.min(initial.h+dy,area.y+area.h-box.y);
                } else { box.x=initial.x+dx; box.y=initial.y+dy; }
                apply();
            } else if(action==MotionEvent.ACTION_UP) {
                if(moving) save(); else v.performClick();
            } else if(action==MotionEvent.ACTION_CANCEL) { box=initial; apply(); }
            return true;
        }
    }
    @Override public void onConfigurationChanged(Configuration config) { super.onConfigurationChanged(config); onDisplayChanged(0); }
    @Override public void onDisplayChanged(int id) { app.main.removeCallbacks(relayout); app.main.postDelayed(relayout,100); }
    @Override public void onDisplayAdded(int id) {}
    @Override public void onDisplayRemoved(int id) { if(id==Display.DEFAULT_DISPLAY) stopSelf(); }
    @Override public void onDestroy() {
        closing=true; app.clients.remove(this); app.main.removeCallbacks(relayout); app.main.removeCallbacks(verifyPermission);
        if(displays!=null) displays.unregisterDisplayListener(this);
        if(root!=null && root.getParent()!=null) {
            try { windows.removeViewImmediate(root); } catch(IllegalArgumentException detached) { /* already removed */ }
        }
        if(page!=null) page.close();
        stopForeground(STOP_FOREGROUND_REMOVE); super.onDestroy();
    }
}
