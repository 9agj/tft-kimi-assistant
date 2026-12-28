package com.kimi.tft;

/** Physical, top-left coordinates. Never persist a clamp caused by rotation. */
final class OverlayBounds {
    final int left, top, right, bottom;
    final String key;
    OverlayBounds(int w,int h,int l,int t,int r,int b) {
        left = clamp(l,0,w-1);
        top = clamp(t,0,h-1);
        right = clamp(w-r,left+1,w);
        bottom = clamp(h-b,top+1,h);
        key = w > h ? "landscape-" : "";
    }
    static int clamp(int value,int min,int max) { return Math.min(max,Math.max(min,value)); }
    int width(int w,int min) { return clamp(w,min,right-left); }
    int height(int h,int min) { return clamp(h,min,bottom-top); }
    int x(int x,int width) { return clamp(x,left,right-width); }
    int y(int y,int height) { return clamp(y,top,bottom-height); }
}
