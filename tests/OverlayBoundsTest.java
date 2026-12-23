package com.kimi.tft;

// Compile alongside android/src/com/kimi/tft/OverlayBounds.java, no Android runtime needed.
public final class OverlayBoundsTest {
    private static void check(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }

    public static void main(String[] args) {
        OverlayBounds left = new OverlayBounds(800, 360, 32, 24, 0, 24, 1);
        OverlayBounds right = new OverlayBounds(800, 360, 0, 24, 32, 24, 1);
        OverlayBounds portrait = new OverlayBounds(360, 800, 0, 32, 0, 24, 1);
        check(left.landscape && !portrait.landscape, "orientation");
        check(!left.sameFrame(right) && left.sameFrame(new OverlayBounds(800, 360, 32, 24, 0, 24, 1)), "180 degree rotation");
        check(left.left == 40 && right.right == 760 && left.top == 32 && left.bottom == 328, "cutout, bars and margins");
        check(left.landscapeWidth() == 391 && left.landscapeHeight() == 296, "phone defaults");
        check(left.width(1, left.left) == 250 && left.height(1, left.top) == 210, "minimum panel size");
        check(left.width(1000, 500) == 292 && left.height(1000, 90) == 238, "resize anchored at original corner");
        check(portrait.width(352, portrait.left) == 344 && portrait.height(470, portrait.top) == 470, "portrait fallback");
        OverlayBounds large = new OverlayBounds(3200, 1800, 100, 64, 100, 48, 2.5f);
        check(large.landscapeWidth() == 1200 && large.landscapeHeight() == 900, "high density caps");
        OverlayBounds tiny = new OverlayBounds(200, 160, 30, 45, 24, 60, 1);
        check(tiny.ballSize(54) == 39, "tiny safe area");
        for (OverlayBounds b : new OverlayBounds[]{left, right, portrait, large, tiny}) {
            for (int size : new int[]{-1, 250, 352, 470, 4096}) {
                int w = b.width(size, b.left), h = b.height(size, b.top);
                for (int pos : new int[]{-100, 100, 500, 4096}) {
                    int x = b.x(pos, w), y = b.y(pos, h);
                    check(w > 0 && h > 0 && x >= b.left && y >= b.top && x + w <= b.right && y + h <= b.bottom, "drag or restore off screen");
                    check(b.width(9999, x) == b.right - x && b.height(9999, y) == b.bottom - y, "resize overflow");
                }
            }
        }
        System.out.println("OverlayBoundsTest passed");
    }
}
