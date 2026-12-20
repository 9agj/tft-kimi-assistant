package com.kimi.tft;

/** 跨主入口与悬浮服务共享的S19阵容ID契约。 */
final class CompIds {
    private CompIds() {}
    static boolean isValid(String id) {
        return id != null && id.matches("(?:comp_19_[0-9]+_[0-9]+_ranked|opgg_19_recommended_[1-9][0-9]*|opgg_19_stats_[0-9a-f]{32})");
    }
}
