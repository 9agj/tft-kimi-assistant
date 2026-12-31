package com.kimi.tft.standalone;
import android.app.*;
import android.content.*;
import android.os.*;
import android.provider.Settings;
import android.graphics.*;
import android.hardware.display.DisplayManager;
import android.view.*;
import android.webkit.WebView;
import android.widget.*;
import android.content.res.Configuration;
import static android.view.WindowManager.LayoutParams;

public class GuideService extends Service implements DisplayManager.DisplayListener {
    WindowManager wm;
    LayoutParams lp;
    LinearLayout root,bar;
    WebView web;
    TextView ball;
    boolean small, dead;
    SharedPreferences prefs;
    Context ui;
    int[] safe;
    String prefix;
    KimiApp app;
    int dp(int v){return Math.round(ui.getResources().getDisplayMetrics().density*v);}
    @Override public IBinder onBind(Intent i){return null;}
    @Override public void onCreate(){
        super.onCreate();app=(KimiApp)getApplication();
        PendingIntent open=PendingIntent.getActivity(this,0,new Intent(this,MainActivity.class),PendingIntent.FLAG_IMMUTABLE);
        PendingIntent stop=PendingIntent.getService(this,1,new Intent(this,GuideService.class).setAction("stop"),PendingIntent.FLAG_IMMUTABLE);
        Notification n=new Notification.Builder(this,KimiApp.CHANNEL).setSmallIcon(android.R.drawable.ic_menu_view).setContentTitle("阵容攻略已开启").setContentText("点此返回基米助手").setContentIntent(open).setOngoing(true).addAction(new Notification.Action.Builder((android.graphics.drawable.Icon)null,"关闭攻略",stop).build()).build();
        try{startForeground(10,n);}catch(RuntimeException e){fail();return;}
        prefs=getSharedPreferences("guide-cn",0);
        getSystemService(DisplayManager.class).registerDisplayListener(this,app.main);
    }
    void fail(){dead=true; Toast.makeText(this,"无法显示攻略，请检查悬浮窗权限后重试",Toast.LENGTH_LONG).show();stopSelf();}
    @Override public int onStartCommand(Intent i,int flags,int start){
        if(dead||i==null||"stop".equals(i.getAction())){stopSelf();return START_NOT_STICKY;}
        String key=i.getStringExtra("key");
        if(!Settings.canDrawOverlays(this)||app.store.latest==null||!app.store.latest.comps.contains(key)){fail();return START_NOT_STICKY;}
        try{
            if(root==null)build();
            small=false;restore(false);
            String[] pair=key.split(":");
            web.loadUrl(Page.BASE+"overlay.html?comp="+pair[1]+"&source="+pair[0]);
        }catch(RuntimeException e){fail();}
        return START_NOT_STICKY;
    }
    TextView label(String text,String hint){TextView v=new TextView(ui);v.setGravity(Gravity.CENTER);v.setText(text);v.setTextColor(Color.WHITE);v.setTextSize(13);v.setContentDescription(hint);return v;}
    void build(){
        ui=this;
        if(Build.VERSION.SDK_INT>=30){Display display=getSystemService(DisplayManager.class).getDisplay(Display.DEFAULT_DISPLAY);ui=createDisplayContext(display).createWindowContext(LayoutParams.TYPE_APPLICATION_OVERLAY,null);}
        wm=ui.getSystemService(WindowManager.class);
        lp=new LayoutParams(LayoutParams.TYPE_APPLICATION_OVERLAY,LayoutParams.FLAG_NOT_FOCUSABLE|LayoutParams.FLAG_NOT_TOUCH_MODAL,PixelFormat.TRANSLUCENT);
        lp.gravity=Gravity.TOP|Gravity.LEFT;
        if(Build.VERSION.SDK_INT>=30){lp.setFitInsetsTypes(0);lp.layoutInDisplayCutoutMode=LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;}
        root=new LinearLayout(ui);root.setOrientation(LinearLayout.VERTICAL);root.setBackgroundColor(0xff102736);
        ball=label("攻略","点击展开攻略，拖动移动");root.addView(ball,-1,-1);
        bar=new LinearLayout(ui);root.addView(bar,-1,dp(42));
        TextView title=label("收起","点击收起，拖动移动"),size=label("缩放","拖动缩放，点击复位"),close=label("关闭","关闭攻略");
        bar.addView(title,dp(56),-1);
        SeekBar opacity=new SeekBar(ui);opacity.setContentDescription("透明度");opacity.setMax(60);opacity.setProgress(prefs.getInt("light",60));bar.addView(opacity,new LinearLayout.LayoutParams(0,-1,1));
        opacity.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener(){
            public void onStartTrackingTouch(SeekBar s){}
            public void onProgressChanged(SeekBar s,int v,boolean user){lp.alpha=(40+v)/100f;update();}
            public void onStopTrackingTouch(SeekBar s){prefs.edit().putInt("light",s.getProgress()).apply();}
        });
        bar.addView(size,dp(50),-1);bar.addView(close,dp(50),-1);
        close.setOnClickListener(v->stopSelf());
        title.setOnClickListener(v->{small=true;restore(false);});ball.setOnClickListener(v->{small=false;restore(false);});size.setOnClickListener(v->{restore(true);save();});
        title.setOnTouchListener(drag(false));ball.setOnTouchListener(drag(false));size.setOnTouchListener(drag(true));
        web=new WebView(ui);new Page(web,app.store,new Page.Basic(app),"overlay.html");root.addView(web,-1,-1);
        restore(false);wm.addView(root,lp);
    }
    View.OnTouchListener drag(boolean resize){return new View.OnTouchListener(){
        int x,y,w,h; float sx,sy; boolean moved;
        public boolean onTouch(View v,MotionEvent e){
            int dx=Math.round(e.getRawX()-sx),dy=Math.round(e.getRawY()-sy);
            switch(e.getActionMasked()){
                case MotionEvent.ACTION_DOWN:x=lp.x;y=lp.y;w=lp.width;h=lp.height;sx=e.getRawX();sy=e.getRawY();moved=false;break;
                case MotionEvent.ACTION_MOVE:
                    if(!moved&&Math.hypot(dx,dy)<ViewConfiguration.get(ui).getScaledTouchSlop())break;
                    moved=true;
                    if(resize){lp.width=w+dx;lp.height=h+dy;}else{lp.x=x+dx;lp.y=y+dy;}update();break;
                case MotionEvent.ACTION_UP:if(moved)save();else v.performClick();break;
                case MotionEvent.ACTION_CANCEL:restore(false);break;
            }return true;
        }
    };}
    void save(){prefs.edit().putInt(prefix+"x",lp.x).putInt(prefix+"y",lp.y).putInt(prefix+"w",lp.width).putInt(prefix+"h",lp.height).apply();}
    void restore(boolean reset){
        Point p=new Point();
        if(Build.VERSION.SDK_INT>=30){
            WindowMetrics metrics=wm.getCurrentWindowMetrics(); Rect b=metrics.getBounds();p.set(b.width(),b.height());
            Insets a=metrics.getWindowInsets().getInsetsIgnoringVisibility(WindowInsets.Type.systemBars()|WindowInsets.Type.systemGestures()|WindowInsets.Type.displayCutout());
            safe=new int[]{a.left,a.top,p.x-a.right,p.y-a.bottom};
        }else{wm.getDefaultDisplay().getSize(p);safe=new int[]{0,0,p.x,Math.max(1,p.y-dp(30))};}
        boolean wide=p.x>p.y;
        prefix=(wide?"横":"竖")+(small?"球":"窗");
        int w=small?dp(54):dp(wide?340:360),h=small?dp(54):dp(wide?306:500);
        int x=safe[2]-w-dp(8),y=safe[1]+dp(8);
        lp.x=reset?x:prefs.getInt(prefix+"x",x);lp.y=reset?y:prefs.getInt(prefix+"y",y);
        lp.width=reset?w:prefs.getInt(prefix+"w",w);lp.height=reset?h:prefs.getInt(prefix+"h",h);
        lp.alpha=small?1:(40+prefs.getInt("light",60))/100f;
        ball.setVisibility(small?0:8);bar.setVisibility(small?8:0);web.setVisibility(small?8:0);update();
    }
    void update(){
        int[] b=Rules.fit(safe,new int[]{lp.x,lp.y,lp.width,lp.height},dp(small?54:260),dp(small?54:196));
        lp.x=b[0];lp.y=b[1];lp.width=b[2];lp.height=b[3];
        try{if(root.isAttachedToWindow())wm.updateViewLayout(root,lp);}catch(RuntimeException e){fail();}
    }
    void layoutAgain(){if(root!=null)root.post(()->{if(!dead)try{restore(false);}catch(RuntimeException e){fail();}});}
    public void onDisplayAdded(int id){}public void onDisplayRemoved(int id){}public void onDisplayChanged(int id){layoutAgain();}
    @Override public void onConfigurationChanged(Configuration c){super.onConfigurationChanged(c);layoutAgain();}
    @Override public void onDestroy(){dead=true;getSystemService(DisplayManager.class).unregisterDisplayListener(this);if(root!=null&&root.isAttachedToWindow())wm.removeViewImmediate(root);if(web!=null)Page.destroy(web);stopForeground(STOP_FOREGROUND_REMOVE);super.onDestroy();}
}
