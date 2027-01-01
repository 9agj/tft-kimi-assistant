package com.kimi.tft.standalone;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.*;
import org.json.*;
import static com.kimi.tft.standalone.Policy.*;
import static com.kimi.tft.standalone.Catalog.*;

/** Synthetic byte fixtures exercise protocol failures only; never included in the assets. */
public final class CatalogTest {
    static byte[] bytes(JSONObject obj) { return obj.toString().getBytes(StandardCharsets.UTF_8); }
    static Map<String,byte[]> fixture(int day,String title) throws Exception {
        String time="2026-12-0"+day+"T02:03:04Z";
        Map<String,byte[]> files=new LinkedHashMap<>();
        byte[] png=Base64.getDecoder().decode("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFElEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==");
        String icon="icons/"+digest(png)+".png";
        JSONObject index=new JSONObject().put("schema",5).put("set",19).put("patch","19.2b").put("generatedAt",time);
        JSONObject data=new JSONObject(index.toString());
        for(String name:new String[]{"champions","items","traits","augments"}) {
            data.put(name,new JSONArray().put(new JSONObject().put("id","1").put("name",title).put("icon",icon)));
        }
        JSONArray comps=new JSONArray();
        for(String src:new String[]{"op","meta"}) comps.put(new JSONObject().put("source",src).put("id","123").put("name","阵容").put("stats",new JSONObject().put("count",10).put("avg",4).put("win",0.2).put("top4",0.5).put("pick",0.1)).put("units",new JSONArray().put("1")));
        data.put("comps",comps); files.put(DATA,bytes(data)); files.put(icon,png);
        JSONArray entries=new JSONArray();
        for(Map.Entry<String,byte[]> file:files.entrySet()) entries.put(new JSONObject().put("path",file.getKey()).put("size",file.getValue().length).put("sha256",digest(file.getValue())));
        files.put(INDEX,bytes(index.put("files",entries))); return files;
    }
    static Download server(Map<String,byte[]> files) throws Exception {
        String prefix=digest(files.get(DATA))+"/";
        return (path,limit)->{
            assert path.equals(INDEX) || path.equals(prefix+DATA):"must reuse bundled PNG";
            return files.get(path.substring(path.indexOf('/')+1));
        };
    }
    public static void main(String[] args) throws Exception {
        File root=new File(args[0]);
        Map<String,byte[]> first=fixture(1,"一"),second=fixture(2,"二"),third=fixture(3,"三");
        File legacy=new File(root,"cn4/manifest.json"); assert legacy.getParentFile().mkdir(); Files.write(legacy.toPath(),new byte[]{4});
        Bundle assets=p->new ByteArrayInputStream(first.get(p));
        Catalog cache=new Catalog(assets,root); cache.start(); assert cache.current.builtin;
        assert cache.refresh(server(second)); assert !cache.refresh(server(second));
        assert legacy.length()==1;
        Catalog rest=new Catalog(assets,root); rest.start(); assert !rest.current.builtin;
        PolicyTest.rejects(()->rest.refresh(server(first)));
        PolicyTest.rejects(()->rest.refresh(server(fixture(2,"冲突"))));
        PolicyTest.rejects(()->rest.refresh((path,n)->path.equals(INDEX)?third.get(INDEX):new byte[0]));
        PolicyTest.rejects(()->rest.refresh((path,n)->{if(!path.equals(INDEX)) throw new EOFException(); return third.get(INDEX);}));
        int[] calls={0};
        PolicyTest.rejects(()->rest.refresh((path,n)->path.equals(INDEX) && ++calls[0]==2?first.get(INDEX):server(third).get(path,n)));
        assert Arrays.equals(rest.current.load(DATA),second.get(DATA));
        assert Arrays.equals(Files.readAllBytes(rest.head.toPath()),second.get(INDEX));
        JSONObject poison=parse(third.get(INDEX)); poison.getJSONArray("files").getJSONObject(1).put("path","../x");
        PolicyTest.rejects(()->rest.refresh((p,n)->bytes(poison)));
        PolicyTest.rejects(()->rest.refresh((p,n)->bytes(poison.put("schema",4))));
        assert rest.refresh(server(third));
        Files.write(new File(rest.root,rest.current.version.hash).toPath(),new byte[0]);
        Catalog recovery=new Catalog(assets,root); recovery.start(); assert recovery.current.builtin;
        System.out.println("PASS: schema isolation, verified restart, pinned generations, replay, conflict, truncation, disconnect, changed head, invalid path, corrupt cache");
        if(args.length>1 && !args[1].equals("--check")) {
            Catalog release=new Catalog(p->new FileInputStream(new File(args[1],p)),new File(root,"release"));
            release.start(); System.out.println("Validated offline: "+release.current.keys.size()+" lineups");
        }
    }
}
