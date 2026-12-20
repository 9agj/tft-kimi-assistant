package com.kimi.tft;

/** 正式S19入口形状的纯Java负例；不证明快照来源或阵容成员资格。 */
public final class CompIdsLiveProbe {
    private static int checks;
    private static int failures;
    private static int liveShapes;
    private static int pbeRejections;
    private static int otherRejections;

    private CompIdsLiveProbe() {}

    private static void check(String id, boolean expected, String category) {
        checks++;
        if ("live-shape".equals(category)) liveShapes++;
        else if ("pbe-rejection".equals(category)) pbeRejections++;
        else otherRejections++;
        if (CompIds.isValid(id) != expected) {
            failures++;
            System.err.printf("FAIL category=%s expected=%s id=%s%n", category, expected,
                String.valueOf(id).replace("\r", "\\r").replace("\n", "\\n"));
        }
    }

    public static void main(String[] args) {
        for (String id : new String[] {
            "comp_19_12_3_ranked", "comp_19_0_0_ranked", "comp_19_0012_0003_ranked",
            "comp_19_12345678901234567890_9876543210_ranked",
            "opgg_19_recommended_1", "opgg_19_recommended_638", "opgg_19_recommended_10",
            "opgg_19_recommended_12345678901234567890",
            "opgg_19_stats_0123456789abcdef0123456789abcdef",
            "opgg_19_stats_00000000000000000000000000000000",
            "opgg_19_stats_ffffffffffffffffffffffffffffffff"
        }) check(id, true, "live-shape");

        // 历史_pbe正向形状全部成为拒绝反例；数字语法不借此扩大或收窄。
        String[] digits = { "0", "1", "12", "00012", "12345678901234567890" };
        for (String first : digits) {
            for (String second : digits) {
                check("comp_19_" + first + "_" + second + "_pbe", false, "pbe-rejection");
            }
        }
        for (String id : new String[] {
            "comp_19_12_3_pbe", "comp_19_12_3_PBE", "comp_19_12_3_Pbe",
            "comp_19_12_3_pBe", "comp_19_12_3_pbE", "comp_19_12_3_PBe",
            "comp_19_12_3_PbE", "comp_19_12_3_pBE",
            "comp_19_12_3_pbe\n", "comp_19_12_3_pbe\r\n", "comp_19_12_3_pbe ",
            "comp_19_12_3_pbe?x=1", "comp_19_12_3_pbe/extra"
        }) check(id, false, "pbe-rejection");

        // 既有JVM入口的全部非法ID保留，并覆盖相邻大小写/长度/完整匹配边界。
        for (String id : new String[] {
            null, "", "comp_18_12_3_ranked", "comp_19_12_3_live", "../opgg_19_recommended_1",
            "opgg_19_recommended_-1", "opgg_19_recommended_0", "opgg_19_recommended_00",
            "opgg_19_recommended_01", "opgg_19_recommended_1/extra", "opgg_19_recommended_1?x=1",
            "opgg_19_stats_ABCDEF0123456789abcdef0123456789", "opgg_19_stats_0123",
            "opgg_20_recommended_1", "opgg_19_recommended_1\n",
            "comp_20_12_3_ranked", "comp_19_12_3_RANKED", "comp_19_12_3_ranked\n",
            "comp_19_12_3_ranked\r\n", " comp_19_12_3_ranked", "comp_19_12_3_ranked ",
            "comp_19_12_3_ranked?x=1", "comp_19_12_3_ranked/extra", "comp_19__3_ranked",
            "comp_19_12__ranked", "opgg_19_recommended_+1", "OPGG_19_recommended_1",
            "opgg_19_stats_0123456789ABCDEF0123456789ABCDEF",
            "opgg_19_stats_0123456789abcdef0123456789abcde",
            "opgg_19_stats_0123456789abcdef0123456789abcdef0",
            "opgg_19_stats_0123456789abcdef0123456789abcdeg",
            "opgg_19_stats_0123456789abcdef0123456789abcdef\n"
        }) check(id, false, "other-rejection");

        System.out.printf("checks=%d passed=%d failed=%d liveShapes=%d pbeRejections=%d otherRejections=%d%n",
            checks, checks - failures, failures, liveShapes, pbeRejections, otherRejections);
        if (failures != 0) throw new AssertionError("CompIds live-only shape failures=" + failures);
    }
}
