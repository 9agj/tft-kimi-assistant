package com.kimi.tft.standalone;
import java.io.*;
import java.nio.file.*;
import java.util.concurrent.*;
import java.util.*;
class RulesTest {
    static String a=String.join("",Collections.nCopies(64,"a")), b=a.replace('a','b');
    static Rules.Revision base=new Rules.Revision(19,"19.2b","2026-12-30T00:00:00Z",a);
    static void reject(String patch,String date,String hash) throws Exception {
        try { new Rules.Revision(19,patch,"2026-12-"+date+"T00:00:00Z",hash).advances(base); throw new AssertionError(); }
        catch (IOException | IllegalArgumentException expected) {}
    }
    public static void main(String[] args) throws Exception {
        reject("19.2a","31",b); reject("19.2b","29",b); reject("19.2b","30",b); reject("19.2b","31",a); reject("19.2pbe","31",b); reject("18.3","31",b);
        assert !base.advances(base);
        assert new Rules.Revision(19,"19.10","2026-12-31T00:00:00Z",b).advances(base);
        assert Rules.validFile("icons/"+a+".png",a,1234);
        assert !Rules.validFile("icons/"+a+".png",b,1234);
        assert !Rules.validFile("../snapshot.json",a,100);
        assert !Rules.validFile("snapshot.json",a,20000000);
        Random random=new Random(64);
        for(int i=0;i<10000;i++){
            int[] safe={16,31,17+random.nextInt(2000),32+random.nextInt(1900)};
            int[] box=Rules.fit(safe,new int[]{random.nextInt(),random.nextInt(),random.nextInt(),random.nextInt()},260,196);
            assert box[0]>=16&&box[1]>=31&&box[2]>0&&box[3]>0&&box[0]+box[2]<=safe[2]&&box[1]+box[3]<=safe[3];
        }
        File pointer=new File(args[0],"manifest.json");
        byte[] initial={1}, newer={2};
        Cache.install(pointer,initial);
        Map<String,String> files=new HashMap<>();
        Cache.add(files,"snapshot.json",a,1,a);
        try { Cache.add(files,"snapshot.json",b,2,b); throw new AssertionError(); } catch(IOException expected) {}
        try { Cache.add(files,"icons/"+a+".png",b,2,b); throw new AssertionError(); } catch(IOException expected) {}
        assert files.size()==1 && files.get("snapshot.json").equals(a);
        try { Cache.commit(pointer,base,new Rules.Revision(19,"19.2b","2026-12-30T00:00:00Z",b),newer,false);throw new AssertionError(); } catch(IOException expected) {}
        try {
            InputStream broken=new InputStream(){int n;public int read() throws IOException {if(n++==0)return 1;throw new EOFException();}};
            Cache.install(pointer,Cache.read(broken,3));throw new AssertionError();
        } catch(EOFException expected) {}
        assert Arrays.equals(initial,Files.readAllBytes(pointer.toPath()));
        Rules.Revision[] current={base};
        CountDownLatch started=new CountDownLatch(1),done=new CountDownLatch(1);
        FutureTask<Boolean> slow=new FutureTask<>(()->{
            Rules.Revision delayed=new Rules.Revision(19,"19.2b","2026-12-30T12:00:00Z",a.replace('a','c'));
            started.countDown();done.await();
            synchronized(current){
                try{return Cache.commit(pointer,current[0],delayed,initial,false);} catch(IOException expected){return false;}
            }
        });
        new Thread(slow).start();started.await();
        synchronized(current){
            Rules.Revision fast=new Rules.Revision(19,"19.2b","2026-12-31T00:00:00Z",b);
            if(!Cache.commit(pointer,current[0],fast,newer,false))throw new AssertionError();
            current[0]=fast;
        }
        done.countDown();assert !slow.get(5,TimeUnit.SECONDS);
        assert Arrays.equals(newer,Files.readAllBytes(pointer.toPath()));
        System.out.println("重名、路径摘要、同代冲突、断流与并发旧请求后完成均未替换合格缓存");
        System.out.println("安全区、版本冲突与文件边界验证通过");
    }
}
