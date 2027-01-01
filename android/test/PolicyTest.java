package com.kimi.tft.standalone;

import java.io.*;
import java.nio.file.Files;
import java.util.Random;
import static com.kimi.tft.standalone.Policy.*;

public final class PolicyTest {
    interface Trial { void run() throws Exception; }
    static void rejects(Trial action) throws Exception {
        try { action.run(); throw new AssertionError("accepted invalid input"); }
        catch(IOException expected) { }
    }
    private static Revision rev(String patch,int day,String hash) throws Exception {
        return new Revision(19,patch,"2026-12-0"+day+"T00:00:00.000Z",hash);
    }
    public static void main(String[] args) throws Exception {
        Random seed=new Random(65);
        for(int i=0;i<10000;i++) {
            Box area=new Box(20,30,1+seed.nextInt(4000),1+seed.nextInt(4000));
            Box panel=new Box(seed.nextInt(),seed.nextInt(),seed.nextInt(),seed.nextInt());
            panel.fit(area,280,204);
            assert panel.x>=20 && panel.y>=30 && panel.w>=Math.min(area.w,280) && panel.h>=Math.min(area.h,204);
            assert panel.x+panel.w<=20+area.w && panel.y+panel.h<=30+area.h;
        }
        assert restored("40",60)==60 && restored(40,60)==40 && restored(null,60)==60;
        assert validKey("meta:120") && validKey("op:56") && !validKey("op:1&source=meta") && !validKey(null);
        Revision old=rev("19.2b",3,"base");
        assert !old.advances(old) && rev("19.10",4,"new").advances(old);
        rejects(()->rev("19.2b",3,"conflict").advances(old));
        rejects(()->rev("19.3",1,"older").advances(old));
        rejects(()->rev("19.2a",4,"rollback").advances(old));
        rejects(()->rev("18.8",4,"mixed"));
        rejects(()->read(new ByteArrayInputStream(new byte[33]),32));
        File head=new File(args[0],"head"); commit(head,out->out.write(65));
        rejects(()->commit(head,out->{out.write(1); throw new IOException("disk full");}));
        assert Files.readAllBytes(head.toPath())[0]==65;
        commit(head,out->out.write(66)); assert Files.readAllBytes(head.toPath())[0]==66;
        System.out.println("PASS: 10000 safe bounds, v3 preferences, identities, ordering, conflicts, partial write, replacement");
    }
}
