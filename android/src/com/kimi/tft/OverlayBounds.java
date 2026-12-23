package com.kimi.tft;

/** Pixel coordinates relative to the overlay window's containing frame. */
final class OverlayBounds {
    final int left, top, right, bottom;
    final boolean landscape;
    private final float density;

    OverlayBounds(int width, int height, int l, int t, int r, int b, float density) {
        this.density = density;
        landscape = width > height;
        int gap = dp(8);
        left = limit(l + gap, 0, width - 1);
        top = limit(t + gap, 0, height - 1);
        right = Math.max(left + 1, width - r - gap);
        bottom = Math.max(top + 1, height - b - gap);
    }

    boolean sameFrame(OverlayBounds other) {
        return landscape == other.landscape && density == other.density && left == other.left
            && right == other.right && top == other.top && bottom == other.bottom;
    }

    int landscapeWidth() { return limit(Math.round((right - left) * .52f), dp(320), dp(480)); }
    int landscapeHeight() { return Math.min(bottom - top, dp(360)); }
    int width(int requested, int x) { return limit(requested, dp(250), right - x); }
    int height(int requested, int y) { return limit(requested, dp(210), bottom - y); }
    int x(int requested, int width) { return limit(requested, left, right - width); }
    int y(int requested, int height) { return limit(requested, top, bottom - height); }
    int ballSize(int size) { return Math.min(size, Math.min(right - left, bottom - top)); }

    private int dp(int value) { return Math.round(value * density); }
    // If even the minimum won't fit, the available space wins.
    private static int limit(int value, int min, int max) { return Math.min(max, Math.max(min, value)); }
}
